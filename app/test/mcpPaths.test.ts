import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { helperCopyPath, installHelper, launchCommand, mcpAddress, PIPE_FILE, publishPipe, startedHidden } from '../src/main/mcp/paths'

const dirs: string[] = []
afterEach(() => { dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })) })
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'fermented-yogurt-mcp-paths-')); dirs.push(d); return d }

describe('where AI apps reach Fermented Yogurt', () => {
  it('is the socket in the profile folder on a Mac, as it always was', () => {
    expect(mcpAddress('darwin', '/Users/sam/Library/Application Support/Fermented Yogurt', 'ab12')).toBe('/Users/sam/Library/Application Support/Fermented Yogurt/mcp.sock')
  })
  it('is the socket in the profile folder on Linux', () => {
    expect(mcpAddress('linux', '/home/sam/.config/Fermented Yogurt', 'ab12')).toBe('/home/sam/.config/Fermented Yogurt/mcp.sock')
  })
  it('is a named pipe on Windows, named afresh each launch so no one else can take the name first', () => {
    expect(mcpAddress('win32', 'C:\\Users\\sam\\AppData\\Roaming\\Fermented Yogurt', 'ab12')).toBe('\\\\.\\pipe\\fermented-yogurt-mcp-ab12')
  })
})

// #156: each AI-app start of a second Fermented Yogurt wrote its own pipe's name, then quit, leaving the helper a pipe that was gone
describe('the pipe name file (Windows)', () => {
  it('is written by the Fermented Yogurt that holds the single-instance lock', () => {
    const d = tmp()
    expect(publishPipe('win32', d, '\\\\.\\pipe\\fermented-yogurt-mcp-first', true)).toBe(true)
    expect(readFileSync(join(d, PIPE_FILE), 'utf8')).toBe('\\\\.\\pipe\\fermented-yogurt-mcp-first')
  })
  it('is never overwritten by a second Fermented Yogurt that is handing off to the running one', () => {
    const d = tmp()
    publishPipe('win32', d, '\\\\.\\pipe\\fermented-yogurt-mcp-first', true)
    expect(publishPipe('win32', d, '\\\\.\\pipe\\fermented-yogurt-mcp-second', false)).toBe(false)
    expect(readFileSync(join(d, PIPE_FILE), 'utf8')).toBe('\\\\.\\pipe\\fermented-yogurt-mcp-first')
  })
  it('is not written on a Mac or Linux (they use the socket)', () => {
    const d = tmp()
    expect(publishPipe('darwin', d, '/x/mcp.sock', true)).toBe(false)
    expect(publishPipe('linux', d, '/x/mcp.sock', true)).toBe(false)
    expect(existsSync(join(d, PIPE_FILE))).toBe(false)
  })
})

describe('what the helper opens when Fermented Yogurt is closed', () => {
  it('is nothing to record on a Mac (it opens Fermented Yogurt by its bundle id)', () => {
    expect(launchCommand('darwin', true, '/Applications/Fermented Yogurt.app/Contents/MacOS/Fermented Yogurt', {})).toBeUndefined()
  })
  it('is the installed Fermented Yogurt.exe on Windows', () => {
    const exe = 'C:\\Users\\sam\\AppData\\Local\\Programs\\Fermented Yogurt\\Fermented Yogurt.exe'
    expect(launchCommand('win32', true, exe, {})).toBe(exe)
  })
  it('is the AppImage on Linux, wherever it was started from this time', () => {
    expect(launchCommand('linux', true, '/tmp/.mount_Yogurt1/fermented-yogurt', { APPIMAGE: '/home/sam/Apps/Fermented Yogurt.AppImage' })).toBe('/home/sam/Apps/Fermented Yogurt.AppImage')
    // not from an AppImage: the mount path would be gone next time
    expect(launchCommand('linux', true, '/opt/Fermented Yogurt/fermented-yogurt', {})).toBeUndefined()
  })
  it('is nothing for a dev or test run (that would start a bare Electron)', () => {
    expect(launchCommand('win32', false, 'C:\\dev\\electron.exe', {})).toBeUndefined()
    expect(launchCommand('linux', false, '/dev/electron', { APPIMAGE: '/x.AppImage' })).toBeUndefined()
  })
  it('starts without a window when the helper asks, a Mac too (an AI app session no longer pops Fermented Yogurt up, #54)', () => {
    expect(startedHidden('win32', ['Fermented Yogurt.exe', '--hidden'])).toBe(true)
    expect(startedHidden('linux', ['fermented-yogurt', '--hidden'])).toBe(true)
    expect(startedHidden('linux', ['fermented-yogurt'])).toBe(false)
    expect(startedHidden('darwin', ['Fermented Yogurt', '--hidden'])).toBe(true)
    expect(startedHidden('darwin', ['Fermented Yogurt'])).toBe(false)
  })
})

describe('the helper AI apps are told to start', () => {
  it('is copied into the profile folder on Linux only (the AppImage moves each launch)', () => {
    expect(helperCopyPath('linux', '/home/sam/.config/Fermented Yogurt')).toBe('/home/sam/.config/Fermented Yogurt/bin/fermented-yogurt-mcp')
    expect(helperCopyPath('darwin', '/x')).toBeUndefined()
    expect(helperCopyPath('win32', 'C:\\x')).toBeUndefined()
  })
  it('copies a new helper over the old one, runnable, and leaves an up to date one alone', () => {
    const dir = tmp()
    const src = join(dir, 'fermented-yogurt-mcp'), dest = join(dir, 'profile', 'bin', 'fermented-yogurt-mcp')
    writeFileSync(src, 'v1')
    expect(installHelper(src, dest)).toBe(true)
    expect(readFileSync(dest, 'utf8')).toBe('v1')
    if (process.platform !== 'win32') expect(statSync(dest).mode & 0o777).toBe(0o755)
    expect(installHelper(src, dest)).toBe(false)
    writeFileSync(src, 'v2')
    expect(installHelper(src, dest)).toBe(true)
    expect(readFileSync(dest, 'utf8')).toBe('v2')
  })
  it('gives up quietly when there is no helper to copy', () => {
    const dir = tmp()
    expect(installHelper(join(dir, 'missing'), join(dir, 'bin', 'fermented-yogurt-mcp'))).toBe(false)
  })
})
