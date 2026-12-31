/**
 * LIV-2 in Chromium: an answer that grows, ticks its list, opens and folds does not move what the person reads; only who was at its
 * end is taken along; a screen reader is told each finished line once.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import type { AgentChatMessage, AgentChatStep, AgentChatTodoState } from '@nexgile/platform-client'
import { browserPage } from '../../../../shell/__tests__/fixtures/browser-page'
import { scrollFor } from '../keep-place'
import { answer, ANSWER, at, readDocument, todo } from './progress-fixtures'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/progress-entry.tsx'))

const OLD = '01a2273d-97a2-7000-9e62-0000000000c1'
const paragraphs = (name: string, n: number) => Array.from({ length: n }, (_, i) => `${name} ${i + 1}: a paragraph of some words so that it takes two lines or more in the narrow box of the chat.`).join('\n\n')
const asked = (id: string, text: string) => answer({ id, role: 'person', status: 'done', text })
const old = answer({ id: OLD, status: 'done', finishedAt: at(9), text: paragraphs('Old', 20) })
const before = [asked('01a2273d-97a2-7000-9e62-0000000000c0', 'First question'), old, asked('01a2273d-97a2-7000-9e62-0000000000c2', 'Second question')]

const put = async (page: Page, last: AgentChatMessage, steps: AgentChatStep[] = []) => {
  await page.locator('#box').waitFor()
  await page.evaluate(([messages, by]) => (window as unknown as { show(m: unknown, s: unknown): void }).show(messages, by), [[...before, last], { [ANSWER]: steps }] as const)
}
/** Drawn (the fixture's page is 120 ms late with what React does after it) and measured by the browser. */
const drawn = (page: Page) => page.evaluate(() => new Promise((done) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => done(null))), 150)))
const top = (page: Page, words: string) => page.getByText(words, { exact: false }).first().evaluate((el) => el.getBoundingClientRect().top)
const scroll = (page: Page, to: number | 'end') =>
  page.evaluate((y) => {
    const box = document.getElementById('box')!
    box.scrollTop = y === 'end' ? box.scrollHeight : (y as number)
  }, to)
/** How far the end of the last answer is under the visible part: 0 or less when it shows. */
const endUnder = (page: Page) => page.evaluate(() => Math.round(document.querySelector('[data-chat-messages]')!.getBoundingClientRect().bottom - document.getElementById('box')!.getBoundingClientRect().bottom))

const six = (done: number, more: AgentChatTodoState = 'doing') => todo(Array.from({ length: 6 }, (_, i) => (i < done ? 'done' : i === done ? more : 'open')))

/** A long answer from its first step to its end: a list that ticks and grows, steps, and text; returns what the page shows after each. */
async function wholeAnswer(page: Page, each: () => Promise<void>) {
  const steps: AgentChatStep[] = []
  let text = paragraphs('New', 6)
  for (let i = 0; i <= 12; i++) {
    steps.push(readDocument(i + 1, i % 10))
    if (i % 3 === 0) text += `\n\n${paragraphs(`Later ${i}`, 2)}`
    // the plan changes in the middle: it gets four lines more
    const list = i < 6 ? six(i) : todo([...Array(6).fill('done'), ...(['doing', 'open', 'open', 'open'] as const)])
    await put(page, answer({ text, todo: list, stepCount: steps.length }), steps)
    await drawn(page)
    await each()
  }
  await put(page, answer({ text, status: 'done', finishedAt: at(130), todo: todo(Array(10).fill('done')), stepCount: steps.length }), steps)
  await drawn(page)
  await each()
}

test('the place that is kept, in numbers', () => {
  const box = { scrollTop: 300, scrollHeight: 1000, clientHeight: 400 }
  expect(scrollFor({ follow: null, was: 10, is: 10 }, box)).toBeNull()
  expect(scrollFor({ follow: null, was: 10, is: 60 }, box)).toBe(350)
  expect(scrollFor({ follow: null, was: 10, is: -500 }, box)).toBe(0)
  expect(scrollFor({ follow: null, was: 10, is: 900 }, box)).toBe(600)
  expect(scrollFor({ follow: null, was: 10, is: null }, box)).toBeNull()
  expect(scrollFor({ follow: 450, was: 10, is: 10 }, box)).toBe(450)
  expect(scrollFor({ follow: 200, was: 10, is: 10 }, box)).toBeNull()
  expect(scrollFor({ follow: 200, was: 10, is: -40 }, box)).toBe(250)
  expect(scrollFor({ follow: 2000, was: null, is: null }, box)).toBe(600)
  // who has just answered is taken back to what is written now, and never over the beginning
  expect(scrollFor({ follow: 100, was: 10, is: 10, most: 250 }, box)).toBe(250)
  expect(scrollFor({ follow: -300, was: 10, is: 10, most: -150 }, box)).toBe(0)
  expect(scrollFor({ follow: 450, was: 10, is: 10, most: 800 }, box)).toBe(450)
  expect(scrollFor({ follow: 90, was: null, is: null }, { scrollTop: 0, scrollHeight: 400, clientHeight: 400 })).toBeNull()
})

describe.skipIf(fixture.isMissing)('a chat that changes while somebody reads it', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  test('reading an earlier answer: 0 pixels from the first step to the end', async () => {
    await fixture.open(async (page) => {
      await put(page, answer())
      await drawn(page)
      await scroll(page, 400)
      await drawn(page)
      const was = await top(page, 'Old 9:')
      const seen: number[] = []
      await wholeAnswer(page, async () => void seen.push((await top(page, 'Old 9:')) - was))
      expect(Math.max(...seen.map(Math.abs))).toBe(0)
    })
  }, 60_000)

  test('reading the answer itself under its list: 0 pixels, also when the list grows over it and when it folds at the end', async () => {
    await fixture.open(async (page) => {
      await put(page, answer({ text: paragraphs('New', 6), todo: six(0), stepCount: 1 }), [readDocument(1, 0)])
      // enough under the third paragraph that it can stand at the top without the chat being at its end
      await page.evaluate(() => (document.querySelector('textarea')!.style.height = '260px'))
      await drawn(page)
      await page.evaluate(() => [...document.querySelectorAll('[data-answer-body] > *')].find((el) => el.textContent?.startsWith('New 3:'))!.scrollIntoView())
      await drawn(page)
      const was = await top(page, 'New 3:')
      const seen: number[] = []
      await wholeAnswer(page, async () => void seen.push((await top(page, 'New 3:')) - was))
      expect(Math.max(...seen.map((n) => Math.round(Math.abs(n))))).toBe(0)
    })
  }, 60_000)

  test('who was at the end is taken along with the answer, and stays there', async () => {
    await fixture.open(async (page) => {
      await put(page, answer())
      await drawn(page)
      await scroll(page, 'end')
      await drawn(page)
      const seen: number[] = []
      await wholeAnswer(page, async () => void seen.push(await endUnder(page)))
      expect(Math.max(...seen)).toBeLessThanOrEqual(0)
      expect(await page.getByText('Later 12 2:').isVisible()).toBe(true)
    })
  }, 60_000)

  test('a list that comes under the question: nothing over it moves, the question box makes room', async () => {
    await fixture.open(async (page) => {
      await put(page, answer())
      await page.evaluate(() => (document.querySelector('textarea')!.style.height = '260px'))
      await drawn(page)
      await scroll(page, 'end')
      await drawn(page)
      const was = await top(page, 'Second question')
      const boxWas = await page.locator('textarea').evaluate((el) => el.getBoundingClientRect().top)
      expect(was).toBeGreaterThan(0)
      await put(page, answer({ todo: todo(['doing', 'open', 'open']), stepCount: 1 }), [readDocument(1, 0)])
      await drawn(page)
      expect((await top(page, 'Second question')) - was).toBe(0)
      expect(await page.locator('textarea').evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThan(boxWas)
      expect(await endUnder(page)).toBeLessThanOrEqual(0)
    })
  }, 60_000)

  test('a new chat begins at its top, however much comes into it; its first question is followed', async () => {
    await fixture.open(async (page) => {
      await page.locator('#box').waitFor()
      await drawn(page)
      // the names of the chats and the ready starts come one after the other
      for (let i = 0; i < 3; i++) {
        await page.evaluate(() => {
          const more = Object.assign(document.createElement('div'), { className: 'came-later', textContent: 'A ready start' })
          more.style.height = '300px'
          document.querySelector('[data-chat-messages]')!.before(more)
        })
        await drawn(page)
      }
      expect(await page.evaluate(() => [document.getElementById('box')!.scrollTop, document.getElementById('box')!.scrollHeight > 900])).toEqual([0, true])
      await page.evaluate(() => document.querySelectorAll('.came-later').forEach((el) => el.remove()))
      await put(page, answer({ text: paragraphs('New', 20) }))
      await drawn(page)
      expect(await endUnder(page)).toBeLessThanOrEqual(0)
    })
  }, 60_000)

  test('a chat that is opened: at its end while its agent still writes or waits for an answer to its questions, else at its top', async () => {
    const open = (page: Page, last: AgentChatMessage) => page.evaluate((messages) => (window as unknown as { openChat(m: unknown): void }).openChat(messages), [...before, last])
    const questions: AgentChatMessage['questions'] = [{ id: 'q1', kind: 'choice', text: 'What happens to the basket when a sign-in fails?', options: [{ id: 'a', label: 'It stays' }, { id: 'b', label: 'It is emptied' }], recommended: 'a', other: true }]
    await fixture.open(async (page) => {
      await page.locator('#box').waitFor()
      const isOpened = async (last: AgentChatMessage) => {
        await open(page, last)
        await drawn(page)
        return [await page.evaluate(() => document.getElementById('box')!.scrollTop > 0), (await endUnder(page)) <= 0]
      }
      expect(await isOpened(answer({ status: 'done', finishedAt: at(5), text: 'A short answer' }))).toEqual([false, false])
      expect(await isOpened(answer({ status: 'done', finishedAt: at(5), text: '', questions }))).toEqual([true, true])
      expect(await page.locator('[data-questions-state="open"]').count()).toBe(1)
      expect(await isOpened(answer({ text: 'I am reading' }))).toEqual([true, true])
      await put(page, answer({ text: paragraphs('New', 12) }))
      await drawn(page)
      expect(await endUnder(page)).toBeLessThanOrEqual(0)
    })
  }, 60_000)

  test('EAS-2: of one question that is higher than the visible part the beginning shows, also when it comes while the person is at the end', async () => {
    const option = (id: string) => ({ id, label: `Choice ${id}`, pro: 'What speaks for it, in a few words of its own.', con: 'What speaks against it, in a few words of its own.' })
    const one = answer({ status: 'done', finishedAt: at(5), text: '', questions: [{ id: 'q1', kind: 'choice', text: 'What happens to the basket when a sign-in fails?', topic: 'Sign-in', why: 'The brief leaves it open.', options: ['a', 'b', 'c', 'd'].map(option), recommended: 'a', other: true }] })
    const places = (page: Page) =>
      page.evaluate(() => {
        const [card, box] = ['[data-chat-questions]', '#box'].map((one) => document.querySelector(one)!.getBoundingClientRect())
        return { over: Math.round(card!.top - box!.top), under: Math.round(card!.bottom - box!.bottom) }
      })
    await fixture.open(async (page) => {
      await put(page, answer({ text: 'I am reading' }))
      await drawn(page)
      await scroll(page, 'end')
      await drawn(page)
      await put(page, one)
      await drawn(page)
      expect(await page.locator('[data-one-question]').count()).toBe(1)
      const long = await places(page)
      expect(long.under).toBeGreaterThan(0)
      expect(long.over).toBe(8)
      // who reads its end is not taken back to its beginning
      await scroll(page, 'end')
      await drawn(page)
      await page.locator('[data-one-question] textarea').first().fill('In my own words\n\nand\n\nmore')
      await drawn(page)
      expect((await places(page)).over).toBeLessThan(0)
    })
    // opened later: at its beginning too
    await fixture.open(async (page) => {
      await page.locator('#box').waitFor()
      await page.evaluate((messages) => (window as unknown as { openChat(m: unknown): void }).openChat(messages), [...before, one])
      await drawn(page)
      expect((await places(page)).over).toBe(8)
    })
  }, 60_000)

  test('WLK-1: the button that sends a choice comes into view with the choice, by a press and by a key, and what is typed moves nothing', async () => {
    const option = (id: string) => ({ id, label: `Choice ${id}`, pro: 'What speaks for it, in a few words of its own.', con: 'What speaks against it, in a few words of its own.' })
    const one = answer({ status: 'done', finishedAt: at(5), text: '', questions: [{ id: 'q1', kind: 'choice', text: 'What happens to the basket when a sign-in fails?', topic: 'Sign-in', why: 'The brief leaves it open.', options: ['a', 'b', 'c', 'd'].map(option), other: true }] as never })
    /** How far the button stands under the lower edge: 0 or less when all of it shows. */
    const under = (page: Page) => page.evaluate(() => Math.round(document.querySelector('[data-course-take]')!.getBoundingClientRect().bottom - document.getElementById('box')!.getBoundingClientRect().bottom))
    const scrolled = (page: Page) => page.evaluate(() => document.getElementById('box')!.scrollTop)
    for (const by of ['press', 'key'] as const)
      await fixture.open(async (page) => {
        await put(page, one)
        await drawn(page)
        expect(await under(page)).toBeGreaterThan(0)
        if (by === 'press') await page.locator('[data-course-choice="1"]').click()
        else {
          await page.locator('[data-course-choice="1"] input').focus()
          await page.keyboard.press('2')
        }
        await drawn(page)
        expect(await under(page)).toBeLessThanOrEqual(0)
        expect(await page.locator('[data-course-take]').isEnabled()).toBe(true)
        // the same choice again, and words of the person's own: the page stays where they are
        await scroll(page, 0)
        await drawn(page)
        await page.locator('[data-one-question] textarea').first().evaluate((el) => (el as HTMLTextAreaElement).focus({ preventScroll: true }))
        await page.keyboard.type('In')
        const typed = await scrolled(page)
        await page.keyboard.type(' my own words')
        await drawn(page)
        expect(await scrolled(page)).toBe(typed)
      })
  }, 60_000)

  test('a question that is sent from the middle of the chat: its answer is followed from there on', async () => {
    await fixture.open(async (page) => {
      await put(page, answer({ status: 'done', finishedAt: at(5), text: 'A short answer' }))
      await drawn(page)
      // the end of the chat shows, and the person is not at the end of the panel
      await page.evaluate(() => (document.querySelector('[data-chat-messages]') as HTMLElement).scrollIntoView({ block: 'end' }))
      await drawn(page)
      await page.evaluate(() => (document.getElementById('box')!.scrollTop += 110))
      await drawn(page)
      const asking = asked('01a2273d-97a2-7000-9e62-0000000000d1', 'Third question')
      const next = '01a2273d-97a2-7000-9e62-0000000000d2'
      const show = (last: AgentChatMessage) => page.evaluate((messages) => (window as unknown as { show(m: unknown, s: unknown): void }).show(messages, {}), [...before, answer({ status: 'done', finishedAt: at(5), text: 'A short answer' }), asking, last])
      await show(answer({ id: next }))
      await drawn(page)
      const seen: number[] = []
      for (let i = 1; i <= 8; i++) {
        await show(answer({ id: next, text: paragraphs('Next', i) }))
        await drawn(page)
        seen.push(await endUnder(page))
      }
      expect(Math.max(...seen)).toBeLessThanOrEqual(0)
      // scrolled back to its beginning, it is left there
      await page.evaluate(() => [...document.querySelectorAll('[data-chat-message="person"]')].at(-1)!.scrollIntoView())
      await drawn(page)
      const was = await top(page, 'Next 1:')
      await show(answer({ id: next, text: paragraphs('Next', 14) }))
      await drawn(page)
      expect((await top(page, 'Next 1:')) - was).toBe(0)
    })
  }, 60_000)

  test('while the person writes the next question, the question box stays where it is', async () => {
    await fixture.open(async (page) => {
      await put(page, answer())
      await drawn(page)
      const box = page.locator('textarea')
      await scroll(page, 'end')
      await drawn(page)
      await box.focus()
      // the fixture's box keeps no words of its own: they are put in as a browser does
      await page.evaluate(() => {
        const el = document.querySelector('textarea')!
        Object.defineProperty(el, 'value', { configurable: true, get: () => 'And the next one', set: () => undefined })
        el.dispatchEvent(new Event('input', { bubbles: true }))
      })
      const was = (await box.boundingBox())!.y
      const seen: number[] = []
      await wholeAnswer(page, async () => void seen.push(Math.round((await box.boundingBox())!.y - was)))
      expect(Math.max(...seen.map(Math.abs))).toBe(0)
      // read back above it: what is read there stays instead
      await scroll(page, 400)
      await drawn(page)
      const read = await top(page, 'Old 9:')
      await put(page, answer({ text: paragraphs('New', 30), todo: six(3), stepCount: 1 }), [readDocument(1, 0)])
      await drawn(page)
      expect((await top(page, 'Old 9:')) - read).toBe(0)
    })
  }, 60_000)

  describe('in the drawer, whose question box keeps its place at the lower end (#1854)', () => {
    /** The drawer of a page: its own rules, around the same chat. */
    const inDrawer = async (page: Page, height = 720) => {
      await page.setViewportSize({ width: 1280, height })
      await page.locator('#box').waitFor()
      await page.addStyleTag({ path: join(import.meta.dir, '../agent-drawer.css') })
      await page.evaluate(() => {
        const box = document.getElementById('box')!
        box.dataset.agentDrawerBody = ''
        box.parentElement!.dataset.agentDrawer = ''
      })
      await drawn(page)
    }
    const placeOf = (page: Page) => page.evaluate(() => {
      const [dock, box] = ['[data-chat-dock]', '#box'].map((one) => document.querySelector(one)!.getBoundingClientRect())
      return { dock: Math.round(dock!.top), end: Math.round(box!.bottom - dock!.bottom), last: Math.round(document.querySelector('[data-chat-messages]')!.getBoundingClientRect().bottom - dock!.top), field: Math.round(document.querySelector('textarea')!.getBoundingClientRect().top) }
    })

    test('it stands there from the first step to the end, wherever the person reads; who is at the end sees the end over it', async () => {
      await fixture.open(async (page) => {
        await inDrawer(page)
        await put(page, answer())
        await drawn(page)
        await scroll(page, 'end')
        await drawn(page)
        const seen: Array<Awaited<ReturnType<typeof placeOf>>> = []
        await wholeAnswer(page, async () => void seen.push(await placeOf(page)))
        expect(new Set(seen.map((one) => one.end))).toEqual(new Set([0]))
        // the end of the answer is over the box, and not behind it
        expect(Math.max(...seen.map((one) => one.last))).toBeLessThanOrEqual(0)
        expect(new Set(seen.slice(0, -1).map((one) => one.field)).size).toBe(1)
        // Cancel is with it, and goes with the answer
        expect(await page.locator('[data-chat-dock] [data-chat-cancel]').count()).toBe(0)
        await put(page, answer({ text: 'New' }))
        await drawn(page)
        expect(await page.locator('[data-chat-dock] [data-chat-cancel]').isVisible()).toBe(true)
        await scroll(page, 0)
        await drawn(page)
        expect((await placeOf(page)).end).toBe(0)
      })
    }, 60_000)

    test('a question sent there is followed: the first one, however much a new chat offers above it, and a later one while the person looks at the start', async () => {
      await fixture.open(async (page) => {
        await inDrawer(page)
        await page.evaluate(() => {
          const offers = document.createElement('div')
          offers.style.height = '900px'
          document.querySelector('[data-chat-messages]')!.before(offers)
        })
        await drawn(page)
        const show = (...messages: AgentChatMessage[]) => page.evaluate((all) => (window as unknown as { show(m: unknown, s: unknown): void }).show(all, {}), messages)
        const [first, second] = [asked('01a2273d-97a2-7000-9e62-0000000000e1', 'What is the basket?'), asked('01a2273d-97a2-7000-9e62-0000000000e2', 'And on the phone?')]
        await show(first, answer())
        await drawn(page)
        expect((await placeOf(page)).last).toBeLessThanOrEqual(0)
        const done = answer({ id: OLD, status: 'done', finishedAt: at(9), text: paragraphs('Old', 12) })
        await show(first, done)
        // back at the start of the chat, and the next question from there; one that comes from elsewhere moves nothing
        await page.locator('textarea').blur()
        await scroll(page, 0)
        await drawn(page)
        await show(first, done, second)
        await drawn(page)
        expect((await placeOf(page)).last).toBeGreaterThan(0)
        await show(first, done)
        await page.locator('textarea').focus()
        await scroll(page, 0)
        await drawn(page)
        await show(first, done, second, answer({ text: 'I look at it' }))
        await drawn(page)
        expect((await placeOf(page)).last).toBeLessThanOrEqual(0)
      })
    }, 60_000)

    // the walk of #2221: after an answer the chat stood still, or showed the list of what was decided, while the agent wrote below or above it
    test('EAS-2: who answers a question sees what the agent writes next, with a choice and in their own words; a long list of what was decided does not push it away', async () => {
      const option = (id: string) => ({ id, label: `Choice ${id}`, pro: 'What speaks for it, in a few words of its own.', con: 'What speaks against it, in a few words of its own.' })
      const card = (n: number, text: string) =>
        answer({ id: `01a2273d-97a2-7000-9e62-0000000001${n}0`, status: 'done', finishedAt: at(5), text, questions: [{ id: `q${n}`, kind: 'choice', text: `Question ${n}: what happens to the basket when a sign-in fails?`, topic: 'Sign-in', why: 'The brief leaves it open.', options: ['a', 'b', 'c', 'd'].map(option), recommended: 'a', other: true }] as never })
      const given = (n: number, own: string | null) =>
        answer({ id: `01a2273d-97a2-7000-9e62-0000000001${n}1`, role: 'person', status: 'done', text: 'My answer', answers: { messageId: `01a2273d-97a2-7000-9e62-0000000001${n}0`, skipped: false, answers: [{ questionId: `q${n}`, optionId: own === null ? 'b' : null, text: own }] } as never })
      const decided = Array.from({ length: 6 }, (_, i) => [card(i + 1, ''), given(i + 1, null)]).flat()
      const show = (page: Page, messages: AgentChatMessage[]) => page.evaluate((all) => (window as unknown as { show(m: unknown, s: unknown): void }).show(all, {}), messages)
      for (const own of [null, 'It stays for a day, and then it goes'])
        await fixture.open(async (page) => {
          await inDrawer(page)
          await show(page, [...decided, card(7, paragraphs('Before', 2))])
          await drawn(page)
          if (own === null) await page.locator('[data-chat-questions][data-questions-state="open"] [data-course-choice="1"]').click()
          else {
            await page.locator('[data-chat-questions][data-questions-state="open"] textarea').first().click()
            await page.keyboard.type(own)
          }
          await drawn(page)
          await page.locator('[data-course-take]').click()
          await drawn(page)
          const next = '01a2273d-97a2-7000-9e62-000000000180'
          const seen: Array<{ over: number; under: number }> = []
          for (let i = 0; i <= 12; i++) {
            await show(page, [...decided, card(7, paragraphs('Before', 2)), given(7, own), answer({ id: next, text: i === 0 ? '' : paragraphs('Next', i) })])
            await drawn(page)
            if (i > 0)
              seen.push(await page.evaluate(() => {
                const written = [...document.querySelectorAll('[data-answer-body] > *')].at(-1)!.getBoundingClientRect()
                return { over: Math.round(written.top - document.getElementById('box')!.getBoundingClientRect().top), under: Math.round(written.bottom - document.querySelector('[data-chat-dock]')!.getBoundingClientRect().top) }
              }))
          }
          // what is written last shows all the time
          expect({ own, seen, shows: seen.every((one) => one.over >= 0 && one.under <= 0) }).toMatchObject({ own, shows: true })
        })
    }, 60_000)

    test('while the person writes there, the text above is what is kept, and the box does not move either', async () => {
      await fixture.open(async (page) => {
        await inDrawer(page)
        await put(page, answer())
        await drawn(page)
        await scroll(page, 400)
        await drawn(page)
        await page.evaluate(() => {
          const el = document.querySelector('textarea')!
          Object.defineProperty(el, 'value', { configurable: true, get: () => 'And the next one', set: () => undefined })
          el.focus({ preventScroll: true })
          el.dispatchEvent(new Event('input', { bubbles: true }))
        })
        await drawn(page)
        const [read, { field }] = [await top(page, 'Old 9:'), await placeOf(page)]
        const seen: number[] = []
        await wholeAnswer(page, async () => void seen.push((await top(page, 'Old 9:')) - read, (await placeOf(page)).field - field))
        // the line of Cancel goes at the end, over the box: the box itself stays
        expect(Math.max(...seen.map(Math.abs))).toBe(0)
      })
    }, 60_000)

    test('a short chat: the box stands at the lower end from the first question on; what gets the focus is not behind it', async () => {
      await fixture.open(async (page) => {
        await inDrawer(page)
        await page.evaluate((messages) => (window as unknown as { show(m: unknown, s: unknown): void }).show(messages, {}), [asked('01a2273d-97a2-7000-9e62-0000000000c0', 'First question')])
        await drawn(page)
        expect((await placeOf(page)).end).toBe(0)
        const steps = Array.from({ length: 9 }, (_, i) => readDocument(i + 1, i))
        await put(page, answer({ status: 'done', finishedAt: at(130), text: paragraphs('New', 30), todo: six(6), stepCount: 9 }), steps)
        await drawn(page)
        await scroll(page, 0)
        await drawn(page)
        for (const fold of await page.locator('[data-answer-fold]').all()) {
          await fold.focus()
          await drawn(page)
          expect(await fold.evaluate((el) => el.getBoundingClientRect().bottom - document.querySelector('[data-chat-dock]')!.getBoundingClientRect().top)).toBeLessThanOrEqual(0)
        }
      })
    }, 60_000)

    test('the box grows, and a list of chats stands above: what gets the focus there is not behind it either', async () => {
      await fixture.open(async (page) => {
        await inDrawer(page)
        await put(page, answer({ status: 'done', finishedAt: at(5), text: paragraphs('New', 30) }))
        // beside a document; a list as long as the panel, so that some of its buttons begin behind the box
        await page.evaluate(() => {
          document.getElementById('box')!.parentElement!.classList.add('agent-drawer-seated')
          const list = document.createElement('nav')
          for (let i = 1; i <= 20; i++) list.append(Object.assign(document.createElement('button'), { textContent: `Chat ${i}`, style: 'display: block; height: 24px' }))
          document.querySelector('[data-agent-chat]')!.prepend(list)
        })
        for (const height of [90, 200]) {
          await page.evaluate((px) => (document.querySelector('textarea')!.style.height = `${px}px`), height)
          await drawn(page)
          for (const chat of await page.locator('nav button').filter({ hasText: /^Chat/ }).all()) {
            await scroll(page, 0)
            await chat.focus()
            expect(await chat.evaluate((el) => el.getBoundingClientRect().bottom - document.querySelector('[data-chat-dock]')!.getBoundingClientRect().top), `${height}`).toBeLessThanOrEqual(0)
          }
          // the question itself takes the focus without moving what is read
          await scroll(page, 200)
          await page.locator('textarea').focus()
          expect(await page.evaluate(() => document.getElementById('box')!.scrollTop)).toBe(200)
        }
      })
    }, 60_000)

    test('WLK-1: the field for an own answer to a question stays whole over the box, from Tab on and with each new line', async () => {
      const option = (id: string) => ({ id, label: `Choice ${id}`, pro: 'What speaks for it, in a few words of its own.', con: 'What speaks against it, in a few words of its own.' })
      const one = answer({ status: 'done', finishedAt: at(5), text: '', questions: [{ id: 'q1', kind: 'choice', text: 'What happens to the basket when a sign-in fails?', topic: 'Sign-in', why: 'The brief leaves it open.', options: ['a', 'b', 'c'].map(option), recommended: 'a', other: true }] as never })
      await fixture.open(async (page) => {
        await inDrawer(page, 640)
        await put(page, one)
        await drawn(page)
        // as its class does it, which this page has no styles for
        await page.addStyleTag({ content: '[data-one-question] textarea { field-sizing: content; box-sizing: border-box; min-height: 36px }' })
        const field = page.locator('[data-one-question] textarea').first()
        const height = () => field.evaluate((el) => (el as HTMLElement).offsetHeight)
        const over = () => field.evaluate((el) => Math.round(el.getBoundingClientRect().bottom - document.querySelector('[data-chat-dock]')!.getBoundingClientRect().top))
        expect(await over()).toBeGreaterThan(0)
        await page.locator('[data-course-choice="1"] input').focus()
        await page.keyboard.press('Tab')
        expect(await field.evaluate((el) => el === document.activeElement)).toBe(true)
        await drawn(page)
        expect(await over()).toBeLessThanOrEqual(0)
        const before = await height()
        await page.keyboard.type('It stays.')
        for (let line = 0; line < 4; line++) {
          await page.keyboard.press('Shift+Enter')
          await drawn(page)
          expect(await over(), `line ${line + 2}`).toBeLessThanOrEqual(0)
        }
        expect(await height()).toBeGreaterThan(before + 30)
      })
    }, 60_000)

    test('in a low window it follows the text, as it would leave no room for it', async () => {
      await fixture.open(async (page) => {
        await inDrawer(page, 500)
        await put(page, answer({ text: paragraphs('New', 10) }))
        await drawn(page)
        await scroll(page, 0)
        await drawn(page)
        expect((await placeOf(page)).end).toBeLessThan(0)
        await scroll(page, 'end')
        await drawn(page)
        expect((await placeOf(page)).end).toBeGreaterThanOrEqual(0)
        // and covers nothing
        expect(await page.evaluate(() => document.getElementById('box')!.style.getPropertyValue('--chat-dock-space'))).toBe('0px')
      })
    }, 60_000)
  })

  test('a fold that is opened stays under the pointer and keeps the keyboard; it is open after a reload too', async () => {
    await fixture.open(async (page) => {
      const steps = Array.from({ length: 9 }, (_, i) => readDocument(i + 1, i))
      const whole = answer({ status: 'done', finishedAt: at(130), text: paragraphs('New', 9), todo: six(6), stepCount: 9 })
      await put(page, whole, steps)
      const fold = page.locator('[data-answer-fold="answer"]').last()
      await fold.scrollIntoViewIfNeeded()
      await drawn(page)
      const was = (await fold.boundingBox())!.y
      await fold.click()
      await page.waitForTimeout(200)
      expect(await page.locator('[data-answer-step]').count()).toBe(9)
      expect(Math.round((await fold.boundingBox())!.y - was)).toBe(0)
      expect(await fold.evaluate((el) => el === document.activeElement)).toBe(true)
      await page.reload()
      await put(page, whole, steps)
      expect(await page.locator('[data-answer-step]').count()).toBe(9)
      await page.locator('[data-answer-fold="answer"]').last().press('Enter')
      expect(await page.locator('[data-answer-step]').count()).toBe(0)
    })
  }, 60_000)

  test('a screen reader is told of a list of six: the six lines and the end, nothing of the steps', async () => {
    await fixture.open(async (page) => {
      await put(page, answer())
      await drawn(page)
      await page.evaluate(() => {
        const said: string[] = []
        Object.assign(window, { said })
        for (const el of document.querySelectorAll('[aria-live="polite"]')) new MutationObserver(() => el.textContent && said.push(el.textContent)).observe(el, { childList: true, characterData: true, subtree: true })
      })
      for (let i = 0; i <= 6; i++) {
        const steps = Array.from({ length: i + 1 }, (_, n) => readDocument(n + 1, n))
        await put(page, answer({ todo: six(i), stepCount: i + 1 }), steps)
        // the same list again, with another step: nothing is said twice
        await put(page, answer({ todo: six(i), stepCount: i + 2 }), [...steps, readDocument(i + 2, 9)])
        await drawn(page)
      }
      await put(page, answer({ status: 'done', finishedAt: at(60), text: 'All done', todo: six(6), stepCount: 8 }))
      await drawn(page)
      const said = await page.evaluate(() => (window as unknown as { said: string[] }).said)
      expect(said).toEqual(['Done: Line 1.', 'Done: Line 2.', 'Done: Line 3.', 'Done: Line 4.', 'Done: Line 5.', 'Done: Line 6.', 'The agent answered.'])
    })
  }, 60_000)

  test('two lines done at once are both said; what was done when the chat was opened is not', async () => {
    await fixture.open(async (page) => {
      await put(page, answer({ todo: six(2) }))
      await drawn(page)
      const live = page.locator('[data-chat-todo-live]')
      expect((await live.textContent())?.trim()).toBe('')
      await put(page, answer({ todo: six(4) }))
      await drawn(page)
      expect((await live.textContent())?.trim()).toBe('Done: Line 3. Done: Line 4.')
    })
  }, 60_000)
})
