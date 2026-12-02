import { createLlm } from './llm'
import { createHandler } from './handler'
import type { EngineEvent, EngineRequest } from '../shared/engine-protocol'

/**
 * The notes model's process: requests from the main process (the core's engine/engine.ts).
 *
 * The parent is either an Electron utility process (process.parentPort) or a plain Node child
 * (child_process.fork: process.send and process.on('message')). The core forks the worker with Node, so the
 * worker has to work both ways.
 */
type Parent = {
  postMessage(message: unknown): void
  on(event: 'message', cb: (arg: { data: any }) => void): void
}

const parent: Parent = (process as unknown as { parentPort?: Parent }).parentPort ?? {
  postMessage: (message: unknown) => { process.send?.(message) },
  on: (_event, cb) => { process.on('message', (data) => cb({ data })) },
}

const send = (e: EngineEvent) => parent.postMessage(e)
const handle = createHandler(createLlm({ log: (level, text) => send({ type: 'log', level, text }) }), send)
parent.on('message', ({ data }: { data: EngineRequest }) => { void handle(data) })
