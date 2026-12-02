/**
 * Things still being worked on, which a person can try from Settings → Beta. Each is one switch, off unless turned
 * on, kept in settings.json under its key. A new one is a line in the app's list (and the code that asks betaOn for
 * its key).
 *
 * The labels live in the app (they are translated); the keys are here, so the core can name a feature without the app.
 */
export const BETA_KEYS = ['tellSpeakersApart'] as const

export type BetaKey = typeof BETA_KEYS[number]

export type VoiceModelState = { phase: 'off' | 'waiting' | 'ready' | 'failed' } | { phase: 'downloading'; fraction: number }

/** a beta feature is on only when the person turned it on: never by default, also for settings saved before it existed */
export const isBetaKey = (key: unknown): key is BetaKey => BETA_KEYS.includes(key as BetaKey)

export const betaOn = (settings: Partial<Record<BetaKey, unknown>>, key: BetaKey): boolean => settings[key] === true
