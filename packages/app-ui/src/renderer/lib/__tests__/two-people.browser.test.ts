/**
 * Two people have the same form open (two-people.page.tsx): what one saves does not take away what the other types, and
 * nobody writes over the other without having chosen so. With two browsers and a real workspace: apps/web/e2e/two-people.e2e.ts.
 *
 * Needs Chromium (`npx playwright install chromium`); without it the tests are skipped with that reason.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Browser, Locator, Page } from '@playwright/test'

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
if (typeof browser === 'string') console.warn(`[two-people.browser.test] skipped: Chromium is not installed (${browser})`)

let script: string
let page: Page
const problems: string[] = []
beforeAll(async () => {
  if (typeof browser === 'string') return
  const built = await Bun.build({
    entrypoints: [join(import.meta.dir, 'two-people.page.tsx')], target: 'browser', format: 'esm', define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}', 'import.meta.glob': 'noFiles' },
    plugins: [{
      name: 'only-the-forms',
      setup(build) {
        build.onResolve({ filter: /.*/ }, ({ path, kind }) => (kind === 'dynamic-import' || /^virtual:|\?|\.(?:css|svg|png|woff2?)$/.test(path) ? { path, namespace: 'nothing' } : undefined))
        build.onLoad({ filter: /.*/, namespace: 'nothing' }, () => ({ contents: 'export default {}', loader: 'js' }))
      },
    }],
  })
  script = (await built.outputs[0]!.text()).replaceAll('</script', '<\\/script')
}, 60_000)
afterEach(async () => { await page?.close() })
afterAll(async () => {
  if (typeof browser !== 'string') await Promise.race([browser.close().catch(() => {}), Bun.sleep(15_000)])
}, 20_000)

interface Two { colleague: (name: string, value: unknown, isUnheard?: boolean) => void; tell: () => void; stored: Record<string, never> }
const colleague = (name: string, value: unknown, isUnheard = false) => page.evaluate(([one, what, un]) => (window as unknown as Two).colleague(one as string, what, un as boolean), [name, value, isUnheard] as const)
const stored = <T,>(name: string): Promise<T> => page.evaluate(one => (window as unknown as Two).stored[one] as T, name)
const open = async (name: string) => {
  page = await (browser as Browser).newPage()
  page.setDefaultTimeout(4_000)
  problems.length = 0
  page.on('pageerror', error => problems.push(String(error)))
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="en"><body><script>const noFiles = () => ({})</script><div id="root"></div></body></html>' }))
  await page.goto('http://app.test/')
  await page.addScriptTag({ type: 'module', content: script })
  await page.locator(`#open-${name}`).click()
}
const notice = () => page.getByTestId('changed-meanwhile')
const press = (name: string) => notice().getByRole('button', { name, exact: true }).click()

/** Each form with one long text, and how the colleague's save looks there. */
const FORMS: { name: string; field: () => Promise<Locator>; save: string; withText: (text: string) => unknown; textOf: (stored: never) => string }[] = [
  {
    name: 'instructions', save: 'Save', field: async () => page.getByRole('textbox', { name: 'Instructions' }),
    withText: text => text, textOf: (text: string) => text,
  },
  {
    name: 'hook', save: 'Save', field: async () => page.locator('#hook-prompt'),
    withText: prompt => ({ version: 1, name: 'Lint', enabled: true, trigger: 'manual', action: { type: 'agent', prompt }, timeout: 60 }),
    textOf: (hook: { action: { prompt: string } }) => hook.action.prompt,
  },
  {
    name: 'schedule', save: 'Save', field: async () => page.locator('textarea'),
    withText: prompt => ({ id: 'a1', name: 'Report', cron: '0 9 * * *', timezone: 'UTC', actions: [{ type: 'prompt', prompt }] }),
    textOf: (task: { actions: { prompt: string }[] }) => task.actions[0]!.prompt,
  },
  {
    name: 'rule', save: 'Save steering file', field: async () => page.locator('textarea'),
    withText: body => ({ name: 'style', fileName: 'style.md', scope: 'workspace', path: '/x/style.md', inclusion: 'always', body: `${body}\n`, updatedAt: 2 }),
    textOf: (rule: { body: string }) => rule.body.trim(),
  },
  {
    name: 'notes', save: 'Save',
    field: async () => {
      if (!(await page.locator('textarea').isVisible())) await page.locator('ul button').first().click()
      return page.locator('textarea')
    },
    withText: text => [text, 'The shop closes at six.'], textOf: (notes: string[]) => notes[0]!,
  },
]

describe.skipIf(typeof browser === 'string')('two people change the same text', () => {
  for (const { name, field, save, withText, textOf } of FORMS) {
    const saveButton = () => page.getByRole('button', { name: save, exact: true })

    test(`${name}: another paragraph. Both are kept`, async () => {
      await open(name)
      const text = await field()
      const [first, second] = (await text.inputValue()).trim().split('\n\n') as [string, string]
      await text.fill(`${first}\n\n${second} And mine.`)
      await colleague(name, withText(`${first} And theirs.\n\n${second}`))
      await notice().waitFor()
      expect(await text.inputValue()).toBe(`${first}\n\n${second} And mine.`)
      expect(await saveButton().isDisabled()).toBe(true)
      await press('Keep both')
      expect(await notice().count()).toBe(0)
      const both = `${first} And theirs.\n\n${second} And mine.`
      expect((await text.inputValue()).trim()).toBe(both)
      await saveButton().click()
      await page.waitForFunction(() => !document.querySelector('[role=dialog]') || !document.querySelector('[role=dialog] button[disabled]'))
      await expectStored(name, textOf, both)
      expect(problems).toEqual([])
    })

    test(`${name}: the same line. The person chooses`, async () => {
      await open(name)
      const text = await field()
      const [first, second] = (await text.inputValue()).trim().split('\n\n') as [string, string]
      await text.fill(`${first}\n\n${second} And mine.`)
      await colleague(name, withText(`${first}\n\n${second} And theirs.`))
      await notice().waitFor()
      expect(await notice().getByRole('button', { name: 'Keep both' }).count()).toBe(0)
      await press('Take the newer one')
      expect((await text.inputValue()).trim()).toBe(`${first}\n\n${second} And theirs.`)
      await text.fill(`${first}\n\n${second} And mine after all.`)
      await saveButton().click()
      await expectStored(name, textOf, `${first}\n\n${second} And mine after all.`)
    })

    test(`${name}: the page has not heard of it yet. Nothing is written over, and then "Keep mine" does it`, async () => {
      await open(name)
      const text = await field()
      await text.fill('Only mine.')
      await colleague(name, withText('Theirs, a moment ago. We ship.'), true)
      await saveButton().click()
      await page.getByText('Nothing was saved: this was changed or deleted a moment ago.').first().waitFor()
      expect(textOf(await stored(name))).toBe('Theirs, a moment ago. We ship.')
      await page.evaluate(() => (window as unknown as Two).tell())
      await notice().waitFor()
      expect(await text.inputValue()).toBe('Only mine.')
      await notice().getByRole('button', { name: /^(Keep mine|Put it back)$/ }).click()
      await saveButton().click()
      await page.waitForFunction(() => JSON.stringify((window as unknown as Two).stored).includes('Only mine.'))
    })

    test(`${name}: nothing was typed. The newer one is simply there`, async () => {
      await open(name)
      const text = await field()
      await colleague(name, withText('Theirs alone. We ship on Fridays.'))
      await page.waitForFunction(() => [...document.querySelectorAll('textarea')].some(one => one.value.startsWith('Theirs alone.')))
      expect(await notice().count()).toBe(0)
      expect((await text.inputValue()).trim()).toBe('Theirs alone. We ship on Fridays.')
    })

    test.skipIf(name === 'instructions')(`${name}: it was deleted. The words stay, and can be put back`, async () => {
      await open(name)
      await (await field()).fill('What I wrote.')
      await colleague(name, name === 'notes' ? ['The shop closes at six.'] : null)
      await notice().getByText('This was deleted while you were typing.').waitFor()
      expect(await (await field()).inputValue()).toBe('What I wrote.')
      await press('Put it back')
      await saveButton().click()
      await page.waitForFunction(() => JSON.stringify((window as unknown as Two).stored).includes('What I wrote.'))
      if (name === 'notes') expect(await stored<string[]>(name)).toEqual(['The shop closes at six.', 'What I wrote.'])
      expect(problems).toEqual([])
    })
  }

  test('the environment: each variable for itself, the same one is a choice', async () => {
    await open('environment')
    await page.getByRole('button', { name: 'Add variable' }).click()
    await page.getByRole('textbox', { name: 'Name of variable 2' }).fill('MINE')
    await page.getByRole('textbox', { name: 'Value of variable 2' }).fill('1')
    await colleague('environment', { variables: [{ name: 'REGION', value: 'us' }, { name: 'THEIRS', value: '2' }], runCommand: 'bun run dev' })
    await press('Keep both')
    await page.getByRole('button', { name: 'Save environment' }).click()
    await page.waitForFunction(() => JSON.stringify((window as unknown as Two).stored).includes('MINE'))
    expect(await stored<unknown>('environment')).toEqual({
      variables: [{ name: 'REGION', value: 'us' }, { name: 'THEIRS', value: '2' }, { name: 'MINE', value: '1' }], runCommand: 'bun run dev',
    })
    await page.getByRole('textbox', { name: 'Value of variable 1' }).fill('asia')
    await colleague('environment', { variables: [{ name: 'REGION', value: 'africa' }] })
    await notice().waitFor()
    expect(await notice().getByRole('button', { name: 'Keep both' }).count()).toBe(0)
  })

  test('a hook: the page reads it again for any other change, and what is typed stays', async () => {
    await open('hook')
    await page.locator('#hook-name').fill('Lint and repair')
    await colleague('instructions', 'Something else')
    await page.waitForTimeout(50)
    expect(await page.locator('#hook-name').inputValue()).toBe('Lint and repair')
    expect(await notice().count()).toBe(0)
  })

  test('the own save comes back while somebody types on: no notice', async () => {
    await open('instructions')
    const text = page.getByRole('textbox', { name: 'Instructions' })
    await text.fill('One.')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await text.fill('One. Two.')
    await page.waitForTimeout(100)
    expect([await notice().count(), await text.inputValue()]).toEqual([0, 'One. Two.'])
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expectStored('instructions', (now: string) => now, 'One. Two.')
  })
})

async function expectStored(name: string, textOf: (stored: never) => string, text: string): Promise<void> {
  for (let tries = 0; tries < 50 && textOf(await stored(name)) !== text; tries++) await Bun.sleep(20)
  expect(textOf(await stored(name))).toBe(text)
}
