import { CONTEXT, MIN_CONTEXT, type EngineMessage } from '../../shared/engine-protocol'
import { localProvider, type ProviderRouter } from '@fermented-yogurt/core'
import { GraphicsFullError, GraphicsGaveUpError, type Engine } from '../engine'
import type { Llm } from './enhance'
import { readInSteps } from './readAhead'

/**
 * How much of what the model holds a new prompt still starts with, for the log: a long meeting's notes start within
 * seconds only when the prompt extends what was read ahead. Counts only, never the text.
 */
export function heldMatch(held: string, prompt: string): string {
  if (!held) return 'nothing read ahead (or something else used the model since)'
  let same = 0
  while (same < held.length && same < prompt.length && held[same] === prompt[same]) same++
  if (same === held.length) return `reuses all ${held.length.toLocaleString('en-US')} chars read ahead`
  const line = prompt.slice(0, same).split('\n').length
  return `differs from what was read ahead at char ${same.toLocaleString('en-US')} of ${held.length.toLocaleString('en-US')} (line ${line}): read again from there`
}

/** steps down when the card runs out of memory: 43 layers, 21, 10, 5, then the processor */
const FULL_TRIES = 5

/**
 * How much room an online model gets, when it is the one that answers: it is not known, so a safe middle of the
 * road is used. The notes are split by this number, so a smaller one means more, shorter parts.
 */
const ONLINE_CONTEXT = 16_384

/** an estimate of the tokens in a text, for a server whose tokenizer we cannot ask */
const estimateTokens = (text: string): number => Math.ceil(text.length / 3)

/** an earlier prompt and answer, as the conversation they were */
const before = (pairs: string[] = []): EngineMessage[] => pairs.map((content, i) => ({ role: i % 2 ? 'assistant' : 'user', content }))

/**
 * The notes model as the notes need it: loaded on first use (the best one downloaded: the bigger one once it is in),
 * one sequence for its whole life, let go when the queue says so. It remembers what the sequence starts with, so a
 * read ahead only sends what is new.
 */
export function createNotesModel(o: { engine: Engine; modelPath: () => string | undefined; onLoaded?: (path: string) => void
  /** the context to load with (smaller on a Mac with little memory; notes split a long meeting into parts to fit) */
  contextSize?: number
  /** let go of what must not sit in memory next to the model (whisper-server on a Mac with little memory) */
  beforeLoad?: () => Promise<void>
  /** where the work goes: the local model, or a server the user picked for text */
  router?: ProviderRouter
}) {
  let loaded: { path: string; contextSize: number } | undefined
  let loading: Promise<{ path: string; contextSize: number }> | undefined
  /** the text the model's sequence starts with (the first message of what it last read): what a read ahead builds on */
  let held = ''
  o.engine.onExit(() => { loaded = undefined; loading = undefined; held = '' })

  const ensure = async (signal?: AbortSignal): Promise<{ path: string; contextSize: number }> => {
    signal?.throwIfAborted()
    const path = o.modelPath()
    if (!path) throw new Error('No notes model yet')
    if (loaded?.path === path) return loaded
    held = ''
    loaded = undefined
    const t0 = performance.now()
    loading ??= (async () => { await o.beforeLoad?.().catch((e) => console.error('letting go before the notes model loads failed', e)) })().then(() => o.engine.load(path, o.contextSize ?? CONTEXT, MIN_CONTEXT, signal)).then((r) => {
      console.info('TIMING', `load ${((performance.now() - t0) / 1000).toFixed(1)} s`)
      o.onLoaded?.(path)
      return (loaded = { path, contextSize: r.contextSize })
    }).finally(() => { loading = undefined })
    return loading
  }
  /**
   * Windows and Linux: the graphics card gave up (stuck or crashed while starting); the engine now runs without it, once
   * more. Out of memory on it, once for each step down to the processor (half the layers each time, #165).
   */
  const again = <T>(run: () => Promise<T>, ok = () => true, full = 0): Promise<T> => run().catch((e) => {
    if (!(e instanceof GraphicsGaveUpError) || !ok()) throw e
    loaded = undefined; loading = undefined; held = ''
    if (e instanceof GraphicsFullError && full < FULL_TRIES) return again(run, ok, full + 1)
    return run()
  })
  const load = (signal?: AbortSignal) => again(() => ensure(signal), () => !signal?.aborted)

  /**
   * One answer from the model on this computer, word by word. The read ahead and the card fallbacks belong here:
   * they are about the local model, and an online server has neither.
   */
  const askLocal = async (messages: EngineMessage[], opts: { maxTokens?: number; temperature?: number } | undefined, onToken: (text: string) => void, signal?: AbortSignal): Promise<string> => {
    const prompt = messages[messages.length - 1]?.content ?? ''
    // only for a prompt long enough to be worth reading ahead: a meeting's notes or a question about one
    if (prompt.length > 20_000) console.info('NOTES', `prompt ${heldMatch(held, prompt)}`)
    // not known while it runs; the worker skips what it already holds, so knowing less only costs a check
    held = ''
    let wrote = false
    const ask = () => o.engine.chat({ messages, ...(opts?.maxTokens ? { maxTokens: opts.maxTokens } : {}), ...(opts?.temperature !== undefined ? { temperature: opts.temperature } : {}) }, (t) => { wrote = true; onToken(t) }, signal)
    // no word came on the graphics card: loaded again without it, and asked again (nothing was shown yet)
    let first = true
    return again(async () => { if (!first) await ensure(signal); first = false; return ask() }, () => !wrote && !signal?.aborted)
      .then((r) => { if (!signal?.aborted) held = messages[0].content; return r })
  }

  /**
   * The local model as a provider, so the router has one to fall back to. Without it the router would find nothing
   * local and pick an online server by accident, which is the one thing that must never happen on its own.
   */
  const provider = localProvider('local', 'On this computer', {
    chat: async ({ messages, signal }) => {
      const text = await askLocal(messages as EngineMessage[], undefined, () => {}, signal)
      return { text }
    },
  })

  return {
    /** the local model, as a provider: the app puts it in the router */
    provider,
    /** the model, loaded; a stopped job's signal stops what it is writing */
    async llm(signal?: AbortSignal): Promise<Llm> {
      // the server the user picked for text: the local model is not even loaded, so nothing is downloaded for it
      const picked = o.router?.pick('chat')
      const online = picked && picked.origin === 'online' && picked.chat ? picked : undefined
      if (online) {
        const chat = online.chat!
        return {
          contextSize: ONLINE_CONTEXT,
          count: async (texts) => texts.map(estimateTokens),
          chat: async (prompt, onToken, opts) => {
            const messages: EngineMessage[] = [...before(opts?.before), { role: 'user', content: prompt }]
            const answer = await chat({ messages, signal })
            // a server that does not stream: the whole answer at once
            onToken(answer.text)
            return answer.text
          },
        }
      }
      const m = await load(signal)
      return {
        contextSize: m.contextSize,
        count: (texts) => o.engine.count(texts, signal),
        chat: (prompt, onToken, opts) => {
          const messages: EngineMessage[] = [...before(opts?.before), { role: 'user', content: prompt }]
          return askLocal(messages, opts, onToken, signal)
        },
        readAhead: async (text, stop) => {
          const s = stop ?? signal
          held = await readInSteps(held, text, async (part) => { await o.engine.preload([{ role: 'user', content: part }], s) }, s)
        },
      }
    },
    async unload() {
      await loading?.catch(() => {})
      await o.engine.unload()
      loaded = undefined
      held = ''
    },
    loaded: () => loaded?.path,
    /** the next llm() loads the model first (it isn't loaded, or a better one landed) */
    needsLoad: () => { const path = o.modelPath(); return !!path && loaded?.path !== path },
  }
}
export type NotesModel = ReturnType<typeof createNotesModel>
