import { createHash, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { LiveBus, type LiveListener } from './live'
import type { LiveState } from '../protocol/live'

/** A meeting as the hub shows it. */
export type HubMeeting = {
  id: string
  title: string
  startedAt: number
  endedAt?: number | null
  trashedAt?: number | null
}

/** A search hit as the hub shows it. */
export type HubSearchHit = {
  meetingId: string
  title: string
  snippet: string
  startMs?: number
}

/**
 * What the hub can do. The app fills this in with its own store; the hub itself knows nothing about meetings.
 */
export type HubApi = {
  live: LiveBus
  meetings(): Promise<HubMeeting[]>
  meeting(id: string): Promise<HubMeeting | undefined>
  search(query: string): Promise<HubSearchHit[]>
  startRecording(): Promise<void>
  stopRecording(): Promise<void>
  ask(question: string): Promise<{ text: string }>
}

export type HubOptions = {
  api: HubApi
  /** the token a caller has to present; the app hands out a fresh one per pairing */
  token: string
  /** the port to listen on; 0 asks the system for one */
  port?: number
  /** the address to listen on; the default is the loopback, so nothing outside this device can reach it */
  host?: string
}

export type Hub = {
  server: Server
  /** the port the hub listens on */
  port: number
  /** the address the hub listens on */
  host: string
  close(): Promise<void>
}

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'

const acceptKey = (key: string): string => createHash('sha1').update(key + WS_GUID).digest('base64')

/** A websocket frame with a text payload. */
const textFrame = (text: string): Buffer => {
  const payload = Buffer.from(text, 'utf8')
  const length = payload.length
  let header: Buffer
  if (length < 126) {
    header = Buffer.from([0x81, length])
  } else if (length < 65536) {
    header = Buffer.alloc(4)
    header[0] = 0x81
    header[1] = 126
    header.writeUInt16BE(length, 2)
  } else {
    header = Buffer.alloc(10)
    header[0] = 0x81
    header[1] = 127
    header.writeBigUInt64BE(BigInt(length), 2)
  }
  return Buffer.concat([header, payload])
}

const json = (response: ServerResponse, status: number, body: unknown): void => {
  const text = JSON.stringify(body)
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text) })
  response.end(text)
}

const readBody = async (request: IncomingMessage): Promise<string> => {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks).toString('utf8')
}

/** The token of a request: the header, or the query for the socket, which cannot set headers. */
const tokenOf = (request: IncomingMessage): string | undefined => {
  const header = request.headers.authorization
  if (header?.startsWith('Bearer ')) return header.slice(7)
  const url = new URL(request.url ?? '/', 'http://localhost')
  return url.searchParams.get('token') ?? undefined
}

/**
 * Whether the token is the one the hub knows.
 *
 * The comparison takes the same time for every token, so nobody can find the right one by watching how long the
 * answer takes. The length is compared first: two tokens of a different length cannot be equal.
 */
const tokenMatches = (given: string | undefined, wanted: string): boolean => {
  if (given === undefined) return false
  const a = Buffer.from(given)
  const b = Buffer.from(wanted)
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

/**
 * The hub: the app without a window.
 *
 * It answers over HTTP and pushes the live state over a websocket. The token is what keeps it to the people the
 * user allowed: the app hands out a fresh one per pairing and keeps it to itself.
 */
export async function createHub(options: HubOptions): Promise<Hub> {
  const { api, token } = options
  const host = options.host ?? '127.0.0.1'

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost')
    if (!tokenMatches(tokenOf(request), token)) {
      json(response, 401, { error: 'no' })
      return
    }
    const path = url.pathname
    const method = request.method ?? 'GET'

    if (method === 'GET' && path === '/api/v1/state') {
      json(response, 200, api.live.get())
      return
    }
    if (method === 'GET' && path === '/api/v1/meetings') {
      api.meetings().then((rows) => json(response, 200, { meetings: rows }), () => json(response, 500, { error: 'no' }))
      return
    }
    if (method === 'GET' && path.startsWith('/api/v1/meetings/')) {
      const id = decodeURIComponent(path.slice('/api/v1/meetings/'.length))
      api.meeting(id).then(
        (row) => json(response, row ? 200 : 404, row ?? { error: 'no such meeting' }),
        () => json(response, 500, { error: 'no' }),
      )
      return
    }
    if (method === 'GET' && path === '/api/v1/search') {
      const query = url.searchParams.get('q') ?? ''
      api.search(query).then((hits) => json(response, 200, { hits }), () => json(response, 500, { error: 'no' }))
      return
    }
    if (method === 'POST' && path === '/api/v1/record/start') {
      api.startRecording().then(() => json(response, 200, { ok: true }), () => json(response, 500, { error: 'no' }))
      return
    }
    if (method === 'POST' && path === '/api/v1/record/stop') {
      api.stopRecording().then(() => json(response, 200, { ok: true }), () => json(response, 500, { error: 'no' }))
      return
    }
    if (method === 'POST' && path === '/api/v1/ask') {
      readBody(request).then(
        (body) => {
          let question = body
          try {
            const parsed = JSON.parse(body) as { question?: string }
            question = parsed.question ?? body
          } catch {
            // a plain text question is fine too
          }
          return api.ask(question)
        },
        () => json(response, 400, { error: 'no question' }),
      ).then(
        (answer) => json(response, 200, answer),
        () => json(response, 500, { error: 'no' }),
      )
      return
    }
    json(response, 404, { error: 'no such thing' })
  })

  const sockets = new Set<{ socket: Duplex; listener: LiveListener }>()

  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url ?? '/', 'http://localhost')
    if (url.pathname !== '/ws' || !tokenMatches(tokenOf(request), token)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n')
      socket.destroy()
      return
    }
    const key = request.headers['sec-websocket-key']
    if (typeof key !== 'string') {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n')
      socket.destroy()
      return
    }
    socket.write(
      ['HTTP/1.1 101 Switching Protocols', 'upgrade: websocket', 'connection: Upgrade', `sec-websocket-accept: ${acceptKey(key)}`, '', ''].join('\r\n'),
    )
    const listener: LiveListener = (event) => {
      if (socket.writable) socket.write(textFrame(JSON.stringify(event)))
    }
    const entry = { socket, listener }
    sockets.add(entry)
    const off = api.live.subscribe(listener)
    listener({ type: 'state', state: api.live.get() })
    const close = (): void => {
      sockets.delete(entry)
      off()
      socket.destroy()
    }
    socket.on('close', close)
    socket.on('error', close)
    if (head?.length) socket.unshift(head)
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port ?? 0, host, () => resolve())
  })

  return {
    server,
    host,
    get port(): number {
      const address = server.address()
      return typeof address === 'object' && address ? address.port : 0
    },
    close: () =>
      new Promise<void>((resolve) => {
        for (const entry of sockets) entry.socket.destroy()
        sockets.clear()
        server.close(() => resolve())
      }),
  }
}

/** The state the hub sends on the socket, for the tests and for the entries that ask. */
export type { LiveState }
