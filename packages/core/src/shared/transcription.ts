/** Where a transcription stands. The label for each state is translated in the app. */
export type TranscriptionState = 'manual' | 'preparing' | 'queued' | 'transcribing' | 'waiting-model' | 'waiting-recording' | 'stopped' | 'error' | 'done'
export const transcriptionBusy = (state?: TranscriptionState | null): boolean => !!state && ['preparing', 'queued', 'transcribing', 'waiting-model', 'waiting-recording'].includes(state)
