import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const src = join(here, '..', 'src')

const files = (dir: string): string[] => {
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) out.push(...files(path))
    else if (path.endsWith('.ts')) out.push(path)
  }
  return out
}

describe('the core', () => {
  it('never imports electron', () => {
    for (const file of files(src)) {
      const text = readFileSync(file, 'utf8')
      expect(text, `${file} must not import electron`).not.toMatch(/from ['"]electron['"]/)
      expect(text, `${file} must not import electron`).not.toMatch(/require\(['"]electron['"]\)/)
    }
  })

  it('never reaches for a window', () => {
    for (const file of files(src)) {
      const text = readFileSync(file, 'utf8')
      expect(text, `${file} must not use a browser window`).not.toMatch(/\bBrowserWindow\b/)
      expect(text, `${file} must not use a browser window`).not.toMatch(/\bwebContents\b/)
    }
  })
})
