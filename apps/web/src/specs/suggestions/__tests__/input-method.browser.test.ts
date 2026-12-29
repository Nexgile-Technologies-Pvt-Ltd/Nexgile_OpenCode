/**
 * A word of an input method (Japanese, Chinese, Korean) in a document, in Chromium: it stands in the text while it is put together,
 * and the page draws the text anew around it. Wherever it is written, it comes out once and whole, the suggestions around it stay as
 * they are, and in Editing it stands where typed letters stand.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/input-method-entry.ts'))

describe.skipIf(fixture.isMissing)('a word of an input method', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  type Case = readonly [where: string, from: number, to: number, keys: readonly string[], shown: string]

  /** What the paragraph shows after `write` wrote at the place of the case. */
  const written = async ([, from, to, keys]: Case, isEditing: boolean, write: (page: Page) => Promise<void>): Promise<string> => {
    let shown = ''
    await fixture.open(async (page) => {
      const faults: string[] = []
      page.on('pageerror', (error) => faults.push(error.stack!))
      await page.waitForFunction(() => 'page' in window)
      const run = (work: string) => page.evaluate(`window.page.${work}`)
      await run(`select(${from}, ${to})`)
      for (const key of keys) {
        if (key === 'edit' || key === 'comment' || key === 'colleague') await run(`${key}()`)
        else await page.keyboard.press(key)
        // the browser tells the editor of a moved caret a moment later
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done, 20))))
      }
      if (isEditing && !keys.includes('edit')) await run('edit()')
      await write(page)
      await page.evaluate(() => new Promise((done) => setTimeout(done, 60)))
      shown = [(await run('shown()')) as string, ...faults].join('\n')
    })
    return shown
  }
  /** Two words, one after the other, each letter by letter. */
  const words = async (page: Page): Promise<void> => {
    const system = await page.context().newCDPSession(page)
    for (const [steps, word] of [[['3', '30', '30ふ', '30ふん'], '30分'], [['で'], 'です']] as const) {
      for (const text of steps) {
        await system.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done, 20))))
      }
      await system.send('Input.insertText', { text: word })
      await page.evaluate(() => new Promise((done) => setTimeout(done, 40)))
    }
  }

  // [struck] and +new+, in 'It ends after 15 minutes of rest.', '**Never** for long.' and '[Rules](…) hold.'
  const BACK_2 = ['Backspace', 'Backspace']
  const suggesting: readonly Case[] = [
    ['over marked text', 14, 24, [], 'It ends after +30分です+[15 minutes] of rest.'],
    ['over the first word', 0, 2, [], '+30分です+[It] ends after 15 minutes of rest.'],
    ['over a whole line', 0, 33, [], '+30分です+[It ends after 15 minutes of rest.]'],
    ['over bold text', 35, 38, [], '+30分です+[Nev]er for long.'],
    ['before struck text at the start of a line', 2, 2, BACK_2, '+30分です+[It] ends after 15 minutes of rest.'],
    ['in the middle of struck text', 24, 24, [...BACK_2, 'ArrowRight'], 'It ends after 15 minut[e]+30分です+[s] of rest.'],
    ['behind struck text', 24, 24, [...BACK_2, 'ArrowRight', 'ArrowRight'], 'It ends after 15 minut[es]+30分です+ of rest.'],
    ['before a link', 52, 52, [], '+30分です+Rules hold.'],
  ]
  /** The page draws the line of a word anew when a colleague's caret moves in it. The browser ends the word when its text is moved in the page. */
  const BESIDE = "while a colleague's caret moves in the line"
  test.each(suggesting.map((one) => [one[0], one] as const))('in Suggesting %s is one suggestion', async (_, one) => {
    expect(await written(one, false, words)).toBe(one[4])
    expect(await written([one[0], one[1], one[2], [...one[3], 'colleague'], one[4]], false, words), BESIDE).toBe(one[4])
  }, 30_000)

  const editing: readonly Case[] = [
    ['before struck text at the start of a line', 2, 2, BACK_2, '30分です[It] ends after 15 minutes of rest.'],
    ['in the middle of struck text', 24, 24, [...BACK_2, 'ArrowRight'], 'It ends after 15 minut[e]30分です[s] of rest.'],
    ['over a piece of struck text', 24, 24, [...BACK_2, 'Backspace', 'ArrowRight', 'edit', 'Shift+ArrowRight'], 'It ends after 15 minu[t]30分です[s] of rest.'],
    ['over struck text and more', 0, 2, ['Backspace', 'edit', ...Array<string>(4).fill('Shift+ArrowRight')], '30分ですnds after 15 minutes of rest.'],
    ['before proposed text at the start of a line', 0, 0, ['x', 'ArrowLeft'], '30分です+x+It ends after 15 minutes of rest.'],
    ['in the middle of proposed text', 0, 0, ['x', 'y', 'ArrowLeft'], '+x30分ですy+It ends after 15 minutes of rest.'],
    ['over a piece of proposed text', 0, 0, ['x', 'y', 'z', 'ArrowLeft', 'edit', 'Shift+ArrowLeft'], '+x30分ですz+It ends after 15 minutes of rest.'],
    ['over plain text', 14, 24, [], 'It ends after 30分です of rest.'],
    ['over bold text and more', 35, 43, [], '30分ですr long.'],
    ['over plain text and more that is bold', 33, 38, [], 'It ends after 15 minutes of rest.30分ですer for long.'],
    ['over a piece of a link', 53, 55, [], 'R30分ですes hold.'],
    ['over a link and more', 52, 60, [], '30分ですld.'],
    ['over the end of a line and the start of the next', 24, 43, [], 'It ends after 15 minutes30分ですr long.'],
  ]
  test.each(editing.map((one) => [one[0], one] as const))('in Editing %s stands where letters stand', async (_, one) => {
    expect(await written(one, true, words)).toBe(one[4])
    expect(await written([one[0], one[1], one[2], [...one[3], ...(one[3].includes('edit') ? [] : ['edit']), 'colleague'], one[4]], true, words), BESIDE).toBe(one[4])
    expect(await written(one, true, (page) => page.keyboard.type('abc'))).toBe(one[4].replace('30分です', 'abc'))
  }, 30_000)

  // what somebody who may only comment writes is a draft beside the text: the word is not in the document while it is put together
  const commenting = [
    ['in a line', 14, 14, [], 'It ends after 30ふん15 minutes of rest.', 'It ends after +30分です+15 minutes of rest.'],
    ['at the end of a line', 33, 33, [], 'It ends after 15 minutes of rest.30ふん', 'It ends after 15 minutes of rest.+30分です+'],
    ['behind struck text', 24, 24, BACK_2, 'It ends after 15 minutes30ふん of rest.', 'It ends after 15 minut[es]+30分です+ of rest.'],
    ['over marked text', 17, 24, [], 'It ends after 15 30ふんminutes of rest.', 'It ends after 15 [minutes]+30分です+ of rest.'],
  ] as const
  test.each(commenting)('for who may only comment %s is seen letter by letter, and becomes one draft', async (what, from, to, keys, seen, shown) => {
    let inPage: string | null = ''
    const one: Case = [what, from, to, ['comment', ...keys], shown]
    await written(one, false, async (page) => {
      const system = await page.context().newCDPSession(page)
      for (const text of ['3', '30', '30ふ', '30ふん']) {
        await system.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
        await page.evaluate(() => new Promise((done) => setTimeout(done, 40)))
      }
      inPage = await page.evaluate(() => document.querySelector('p')!.textContent)
    })
    expect(inPage!.replace('\u2060', '')).toBe(seen)
    expect(await written(one, false, words)).toBe(shown)
  }, 30_000)

  // the line was drawn anew under the word, with a selection for text that the word had taken the place of
  const beside: readonly Case[] = [
    ['in a line', 14, 14, [], 'It ends after +30分です+15 minutes of rest.'],
    ['over marked text', 14, 24, [], 'It ends after [15 minutes]+30分です+ of rest.'],
    ['over a whole line', 0, 33, [], '[It ends after 15 minutes of rest.]+30分です+'],
    ['over its own struck text and more', 24, 24, [...BACK_2, ...Array<string>(4).fill('Shift+ArrowLeft')], 'It ends after 15 min[utes]+30分です+ of rest.'],
  ]
  test.each(beside.map((one) => [one[0], one] as const))('for who may only comment %s is one draft while a caret of a colleague moves in the line', async (_, one) => {
    expect(await written([one[0], one[1], one[2], ['comment', ...one[3], 'colleague'], ''], false, words)).toBe(one[4])
    expect(await written([one[0], one[1], one[2], ['comment', ...one[3], 'colleague'], ''], false, (page) => page.keyboard.type('30分です'))).toBe(one[4])
  }, 30_000)

  const colleagueWrites: readonly (readonly [where: string, at: number | 'above', text: string, one: string, over: string])[] = [
    ['before it', 0, 'So: ', 'So: It ends after +30分+15 minutes of rest.', 'So: It ends after [15 minutes]+30分+ of rest.'],
    ['behind it', 33, ' Yes.', 'It ends after +30分+15 minutes of rest. Yes.', 'It ends after [15 minutes]+30分+ of rest. Yes.'],
    ['above it', 'above', 'New.', 'It ends after +30分+15 minutes of rest.', 'It ends after [15 minutes]+30分+ of rest.'],
  ]
  test.each(colleagueWrites)('for who may only comment a word stays in the page and comes out where it was begun while a colleague writes %s', async (_, at, text, one, over) => {
    for (const [to, shown] of [[14, one], [24, over]] as const) {
      const seen: string[] = []
      const write = async (page: Page) => {
        const system = await page.context().newCDPSession(page)
        for (const word of ['3', '30', '30ふ']) {
          await system.send('Input.imeSetComposition', { text: word, selectionStart: word.length, selectionEnd: word.length })
          if (word === '30') await page.evaluate(`window.page.colleagueWrites(${JSON.stringify(at)}, ${JSON.stringify(text)})`)
          await page.evaluate(() => new Promise((done) => setTimeout(done, 40)))
          seen.push(String(await page.evaluate((word) => [...document.querySelectorAll('p')].some((line) => line.textContent!.includes(`after ${word}15 minutes`)), word)))
        }
        await system.send('Input.insertText', { text: '30分' })
      }
      expect(await written(['', 14, to, ['comment'], ''], false, write)).toBe(shown)
      expect(seen).toEqual(['true', 'true', 'true'])
    }
  }, 30_000)

  test('for who may only comment a word over marked text that is given up leaves the text struck, as in Suggesting', async () => {
    const giveUp = async (page: Page) => {
      const system = await page.context().newCDPSession(page)
      for (const text of ['日', '日本', '']) await system.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
    }
    for (const mode of [[], ['comment'], ['comment', 'colleague']]) expect(await written(['', 14, 24, mode, ''], false, giveUp)).toBe('It ends after [15 minutes] of rest.')
  }, 30_000)

  test('for who may only comment a word that a press elsewhere ends is kept', async () => {
    let isDrawnAnew = false
    const leave = async (page: Page) => {
      const system = await page.context().newCDPSession(page)
      for (const text of ['日', '日本']) await system.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
      if (isDrawnAnew) await page.evaluate('window.page.colleague()')
      await page.evaluate(() => new Promise((done) => setTimeout(done, 60)))
      await page.evaluate(() => (document.activeElement as HTMLElement).blur())
      await page.evaluate(() => new Promise((done) => setTimeout(done, 60)))
    }
    for (isDrawnAnew of [false, true]) {
      expect(await written(['', 14, 14, ['comment'], ''], false, leave)).toBe('It ends after +日本+15 minutes of rest.')
      expect(await written(['', 14, 24, ['comment'], ''], false, leave)).toBe('It ends after [15 minutes]+日本+ of rest.')
      expect(await written(['', 33, 33, ['comment'], ''], false, leave)).toBe('It ends after 15 minutes of rest.+日本+')
    }
  }, 30_000)
})
