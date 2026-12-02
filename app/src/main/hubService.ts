import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { createHub, LiveBus, type Hub, type HubMeeting, type HubSearchHit } from '@fermented-yogurt/core'

/**
 * The hub is the app without a window: the same meetings, the same Ask, the same recording — reachable over the
 * network so a phone or another computer can use them. It lives here (not in the core package) because it is the
 * app's own store and notes behind it; the core only knows the shape of the surface.
 */

/** What the hub needs from the app. Everything is a promise so a slow answer does not block the socket. */
export type HubDeps = {
  /** the meetings the hub lists */
  meetings(limit: number): Array<{ id: string; title: string; startedAt: number; endedAt?: number | null; trashedAt?: number | null }>
  /** one meeting, or nothing */
  meeting(id: string): { id: string; title: string; startedAt: number; endedAt?: number | null; trashedAt?: number | null } | undefined
  /** a search over the notes and transcripts */
  search(query: string, limit: number): Array<{ meetingId: string; snippet: string }>
  /** the Ask feature */
  ask(question: string): Promise<{ text: string }>
  /** start a recording; the id of the meeting that was started, if it started */
  startRecording(title?: string): Promise<{ id?: string; error?: string }>
  /** stop the recording that is running */
  stopRecording(): Promise<void>
}

/** What is remembered between two runs of the app. */
export type HubConfig = {
  /** the token a caller has to present; long, random and never shown twice */
  token: string
  /** the port the hub listens on; kept so a paired device finds it again */
  port: number
  /** whether other devices on the network may reach the hub */
  allowed: boolean
}

export type HubService = {
  hub: Hub
  live: LiveBus
  config: HubConfig
  host: string
  port: number
  /** the address another device on the network can use */
  url: string
  close(): Promise<void>
}

const configFile = (dir: string): string => join(dir, 'hub.json')

/** A token long enough that guessing it is hopeless; 24 bytes, 48 hex characters. */
export const newToken = (): string => randomBytes(24).toString('hex')

/**
 * The settings of the hub, read from the profile folder. A missing or broken file is not an error: the hub gets
 * a fresh token and starts over, which is the safe direction.
 */
export const readHubConfig = (dir: string): HubConfig => {
  const file = configFile(dir)
  try {
    if (existsSync(file)) {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<HubConfig>
      if (typeof raw.token === 'string' && raw.token.length >= 32) {
        return {
          token: raw.token,
          port: typeof raw.port === 'number' && raw.port > 0 ? raw.port : 0,
          allowed: raw.allowed === true,
        }
      }
    }
  } catch {
    // a broken file is replaced below
  }
  return { token: newToken(), port: 0, allowed: false }
}

/** Writes the settings of the hub; the folder is created if it is not there. */
export const writeHubConfig = (dir: string, config: HubConfig): void => {
  mkdirSync(dir, { recursive: true })
  writeFileSync(configFile(dir), JSON.stringify(config, null, 2), 'utf8')
}

/** The address of this computer on the network, so a phone can be told where to connect. */
export const lanAddress = (): string | undefined => {
  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === 'IPv4' && !address.internal) return address.address
    }
  }
  return undefined
}

/**
 * Starts the hub.
 *
 * It listens on the loopback only, unless the user let other devices in. The token is what keeps it to the
 * people the user allowed: the app hands it out once per pairing.
 */
export const createHubService = async (options: {
  deps: HubDeps
  dir: string
  live?: LiveBus
  /** listen on the network; the default is the loopback */
  allowed?: boolean
}): Promise<HubService> => {
  const { deps, dir } = options
  const stored = readHubConfig(dir)
  const allowed = options.allowed ?? stored.allowed
  const live = options.live ?? new LiveBus()
  const host = allowed ? '0.0.0.0' : '127.0.0.1'

  const api = {
    live,
    meetings: async (): Promise<HubMeeting[]> =>
      deps.meetings(200).map((m) => ({ id: m.id, title: m.title, startedAt: m.startedAt, endedAt: m.endedAt ?? null, trashedAt: m.trashedAt ?? null })),
    meeting: async (id: string): Promise<HubMeeting | undefined> => {
      const m = deps.meeting(id)
      if (!m) return undefined
      return { id: m.id, title: m.title, startedAt: m.startedAt, endedAt: m.endedAt ?? null, trashedAt: m.trashedAt ?? null }
    },
    search: async (query: string): Promise<HubSearchHit[]> =>
      deps.search(query, 20).map((hit) => ({ meetingId: hit.meetingId, title: deps.meeting(hit.meetingId)?.title ?? '', snippet: hit.snippet })),
    startRecording: async (): Promise<void> => {
      const started = await deps.startRecording()
      if (started.error || !started.id) throw new Error(started.error ?? 'no meeting')
      live.set({ kind: 'recording', meetingId: started.id, title: undefined, source: 'mac', canStop: true, canAsk: true })
    },
    stopRecording: async (): Promise<void> => {
      await deps.stopRecording()
      live.set({ kind: 'idle', source: 'mac' })
    },
    ask: async (question: string): Promise<{ text: string }> => deps.ask(question),
  }

  let port = stored.port
  let hub: Hub
  for (;;) {
    try {
      hub = await createHub({ api, token: stored.token, port, host })
      break
    } catch (e) {
      // the port we remembered is taken by something else; ask the system for another one
      if (port !== 0) {
        port = 0
        continue
      }
      throw e
    }
  }

  const config: HubConfig = { token: stored.token, port: hub.port, allowed }
  writeHubConfig(dir, config)

  const address = allowed ? lanAddress() ?? '127.0.0.1' : '127.0.0.1'
  return {
    hub,
    live,
    config,
    host,
    port: hub.port,
    url: `http://${address}:${hub.port}`,
    close: () => hub.close(),
  }
}
