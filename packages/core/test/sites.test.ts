import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  MemorySecretStore,
  MemorySiteConfigStore,
  SiteRegistry,
  openSink,
  testSite,
  validateSite,
} from '../src/storage/sites'
import { sitePath } from '../src/storage/types'

const dirs: string[] = []

const tmpDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'fermented-yogurt-sites-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

const registry = async (): Promise<SiteRegistry> => {
  const store = new MemorySiteConfigStore()
  return new SiteRegistry(store, new MemorySecretStore())
}

describe('the sites', () => {
  it('says what a site needs before it can be used', () => {
    expect(validateSite({ kind: 'local', target: '' })).toBeTruthy()
    expect(validateSite({ kind: 's3', target: 'http://localhost:9000' })).toBe('the bucket needs a name')
    expect(validateSite({ kind: 'webdav', target: 'localhost' })).toBeTruthy()
    expect(validateSite({ kind: 'webdav', target: 'https://cloud.example.com/dav' })).toBeUndefined()
  })

  it('opens a folder as a site', async () => {
    const root = tmpDir()
    const site = { id: 's1', kind: 'local' as const, label: 'Folder', target: root, createdAt: 1 }
    const sink = openSink(site)
    await sink.put(sitePath('meta.json'), { bytes: new TextEncoder().encode('{}') })
    expect(await sink.get(sitePath('meta.json'))).toEqual(new TextEncoder().encode('{}'))
  })

  it('checks that a site answers', async () => {
    const root = tmpDir()
    const site = { id: 's1', kind: 'local' as const, label: 'Folder', target: root, createdAt: 1 }
    const answer = await testSite(site)
    expect(answer.ok).toBe(true)
  })

  it('keeps the secret out of the settings', async () => {
    const sites = new SiteRegistry(new MemorySiteConfigStore(), new MemorySecretStore())
    const site = await sites.add(
      { kind: 'webdav', label: 'Nextcloud', target: 'https://cloud.example.com/dav', username: 'ada' },
      { password: 'hunter2' },
    )
    const state = await sites.state()
    expect(JSON.stringify(state)).not.toContain('hunter2')
    expect(state.sites[0].id).toBe(site.id)
  })

  it('makes the first site the one in use', async () => {
    const sites = await registry()
    const first = await sites.add({ kind: 'local', label: 'One', target: tmpDir() })
    const second = await sites.add({ kind: 'local', label: 'Two', target: tmpDir() })
    expect((await sites.active())?.id).toBe(first.id)
    await sites.activate(second.id)
    expect((await sites.active())?.id).toBe(second.id)
  })

  it('opens the site in use', async () => {
    const sites = await registry()
    const root = tmpDir()
    await sites.add({ kind: 'local', label: 'Folder', target: root })
    const active = await sites.activeSink()
    expect(active?.site.kind).toBe('local')
    await active?.sink.put(sitePath('hello.txt'), { bytes: new TextEncoder().encode('hi') })
    expect(await active?.sink.head(sitePath('hello.txt'))).toEqual({ size: 2 })
  })

  it('forgets a site that is removed', async () => {
    const sites = await registry()
    const site = await sites.add({ kind: 'local', label: 'Folder', target: tmpDir() })
    await sites.remove(site.id)
    expect(await sites.list()).toHaveLength(0)
    expect(await sites.active()).toBeUndefined()
  })
})
