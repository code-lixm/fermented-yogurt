import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MARK, MARK_FIT } from '../src/shared/logo'

/**
 * The mark is drawn more than once: by the app (as an SVG), by the native recording pill (as a path in Swift) and
 * by the Watch complication (as a path in Swift). If the copies drift apart, the pill and the watch face show a
 * different logo than the rest of the app.
 */
const swift = readFileSync(join(__dirname, '../native/fermented-yogurt-overlay/main.swift'), 'utf8')
const watch = readFileSync(join(__dirname, '../../ios/FermentedYogurtWatch/Shared/FermentedYogurtMark.swift'), 'utf8')

describe('the mark', () => {
  it('is the same path in the app and in the native pill', () => {
    const mark = /let MARK = "([^"]+)"/.exec(swift)?.[1]
    expect(mark).toBe(MARK)
  })

  it('is the same path in the app and on the watch face', () => {
    const mark = /static let path = "([^"]+)"/.exec(watch)?.[1]
    expect(mark).toBe(MARK)
  })

  it('is placed the same way in the app and in the native pill', () => {
    const numbers = MARK_FIT.match(/-?\d+(\.\d+)?/g) ?? []
    // translate(dx dy) scale(s) → the numbers are the offset and the scale
    expect(numbers.length).toBe(3)
    for (const number of numbers) expect(swift).toContain(number)
  })

  it('is placed the same way in the app and on the watch face', () => {
    const numbers = MARK_FIT.match(/-?\d+(\.\d+)?/g) ?? []
    expect(numbers.length).toBe(3)
    for (const number of numbers) expect(watch).toContain(number)
  })
})
