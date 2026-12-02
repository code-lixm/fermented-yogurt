/**
 * What the app knows about the graphics card.
 *
 * The core only needs the shape of the answer; the app reads the card (Electron's systemPreferences, the
 * downloader's own probe) and hands it over.
 */
export type GpuProbe = { gpuType: string | false; vramTotalGB: number; unifiedGB: number; gpuNames: string[] }
