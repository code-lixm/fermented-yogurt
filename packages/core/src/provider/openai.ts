import type { Fetch } from '../storage/types'
import type { ChatInput, ChatOutput, EmbedInput, EmbedOutput, Provider, ProviderCapability } from './types'

export type OpenAiOptions = {
  id?: string
  label?: string
  /** the base URL of the server, with or without a trailing slash: https://api.openai.com/v1 */
  baseUrl: string
  /** the key of the server; a local server (Ollama, LM Studio) needs none */
  apiKey?: string
  /** the model to ask for */
  model?: string
  /** the fetch to use; the app passes its proxy-aware one */
  fetch?: Fetch
  /** the capabilities the user switched on for this provider */
  capabilities?: readonly ProviderCapability[]
}

const json = async (response: Response): Promise<Record<string, unknown>> => {
  const text = await response.text()
  if (!response.ok) throw new Error(`the model server answered ${response.status}: ${text.slice(0, 200)}`)
  try {
    return JSON.parse(text) as Record<string, unknown>
  } catch {
    throw new Error('the model server did not answer with JSON')
  }
}

/**
 * A provider for any server that speaks the OpenAI chat format: OpenAI itself, Ollama, LM Studio, a gateway, or
 * the model of a company that copies the shape. No SDK: the core keeps its dependencies at zero, so a provider is
 * a hundred lines of fetch and JSON.
 */
export function openAiProvider(options: OpenAiOptions): Provider {
  const base = options.baseUrl.replace(/\/+$/, '')
  const call = options.fetch ?? fetch
  const headers = (): Record<string, string> => {
    const out: Record<string, string> = { 'content-type': 'application/json' }
    if (options.apiKey) out.authorization = `Bearer ${options.apiKey}`
    return out
  }

  const provider: Provider = {
    id: options.id ?? 'openai',
    label: options.label ?? 'OpenAI-compatible',
    origin: 'online',
    capabilities: options.capabilities ?? ['chat'],
  }

  if (provider.capabilities.includes('chat')) {
    provider.chat = async (input: ChatInput): Promise<ChatOutput> => {
      const body: Record<string, unknown> = { messages: input.messages }
      if (options.model) body.model = options.model
      const response = await call(`${base}/chat/completions`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify(body),
        signal: input.signal,
      })
      const answer = await json(response)
      const choices = answer.choices as { message?: { content?: string } }[] | undefined
      const text = choices?.[0]?.message?.content
      if (typeof text !== 'string') throw new Error('the model server answered without any text')
      return { text }
    }
  }

  if (provider.capabilities.includes('embed')) {
    provider.embed = async (input: EmbedInput): Promise<EmbedOutput> => {
      const body: Record<string, unknown> = { input: input.texts }
      if (options.model) body.model = options.model
      const response = await call(`${base}/embeddings`, {
        method: 'POST',
        headers: headers(),
        body: JSON.stringify(body),
      })
      const answer = await json(response)
      const data = answer.data as { embedding?: number[] }[] | undefined
      const vectors = (data ?? []).map((row) => row.embedding ?? [])
      if (!vectors.length) throw new Error('the model server answered without any vectors')
      return { vectors }
    }
  }

  return provider
}
