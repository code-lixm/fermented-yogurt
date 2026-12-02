import { createHub, type Hub, type HubMeeting, type HubSearchHit } from './server'
import { LiveBus } from './live'
import { localSink } from '../storage/local'
import { readSiteChanges, snippetsOf, readSiteText } from '../storage/siteState'
import { createWebDavServer, type WebDavServer } from '../endpoint/webdavServer'
import { openStore, type Store } from '../store/store'
import { applySiteChanges } from '../sync/hub'
import type { Provider } from '../provider/types'

/**
 * The hub of a container: the app without a window and without a microphone, pointed at a folder.
 *
 * It keeps its own database (the same one the app has), fills it from the change logs the devices wrote into the
 * site, and serves it over the hub API, so any entry can list the meetings, search them and ask about them. It
 * serves the same folder over WebDAV, so the app (or any other program) can write to it. That is the "one
 * container is the endpoint" shape of the plan.
 */

export type StandaloneHubOptions = {
  /** the folder the meetings are kept in */
  root: string
  /** the token a client has to present */
  token: string
  /** the port of the hub; 0 asks the system for one */
  port?: number
  /** the address the hub listens on; the default is every address */
  host?: string
  /** the model server that answers the questions */
  provider?: Provider
  /** serve the folder over WebDAV as well */
  webdav?: { port?: number; username?: string; password?: string; basePath?: string }
}

export type StandaloneHub = {
  hub: Hub
  webdav?: WebDavServer
  /** the port of the hub */
  port: number
  /** the database of the hub */
  store: Store
  /** reads the site into the database again */
  refresh(): Promise<number>
  close(): Promise<void>
}

/** How many meetings a search looks at. */
const SEARCH_DEPTH = 50

export const startStandaloneHub = async (options: StandaloneHubOptions): Promise<StandaloneHub> => {
  const sink = localSink(options.root)
  const store = openStore(`${options.root}/hub.db`)
  const live = new LiveBus()

  /** Reads the change logs of the site into the database. */
  const refresh = async (): Promise<number> => {
    const changes = await readSiteChanges(sink)
    return applySiteChanges(store, changes)
  }

  await refresh()

  const meetings = async (): Promise<HubMeeting[]> =>
    store.meetings({ limit: 100 }).map((m) => ({
      id: m.id,
      title: m.title,
      startedAt: m.startedAt,
      endedAt: m.endedAt ?? null,
      trashedAt: m.trashedAt ?? null,
    }))

  const search = async (query: string): Promise<HubSearchHit[]> => {
    const hits: HubSearchHit[] = []
    for (const meeting of store.meetings({ limit: SEARCH_DEPTH })) {
      const text = await readSiteText(sink, meeting.id)
      for (const snippet of snippetsOf(text, query)) {
        hits.push({ meetingId: meeting.id, title: meeting.title, snippet })
        if (hits.length >= 20) return hits
      }
    }
    return hits
  }

  const api = {
    live,
    meetings,
    meeting: async (id: string) => (await meetings()).find((m) => m.id === id),
    search,
    // a container has no microphone
    startRecording: async () => { throw new Error('no microphone here') },
    stopRecording: async () => { throw new Error('no microphone here') },
    ask: async (question: string) => {
      const chat = options.provider?.chat
      if (!chat) throw new Error('no model server')
      const hits = await search(question)
      const context = hits.map(hit => `## ${hit.title}\n${hit.snippet}`).join('\n\n')
      const answer = await chat({
        messages: [
          { role: 'system', content: 'You answer questions about meeting notes. Use the notes that are given to you. Say when the notes do not say.' },
          { role: 'user', content: context ? `${question}\n\n${context}` : question },
        ],
      })
      return { text: answer.text }
    },
  }

  const hub = await createHub({ api, token: options.token, port: options.port ?? 0, host: options.host ?? '0.0.0.0' })
  const webdav = options.webdav
    ? await createWebDavServer({
        root: options.root,
        username: options.webdav.username,
        password: options.webdav.password,
        basePath: options.webdav.basePath ?? '/dav',
        host: options.host ?? '0.0.0.0',
        port: options.webdav.port ?? 0,
      })
    : undefined

  return {
    hub,
    webdav,
    port: hub.port,
    store,
    refresh,
    close: async () => {
      await webdav?.close()
      await hub.close()
      store.db.close()
    },
  }
}
