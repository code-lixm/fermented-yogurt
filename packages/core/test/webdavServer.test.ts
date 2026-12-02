import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createWebDavServer, type WebDavServer } from '../src/endpoint/webdavServer'
import { webDavSink } from '../src/storage/webdav'
import { sitePath } from '../src/storage/types'

/** The server and the client of the app, talking to each other. */
const servers: WebDavServer[] = []

const start = async (root: string, username?: string, password?: string): Promise<WebDavServer> => {
  const server = await createWebDavServer({ root, username, password, basePath: '/dav', host: '127.0.0.1' })
  servers.push(server)
  return server
}

const folder = (): string => mkdtempSync(join(tmpdir(), 'fermented-yogurt-dav-'))

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
})

describe('the WebDAV endpoint', () => {
  it('takes a file from the app and gives it back', async () => {
    const root = folder()
    const server = await start(root)
    const site = webDavSink({ url: `${server.baseUrl}` })

    await site.put(sitePath('meta.json'), { bytes: new TextEncoder().encode('{"format":1}') })
    expect(readFileSync(join(root, 'fermented-yogurt', 'meta.json'), 'utf8')).toBe('{"format":1}')

    const back = await site.get(sitePath('meta.json'))
    expect(new TextDecoder().decode(back)).toBe('{"format":1}')
  })

  it('lists what the app wrote and takes it away again', async () => {
    const root = folder()
    const server = await start(root)
    const site = webDavSink({ url: `${server.baseUrl}` })

    await site.put(sitePath('logs', 'dev1', '000001.json'), { bytes: new TextEncoder().encode('{}') })
    await site.put(sitePath('logs', 'dev2', '000001.json'), { bytes: new TextEncoder().encode('{}') })
    expect(await site.list(sitePath('logs'))).toEqual([
      sitePath('logs', 'dev1', '000001.json'),
      sitePath('logs', 'dev2', '000001.json'),
    ])

    expect(await site.head(sitePath('logs', 'dev1', '000001.json'))).toEqual({ size: 2 })
    expect(await site.head(sitePath('logs', 'dev9', '000001.json'))).toBeNull()

    await site.remove(sitePath('logs', 'dev1', '000001.json'))
    expect(await site.list(sitePath('logs'))).toEqual([sitePath('logs', 'dev2', '000001.json')])
  })

  it('turns away a client without the right password', async () => {
    const root = folder()
    const server = await start(root, 'fermented', 'secret')
    const wrong = webDavSink({ url: `${server.baseUrl}`, username: 'fermented', password: 'wrong' })
    await expect(wrong.list(sitePath('logs'))).rejects.toThrow()

    const right = webDavSink({ url: `${server.baseUrl}`, username: 'fermented', password: 'secret' })
    expect(await right.list(sitePath('logs'))).toEqual([])
  })

  it('does not let a path out of the folder', async () => {
    const root = folder()
    const server = await start(root)
    const res = await fetch(`${server.baseUrl}/dav/../../etc/passwd`, { method: 'PROPFIND' })
    expect(res.status).toBe(400)
  })
})
