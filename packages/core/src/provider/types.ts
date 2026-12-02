/**
 * Providers: where the work goes. The app has always had a local model (llama.cpp) and a local transcriber;
 * a provider is the seam that lets the same work go to a server the user picked, without the app caring which.
 *
 * The rule that matters: a provider only ever does what the user switched on for it. The capability list of a
 * provider config is the user's consent, per capability. Audio and embeddings stay on the device unless the
 * user says otherwise.
 */

export type ProviderCapability = 'chat' | 'transcribe' | 'embed' | 'tts'

/** Where the work runs. */
export type ProviderOrigin = 'local' | 'online'

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string }

export type ChatInput = {
  messages: ChatMessage[]
  /** the model to ask for, when the provider has more than one */
  model?: string
  signal?: AbortSignal
}

export type ChatOutput = { text: string }

export type EmbedInput = { texts: string[] }

export type EmbedOutput = { vectors: number[][] }

export type TranscribeInput = {
  audio: Uint8Array
  /** the name the audio had, so a server can guess the format */
  fileName?: string
  language?: string
  signal?: AbortSignal
}

export type TranscribeOutput = { text: string; language?: string }

export type TtsInput = { text: string; voice?: string; signal?: AbortSignal }

export type TtsOutput = { audio: Uint8Array; mime: string }

/** What a provider can do. A capability that is not there is not called. */
export type Provider = {
  readonly id: string
  readonly label: string
  readonly origin: ProviderOrigin
  readonly capabilities: readonly ProviderCapability[]
  chat?(input: ChatInput): Promise<ChatOutput>
  transcribe?(input: TranscribeInput): Promise<TranscribeOutput>
  embed?(input: EmbedInput): Promise<EmbedOutput>
  tts?(input: TtsInput): Promise<TtsOutput>
}

/** What the settings page writes down. The secret never goes into the plain file. */
export type ProviderConfig = {
  id: string
  label: string
  origin: ProviderOrigin
  baseUrl?: string
  /** the id of the secret in the secret store */
  secretId?: string
  model?: string
  /** the capabilities the user switched on for this provider */
  capabilities: ProviderCapability[]
  /** when the provider was added, so the settings page can keep them in order */
  createdAt?: number
}

/** The capabilities every provider understands. */
export const ALL_CAPABILITIES: readonly ProviderCapability[] = ['chat', 'transcribe', 'embed', 'tts']

/** The capabilities that carry audio away from the device: off unless the user says so. */
export const SENSITIVE_CAPABILITIES: readonly ProviderCapability[] = ['transcribe', 'embed']

/**
 * Whether a capability may leave the device. Text may, when the user picked an online provider for it; audio
 * and embeddings may only when the provider config says so, which is the switch the user turned.
 */
export const allowsOnline = (capability: ProviderCapability, enabled: readonly ProviderCapability[]): boolean =>
  enabled.includes(capability)
