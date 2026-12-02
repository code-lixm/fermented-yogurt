import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AI_APP_ARG, startArgs, startReason } from '../src/main/startReason'

const env = {}

describe('why Fermented Yogurt started (#147)', () => {
  it('is an AI app when its fermented-yogurt-mcp says so', () => {
    expect(startReason({ argv: ['Fermented Yogurt.exe', '--hidden', AI_APP_ARG], env })).toBe('ai-app')
    expect(startReason({ argv: ['Fermented Yogurt'], env: { FERMENTED_YOGURT_STARTED_BY: 'ai-app' } })).toBe('ai-app')
  })
  it('is an AI app when an older fermented-yogurt-mcp started it with only --hidden (Linux can see the parent)', () => {
    expect(startReason({ argv: ['fermented-yogurt', '--hidden'], env, parent: 'fermented-yogurt-mcp' })).toBe('ai-app')
    expect(startReason({ argv: ['Fermented Yogurt.exe', '--hidden'], env, parent: 'fermented-yogurt-mcp.exe' })).toBe('ai-app')
  })
  it('is login for the login item (--hidden on Windows and Linux, the Mac says so itself)', () => {
    expect(startReason({ argv: ['Fermented Yogurt.exe', '--hidden'], env })).toBe('login')
    expect(startReason({ argv: ['Fermented Yogurt'], env, openedAtLogin: true })).toBe('login')
    expect(startReason({ argv: ['fermented-yogurt', '--hidden'], env, parent: 'systemd' })).toBe('login')
  })
  it('is an update when the installer opens it again', () => {
    expect(startReason({ argv: ['Fermented Yogurt.exe', '--updated'], env })).toBe('update')
  })
  it('is the person otherwise (a shortcut, the Start menu, a notification clicked after quitting)', () => {
    expect(startReason({ argv: ['Fermented Yogurt.exe'], env })).toBe('user')
    expect(startReason({ argv: ['Fermented Yogurt.exe', '--allow-file-access-from-files'], env })).toBe('user')
  })
  it('logs the switches it was given, never a path', () => {
    expect(startArgs(['C:\\Users\\sam\\AppData\\Local\\Programs\\fermented-yogurt\\Fermented Yogurt.exe', '--hidden', AI_APP_ARG, 'C:\\Users\\sam\\file.txt', '--x=/home/sam/a'])).toBe(`--hidden ${AI_APP_ARG} --x`)
    expect(startArgs(['Fermented Yogurt'])).toBe('none')
  })
  it('is what both fermented-yogurt-mcp helpers pass when they start Fermented Yogurt', () => {
    for (const f of ['native/fermented-yogurt-mcp-relay/src/main.rs', 'native/fermented-yogurt-mcp/main.swift']) expect(readFileSync(join(__dirname, '..', f), 'utf8')).toContain(`"${AI_APP_ARG}"`)
  })
})
