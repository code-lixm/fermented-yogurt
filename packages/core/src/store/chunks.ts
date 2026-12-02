/** A piece of a transcript, about 300 words, for search across meetings. */
export type Chunk = { startMs: number; endMs: number; text: string; speakers: string[] }
