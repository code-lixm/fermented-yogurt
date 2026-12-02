import { msg } from './i18n'
import { BETA_KEYS, betaOn, isBetaKey, type BetaKey, type VoiceModelState } from '@fermented-yogurt/core/shared/beta'

/**
 * Things still being worked on, which a person can try from Settings → Beta. Each is one switch, off unless turned
 * on, kept in settings.json under its key. A new one is a line here (and the code that asks betaOn for its key).
 *
 * The keys live in the core (@fermented-yogurt/core/shared/beta), so the two lists cannot drift apart.
 */
export const BETA_FEATURES = [
  {
    key: 'tellSpeakersApart',
    title: msg('Tell speakers apart'),
    description: msg('After a meeting, Fermented Yogurt tells people apart by their voices and labels them Speaker 1, Speaker 2 and so on. It all happens on this computer. Turning this on downloads a small model, about 100 MB.'),
  },
] as const satisfies readonly { key: BetaKey; title: string; description: string }[]

export { betaOn, isBetaKey }
export type { BetaKey, VoiceModelState }
export { BETA_KEYS }
