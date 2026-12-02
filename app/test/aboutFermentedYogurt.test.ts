import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { AboutFermentedYogurt } from '../src/renderer/src/components/AboutFermentedYogurt'
import { setLanguage } from '../src/shared/i18n'

afterEach(() => { vi.unstubAllGlobals(); setLanguage('en') })

it.each(['darwin', 'win32', 'linux'])('offers the native picker only on Mac (%s)', os => {
  setLanguage('en')
  vi.stubGlobal('window', { fermentedYogurt: { os } })
  const html = renderToStaticMarkup(createElement(AboutFermentedYogurt))
  expect(html.includes('aria-haspopup="menu"')).toBe(os === 'darwin')
  expect(html).toContain('aria-label="Copy link"')
  expect(html).toContain('data-widest="Copied"')
  expect(html).toContain('href="https://github.com/fermented-yogurt/fermented-yogurt"')
  expect(html).toContain('prefers-color-scheme: dark')
})
