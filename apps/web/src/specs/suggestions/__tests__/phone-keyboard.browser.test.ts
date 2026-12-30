/**
 * The keyboard of a phone with Android in a document. It owns the word at the cursor, also one that has long stood there: Backspace, a
 * letter more and a word of its proposals each write that word anew, and no beginning is announced. Enter comes as a new paragraph that the
 * browser is about to make. What stands in the document after it is what a computer's keyboard leaves there.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { devices, type Page } from '@playwright/test'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/input-method-entry.ts'))
const { defaultBrowserType: _, ...phone } = devices['Pixel 7']!

/** Writes the word between two places of a paragraph anew, once for each text, as Chrome does for the keyboard of Android. */
async function ownWord([paragraph, from, to, ...texts]: readonly [number, number, number, ...string[]]): Promise<void> {
  const root = document.querySelector('[contenteditable]')!
  const place = (offset: number, isOwnStart = false): [Text, number] => {
    const walker = document.createTreeWalker(root.querySelectorAll('p')[paragraph]!, NodeFilter.SHOW_TEXT)
    let left = offset
    for (;;) {
      const text = walker.nextNode() as Text
      if (left < text.data.length || (left === text.data.length && !isOwnStart)) return [text, left]
      left -= text.data.length
    }
  }
  const selection = getSelection()!
  let [start, end] = [from, to]
  for (const [index, text] of texts.entries()) {
    // from the second text on it is what was written here: not a letter of the text before it
    selection.setBaseAndExtent(...place(start, index > 0 && start < end), ...place(end))
    root.dispatchEvent(new CompositionEvent('compositionupdate', { bubbles: true, data: text }))
    // Chrome writes only what differs from what it finds selected now
    const old = selection.toString()
    const shorter = Math.min(old.length, text.length)
    let head = 0
    while (head < shorter && old[head] === text[head]) head++
    let tail = 0
    while (tail < shorter - head && old.at(-1 - tail) === text.at(-1 - tail)) tail++
    if (head || tail) selection.setBaseAndExtent(...place(start + head, index > 0 && head < old.length), ...place(start + old.length - tail))
    const part = text.slice(head, text.length - tail)
    if (part) document.execCommand('insertText', false, part)
    else if (!selection.isCollapsed) document.execCommand('delete')
    // the word is where it was written: a struck word may stand in front of it now
    const before = document.createRange()
    before.setStart(root.querySelectorAll('p')[paragraph]!, 0)
    before.setEnd(selection.focusNode!, selection.focusOffset)
    end = before.toString().length + tail
    start = end - text.length
    if (tail) selection.collapse(...place(end))
    await new Promise((done) => setTimeout(done, 40))
  }
  root.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: texts.at(-1)! }))
}

describe.skipIf(fixture.isMissing)('the keyboard of a phone with Android', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  /** A key, `edit`, `comment` or `colleague` (`input-method-entry.ts`), or a word written anew. */
  type Step = string | Parameters<typeof ownWord>[0]
  type Case = readonly [what: string, from: number, to: number, steps: readonly Step[], shown: string]

  /** What the paragraph with the caret shows after the steps, or what `read` finds in the page. */
  const after = async ([, from, to, steps]: Case, read?: (page: Page) => Promise<string>): Promise<string> => {
    let shown = ''
    await fixture.open(async (page) => {
      const pause = (ms: number) => page.evaluate((n) => new Promise((done) => setTimeout(done, n)), ms)
      const run = (work: string) => page.evaluate(`window.page.${work}`)
      await page.waitForFunction(() => 'page' in window)
      await run(`select(${from}, ${to})`)
      for (const step of steps) {
        if (typeof step !== 'string') await page.evaluate(ownWord, step)
        else if (step === 'edit' || step === 'comment' || step === 'colleague') await run(`${step}()`)
        else await page.keyboard.press(step)
        await pause(40)
      }
      await pause(60)
      shown = read ? await read(page) : ((await run('shown()')) as string)
    }, phone)
    return shown
  }

  // [struck] and +new+, in 'It ends after 15 minutes of rest.', '**Never** for long.' and '[Rules](…) hold.'
  const BACK_2 = ['Backspace', 'Backspace']
  const SOON = ['s', 'o', 'o', 'n']
  const suggesting: readonly Case[] = [
    ['a word gets a letter more', 24, 24, [[0, 17, 24, 'minutest', 'minutests']], 'It ends after 15 +minutests+[minutes] of rest.'],
    ['Backspace takes letters of a word', 24, 24, [[0, 17, 24, 'minute', 'minut']], 'It ends after 15 +minut+[minutes] of rest.'],
    ['Backspace takes the whole word', 24, 24, [[0, 17, 24, 'minute', '']], 'It ends after 15 [minutes] of rest.'],
    ['a proposal of the keyboard takes the place of a word', 20, 20, [[0, 17, 24, 'seconds']], 'It ends after 15 +seconds+[minutes] of rest.'],
    ['the first word is changed', 2, 2, [[0, 0, 2, 'I', 'In']], '+In+[It] ends after 15 minutes of rest.'],
    ['the last word is changed', 32, 32, [[0, 28, 32, 'res', 'resu']], 'It ends after 15 minutes of +resu+[rest].'],
    ['a bold word is changed', 38, 38, [[1, 0, 5, 'Neve', 'Nevermore']], '+Nevermore+[Never] for long.'],
    ['a word of a link is changed', 57, 57, [[2, 0, 5, 'Rule', 'Rulers']], '+Rulers+[Rules] hold.'],
    ['a word is given back as it was', 24, 24, [[0, 17, 24, 'minutes']], 'It ends after 15 minutes of rest.'],
    ['a word with a struck end is given back as it was', 24, 24, [...BACK_2, [0, 17, 24, 'minutes']], 'It ends after 15 minut[es] of rest.'],
    ['a word with a struck end is shortened', 24, 24, [...BACK_2, [0, 17, 24, 'minu', 'min']], 'It ends after 15 +min+[minutes] of rest.'],
    ['a new word is taken back and written anew', 14, 14, [...SOON, [0, 14, 18, 'soo', 'so', 'som', 'some']], 'It ends after +some+15 minutes of rest.'],
    ['Enter is a line break', 24, 24, ['Enter'], 'It ends after 15 minutes+\n+ of rest.'],
    ['Enter over marked text', 14, 24, ['Enter'], 'It ends after [15 minutes]+\n+ of rest.'],
    ['Enter behind a changed word', 24, 24, [[0, 17, 24, 'minute', 'minut'], 'Enter'], 'It ends after 15 +minut\n+[minutes] of rest.'],
  ]
  /** The same, and a colleague's caret moves in the first line from the last step on: the line is drawn anew under the word. */
  const besideColleague = ([what, from, to, steps, shown]: Case): Case => [what, from, to, [...steps.slice(0, -1), 'colleague', ...steps.slice(-1)], shown]
  const BESIDE = "while a colleague's caret moves in the line"
  test.each(suggesting.map((one) => [one[0], one] as const))('in Suggesting %s', async (_, one) => {
    expect(await after(one)).toBe(one[4])
    expect(await after(besideColleague(one)), BESIDE).toBe(one[4])
  }, 30_000)

  /** The draft of somebody who may only comment stands behind what it strikes; a keyboard cannot take the word of a draft back, which is no text. */
  const asDraft = (shown: string) => shown.replace(/(\+[^+]*\+)(\[[^\]]*\])/, '$2$1')
  test.each(suggesting.filter(([what]) => !what.startsWith('a new word is taken back')).map((one) => [one[0], one] as const))('for who may only comment, in Suggesting %s', async (_, [what, from, to, steps, shown]) => {
    expect(await after([what, from, to, ['comment', ...steps], shown])).toBe(asDraft(shown))
    expect(await after(besideColleague([what, from, to, ['comment', ...steps], shown])), BESIDE).toBe(asDraft(shown))
  }, 30_000)

  const editing: readonly Case[] = [
    ['a word is changed', 24, 24, ['edit', [0, 17, 24, 'minutest', 'minute', 'minut']], 'It ends after 15 minut of rest.'],
    ['a proposed word is changed: what is left of it stays a proposal', 14, 14, [...SOON, 'edit', [0, 14, 18, 'soo', 'some']], 'It ends after +so+me15 minutes of rest.'],
    ['a proposed word grows: it stays a proposal', 14, 14, [...SOON, 'edit', [0, 14, 18, 'sooner']], 'It ends after +soon+er15 minutes of rest.'],
    ['a word with a struck end is given back as it was', 24, 24, [...BACK_2, 'edit', [0, 17, 24, 'minutes']], 'It ends after 15 minut[es] of rest.'],
    ['the word before a struck end is changed', 24, 24, [...BACK_2, 'edit', [0, 17, 22, 'minuta', 'minutab']], 'It ends after 15 minutab[es] of rest.'],
    ['Enter makes a paragraph', 24, 24, ['edit', 'Enter'], ' of rest.'],
  ]
  test.each(editing.map((one) => [one[0], one] as const))('in Editing %s', async (_, one) => {
    expect(await after(one)).toBe(one[4])
    expect(await after(besideColleague(one)), BESIDE).toBe(one[4])
  }, 30_000)

  test('in Editing the word of a link stays in the link', async () => {
    const link = (page: Page) => page.evaluate(() => `${document.querySelector('a')!.textContent}|${document.querySelector('p:has(a)')!.textContent}`)
    expect(await after(['', 57, 57, ['edit', [2, 0, 5, 'Rule', 'Rulers']], ''], link)).toBe('Rule|Rulers hold.')
    expect(await after(['', 57, 57, ['edit', [2, 0, 5, 'Rulesx', 'Rulesxy']], ''], link)).toBe('Rules|Rulesxy hold.')
  }, 30_000)

  test('Enter asks what a computer asks: the text before it and behind it stay two paragraphs, and none is lost', async () => {
    const paragraphs = (page: Page) => page.evaluate(() => [...document.querySelectorAll('p')].map((one) => one.textContent).join('|'))
    expect(await after(['', 24, 24, ['edit', 'Enter', 'x', 'Enter'], ''], paragraphs)).toBe('It ends after 15 minutes|x| of rest.|Never for long.|Rules hold.')
  }, 30_000)

  test('for who may only comment a word that rests for a while is a draft, and the next letters go on behind it', async () => {
    const rest = (page: Page) => page.evaluate(async () => {
      const root = document.querySelector('[contenteditable]')!
      const write = async (word: string, text: string) => {
        root.dispatchEvent(new CompositionEvent('compositionupdate', { bubbles: true, data: word }))
        document.execCommand('insertText', false, text)
        await new Promise((done) => setTimeout(done, 40))
      }
      const shown = () => (window as unknown as { page: { shown(): string } }).page.shown()
      await write('s', 's')
      await write('so', 'o')
      // ProseMirror waits five seconds
      await new Promise((done) => setTimeout(done, 5_600))
      const rested = shown()
      await write('on', 'on')
      root.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'on' }))
      await new Promise((done) => setTimeout(done, 40))
      return `${rested} | ${shown()}`
    })
    for (const others of [[], ['colleague']]) expect(await after(['', 14, 14, ['comment', ...others], ''], rest)).toBe('It ends after +so+15 minutes of rest. | It ends after +soon+15 minutes of rest.')
  }, 60_000)

  test('for who may only comment, Backspace that finds nothing to delete takes a letter of the draft', async () => {
    // the caret stands behind the draft, which is no text of the document
    const back = (page: Page) => page.evaluate(async () => {
      const root = document.querySelector('[contenteditable]')!
      for (let i = 0; i < 2; i++) {
        root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Unidentified', keyCode: 229, bubbles: true }))
        root.dispatchEvent(new InputEvent('beforeinput', { inputType: 'deleteContentBackward', bubbles: true }))
        await new Promise((done) => setTimeout(done, 120))
      }
      return `${(window as unknown as { page: { shown(): string } }).page.shown()} ${document.querySelector('[data-suggest-draft]')!.getAttribute('data-suggest-draft')}`
    })
    expect(await after(['', 14, 14, ['comment', ...SOON], ''], back)).toBe('It ends after +so+15 minutes of rest. editing')
  }, 30_000)
})
