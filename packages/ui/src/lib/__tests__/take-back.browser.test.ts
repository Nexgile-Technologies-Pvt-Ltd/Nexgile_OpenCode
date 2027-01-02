/**
 * Ctrl+Z in a field in which the page has written too (../take-back.ts), in a page with React.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason. `NEXGILE_BROWSER=firefox` takes Firefox.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'

async function launch(): Promise<Browser | string> {
  if (process.platform === 'win32') return "Playwright's Chromium launch never connects under Bun on Windows"
  try {
    const { chromium, firefox } = await import('@playwright/test')
    return await (process.env.NEXGILE_BROWSER === 'firefox' ? firefox : chromium).launch()
  } catch (error) {
    return error instanceof Error ? error.message.split('\n')[0]! : String(error)
  }
}
const browser = await launch()
if (typeof browser === 'string') console.warn(`[take-back.browser.test] skipped: no browser (${browser})`)

const PAGE = `
import { createElement as h, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterComposing } from '../../after-composing'
import { installTakeBack } from '../../take-back'
window.stop = installTakeBack(window, (field, before, after) => (window.told ??= []).push([field.id, before, after]))
const digits = (typed) => typed.replace(/[^0-9]/g, '').slice(0, 8)
const ENTRIES = { a: 'Lamps', b: 'Chairs' }
function Fields() {
  const [text, setText] = useState('')
  const [title, setTitle] = useState('')
  const [code, setCode] = useState('')
  const [plain, setPlain] = useState('')
  const [entry, setEntry] = useState('a')
  const [names, setNames] = useState(ENTRIES)
  const [kept, setKept] = useState('')
  const [draft, setDraft] = useState('')
  const [steps, setSteps] = useState([])
  const [secret, setSecret] = useState('')
  const open = (next) => { history.pushState(null, '', '?entry=' + next); setEntry(next) }
  const [limit, setLimit] = useState('200')
  const [rules, setRules] = useState('Written last week.')
  const write = async () => { for (const end of [3, 7, 12]) { setText('An answer that comes'.slice(0, end)); await new Promise((then) => setTimeout(then, 5)) } setText('An answer that comes') }
  return h('div', null,
    h('textarea', { id: 'text', value: text, onChange: (event) => setText(event.target.value) }),
    h('input', { id: 'title', value: title, onChange: (event) => setTitle(event.target.value) }),
    h('button', { id: 'example', onClick: () => { setText('Answer in two sentences.'); setTitle('Short answers') } }, 'Take the example'),
    h('button', { id: 'writes', onClick: write }, 'Write it for me'),
    h('button', { id: 'send', onClick: () => setText('') }, 'Send'),
    h('button', { id: 'nothing' }, 'Nothing'),
    h('input', { id: 'limit', value: limit, onChange: (event) => setLimit(event.target.value) }),
    h('textarea', { id: 'rules', value: rules, onChange: (event) => setRules(event.target.value) }),
    h('button', { id: 'better', onClick: () => { setRules('A better wording.'); setLimit('80') } }, 'Take the better wording'),
    h('button', { id: 'newer', onClick: () => setTimeout(() => setRules('From a colleague.'), 1_200) }, 'Look for newer ones'),
    h('input', { id: 'code', value: code, ...afterComposing(setCode, digits) }),
    h('input', { id: 'plain', value: plain, onChange: (event) => setPlain(event.target.value) }),
    h('button', { id: 'b', onClick: () => open('b') }, 'Chairs'),
    h('input', { id: 'name', value: names[entry], onChange: (event) => setNames({ ...names, [entry]: event.target.value }) }),
    h('input', { id: 'kept', value: draft, onChange: (event) => setDraft(event.target.value), onBlur: () => setKept(draft) }),
    h('button', { id: 'suggest', onClick: () => { setDraft('suggested'); setKept('suggested') } }, 'Suggest'),
    h('div', { id: 'canvas', tabIndex: 0, style: { height: 40 }, onKeyDown: (event) => { if (event.ctrlKey && event.key === 'z') { event.preventDefault(); setSteps((all) => all.slice(0, -1)) } else if (event.key.length === 1) setSteps((all) => [...all, event.key]) } }, steps.join('')),
    h('textarea', { id: 'secret', autoComplete: 'new-password', value: secret, onChange: (event) => setSecret(event.target.value) }),
    h('button', { id: 'keep', onClick: () => setSecret('') }, 'Keep the secret'),
    h('output', null, JSON.stringify({ text, title, code, names, kept, limit, rules })))
}
createRoot(document.getElementById('root')).render(h(Fields))
`

describe.skipIf(typeof browser === 'string')('Ctrl+Z after the page has written', () => {
  const folder = mkdtempSync(join(import.meta.dir, '.take-back-'))
  let code = ''
  beforeAll(async () => {
    writeFileSync(join(folder, 'page.tsx'), PAGE)
    code = await (await Bun.build({ entrypoints: [join(folder, 'page.tsx')], format: 'esm', target: 'browser', define: { 'process.env.NODE_ENV': '"production"' } })).outputs[0]!.text()
  })
  afterAll(async () => {
    rmSync(folder, { recursive: true, force: true })
    if (typeof browser !== 'string') await browser.close()
  })
  const on = (what: (page: Page, says: () => Promise<Record<string, unknown>>) => Promise<void>) => async () => {
    const page = await (browser as Browser).newPage()
    try {
      await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }))
      await page.goto('http://fields.test/a')
      await page.addScriptTag({ type: 'module', content: code })
      await what(page, async () => JSON.parse((await page.locator('output').textContent())!))
    } finally {
      await page.close()
    }
  }

  test('the words of the person come back after a press that wrote over them, then each word of theirs goes, and all of it comes again', on(async (page, says) => {
    await page.locator('#text').pressSequentially('Be kind. Ask back.')
    await page.click('#example')
    expect(await says()).toMatchObject({ text: 'Answer in two sentences.', title: 'Short answers' })
    await page.click('#text')
    await page.keyboard.press('Control+z')
    expect(await says()).toMatchObject({ text: 'Be kind. Ask back.', title: 'Short answers' })
    await page.keyboard.press('Control+z')
    expect((await says()).text).toBe('Be kind. Ask ')
    for (let i = 0; i < 5; i++) await page.keyboard.press('Control+z')
    expect((await says()).text).toBe('')
    for (let i = 0; i < 4; i++) await page.keyboard.press('Control+Shift+z')
    expect((await says()).text).toBe('Be kind. Ask back.')
    await page.keyboard.press('Control+y')
    expect((await says()).text).toBe('Answer in two sentences.')
    await page.keyboard.press('Control+y')
    expect(await page.inputValue('#text')).toBe('Answer in two sentences.')
  }), 30_000)

  test('right after the press, with the keyboard still on the button, all that it wrote goes back; after another press nothing does', on(async (page, says) => {
    await page.locator('#text').pressSequentially('mine')
    await page.locator('#title').pressSequentially('My title')
    await page.click('#example')
    await page.keyboard.press('Control+z')
    expect(await says()).toMatchObject({ text: 'mine', title: 'My title' })
    expect(await page.evaluate(() => document.activeElement!.id)).toBe('text')
    await page.click('#example')
    await page.click('#nothing')
    await page.keyboard.press('Control+z')
    expect(await says()).toMatchObject({ text: 'Answer in two sentences.', title: 'Short answers' })
  }), 30_000)

  test('a text that the page writes bit by bit is one step', on(async (page, says) => {
    await page.locator('#text').pressSequentially('mine')
    await page.click('#writes')
    await page.waitForFunction(() => document.querySelector('textarea')!.value === 'An answer that comes')
    await page.keyboard.press('Control+z')
    expect((await says()).text).toBe('mine')
  }), 30_000)

  test('a text that was there already comes back after a press that replaced it, and an amount that the page counts itself does not', on(async (page, says) => {
    await page.click('#better')
    await page.keyboard.press('Control+z')
    expect(await says()).toMatchObject({ rules: 'Written last week.', limit: '80' })
    // what comes later and from elsewhere is nobody's to take back here
    await page.click('#newer')
    await page.waitForFunction(() => (document.querySelector('#rules') as HTMLTextAreaElement).value === 'From a colleague.')
    await page.keyboard.press('Control+z')
    await page.click('#rules')
    await page.keyboard.press('Control+Shift+z')
    expect((await says()).rules).toBe('From a colleague.')
  }), 30_000)

  test('a field that makes tidy what is typed goes back step by step', on(async (page, says) => {
    await page.locator('#code').pressSequentially('12 34-x')
    expect((await says()).code).toBe('1234')
    await page.keyboard.press('Backspace')
    const seen: unknown[] = []
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('Control+z')
      seen.push((await says()).code)
    }
    expect(seen).toEqual(['1234', '', '', ''])
    await page.keyboard.type('5')
    expect((await says()).code).toBe('5')
  }), 30_000)

  test('a field in which only the person writes is the browser’s as ever', on(async (page) => {
    const taken = await page.evaluate(() => { addEventListener('keydown', (event) => ((window as never as { keys: boolean[] }).keys ??= []).push(event.defaultPrevented)); return true })
    expect(taken).toBe(true)
    await page.locator('#plain').pressSequentially('abc')
    // The browser's own key, which is Command on a Mac
    await page.keyboard.press('ControlOrMeta+z')
    expect(await page.inputValue('#plain')).toBe('')
    expect(await page.evaluate(() => (window as never as { keys: boolean[] }).keys.some(Boolean))).toBe(false)
  }), 30_000)

  test('the same field for another entry never gets what stood in the first one', on(async (page, says) => {
    await page.focus('#name')
    await page.keyboard.press('End')
    await page.keyboard.type(' and bulbs')
    await page.click('#b')
    await page.keyboard.press('Control+z')
    await page.click('#name')
    await page.keyboard.press('Control+z')
    expect((await says()).names).toEqual({ a: 'Lamps and bulbs', b: 'Chairs' })
  }), 30_000)

  test('what is taken over when the field is left is taken over after Ctrl+Z too', on(async (page, says) => {
    await page.locator('#kept').fill('my own')
    await page.click('#suggest')
    expect((await says()).kept).toBe('suggested')
    await page.keyboard.press('Control+z')
    await page.click('#nothing')
    expect((await says()).kept).toBe('my own')
  }), 30_000)

  test('a canvas keeps its own, and what was sent comes back where it is no secret', on(async (page, says) => {
    await page.locator('#text').pressSequentially('hello')
    await page.click('#canvas')
    await page.keyboard.type('abc')
    await page.keyboard.press('Control+z')
    expect(await page.locator('#canvas').textContent()).toBe('ab')
    expect((await says()).text).toBe('hello')
    await page.click('#send')
    await page.keyboard.press('Control+z')
    expect((await says()).text).toBe('hello')
    await page.locator('#secret').pressSequentially('made-up secret')
    await page.click('#keep')
    await page.keyboard.press('Control+z')
    await page.click('#secret')
    await page.keyboard.press('Control+z')
    expect(await page.inputValue('#secret')).toBe('')
  }), 30_000)
})
