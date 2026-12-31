/**
 * SHW-7 (#2345): suggestions while somebody types in the code editor of the desktop app, in a folder of this computer. Off until somebody turns them on in
 * Settings, AI Provider, because each one asks a model. Python and Markdown: grey text, one word, the rest, one step of Undo; a file for secrets goes nowhere; the
 * editor's own setting turns them off for one language.
 *
 * The cloud's test, with every language, the rights and the troubles of a model, is apps/web/e2e/code-completion.e2e.ts.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { useFolderForNewChats } from './support/artifacts'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { closeSettings, openSettingsPage } from './support/settings-dialog'
import { completeOnboardingWithFakeLlm } from './support/setup'

const PYTHON = { typed: 'rest = ', says: 'total - voucher\n    return max(0, rest)' }
const MARKDOWN = { typed: 'A voucher is worth ', says: 'what stands on it.' }

let llm: FakeLlmServer
const asked: string[] = []

test.beforeEach(async () => {
  asked.length = 0
  llm = await startFakeLlmServer({
    reply: 'Ready.',
    respond: (body) => {
      const text = JSON.stringify(body)
      if (!text.includes('You finish text in a code editor')) return undefined
      asked.push(text)
      const place = [PYTHON, MARKDOWN].find(one => text.includes(`${one.typed}<cursor/>`))
      return { content: `<insert>${place?.says ?? ''}</insert>`, delayMs: 200 }
    },
  })
})
test.afterEach(() => llm.close())

const code = (window: Page) => window.getByTestId('workbench-code-editor').filter({ visible: true })
const ghost = (window: Page) => code(window).locator('.ghost-text-decoration, .ghost-text')
/** What is grey, from above to below and without its spaces: Monaco keeps the lines below the cursor in another place, and folds long ones. */
const grey = (window: Page) => ghost(window).evaluateAll(parts => parts
  .map(part => ({ at: part.getBoundingClientRect(), text: (part as HTMLElement).innerText }))
  .sort((a, b) => a.at.top - b.at.top || a.at.left - b.at.left)
  .map(part => part.text.replace(/[\s\u00a0]+/g, '')).join(''))
const plain = (text: string) => text.replace(/\s+/g, '')

async function openAt(window: Page, name: string, line: number): Promise<void> {
  const quickOpen = window.getByRole('dialog', { name: 'Quick Open' })
  await window.keyboard.press('ControlOrMeta+p')
  await quickOpen.getByRole('combobox').fill(name)
  await expect(quickOpen.getByRole('option', { name: new RegExp(name.replace('.', '\\.')) }).first()).toBeVisible()
  await window.keyboard.press('Enter')
  await expect(window.getByRole('tab', { name: new RegExp(name.replace('.', '\\.')), selected: true })).toBeVisible()
  await expect(code(window).locator('.view-line').first()).toBeVisible()
  await window.keyboard.press('ControlOrMeta+p')
  await quickOpen.getByRole('combobox').fill(`:${line}`)
  await window.keyboard.press('Enter')
  await expect(quickOpen).toHaveCount(0)
  await expect(window.getByText(`Ln ${line}, Col 1`)).toBeVisible()
  await window.keyboard.press('End')
  await window.keyboard.press('Enter')
}

test('grey text goes on with what somebody types, in Python and Markdown, once it is turned on (SHW-7)', async ({ launch, profile }) => {
  const folder = join(profile.configDir, 'made-up-shop')
  mkdirSync(join(folder, 'secrets'), { recursive: true })
  const files = {
    'total.py': 'def total(total, voucher):\n    """What is left to pay."""\n\n\ndef next_one():\n    pass\n',
    'vouchers.md': '# Vouchers\n\nWhat they are for.\n',
    'secrets/notes.py': 'notes = "nobody else reads this"\n',
  }
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text)
  execFileSync('git', ['init', '-q', '-b', 'main', folder])
  const saved = (name: string) => readFileSync(join(folder, name), 'utf8').replace(/\r\n/g, '\n')

  const { window, pageErrors } = await launch()
  await completeOnboardingWithFakeLlm(window, llm)
  useFolderForNewChats(profile.configDir, folder)
  await window.locator('[data-tutorial="new-chat-button"]').first().click()
  await expect(window.getByRole('button', { name: 'Send message' })).toBeVisible()

  // Off until somebody turns it on
  const head = window.getByTestId('suggestions-head')
  await openAt(window, 'total.py', 2)
  await window.keyboard.type('x = 1')
  await expect(head).toHaveCount(0)
  await openSettingsPage(window, 'AI Provider')
  const section = window.locator('section').filter({ hasText: 'Grey text after the cursor in the code editor' }).last()
  await expect(section.getByRole('textbox')).toHaveCount(0)
  await section.getByRole('switch', { name: 'Suggest while somebody types' }).click()
  await expect(section.getByRole('textbox', { name: 'US dollars a day for each person' })).toHaveValue('1')
  await closeSettings(window)
  await expect(head).toContainText('fast model')
  expect(asked).toEqual([])

  // Python: a word, then the rest, and one step of Undo for each
  await openAt(window, 'total.py', 3)
  await window.keyboard.type(PYTHON.typed)
  await expect.poll(() => grey(window)).toBe(plain(PYTHON.says))
  await window.keyboard.press('ControlOrMeta+ArrowRight')
  await expect.poll(() => grey(window)).toBe(plain(PYTHON.says.slice('total'.length)))
  await window.keyboard.press('Tab')
  await window.keyboard.press('ControlOrMeta+s')
  await expect.poll(() => saved('total.py')).toContain(`    ${PYTHON.typed}${PYTHON.says}\n`)
  await window.keyboard.press('ControlOrMeta+z')
  await expect(code(window).locator('.view-lines')).not.toContainText('max(')
  await window.keyboard.press('ControlOrMeta+s')

  // A file in a folder for secrets: nothing of it leaves, also not while it is open beside another
  const before = asked.length
  await openAt(window, 'notes.py', 1)
  await window.keyboard.type(PYTHON.typed)
  await expect(head).toContainText('This file is never sent to the model')
  expect(asked).toHaveLength(before)
  await window.keyboard.press('ControlOrMeta+s')

  await openAt(window, 'vouchers.md', 3)
  await window.keyboard.type(MARKDOWN.typed)
  await expect.poll(() => grey(window)).toBe(plain(MARKDOWN.says))
  await window.getByTestId('suggestion-keys').getByRole('button', { name: 'take' }).click()
  await window.keyboard.press('ControlOrMeta+s')
  await expect.poll(() => saved('vouchers.md')).toContain(`${MARKDOWN.typed}${MARKDOWN.says}\n`)
  expect(asked.join('\n')).not.toContain('nobody else reads this')
  expect(asked.at(-1)).toContain('def total(total, voucher)')

  // The editor's own setting, for one language
  writeFileSync(join(profile.configDir, 'editor-settings.json'), '{ "[markdown]": { "editor.inlineSuggest.enabled": false } }')
  await window.waitForTimeout(1_500)
  await openAt(window, 'vouchers.md', 1)
  await window.keyboard.type(MARKDOWN.typed)
  await window.waitForTimeout(1_500)
  expect(await grey(window)).toBe('')
  await openAt(window, 'total.py', 3)
  await window.keyboard.type(PYTHON.typed)
  await expect.poll(() => grey(window)).toBe(plain(PYTHON.says))
  expect(pageErrors).toEqual([])
})
