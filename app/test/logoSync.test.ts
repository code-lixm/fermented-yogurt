import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MARK, MARK_FIT } from '../src/shared/logo'

/**
 * The mark is drawn twice: by the app (as an SVG) and by the native recording pill (as a path in Swift). If the
 * two drift apart, the pill shows a different logo than the rest of the app.
 */
const swift = readFileSync(join(__dirname, '../native/fermented-yogurt-overlay/main.swift'), 'utf8')

describe('the mark', () => {
  it('is the same path in the app and in the native pill', () => {
    const mark = /let MARK = "([^"]+)"/.exec(swift)?.[1]
    expect(mark).toBe(MARK)
  })

  it('is placed the same way in the app and in the native pill', () => {
    const numbers = MARK_FIT.match(/-?\d+(\.\d+)?/g) ?? []
    // translate(dx dy) scale(s) → the numbers are the offset and the scale
    expect(numbers.length).toBe(3)
    for (const number of numbers) expect(swift).toContain(number)
  })
})
