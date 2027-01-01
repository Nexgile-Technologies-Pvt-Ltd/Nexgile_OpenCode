/**
 * Enter and Backspace on a phone with Android do what they do on a computer (`phone-keys.ts`), in every kind of text of a document: the
 * same keys at the same place, once in Chrome as it is on a phone and once as it is on a computer. And Backspace and Delete at the edge
 * of a text never choose the block beside it unseen, and never join a drawing or a card to it (`block-edges.ts`).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { devices, type BrowserContextOptions } from '@playwright/test'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'
import type { PhoneKeysPage } from './fixtures/phone-keys-entry'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/phone-keys-entry.ts'))
const { defaultBrowserType: _, ...phone } = devices['Pixel 7']!

/** Backspace as the keyboard of Android sends it: a key without a name, and Chrome that is about to delete. */
function phoneBackspace(): void {
  const root = document.querySelector('[contenteditable]')!
  root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Unidentified', keyCode: 229, bubbles: true, cancelable: true }))
  if (root.dispatchEvent(new InputEvent('beforeinput', { inputType: 'deleteContentBackward', bubbles: true, cancelable: true }))) document.execCommand('delete')
}

describe.skipIf(fixture.isMissing)('Enter and Backspace on a phone with Android', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  type Case = readonly [where: string, kind: SpecDocumentKind, markdown: string, behind: string, keys: readonly string[], written: string]

  const read = async ([, kind, markdown, behind, keys]: Case, isSuggesting: boolean, options: BrowserContextOptions): Promise<string> => {
    let shown = ''
    await fixture.open(async (page) => {
      await page.waitForFunction(() => 'page' in window)
      await page.evaluate((work) => (window as unknown as { page: PhoneKeysPage }).page.open(work), { kind, markdown, behind, isSuggesting })
      for (const key of keys) {
        if (key === 'Backspace' && options === phone) await page.evaluate(phoneBackspace)
        else if (key.startsWith('paste ')) await page.evaluate((text) => (window as unknown as { page: PhoneKeysPage }).page.paste(text), key.slice('paste '.length))
        else await page.keyboard.press(key)
        await page.evaluate(() => new Promise((done) => setTimeout(done, 40)))
      }
      shown = await page.evaluate((isText) => (window as unknown as { page: PhoneKeysPage }).page[isText ? 'text' : 'markdown'](), isSuggesting)
    }, options)
    return shown
  }

  const TABLE = '| A | B |\n| --- | --- |\n| one | two |\n'
  const TASK = '# Implementation Plan\n\n- [ ] 1. Build the page\n  - One detail\n'
  const CONTRACT = 'openapi: 3.1.0\ninfo:\n  title: Pay\npaths: {}\n'
  const cases: readonly Case[] = [
    ['a paragraph', 'design', 'One two.\n', 'One', ['Enter', 'x'], 'One\n\nx two.\n'],
    ['the end of a heading', 'design', '## One\n\nText.\n', 'One', ['Enter', 'x'], '## One\n\nx\n\nText.\n'],
    ['a list', 'design', '- One two\n- Three\n', 'One', ['Enter', 'x'], '- One\n- x two\n- Three\n'],
    ['the end of a list, twice', 'design', '- One\n- Two\n', 'Two', ['Enter', 'Enter', 'x'], '- One\n- Two\n\nx\n'],
    ['a list in a list, twice', 'design', '- One\n  - Two\n', 'Two', ['Enter', 'Enter', 'x'], '- One\n  - Two\n- x\n'],
    ['a quote', 'design', '> One two\n', 'two', ['Enter', 'x'], '> One two\n>\n> x\n'],
    ['code', 'design', '```ts\na()\nb()\n```\n', 'a()', ['Enter', 'x'], '```ts\na()\nx\nb()\n```\n'],
    ['the cell of a table', 'design', TABLE, 'one', ['Enter', 'x'], `${TABLE}| x |  |\n`],
    ['a line break in a paragraph', 'design', 'One two.\n', 'One', ['Shift+Enter', 'x'], 'One\\\nx two.\n'],
    ['a line break in a list', 'design', '- One two\n- Three\n', 'One', ['Shift+Enter', 'x'], '- One\\\n  x two\n- Three\n'],
    ['a task: its details stay with it, and the new one has a number', 'tasks', TASK, 'Build', ['Enter', 'x'], '# Implementation Plan\n\n- [ ] 1. Build\n  - One detail\n- [ ] 2. x the page\n'],
    ['the detail of a task', 'tasks', TASK, 'detail', ['Enter', 'x'], `${TASK}  - x\n`],
    ['an API contract: the next line stands under this one', 'contract', CONTRACT, 'title: Pay', ['Enter', 'x'], 'openapi: 3.1.0\ninfo:\n  title: Pay\n  x\npaths: {}\n'],
  ]
  test.each(cases.map((one) => [one[0], one] as const))('in Editing, Enter: %s', async (_, one) => {
    expect(await read(one, false, phone)).toBe(one[5])
    expect(await read(one, false, {})).toBe(one[5])
  }, 30_000)

  const suggesting: readonly Case[] = [
    ['a paragraph', 'design', 'One two.\n', 'One', ['Enter', 'x'], 'One\nx two.'],
    ['a heading takes no line break', 'design', '## One two\n\nText.\n', 'One', ['Enter', 'x'], 'Onex two|Text.'],
    ['a list', 'design', '- One two\n- Three\n', 'One', ['Enter', 'x'], 'One\nx two|Three'],
    ['the cell of a table', 'design', TABLE, 'one', ['Enter', 'x'], 'A|B|onex|two'],
    ['a task', 'tasks', TASK, 'Build', ['Enter', 'x'], 'Implementation Plan|Buildx the page|One detail'],
    ['an API contract: the next line stands under this one', 'contract', CONTRACT, 'title: Pay', ['Enter', 'x'], 'openapi: 3.1.0\ninfo:\n  title: Pay\n  x\npaths: {}\n'],
    ['lines pasted into an API contract stay lines', 'contract', CONTRACT, 'title: Pay', ['paste \n  version: 1.0.0\n  summary: To pay'], 'openapi: 3.1.0\ninfo:\n  title: Pay\n  version: 1.0.0\n  summary: To pay\npaths: {}\n'],
  ]
  test.each(suggesting.map((one) => [one[0], one] as const))('in Suggesting, Enter: %s', async (_, one) => {
    expect(await read(one, true, {})).toBe(one[5])
    expect(await read(one, true, phone)).toBe(one[5])
  }, 30_000)

  const START = ['Home', 'Backspace', 'x']
  const PLAN = '# Implementation Plan\n\n- [ ] 1. Build the page\n  - One detail\n- [ ] 2. Ship\n'
  const deleting: readonly Case[] = [
    ['a letter', 'design', 'One two.\n', 'One', ['Backspace', 'x'], 'Onx two.\n'],
    ['a letter of many parts', 'design', 'One 👩‍💻 two\n', '👩‍💻', ['Backspace', 'x'], 'One x two\n'],
    ['the start of a paragraph', 'design', 'One.\n\nTwo.\n', 'Two', START, 'One.xTwo.\n'],
    ['the start of a paragraph behind code: its text stays', 'design', '```ts\na()\n```\n\nText.\n', 'Text', START, '```ts\na()xText.\n```\n'],
    ['the first line of a list', 'design', 'Text.\n\n- One\n- Two\n', 'One', START, 'Text.\n\nxOne\n\n- Two\n'],
    ['the second line of a list', 'design', '- One\n- Two\n', 'Two', START, '- One\n\nxTwo\n'],
    ['a list in a list', 'design', '- One\n  - Two\n', 'Two', START, '- One\n- xTwo\n'],
    ['a quote', 'design', 'Text.\n\n> One two\n', 'One', START, 'Text.\n\nxOne two\n'],
    ['the cell of a table', 'design', TABLE, 'two', START, '| A | B |\n| --- | --- |\n| one | xtwo |\n'],
    ['the detail of a task', 'tasks', PLAN, 'One', START, '# Implementation Plan\n\n- [ ] 1. Build the pagexOne detail\n- [ ] 2. Ship\n'],
    ['the first task below a heading: the heading stays', 'tasks', PLAN, 'Build', START, PLAN.replace('Build', 'xBuild')],
    ['an empty line above the first task goes', 'tasks', PLAN, 'Plan', ['Enter', 'ArrowDown', ...START], PLAN.replace('Build', 'xBuild')],
  ]
  test.each(deleting.map((one) => [one[0], one] as const))('in Editing, Backspace: %s', async (_, one) => {
    expect(await read(one, false, phone)).toBe(one[5])
    expect(await read(one, false, {})).toBe(one[5])
  }, 30_000)

  test('in Editing, Delete at the end of the heading above a plan leaves the plan', async () => {
    expect(await read(['', 'tasks', PLAN, 'Plan', ['Delete', 'x'], ''], false, {})).toBe(PLAN.replace('Plan\n', 'Planx\n'))
    expect(await read(['', 'tasks', PLAN, 'Plan', ['Enter', 'ArrowLeft', 'Delete', 'Delete', 'x'], ''], false, {})).toBe(PLAN.replace('Plan\n', 'Planx\n'))
  }, 30_000)

  // One Delete at the end of the heading made the code of the drawing a part of the heading: the drawing was gone
  const DRAWN = '## Above\n\n```mermaid\nflowchart LR\n  A --> B\n```\n\n## Below\n'
  const NO_DRAWING = '## Above\n\n## Below\n'
  const CARD = '## Above\n\n```component\nname: Checkout\nresponsibility: Takes the order.\n```\n\n## Below\n'
  const IN_LIST = '- Above\n\n  ```mermaid\n  flowchart LR\n  ```\n- Below\n'
  const drawn: readonly Case[] = [
    ['Delete above a drawing chooses it', 'design', DRAWN, 'Above', ['Delete'], DRAWN],
    ['the next Delete takes it away', 'design', DRAWN, 'Above', ['Delete', 'Delete'], NO_DRAWING],
    ['Backspace below a drawing chooses it', 'design', DRAWN, 'Below', ['Home', 'Backspace'], DRAWN],
    ['the next Backspace takes it away', 'design', DRAWN, 'Below', ['Home', 'Backspace', 'Backspace'], NO_DRAWING],
    ['an arrow key leaves it', 'design', DRAWN, 'Below', ['Home', 'Backspace', 'ArrowRight', 'x'], DRAWN.replace('Below', 'xBelow')],
    ['a card as well, from above', 'design', CARD, 'Above', ['Delete'], CARD],
    ['a card as well, from below', 'design', CARD, 'Below', ['Home', 'Backspace', 'Backspace'], NO_DRAWING],
    ['a drawing in a list, from the line above', 'design', IN_LIST, 'Above', ['Delete'], IN_LIST],
    ['a drawing in a list, from the next line of the list', 'design', IN_LIST, 'Below', ['Home', 'Backspace'], IN_LIST],
    ['the start of its code joins nothing', 'design', DRAWN, 'flowchart', ['Home', 'Backspace', 'x'], DRAWN.replace('flowchart', 'xflowchart')],
    ['the end of its code joins nothing', 'design', DRAWN, '--> B', ['Delete', 'x'], DRAWN.replace('--> B', '--> Bx')],
    ['an empty line below it goes', 'design', DRAWN, 'Below', ['Home', 'Enter', 'ArrowUp', 'Backspace'], DRAWN],
    ['an empty line above it goes', 'design', DRAWN, 'Above', ['Enter', 'Delete'], DRAWN],
  ]
  test.each(drawn.map((one) => [one[0], one] as const))('in Editing, beside a drawing: %s', async (_, one) => {
    expect(await read(one, false, {})).toBe(one[5])
    if (one[4].includes('Backspace')) expect(await read(one, false, phone)).toBe(one[5])
  }, 30_000)
})
