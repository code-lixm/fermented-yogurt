import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

/**
 * The recording pill, drawn by the system.
 *
 * The browser window that shows the pill needs a whole Chromium to run; this helper is a small program that shows
 * one panel and takes the bar heights over stdin. It is opt-in (`FERMENTED_YOGURT_NATIVE_OVERLAY=1`) until it is as
 * good as the browser one in every state.
 */

export type NativeOverlayOptions = {
  /** the helper program */
  path: string
  /** the person pressed the pill */
  onOpen(): void
  /** the person pressed the microphone button */
  onStop(): void
}

export type NativeOverlay = {
  send(message: Record<string, unknown>): void
  close(): void
}

/** Where the helper is: in the app bundle, or in the folder the build puts it in. */
export function overlayHelperPath(): string {
  const file = 'fermented-yogurt-overlay'
  const candidates = [
    process.resourcesPath && join(process.resourcesPath, 'bin', file),
    join(__dirname, '../../resources/bin', file),
    join(__dirname, '../../../resources/bin', file),
  ].filter((x): x is string => !!x)
  return candidates.find((c) => existsSync(c)) ?? candidates.at(-1)!
}

export const startNativeOverlay = (options: NativeOverlayOptions): NativeOverlay | null => {
  let child: ChildProcess
  try {
    child = spawn(options.path, [], { stdio: ['pipe', 'pipe', 'pipe'] })
  } catch {
    return null
  }
  child.on('error', () => { /* the helper is missing: the browser pill takes over */ })
  const stdin = child.stdin
  if (!stdin) return null
  let buffer = ''
  child.stdout?.setEncoding('utf8')
  child.stdout?.on('data', (chunk: string) => {
    buffer += chunk
    let index = buffer.indexOf('\n')
    while (index >= 0) {
      const line = buffer.slice(0, index).trim()
      buffer = buffer.slice(index + 1)
      index = buffer.indexOf('\n')
      if (!line) continue
      try {
        const message = JSON.parse(line) as { t?: string }
        if (message.t === 'open') options.onOpen()
        else if (message.t === 'stop') options.onStop()
      } catch {
        // a line that is not JSON is nothing to act on
      }
    }
  })
  return {
    send: (message) => {
      if (child.killed || stdin.destroyed) return
      try { stdin.write(`${JSON.stringify(message)}\n`) } catch { /* the helper is gone */ }
    },
    close: () => {
      try { stdin.end() } catch { /* already gone */ }
      try { child.kill() } catch { /* already gone */ }
    },
  }
}
