/**
 * Somebody who uses the product for the first time and knows nothing of it but its guides (LST-6, #2406): a real model with a wish, the guides of `docs/cloud`, and the page as somebody hears it
 * who does not see it. It presses and writes by role and name, as the guides name things. It says where a guide and the page do not agree.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { REPO_ROOT } from './people.ts'

/** The guides of the cloud, and what they lead to in those of the desktop app. */
const GUIDES = ['cloud', 'desktop'].map((folder) => join(REPO_ROOT, 'docs', folder))
const PAGE_CHARS = 40_000
const MOST_STEPS = 70

type Role = Parameters<Page['getByRole']>[0]
type Said = Record<string, string | number | undefined>
interface Call { id: string; function: { name: string; arguments: string } }
interface Message { role: 'system' | 'user' | 'assistant' | 'tool'; content: string | null; tool_calls?: Call[]; tool_call_id?: string; reasoning_content?: string }
export interface Reading {
  /** What it says at the end: null when it gave up or ran out of steps. */
  done: string | null
  stuck: string | null
  /** Where a guide and the page did not agree, in its words. */
  notes: string[]
  guides: string[]
  steps: string[]
}

const tool = (name: string, description: string, properties: Record<string, string>, required = Object.keys(properties)) => ({
  type: 'function', function: { name, description, parameters: { type: 'object', properties: Object.fromEntries(Object.entries(properties).map(([key, what]) => [key, { type: key === 'nth' ? 'integer' : 'string', description: what }])), required } },
})
const WHERE = { role: 'Its role on the page: button, link, textbox, checkbox, switch, radio, tab, combobox, option, menuitem …', name: 'Its name on the page, exactly' }
const NTH = { nth: 'Which one, from 1, when several have this name' }
const TOOLS = [
  tool('guides', 'The list of all guides, with the name of each.', {}),
  tool('read_guide', 'The text of one guide.', { name: 'The name in the list, such as home.md' }),
  tool('look', 'The page as it is now.', {}),
  tool('press_on', 'Presses on something of the page.', { ...WHERE, ...NTH }, ['role', 'name']),
  tool('write', 'Writes into a field. What stood in it goes.', { ...WHERE, text: 'The text', ...NTH }, ['role', 'name', 'text']),
  tool('choose', 'Chooses from a list that opens (a combobox).', { name: 'The name of the list on the page', option: 'The entry to choose' }),
  tool('key', 'Presses a key, such as Enter, Escape or ArrowDown.', { key: 'The key' }),
  tool('back', 'Goes back to the page before.', {}),
  tool('note', 'Writes down a place where the guide and the page do not agree: a step that does not work as written, a name that is not there, or something that you had to know and no guide says.', { text: 'Which guide, which step, and what you saw instead' }),
  tool('done', 'You have what you wanted, and saw it on the page.', { answer: 'What you did, in one sentence' }),
  tool('stuck', 'You cannot go on, and no guide helps.', { why: 'Where you stand and what is missing' }),
]
const FIRST = `You work at a company and use its web app for the first time. You know nothing about it but what its guides say. You get a wish. Find the guide that belongs to it, read it, and do what it says on the page, step by step, as written.
You see the page as text, with the role and the name of each thing. After each step you get the page again.
Do only what the wish asks for. Do not guess addresses. Write a note each time a guide and the page do not agree, and go on. Call done only after the page shows that it is saved.`

/** The page in words, as a screen reader has it. */
const inWords = async (page: Page): Promise<string> => {
  await page.waitForLoadState('domcontentloaded')
  // what a press began is on the page a moment later: it is read when two looks are the same
  let before = ''
  for (let look = 0; look < 12; look++) {
    const now = await page.locator('body').ariaSnapshot({ timeout: 20_000 })
    if (now === before) break
    before = now
    await new Promise((resolve) => setTimeout(resolve, 400))
  }
  const { pathname, search } = new URL(page.url())
  return `${pathname}${search}\n${before.length > PAGE_CHARS ? `${before.slice(0, PAGE_CHARS)}\n(the page goes on)` : before}`
}

async function found(page: Page, { role, name, nth }: Said) {
  const exact = page.getByRole(role as Role, { name: String(name), exact: true })
  const all = (await exact.count()) > 0 ? exact : page.getByRole(role as Role, { name: String(name) })
  const count = await all.count()
  if (count === 0) throw new Error(`there is no ${role} with the name "${name}" on the page`)
  if (count > 1 && !nth) throw new Error(`there are ${count} of role ${role} with the name "${name}": say which one with nth`)
  return all.nth(Number(nth ?? 1) - 1)
}

async function act(page: Page, name: string, said: Said): Promise<string> {
  const timeout = 6_000
  if (name === 'press_on') await (await found(page, said)).click({ timeout })
  else if (name === 'write') await (await found(page, said)).fill(String(said.text), { timeout })
  else if (name === 'key') await page.keyboard.press(String(said.key))
  else if (name === 'back') await page.goBack({ timeout: 20_000 })
  else if (name === 'choose') {
    const list = await found(page, { role: 'combobox', name: said.name })
    if ((await list.evaluate((el) => el.tagName)) === 'SELECT') await list.selectOption({ label: String(said.option) }, { timeout })
    else {
      await list.click({ timeout })
      await page.getByRole('option', { name: String(said.option) }).first().click({ timeout })
    }
  } else if (name !== 'look') throw new Error(`there is no tool ${name}`)
  return inWords(page)
}

function read(name: string): string {
  const file = name.split('/').at(-1)!.replace(/(\.md)?(#.*)?$/, '.md')
  const folder = GUIDES.find((one) => existsSync(join(one, file)))
  return folder ? readFileSync(join(folder, file), 'utf8') : `There is no guide ${file}.`
}

/** Lets the model at `model` go for `wish`, from where `page` stands. */
export async function withTheGuides(page: Page, model: { baseUrl: string; model: string }, wish: string): Promise<Reading> {
  const reading: Reading = { done: null, stuck: null, notes: [], guides: [], steps: [] }
  const messages: Message[] = [{ role: 'system', content: FIRST }, { role: 'user', content: `Your wish: ${wish}\n\nThe page:\n${await inWords(page)}` }]
  for (let step = 0; step < MOST_STEPS; step++) {
    const answer = await fetch(`${model.baseUrl}/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: model.model, messages, tools: TOOLS, max_tokens: 8_000 }) })
    if (!answer.ok) throw new Error(`the model answered ${answer.status}: ${(await answer.text()).slice(0, 300)}`)
    const { choices } = (await answer.json()) as { choices: Array<{ message: Message }> }
    const message = choices[0]!.message
    messages.push(message)
    if (!message.tool_calls?.length) {
      messages.push({ role: 'user', content: 'Go on with one of your tools. Call done or stuck when you are at the end.' })
      continue
    }
    for (const call of message.tool_calls) {
      const name = call.function.name
      let result: string
      let said: Said = {}
      try {
        said = JSON.parse(call.function.arguments || '{}') as Said
        if (name === 'guides') result = read('README.md')
        else if (name === 'read_guide') {
          reading.guides.push(String(said.name))
          result = read(String(said.name))
        } else if (name === 'note') {
          reading.notes.push(String(said.text))
          result = 'Written down.'
        } else if (name === 'done' || name === 'stuck') {
          if (name === 'done') reading.done = String(said.answer)
          else reading.stuck = String(said.why)
          return reading
        } else result = await act(page, name, said)
      } catch (error) {
        result = `That did not work: ${(error as Error).message.split('\n')[0]}`
      }
      reading.steps.push(`${name} ${Object.values(said).join(' | ').slice(0, 140)}${result.startsWith('That did not work') ? ` -> ${result.slice(0, 200)}` : ''}`)
      messages.push({ role: 'tool', tool_call_id: call.id, content: result })
    }
  }
  reading.stuck = `no end after ${MOST_STEPS} steps`
  return reading
}
