/**
 * Fields that write what somebody types in another way (../after-composing.ts), with an input method of Chromium.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the test in the browser is skipped with that reason.
 */
import { afterAll, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Browser } from '@playwright/test'
import { afterComposing } from '../after-composing'

async function launch(): Promise<Browser | string> {
  if (process.platform === 'win32') return "Playwright's Chromium launch never connects under Bun on Windows"
  try {
    const { chromium } = await import('@playwright/test')
    return await chromium.launch()
  } catch (error) {
    return error instanceof Error ? error.message.split('\n')[0]! : String(error)
  }
}
const browser = await launch()
if (typeof browser === 'string') console.warn(`[after-composing.browser.test] skipped: Chromium is not installed (${browser})`)
afterAll(async () => {
  if (typeof browser !== 'string') await browser.close()
})

test('what is typed is changed at once, and what an input method puts together once it is chosen', () => {
  const written: string[] = []
  const { onChange, onCompositionEnd } = afterComposing((value) => written.push(value), (typed) => typed.toUpperCase())
  const typed = (value: string, isComposing: boolean) => onChange({ target: { value }, nativeEvent: { isComposing } } as never)
  typed('api', false)
  typed('api_k', true)
  typed('api_key', true)
  onCompositionEnd({ currentTarget: { value: 'api_key' } } as never)
  expect(written).toEqual(['API', 'api_k', 'api_key', 'API_KEY'])
})

test('no field of ours puts letters or signs in the place of others while somebody writes', async () => {
  const ROOT = resolve(import.meta.dir, '../../../../..')
  const changes = /onChange=\{[^\n]*?\.(?:target|currentTarget)\.value(?:\.trim\(\))?\.(?:toUpperCase|toLowerCase|normalize|replace(?:All)?\((?:'[^']{1,3}'|"[^"]{1,3}"))|onChange=\{[^\n]*?\b(?:clean|normalize|usual|plain|strip|only)[A-Z]\w*\([\w.]*\.(?:target|currentTarget)\.value/g
  const found: string[] = []
  for (const place of ['apps/web/src', 'apps/agent-console/src', 'packages/ui/src', 'packages/app-ui/src'])
    for (const name of new Bun.Glob('**/*.tsx').scanSync(resolve(ROOT, place)))
      if (!name.includes('__tests__') && changes.test(await Bun.file(resolve(ROOT, place, name)).text())) found.push(`${place}/${name}`)
  expect(found).toEqual([])
})

const PAGE = `
import { createElement as h, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { installUsualDigits } from '../../usual-digits'
import { afterComposing } from '../../after-composing'
installUsualDigits()
const digits = (typed) => typed.replace(/[^0-9]/g, '').slice(0, 8)
const capitals = (typed) => typed.toUpperCase()
function Fields() {
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [bare, setBare] = useState('')
  return h('div', null,
    h('input', { id: 'code', inputMode: 'numeric', value: code, ...afterComposing(setCode, digits) }),
    h('input', { id: 'name', value: name, ...afterComposing(setName, capitals) }),
    h('input', { id: 'bare', value: bare, onChange: (event) => setBare(event.target.value.replace(',', '.')) }),
    h('output', null, code + ' ' + name))
}
createRoot(document.getElementById('root')).render(h(Fields))
`

test.skipIf(typeof browser === 'string')('the code of a sign-in and a name in capitals, put together by an input method', async () => {
  const folder = mkdtempSync(join(import.meta.dir, '.after-composing-'))
  const page = await (browser as Browser).newPage()
  try {
    writeFileSync(join(folder, 'page.tsx'), PAGE)
    const built = await Bun.build({ entrypoints: [join(folder, 'page.tsx')], format: 'esm', target: 'browser', define: { 'process.env.NODE_ENV': '"production"' } })
    await page.setContent('<div id="root"></div>')
    await page.addScriptTag({ type: 'module', content: await built.outputs[0]!.text() })
    const system = await page.context().newCDPSession(page)
    const chosen = async (id: string, word: string): Promise<string> => {
      await page.focus(`#${id}`)
      for (let end = 1; end <= word.length; end++) await system.send('Input.imeSetComposition', { text: word.slice(0, end), selectionStart: end, selectionEnd: end })
      await system.send('Input.insertText', { text: word })
      return page.inputValue(`#${id}`)
    }
    expect(await chosen('code', '１２３４')).toBe('1234')
    expect(await chosen('code', '５６ ７８９')).toBe('12345678')
    expect(await chosen('name', 'api_')).toBe('API_')
    expect(await chosen('name', 'key')).toBe('API_KEY')
    await page.keyboard.type('_2')
    expect(await page.locator('output').textContent()).toBe('12345678 API_KEY_2')
    // why this is needed: the word that the page has changed stands there, and then the chosen one comes
    expect(await chosen('bare', '0,002')).not.toBe('0.002')
  } finally {
    await page.close()
    rmSync(folder, { recursive: true, force: true })
  }
}, 60_000)
