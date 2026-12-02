import { t } from './i18n'
import { transcriptionBusy, type TranscriptionState } from '@fermented-yogurt/core/shared/transcription'

export { transcriptionBusy }
export type { TranscriptionState }

export function transcriptionLabel(state?: TranscriptionState | null) {
  return state === 'manual' ? t('You can transcribe this call when you are ready.') : state === 'preparing' ? t('Preparing audio…') : state === 'waiting-model' ? t('Waiting for the speech model') : state === 'waiting-recording' ? t('Waiting for recording to stop') : state === 'stopped' ? t('Transcription stopped.') : state === 'error' ? t("Fermented Yogurt couldn't transcribe this file.") : state && state !== 'done' ? t('Transcribing…') : undefined
}
