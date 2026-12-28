/** A document of a knowledge base (KBS-2, #1995): as it is now, and as an old run read it. */
import type { Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'

const AREA = 'scriptorium'
const main = (page: Page) => page.getByRole('main')
const NAME = 'rules/late orders & more'
const text = (percent: number) => `# Late delivery\n\nAn order that comes more than ten days late is refunded with ${percent} percent of its price.`
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)

/** A base of its own for the test: version 1 says 20 percent, version 2 says 30. */
async function baseOf(bench: Bench, needsApproval = false): Promise<{ id: string; address(version: number | null): string }> {
  const id = `rules-${Math.random().toString(36).slice(2, 8).replace(/^\d/, 'r')}`.replace(/-(\d)/g, '-r$1')
  const put = (percent: number) => [{ key: NAME, title: 'Rules for <b>refunds</b> 🧾', text: text(percent), changedOn: '2027-01-04T08:00:00Z' }]
  await bench.tell('base', { area: AREA, id, needsApproval, searchers: ['support'], changes: [put(20), put(30)] })
  return { id, address: (version) => `${bench.address}/areas/${AREA}/knowledge-bases/${id}/document?${new URLSearchParams({ name: NAME, ...(version === null ? {} : { version: String(version) }) })}` }
}

test('the record of an old run opens the document as the agent read it, and from there it goes to what it says now', async ({ page, context, bench }) => {
  const base = await baseOf(bench)
  const document = { page: 'x', title: 'Rules for <b>refunds</b> 🧾', address: base.address(1), version: '1', changedAt: '2027-01-04T08:00:00Z', why: null, approval: null }
  const { id } = await bench.tell('run', {
    area: AREA,
    events: [
      { type: 'run.started', v: 1, workflow: 'refund', startedBy: { kind: 'person', id: 'person-1' }, input: {} },
      { type: 'step.started', v: 1, step: 'look', kind: 'read' },
      { type: 'action.asked', v: 1, requestKey: 'look', step: 'look', tool: { kind: 'read', id: 'find-rule' }, agentId: null, forPerson: null, input: { question: 'late' }, undoes: null },
      { type: 'action.done', v: 3, requestKey: 'look', receipt: 'look', output: [], allowedBy: [], saw: null, notes: [], documents: [document, { ...document, title: 'Elsewhere', address: 'https://example.com/areas/x' }] },
      { type: 'step.finished', v: 1, step: 'look', result: 'done', output: null, problem: null, observationIds: [] },
      { type: 'run.finished', v: 1, result: 'done', output: {}, problem: null, costUsd: '0.00' },
    ],
  })
  await bench.signInAs(context, 'Audrey Auditor', { [AREA]: ['auditor', 'support'] })
  await page.goto(`${bench.address}/areas/${AREA}/runs/${id}`)
  await page.getByRole('link', { name: '“Rules for <b>refunds</b> 🧾” as it was then' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Rules for <b>refunds</b> 🧾' })).toBeFocused()
  await expect(main(page)).toContainText('This is what version 1 said. Version 2 answers now.')
  await expect(main(page)).toContainText('refunded with 20 percent')
  await expect(main(page)).toContainText(`Version 1 of the knowledge base “${base.id}” · changed on 4 Jan 2027`)
  // a document of another place has no page of ours, so nothing leads there
  await expect(page.getByRole('link', { name: /Elsewhere/ })).toHaveCount(0)

  await page.getByRole('link', { name: 'See what it says now' }).click()
  await expect(main(page)).toContainText('refunded with 30 percent')
  await expect(main(page)).not.toContainText('Version 2 answers now')
  await page.goBack()
  await expect(main(page)).toContainText('refunded with 20 percent')
})

test('one document looks right in German, in the dark and on a phone, and its file can be saved', async ({ page, context, bench }) => {
  const base = await baseOf(bench)
  await bench.signInAs(context, 'Mia Member', { [AREA]: ['support'] })
  await page.goto(base.address(1))
  await expect(main(page)).toContainText('20 percent')
  const saved = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Save the file' }).click()
  expect((await saved).suggestedFilename()).toMatch(/\.md$/)
  await page.getByRole('combobox', { name: 'Language' }).selectOption('de')
  await expect(main(page)).toContainText('So stand es in Version 1. Jetzt antwortet Version 2.')
  await expectAccessible(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectAccessible(page)
  for (const width of [1024, 390, 320]) {
    await page.setViewportSize({ width, height: 700 })
    await fits(page)
  }
})

test('what waits for its owner says so, and what is not there says nothing else than what somebody may not read', async ({ page, context, bench, browser }) => {
  const base = await baseOf(bench, true)
  await bench.signInAs(context, 'Ada Admin', { [AREA]: ['administrator', 'support'] })
  await page.goto(base.address(2))
  await expect(main(page)).toContainText('This is version 2. No agent finds it before its owner has approved it.')
  await expect(page.getByRole('link', { name: 'See what it says now' })).toHaveCount(0)
  const words = 'This document is not here, or you may not read it.'
  await page.goto(base.address(9))
  await expect(main(page)).toContainText(words)
  await page.goto(base.address(2).replace('rules%2F', 'other%2F'))
  await expect(main(page)).toContainText(words)
  // one who only searches does not see what waits, and one who has nothing to do with the base sees nothing of it
  const other = await browser.newContext()
  const theirs = await other.newPage()
  for (const role of ['support', 'approver']) {
    await bench.signInAs(other, 'Otto Other', { [AREA]: [role] })
    await theirs.goto(base.address(2))
    await expect(main(theirs)).toContainText(words)
  }
  // the navigation has no page for them yet, and an address without a document leads nowhere
  await expect(theirs.getByRole('navigation', { name: 'Pages' }).getByRole('link', { name: 'Knowledge bases' })).toHaveCount(0)
  await theirs.goto(`${bench.address}/areas/${AREA}/knowledge-bases/${base.id}`)
  await expect(theirs.getByRole('heading', { level: 1 })).toHaveText('There is no such page')
  await other.close()
})

test('where the part is off, there is no such page', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada Admin', { meadow: ['administrator'] })
  await page.goto(`${bench.address}/areas/meadow/knowledge-bases/rules/document?name=x`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('There is no such page')
})
