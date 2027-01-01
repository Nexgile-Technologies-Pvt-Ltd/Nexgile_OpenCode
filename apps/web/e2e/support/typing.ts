/** Suggestions while somebody types in the code editor (SHW-7): the model that answers them, and what stands in the editor. */
import { expect, type Locator, type Page } from '@playwright/test'
import type { FakeResponder, FakeTurn } from '../../../electron/e2e/support/fake-llm-server.ts'
import { en } from './session-checks.ts'

export const CODE_COMPLETION = 'cloud.code_completion'
export const s = (key: string, values?: Record<string, string | number>) => en(`workbench.suggest.${key}`, values)

/** The places of the made-up shop where a test types, in each language, and what the model says there. */
export const PLACES = {
  typescript: { file: 'src/total.ts', line: 3, typed: 'const rest = ', says: 'sum - (voucher?.amount ?? 0)\n  return Math.max(0, rest)' },
  python: { file: 'src/total.py', line: 2, typed: 'rest = ', says: 'total - voucher\n    return max(0, rest)' },
  java: { file: 'src/Total.java', line: 3, typed: 'int rest = ', says: 'sum - voucher;\n    return Math.max(0, rest);' },
  csharp: { file: 'src/Total.cs', line: 3, typed: 'var rest = ', says: 'sum - voucher;\n    return Math.Max(0, rest);' },
  go: { file: 'src/total.go', line: 4, typed: 'rest := ', says: 'sum - voucher\n\treturn max(0, rest)' },
  markdown: { file: 'docs/vouchers.md', line: 3, typed: 'A voucher is worth ', says: 'what stands on it, and never makes a basket cost less than nothing.' },
} as const
export type Language = keyof typeof PLACES

export const TYPED_SHOP = {
  'src/total.ts': "import { sumOf, type Item } from './money'\nexport function total(items: Item[], voucher?: { amount: number }) {\n  const sum = sumOf(items)\n}\n",
  'src/money.ts': 'export interface Item { price: number; count: number }\nexport function sumOf(items: Item[]): number {\n  return items.reduce((sum, one) => sum + one.price * one.count, 0)\n}\n',
  'src/total.py': 'def total(total, voucher):\n    """What is left to pay."""\n\n\ndef next_one():\n    pass\n',
  'src/Total.java': 'class Total {\n  int total(int sum, int voucher) {\n    // rounded once\n  }\n}\n',
  'src/Total.cs': 'class Total {\n  int Of(int sum, int voucher) {\n    // rounded once\n  }\n}\n',
  'src/total.go': 'package cart\n\nfunc Total(sum, voucher int) int {\n\t// never below zero\n}\n',
  'docs/vouchers.md': '# Vouchers\n\nWhat they are for.\n',
  // The agent's ignore file names it, and Git knows it: it opens, and no model may see it
  '.nexgileignore': 'internal/\n',
  'internal/plan.ts': "export const plan = 'nobody may know this'\n",
}

const SYSTEM = 'You finish text in a code editor'
export const isSuggestion = (body: unknown): boolean => JSON.stringify(body).includes(SYSTEM)
/** What the editor sent: the message of the person's side. */
export const sentOf = (body: { messages?: { role: string; content: unknown }[] }): string => {
  const content = body.messages?.findLast(one => one.role === 'user')?.content
  return typeof content === 'string' ? content : Array.isArray(content) ? content.map(part => (part as { text?: string }).text ?? '').join('') : ''
}

/** A model that knows the places of the shop, 300 ms away. `asked`: what was sent to it. */
export function typist(options: { delayMs?: number; answer?: (sent: string) => FakeTurn | undefined } = {}) {
  const asked: string[] = []
  const respond: FakeResponder = (body) => {
    if (!isSuggestion(body)) return undefined
    const sent = sentOf(body)
    asked.push(sent)
    const own = options.answer?.(sent)
    if (own) return own
    const before = sent.slice(0, sent.indexOf('<cursor/>'))
    // "int rest = " ends with what is typed in Python too
    const place = Object.values(PLACES).filter(one => before.endsWith(one.typed)).sort((a, b) => b.typed.length - a.typed.length)[0]
    return { content: `<insert>${place?.says ?? ''}</insert>`, delayMs: options.delayMs ?? 300, usage: { prompt_tokens: 400, completion_tokens: 20 } }
  }
  return { asked, respond }
}

export const editor = (page: Page): Locator => page.getByTestId('workbench-code-editor').filter({ visible: true })
export const head = (page: Page): Locator => page.getByTestId('suggestions-head')
export const keys = (page: Page): Locator => page.getByTestId('suggestion-keys')
export const ghost = (page: Page): Locator => editor(page).locator('.ghost-text-decoration, .ghost-text')

/** The grey text as it is read: from above to below. Monaco keeps the lines below the cursor in another place than the rest of its own. */
export const greyText = (page: Page): Promise<string> => ghost(page).evaluateAll(parts => parts
  .map(part => ({ at: part.getBoundingClientRect(), text: (part as HTMLElement).innerText }))
  .sort((a, b) => a.at.top - b.at.top || a.at.left - b.at.left)
  .map(part => part.text).join('\n').replaceAll('\u00a0', ' ').split('\n').map(line => line.trimEnd()).filter(Boolean).join('\n'))
/** Without its spaces, because a long line is folded in the middle of a word. */
export const showsGrey = (page: Page, text: string): Promise<void> =>
  expect.poll(async () => (await greyText(page)).replace(/\s+/g, ''), { timeout: 20_000 }).toBe(text.replace(/\s+/g, ''))

/** A new line after line `line` of the file that shows, with the cursor at its end. */
export async function newLineAfter(page: Page, line: number): Promise<void> {
  await page.keyboard.press('Control+p')
  const quickOpen = page.getByRole('dialog', { name: en('shortcuts.action.quickOpen') })
  await quickOpen.getByRole('combobox').fill(`:${line}`)
  await page.keyboard.press('Enter')
  await expect(quickOpen).toHaveCount(0)
  await expect(editor(page).locator('textarea.inputarea, .native-edit-context').first()).toBeFocused()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
}

/** Where the file that shows lies in the workspace. */
export const pathOf = async (page: Page): Promise<string> => (await editor(page).getAttribute('data-path'))!
/** What is saved of the file that shows. */
export const savedText = async (page: Page): Promise<string> => page.evaluate(async (path) => {
  const { electronAPI } = globalThis as unknown as { electronAPI: { workbenchReadTextFile(path: string): Promise<{ content: string }> } }
  return (await electronAPI.workbenchReadTextFile(path)).content
}, await pathOf(page))
