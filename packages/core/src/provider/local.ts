import type { ChatInput, ChatOutput, EmbedInput, EmbedOutput, Provider, ProviderCapability, TtsInput, TtsOutput } from './types'

/**
 * What the app hands in as the local model. The core does not know about llama.cpp: it only knows that something
 * on this device can answer a question and turn text into vectors.
 */
export type LocalEngine = {
  chat(input: { messages: { role: string; content: string }[]; signal?: AbortSignal }): Promise<{ text: string }>
  embed?(texts: string[]): Promise<number[][]>
  tts?(text: string, voice?: string): Promise<Uint8Array>
}

/**
 * A provider that runs on this device. The app builds one out of its own engine, so the local path reads the
 * same as an online one.
 */
export function localProvider(
  id: string,
  label: string,
  engine: LocalEngine,
  capabilities: readonly ProviderCapability[] = ['chat'],
): Provider {
  const provider: Provider = {
    id,
    label,
    origin: 'local',
    capabilities,
  }
  if (capabilities.includes('chat')) {
    provider.chat = async (input: ChatInput): Promise<ChatOutput> => {
      const answer = await engine.chat({ messages: input.messages, signal: input.signal })
      return { text: answer.text }
    }
  }
  if (capabilities.includes('embed') && engine.embed) {
    provider.embed = async (input: EmbedInput): Promise<EmbedOutput> => ({ vectors: await engine.embed!(input.texts) })
  }
  if (capabilities.includes('tts') && engine.tts) {
    provider.tts = async (input: TtsInput): Promise<TtsOutput> => ({
      audio: await engine.tts!(input.text, input.voice),
      mime: 'audio/wav',
    })
  }
  return provider
}
