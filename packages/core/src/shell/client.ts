import type { HubMeeting, HubSearchHit } from '../hub/server'
import type { LiveEvent, LiveState } from '../protocol/live'
import type { Fetch } from '../storage/types'

/**
 * The client every entry uses to talk to a hub: the Tauri shell for Windows and Linux, the SwiftUI shell for the
 * Mac, the Android entry for the phone.
 *
 * It is the other half of the hub's surface (hub/server.ts): the hub answers over HTTP, pushes the live state over
 * a websocket, and the token is what keeps the two together.
 */

export type HubClientOptions = {
  /** the address of the hub, for instance http://127.0.0.1:8080 */
  url: string
  /** the token the hub asks for */
  token: string
  fetch?: Fetch
}

export type HubClient = {
  /** the live state right now */
  state(): Promise<LiveState>
  meetings(): Promise<HubMeeting[]>
  meeting(id: string): Promise<HubMeeting | undefined>
  search(query: string): Promise<HubSearchHit[]>
  ask(question: string): Promise<string>
  startRecording(): Promise<void>
  stopRecording(): Promise<void>
  /** the live state, as it changes; the function that is returned stops listening */
  live(onEvent: (event: LiveEvent) => void): () => void
}

/** The address of the live socket of a hub. */
export const liveSocketUrl = (url: string, token: string): string => {
  const address = new URL(url)
  address.protocol = address.protocol === 'https:' ? 'wss:' : 'ws:'
  address.pathname = '/ws'
  address.search = ''
  address.searchParams.set('token', token)
  return address.href
}

/**
 * A client of a hub. The address and the token are all it needs: everything else is the hub's business.
 */
export const hubClient = (options: HubClientOptions): HubClient => {
  const request = options.fetch ?? (fetch as Fetch)
  const base = options.url.replace(/\/+$/, '')
  const headers = { authorization: `Bearer ${options.token}` }

  const get = async <T>(path: string): Promise<T> => {
    const answer = await request(`${base}${path}`, { headers })
    if (!answer.ok) throw new Error(`the hub answered ${answer.status}`)
    return (await answer.json()) as T
  }

  const post = async <T>(path: string, body?: unknown): Promise<T> => {
    const answer = await request(`${base}${path}`, {
      method: 'POST',
      headers: body === undefined ? headers : { ...headers, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (!answer.ok) throw new Error(`the hub answered ${answer.status}`)
    return (await answer.json()) as T
  }

  return {
    state: async () => get<LiveState>('/api/v1/state'),
    meetings: async () => (await get<{ meetings: HubMeeting[] }>('/api/v1/meetings')).meetings,
    meeting: async (id) => {
      try {
        return await get<HubMeeting>(`/api/v1/meetings/${encodeURIComponent(id)}`)
      } catch {
        return undefined
      }
    },
    search: async (query) => (await get<{ hits: HubSearchHit[] }>(`/api/v1/search?q=${encodeURIComponent(query)}`)).hits,
    ask: async (question) => (await post<{ text: string }>('/api/v1/ask', { question })).text,
    startRecording: async () => {
      await post('/api/v1/record/start')
    },
    stopRecording: async () => {
      await post('/api/v1/record/stop')
    },
    live: (onEvent) => {
      const socket = new WebSocket(liveSocketUrl(base, options.token))
      socket.addEventListener('message', (event) => {
        try {
          onEvent(JSON.parse(String(event.data)) as LiveEvent)
        } catch {
          // a frame that is not a state is not worth stopping for
        }
      })
      return () => socket.close()
    },
  }
}
