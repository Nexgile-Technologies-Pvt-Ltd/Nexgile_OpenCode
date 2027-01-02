/** WHL-6: the start of a run over the whole product, in Chromium with a service in memory: what it asks, what it does not ask, and what it sends. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { BrowserContextOptions, Page } from '@playwright/test'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'
import { APP_CODE, DOCUMENTS, OLD_CODE, SHOP_CODE, STARTS } from './start-fixtures'

const fixture = await browserPage(join(import.meta.dir, 'browser/start-entry.tsx'))
interface Made {
  sent: Array<{ name: string; body: Record<string, unknown>; key?: string }>
  before?: () => unknown
  letGo?: () => void
}
type InPage = Window & { made: Made }

describe.skipIf(fixture.isMissing)('the one start', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  const open = (query: string, work: (page: Page) => Promise<void>, options: BrowserContextOptions = {}) =>
    fixture.open(async (page) => {
      const faults: string[] = []
      page.on('pageerror', (error) => faults.push(String(error)))
      await page.goto(new URL(query, page.url()).href)
      await page.locator('[data-start-form], [data-start-reader]').waitFor()
      await work(page)
      expect(faults).toEqual([])
    }, options)
  const sent = (page: Page) => page.evaluate(() => (window as unknown as InPage).made.sent)
  const go = (page: Page) => page.locator('[data-start-go]').click()
  const said = (page: Page, word: string) => page.locator('[data-said]').filter({ hasText: word }).waitFor()
  const labels = (page: Page) => page.locator('main input, main textarea, main select, main [role="combobox"]').evaluateAll((all) => all.filter((one) => !one.closest('details:not([open])')).map((one) => (one as HTMLInputElement).type))

  test('one repository and nothing else: it says what it reads and asks for the purpose and the budget only', async () => {
    await open('/', async (page) => {
      expect(await page.locator('[data-start-known]').getAttribute('data-start-known')).toBe(SHOP_CODE.fullName)
      expect(await labels(page)).toEqual(['radio', 'radio', 'text'])
      expect(await page.locator('[data-start-does] li').count()).toBe(4)
      await go(page)
      await said(page, 'started')
      const [one] = await sent(page)
      expect(one).toMatchObject({ name: 'specs.recovery.create', body: { withTests: false, withCovered: false } })
      expect(one!.key).toBeTruthy()
    })
  }, 60_000)

  test('several repositories: the code of the old system is not ticked, and what is ticked is sent with the documents that are not', async () => {
    await open('/?of=several&words', async (page) => {
      const ticks = () => page.locator('[data-start-repository]').evaluateAll((all) => all.map((one) => [(one as HTMLElement).dataset.startRepository, (one.matches('input') ? (one as HTMLInputElement) : one.querySelector('input')!).checked]))
      expect(await ticks()).toEqual([[APP_CODE.fullName, true], [OLD_CODE.fullName, false], [SHOP_CODE.fullName, true]])
      // the scan cannot be read and the description is always read: neither has a box
      expect(await page.locator('[data-start-document]').count()).toBe(DOCUMENTS.length)
      expect(await page.locator('[data-start-why]').getAttribute('data-start-why')).toBe('no_text')
      await page.getByRole('checkbox', { name: APP_CODE.fullName }).click()
      await page.getByRole('checkbox', { name: /Handbook\.pdf/ }).click()
      await page.getByRole('checkbox', { name: /Meeting of 10 December/ }).click()
      await page.getByRole('textbox').first().fill('12.5')
      await go(page)
      await said(page, 'started')
      expect((await sent(page))[0]!.body).toEqual({
        withTests: false, withCovered: false, withUnused: false, repositoryIds: [SHOP_CODE.id], leaveOut: { files: [DOCUMENTS[1]!.id], sources: [DOCUMENTS[2]!.id] },
        budgetUsd: 12.5, model: 'recommended', mayBeWeaker: false,
      })
    })
  }, 60_000)

  test('it says before the press that nothing is written yet and what reading may cost, in no word of the machinery', async () => {
    await open('/?words', async (page) => {
      const text = await page.locator('main').innerText()
      for (const words of ['Without a budget it stops at $2.00 to $25.00', 'Nothing is written before you say so']) expect(text).toContain(words)
      expect(text).not.toMatch(/\bareas?\b|\brecover|\breverse/i)
      await page.locator('[data-model-word-choice]').click()
      await page.locator('[data-model-word-menu] [data-model-word="strong"]').click()
      await page.locator('[data-recovery-weaker]').check()
      await go(page)
      await said(page, 'started')
      expect((await sent(page))[0]!.body).toMatchObject({ model: 'strong', mayBeWeaker: true })
    })
  }, 60_000)

  test('nothing ticked: it says so at the code, moves the focus there and sends nothing', async () => {
    await open('/?of=several', async (page) => {
      for (const name of [APP_CODE.fullName, SHOP_CODE.fullName]) await page.getByRole('checkbox', { name }).click()
      await go(page)
      await page.locator('[data-start-code] .text-destructive').waitFor()
      expect(await page.evaluate(() => document.activeElement?.closest('[data-start-code]') !== null)).toBe(true)
      expect(await sent(page)).toEqual([])
      await page.getByRole('checkbox', { name: SHOP_CODE.fullName }).click()
      await go(page)
      await said(page, 'started')
    })
  }, 60_000)

  test('code that is no longer in its Git connection: it says so before the press, and how to go on instead of a run that reads nothing', async () => {
    await open('/?of=gone', async (page) => {
      await page.locator('[data-start-known] [data-start-gone]').waitFor()
      await go(page)
      expect(await page.locator('[data-start-code] .text-destructive').innerText()).toContain('to go on with the documents alone')
      expect(await page.evaluate(() => document.activeElement?.hasAttribute('data-start-known'))).toBe(true)
      expect(await sent(page)).toEqual([])
    })
  }, 60_000)

  test('for a system that is replaced: a name, the code that has none, and no budget', async () => {
    await open('/?of=several', async (page) => {
      await page.locator('[data-start-for="old"]').click()
      expect(await page.locator('[data-start-repository]').evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.startRepository))).toEqual([APP_CODE.fullName, SHOP_CODE.fullName])
      expect(await page.locator('[data-start-old] a').innerText()).toBe('Order desk')
      expect(await page.locator('[data-start-text], [data-recovery-amount]').count()).toBe(0)
      await go(page)
      expect(await sent(page)).toEqual([])
      const name = page.locator('input[aria-invalid="true"]')
      await name.fill('Till of 1994')
      await page.getByRole('checkbox', { name: APP_CODE.fullName }).click()
      await go(page)
      await page.waitForFunction(() => window.location.pathname.includes('/old-systems/') || window.location.pathname.includes('old'))
      expect(await sent(page)).toEqual([expect.objectContaining({ name: 'specs.oldSystem.create', body: { name: 'Till of 1994', repositoryIds: [SHOP_CODE.id] } })])
    })
  }, 60_000)

  test('a product without code: documents alone, nothing of an old system', async () => {
    await open('/?of=new', async (page) => {
      expect(await page.locator('[data-start-purpose], [data-start-more]').count()).toBe(0)
      expect(await page.locator('[data-start-does]').innerText()).not.toMatch(/code/i)
      // WHL-7: the pages come in the project's language, whatever language the brief has, and here somebody can still change it
      expect(await page.locator('[data-start-language="de"]').innerText()).toContain('German')
      expect(await page.locator('[data-start-language] a').getAttribute('href')).toBe('/o/acme-dev/specs/SHOP/settings/templates?tab=change')
      await page.getByRole('checkbox', { name: /Brief\.md/ }).click()
      await go(page)
      await said(page, 'started')
      expect((await sent(page))[0]!.body).toEqual({ leaveOut: { files: [DOCUMENTS[0]!.id], sources: [] } })
    })
  }, 60_000)

  test('a brief in another language than the project: the start says so, and one press changes it', async () => {
    await open('/?of=otherLanguage', async (page) => {
      const says = page.locator('[data-writes-in]')
      expect(await says.innerText()).toMatch(/is in German, but the agent will write in English/)
      // one sentence about the language, not two
      expect(await page.locator('[data-start-language]').count()).toBe(0)
      await says.getByRole('button', { name: 'Write in German' }).focus()
      await page.keyboard.press('Enter')
      await said(page, 'stale')
      // the answer stands where the question was, and whoever uses the keys goes on from there
      expect(await says.innerText()).toBe('The agent writes in German.')
      expect(await page.locator('[data-start-language="de"]').innerText()).toContain('German')
      expect(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.writesInChosen)).toBe('')
      expect(await sent(page)).toEqual([expect.objectContaining({ name: 'specs.writingStandard.put', body: expect.objectContaining({ language: 'de', expected: expect.objectContaining({ language: 'en' }) }) })])
    })
    // whoever may not change it reads who may
    await open('/?of=otherLanguage&as=editor', async (page) => {
      expect(await page.locator('[data-writes-in]').innerText()).toContain('Whoever runs the project can change it')
      expect(await page.locator('[data-writes-in] button').count()).toBe(0)
    })
  }, 60_000)

  test('nothing connected, no agent, no machine: each is named with the way to get it, and there is no button that would fail', async () => {
    for (const [of, missing, links] of [
      ['nothing', 'source', ['[data-start-connect]', '[data-start-add]', '[data-start-describe]']],
      ['noAgent', 'agent', []],
      ['noMachines', 'machines', []],
      ['allMissing', 'source agent', ['[data-start-connect]']],
    ] as const) {
      await open(`/?of=${of}`, async (page) => {
        expect(await page.locator('[data-start-missing]').getAttribute('data-start-missing')).toBe(missing)
        expect(await page.locator('[data-start-go]').count()).toBe(0)
        for (const link of links) expect(await page.locator(`[data-start-missing] ${link}`).count()).toBe(1)
        if (missing.includes('agent')) expect(await page.locator('[data-start-missing]').innerText()).toContain('AI')
      })
    }
    // who may not connect code is not sent to a page that refuses
    await open('/?of=nothing&as=editor', async (page) => {
      expect(await page.locator('[data-start-connect], [data-start-describe]').count()).toBe(0)
      expect(await page.locator('[data-start-add]').count()).toBeGreaterThan(0)
    })
  }, 60_000)

  test('an editor is not asked for an amount; who may start none reads what it does and who may', async () => {
    await open('/?as=editor', async (page) => {
      expect(await labels(page)).toEqual(['radio', 'radio'])
      // whoever may not change the language reads it only
      expect(await page.locator('[data-start-language="en"]').count()).toBe(1)
      expect(await page.locator('[data-start-language] a').count()).toBe(0)
    })
    await open('/?as=viewer', async (page) => {
      expect(await page.locator('[data-start-does] li').count()).toBe(4)
      expect(await page.locator('[data-start-who]').innerText()).toContain('Eddie or Olivia')
      expect(await page.locator('button, input').count()).toBe(0)
    })
    await open('/?as=viewer&nobody', async (page) => expect(await page.locator('[data-start-who]').getAttribute('data-start-who')).toBe('0'))
  }, 60_000)

  test('pages of an earlier run that wait: how many, that they would be written once more, and the way to them; not for a system that is replaced', async () => {
    await open('/?of=waiting', async (page) => {
      const note = page.locator('[data-start-waiting]')
      expect((await note.innerText()).replace(/\s+/g, ' ')).toBe('1,037 pages of an earlier run are not in the project yet A new run knows only the pages of the project, so it writes these once more, and that costs the same again. Take over first what you want to keep. Read them')
      expect(await note.getByRole('link').getAttribute('href')).toBe(`/o/acme-dev/specs/SHOP/take-over?run=${STARTS.waiting.waiting.runId}`)
      await page.locator('input[type="radio"]').nth(1).check()
      expect(await note.count()).toBe(0)
    })
    await open('/', async (page) => expect(await page.locator('[data-start-waiting]').count()).toBe(0))
  }, 60_000)

  test('tickets are read too: one sentence for each tracker, with no choice, and none where there is none', async () => {
    await open('/?of=tickets', async (page) => {
      expect(await page.locator('[data-start-tickets]').allInnerTexts()).toEqual([
        'Jira SHOP, 1,240 tickets. The agents read those that belong to a page while they write it.',
        'Jira APP, 1 ticket. The agents read it if it belongs to a page that they write.',
        'Azure DevOps, 40 tickets. The agents read those that belong to a page while they write it.',
      ])
      expect(await page.locator('[data-start-tickets] input').count()).toBe(0)
    })
    await open('/?of=many', async (page) => {
      await page.locator('[data-start-read]').first().waitFor()
      expect(await page.locator('[data-start-tickets]').count()).toBe(0)
    })
  }, 60_000)

  test('thirty documents: the first of them, a search, and the rest at once', async () => {
    await open('/?of=many', async (page) => {
      const rows = page.locator('[data-start-read]')
      expect(await rows.count()).toBe(8)
      await page.locator('[data-start-search]').fill('page 3')
      // 3, 13, 23 and 30
      await rows.nth(4).waitFor({ state: 'detached' })
      expect(await rows.count()).toBe(4)
      // the buttons count for what is found
      await page.locator('[data-start-take="none"]').click()
      await page.locator('[data-start-search]').fill('')
      await page.locator('[data-start-all]').click()
      expect(await rows.count()).toBe(30)
      expect(await page.locator('[data-start-document]').evaluateAll((all) => all.filter((one) => !(one.matches('input') ? (one as HTMLInputElement) : one.querySelector('input')!).checked).length)).toBe(4)
      await page.waitForFunction(() => document.activeElement?.closest('[data-start-read]') !== null)
      await page.locator('[data-start-search]').fill('nothing like this')
      await page.getByRole('status').filter({ hasText: /./ }).waitFor()
      expect(await rows.count()).toBe(0)
    })
  }, 60_000)

  test('as many documents as there can be: the form is there within a second, and all of them after one press', async () => {
    await open('/?of=most', async (page) => {
      const took: number[] = []
      for (let i = 0; i < 20; i++) {
        await page.goto(page.url(), { waitUntil: 'commit' })
        // from the first line of the page to the one in which the rows are there
        took.push(await page.evaluate(async () => {
          while (!document.querySelector('[data-start-read]')) await new Promise(requestAnimationFrame)
          return performance.now()
        }))
      }
      // (a second is what it may take on a calm machine; this one may have other tests beside it)
      expect(took.sort((a, b) => a - b)[18]!).toBeLessThan(2_000)
      const all = await page.evaluate(async () => {
        const began = performance.now()
        ;(document.querySelector('[data-start-all]') as HTMLElement).click()
        while (document.querySelectorAll('[data-start-read]').length < 500) await new Promise(requestAnimationFrame)
        return performance.now() - began
      })
      expect(all).toBeLessThan(1_000)
      if (process.env.SAY_TIMES) console.log('start form', took[18], 'all', all)
    })
  }, 60_000)

  test('a double press starts one run; an answer that got lost is asked for with the same key; somebody was faster', async () => {
    await open('/', async (page) => {
      await page.evaluate(() => { const { made } = window as unknown as InPage; made.before = () => new Promise<void>((resolve) => { made.letGo = resolve }) })
      await page.locator('[data-start-go]').dblclick()
      expect(await page.locator('[data-start-go]').isDisabled()).toBe(true)
      expect((await sent(page)).length).toBe(1)
      await page.evaluate(() => { const { made } = window as unknown as InPage; made.before = undefined; made.letGo?.() })
      await said(page, 'started')
    })
    await open('/', async (page) => {
      await page.evaluate(() => { const { made } = window as unknown as InPage; made.before = () => { made.before = undefined; throw Object.assign(new Error('no line'), { code: 'network', status: 0 }) } })
      await go(page)
      await page.locator('[role="alert"]').waitFor()
      await go(page)
      await said(page, 'started')
      const [one, two] = await sent(page)
      expect(two!.key).toBe(one!.key!)
    })
    await open('/?refused', async (page) => {
      await go(page)
      await said(page, 'stale')
      expect(await page.locator('[role="alert"]').innerText()).toContain('run')
    })
  }, 60_000)

  test('what was typed is there after a reload, and gone once it was sent', async () => {
    await open('/?of=several', async (page) => {
      await page.getByRole('checkbox', { name: OLD_CODE.fullName }).click()
      await page.locator('[data-recovery-amount]').fill('9')
      await page.reload()
      await page.locator('[data-start-form]').waitFor()
      expect(await page.locator('[data-recovery-amount]').inputValue()).toBe('9')
      expect(await page.getByRole('checkbox', { name: OLD_CODE.fullName }).isChecked()).toBe(true)
      await go(page)
      await said(page, 'started')
      await page.reload()
      await page.locator('[data-start-form]').waitFor()
      expect(await page.locator('[data-recovery-amount]').inputValue()).toBe('')
    })
  }, 60_000)

  test('with the keys alone, from the first question to the start', async () => {
    await open('/?of=several', async (page) => {
      await page.locator('[data-start-for="product"]').focus()
      for (const name of [APP_CODE.fullName, OLD_CODE.fullName]) {
        await page.keyboard.press('Tab')
        expect(await page.evaluate(() => (document.activeElement as HTMLInputElement).labels?.[0]?.textContent ?? '')).toContain(name)
      }
      await page.keyboard.press('Space')
      await page.locator('[data-recovery-amount]').focus()
      await page.keyboard.press('Enter')
      await said(page, 'started')
      expect((await sent(page))[0]!.body).not.toHaveProperty('repositoryIds')
    })
  }, 60_000)
})
