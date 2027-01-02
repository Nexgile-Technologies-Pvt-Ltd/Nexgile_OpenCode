/**
 * The walk of the administrator of a large organisation (FIN-3, #2089), with Studio, two real Runtimes and four people:
 *
 * - The administrator: who may approve refunds in Kiel, since when, and who decided that; what one person sees; which Runtimes there are.
 * - Finance: approves a refund, makes the budget of Europe larger with a reason, and takes the cost along as a file.
 * - The auditor: from the letter to the booking, the proof that the record is whole, and who had which role on a day.
 * - Every role tries the pages of every other one, and nobody of one unit sees something of the other.
 * - A Runtime stands still, and the administrator leaves the company on that day.
 *
 * The company is made by support/company.ts. Data protection's page of what leaves the network is walked in runtimes.e2e.ts.
 */
import { readFile } from 'node:fs/promises'
import type { Browser, Page } from '@playwright/test'
import { savedAt } from '../support/downloads.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { chooseForMember } from '../support/member-row.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { ADMIN, AUDITOR, EDITOR, FINANCE, foundCompany, openConsole, PRIVATE, releaseBuild, tokenOf, type Company, type Place } from './support/company.ts'
import { as as asProgram } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps } from './support/studio.ts'

const GROUPS = ['org', 'obs', 'opn', 'saf', 'lib', 'qua'] as const
const SOON = { timeout: 20_000 }
const WHY_LEAD = 'Mia leads finance in Kiel from today'
const WHY_BUDGET = 'Two more desks from January'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes switches, which the staging run may not')
  await openStudio(page.request, org)
  for (const group of GROUPS) await setGaps(page.request, org, group, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  for (const group of GROUPS) await setGaps(page.request, org, group, false)
  await leaveStudio(page, org)
})

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const main = (page: Page) => page.getByRole('main')
const h1 = (page: Page) => page.getByRole('heading', { level: 1 }).first()
async function inStudio<T>(browser: Browser, email: string, use: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    await signInAs(page, email)
    return await use(page)
  } finally {
    await context.close()
  }
}
/** The pages of the Console of an area, with the heading of each. */
const PAGES: Record<string, string> = {
  overview: '', inbox: 'Inbox', runs: 'Runs', quality: 'Quality', agents: 'Agents', releases: 'Releases', cost: 'Use', problems: 'Problems', starts: 'Starts', tools: 'Changed tools', sources: 'Changed sources',
  connections: 'Connections', pages: 'Approved documents', alerts: 'Alerts', changes: 'Changes', access: 'People and keys', 'access/roles': 'Who had which role, and when',
}
/** What a person whose only role is one of the package has: what waits for them and what they took part in. */
const OF_FINANCE = ['inbox', 'runs', 'starts', 'tools', 'sources', 'pages', 'alerts']
const NOBODY = 'You have no role here yet'
const OTHER_ROLE = 'Your role does not show this page'
async function expectPages(page: Page, { address, area }: Place, title: (path: string) => string): Promise<void> {
  for (const path of Object.keys(PAGES)) {
    await page.goto(`${address}/areas/${area}/${path}`)
    await expect(h1(page), `${path} in ${area}`).toHaveText(title(path))
  }
}

test('an administrator, finance and an auditor of a large company find what they ask for, and nobody of one unit sees the other', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.setTimeout(600_000)
  page.setDefaultTimeout(30_000)
  // the page about somebody who is gone
  consoleGuard.allow(/status of 404/)
  const people = {
    eddie: await addMember(org, EDITOR, 'editor'), mia: await addMember(org, FINANCE, 'editor'),
    adam: await addMember(org, ADMIN, 'admin'), victor: await addMember(org, AUDITOR, 'viewer'),
  }
  const olivia = platformClient(page.request)
  const studio = (rest: string) => `/o/${org.slug}/studio${rest}`
  let company: Company | null = null
  try {
    company = await foundCompany(page, org, people)
    const { kiel, austin, europe, americas, project } = company
    const release = await asProgram(FINANCE, async (his) => releaseBuild(page, org, company!, { token: await tokenOf(his, org, 'Build server'), version: '1.1.0', number: 411, message: 'Limit of a refund', base: 1 }))
    expect(release).toBeTruthy()
    await Promise.all([kiel, austin].map((place) => place.tell('install', { package: 'refund' })))
    await austin.tell('letter', { amount: '40.00' })
    const large = await kiel.tell<{ runId: string }>('letter', { amount: '900.00', invoice: 'inv-1002' })
    const [adam, mia, victor, eddie] = [await openConsole(browser, kiel, ADMIN), await openConsole(browser, kiel, FINANCE), await openConsole(browser, kiel, AUDITOR), await openConsole(browser, kiel, EDITOR)]

    await test.step('Who may approve refunds in Kiel, since when, and who decided that?', async () => {
      // Mia is nobody there yet, and the page tells her whom to ask, with what
      await mia.goto(`${kiel.address}/areas/kiel/inbox`)
      await expect(h1(mia)).toHaveText(NOBODY)
      await expect(main(mia)).toContainText(FINANCE)
      await adam.goto(`${kiel.address}/areas/kiel/access`)
      await adam.getByLabel('Email address of the person').fill(FINANCE)
      await adam.getByRole('button', { name: 'Find' }).click()
      await adam.getByRole('button', { name: 'Give a role to Mia Member' }).first().click()
      const dialog = adam.getByRole('dialog', { name: 'Give a role to Mia Member' })
      await dialog.getByLabel('Role').selectOption('finance-lead')
      await dialog.getByRole('textbox', { name: 'Why?' }).fill(WHY_LEAD)
      await dialog.getByRole('button', { name: 'Give the role' }).click()
      await expect(main(adam)).toContainText('Mia Member has the role “finance-lead” now.')
      await adam.getByRole('link', { name: 'Who had which role, and when' }).click()
      const row = adam.getByRole('table', { name: 'Who had which role, and when' }).getByRole('row').filter({ hasText: 'finance-lead' })
      await expect(row).toHaveCount(1)
      for (const words of ['Mia Member', 'given by Adam Admin', WHY_LEAD, 'has it now']) await expect(row).toContainText(words)
      await expectNoSeriousViolations(adam)
      await shot(adam, 'roles-in-kiel')
    })

    await test.step('Finance decides, and makes the budget larger with a reason', async () => {
      await mia.goto(`${kiel.address}/areas/kiel/inbox`)
      await mia.getByRole('link', { name: 'Book a refund: EUR 900.00' }).click()
      const yes = mia.getByRole('button', { name: 'Book a refund: EUR 900.00' })
      // a press in the first moment does not count: the page may just have come under the finger
      await expect(async () => {
        await yes.click({ timeout: 1000 }).catch(() => {})
        await expect(main(mia)).toContainText('You said yes to “Book a refund: EUR 900.00”.', { timeout: 1500 })
      }).toPass(SOON)
      const budgetOf = async (their: Page, to: string) => {
        await their.goto(studio(`/units/${europe.id}`))
        await expect(their.locator('[data-unit-title]')).toHaveText('Europe', SOON)
        await their.locator('[data-rule-change="monthUsd"]').click()
        await their.locator('[data-rule-budget]').fill(to)
        await their.locator('dialog[open]').getByLabel(en('studio.unit.rule.why')).fill(WHY_BUDGET)
        await their.locator('[data-rule-save]').click()
      }
      // whoever looks after a unit cannot have more than was given to it: that is for whoever gave it
      await inStudio(browser, FINANCE, async (hers) => {
        await budgetOf(hers, '80')
        await expect(hers.locator('dialog[open]')).toContainText('The budget above is 50 USD a month')
      })
      await inStudio(browser, ADMIN, async (his) => {
        await budgetOf(his, '80')
        await expect(his.locator('[data-rule-by]').filter({ hasText: WHY_BUDGET })).toContainText('Adam Admin')
      })
      await inStudio(browser, FINANCE, async (hers) => {
        await hers.goto(studio(`/units/${europe.id}`))
        await expect(hers.locator('[data-rule-by]').filter({ hasText: WHY_BUDGET })).toContainText('Adam Admin', SOON)
        await expectNoSeriousViolations(hers)
        await shot(hers, 'unit-europe')
        // the page over all Runtimes shows her Europe and nothing else
        await hers.goto(studio('/all-runtimes'))
        await expect(hers.locator('[data-line]').filter({ hasText: 'kiel' })).toHaveCount(1, SOON)
        expect((await hers.locator('body').innerHTML()).toLowerCase()).not.toContain('austin')
      })
      const budget = (await olivia.call('audit.list', { params: { orgId: org.id }, query: { limit: 100 } })).items.find(({ action, details }) => action === 'studio.unit.rules_written' && JSON.stringify(details).includes(WHY_BUDGET))
      expect(budget, 'who made it larger, and why, is on the record').toBeTruthy()
    })

    await test.step('The auditor follows one refund from the letter to the booking', async () => {
      await victor.goto(`${kiel.address}/areas/kiel/runs/${large.runId}`)
      await expect(main(victor)).toContainText('Done', SOON)
      await victor.getByRole('button', { name: 'Check the record' }).click()
      await expect(victor.getByText(/^All \d+ events are as they were written\./)).toBeVisible()
      await shot(victor, 'run')
      await victor.getByRole('link', { name: 'English' }).click()
      for (const words of ['You get 900.00 euros back for the invoice inv-1002.', 'was asked and said yes: “Book a refund”', 'Mia Member', 'refund 1.1.0']) await expect(victor.locator('body')).toContainText(words)
      await victor.goto(`${kiel.address}/areas/kiel/releases`)
      await main(victor).getByRole('link', { name: /1\.1\.0/ }).first().click()
      await expect(main(victor)).toContainText(`Released by${ADMIN}`)
      // whoever only looks changes nothing
      await expect(main(victor).getByRole('button', { name: /activate|take back|stop|install/i })).toHaveCount(0)
      await victor.goto(`${kiel.address}/areas/kiel/access`)
      await expect(victor.getByRole('button', { name: /^Give a role|^Take back|has left$/ })).toHaveCount(0)
    })

    await test.step('The cost of the month, on the page and as a file', async () => {
      await adam.goto(`${kiel.address}/areas/kiel/cost`)
      const total = main(adam).getByRole('table').first()
      await expect(total).toBeVisible()
      const [file] = await Promise.all([adam.waitForEvent('download'), main(adam).getByRole('link', { name: 'Save as CSV' }).click()])
      const rows = (await readFile(await savedAt(file), 'utf8')).trim().split(/\r?\n/)
      expect(rows.length).toBeGreaterThan(1)
      await shot(adam, 'cost')
    })

    await test.step('Every role tries the pages of every other one', async () => {
      const looks = (area: string) => (path: string) => PAGES[path] || area
      await Promise.all([
        expectPages(adam, kiel, looks('Kiel')),
        expectPages(victor, kiel, looks('Kiel')),
        expectPages(mia, kiel, (path) => (OF_FINANCE.includes(path) ? PAGES[path]! : OTHER_ROLE)),
        expectPages(eddie, kiel, () => NOBODY),
      ])
      const abroad = await Promise.all([openConsole(browser, austin, FINANCE), openConsole(browser, austin, EDITOR)])
      for (const one of abroad) await expectPages(one, austin, () => NOBODY)
      // Eddie looks after the Americas. In Studio nothing says that there is a Europe with people, a budget and a private project
      const secrets = ['Europe', europe.id, 'Kiel', kiel.runtimeId, PRIVATE, project.id]
      await inStudio(browser, EDITOR, async (his) => {
        for (const rest of ['', '/agents', '/store', '/units', `/units/${europe.id}`, '/access', `/access/people/${people.mia}`, '/runtimes', '/all-runtimes', '/programs', '/content-rules', '/texts', '/skills', `/projects/${project.id}`, `/projects/${project.id}/releases`, `/projects/${project.id}/members`]) {
          await his.goto(studio(rest))
          await expect(h1(his)).toBeVisible(SOON)
          await expect(main(his).locator(':is([class*="animate-pulse"], [class*="animate-spin"])')).toHaveCount(0, SOON)
          const seen = await main(his).innerHTML()
          // the number that they typed themselves can stand in the page
          for (const secret of secrets.filter((one) => !rest.includes(one))) expect(seen.includes(secret), `${secret} on ${rest || 'the first page'}`).toBe(false)
        }
        await his.goto(studio('/all-runtimes'))
        await expect(his.locator('[data-line]').filter({ hasText: 'austin' })).toHaveCount(1, SOON)
        // the Runtime of the Americas runs a release of the private project: nothing of it is named, and the page does not say that nothing is there
        const lines = await main(his).innerHTML()
        for (const secret of secrets) expect(lines.includes(secret), `${secret} beside the Runtime that runs it`).toBe(false)
        await expect(main(his)).toContainText(en('studio.allRuntimes.note.seen'))
        await his.goto(studio('/runtimes'))
        await expect(his.locator('[data-runtime-area="austin"]')).toContainText(en('studio.runtimes.areas.nothingActiveSeen'), SOON)
      })
      // the other way round: Mia and the Americas
      await inStudio(browser, FINANCE, async (hers) => {
        for (const rest of ['', '/agents', '/units', `/units/${americas.id}`, '/runtimes', '/all-runtimes', '/programs', `/projects/${company!.complaints.id}`]) {
          await hers.goto(studio(rest))
          await expect(h1(hers)).toBeVisible(SOON)
          await expect(main(hers).locator(':is([class*="animate-pulse"], [class*="animate-spin"])')).toHaveCount(0, SOON)
          const seen = await main(hers).innerHTML()
          for (const secret of ['Americas', americas.id, 'Austin', austin.runtimeId, 'Complaints', company!.complaints.id].filter((one) => !rest.includes(one))) expect(seen.includes(secret), `${secret} on ${rest || 'the first page'}`).toBe(false)
        }
      })
    })

    await test.step('The administrator sees both, and what one person may do', async () => {
      await inStudio(browser, ADMIN, async (his) => {
        await his.goto(studio('/all-runtimes'))
        for (const area of ['kiel', 'austin']) await expect(his.locator('[data-line]').filter({ hasText: area })).toHaveCount(1, SOON)
        await shot(his, 'all-runtimes')
        await expectNoSeriousViolations(his)
        await his.setViewportSize({ width: 390, height: 844 })
        await expectNoSidewaysScroll(his, 'all Runtimes at 390')
        await his.setViewportSize({ width: 1280, height: 900 })
        await his.goto(studio(`/access/people/${people.mia}`))
        await expect(his.locator('[data-studio-person][data-ready]')).toBeVisible(SOON)
        await expect(his.locator('[data-person-project]').filter({ hasText: PRIVATE })).toHaveCount(1)
        await shot(his, 'mia')
      })
    })

    await test.step('A Runtime stands still: its people hear nothing wrong elsewhere, and it comes back with what it had', async () => {
      await austin.tell('stop')
      const other = await kiel.tell<{ state: string }>('letter', { amount: '20.00' })
      expect(other.state).toBe('done')
      await austin.tell('start')
      const after = await austin.tell<{ state: string }>('letter', { amount: '30.00', invoice: 'inv-1002' })
      expect(after.state).toBe('done')
    })

    await test.step('The administrator leaves the company on that day', async () => {
      // Mia follows Adam in Kiel, and ends the roles of Adam there. Somebody has to look after the area first
      await adam.goto(`${kiel.address}/areas/kiel/access`)
      await adam.getByRole('button', { name: 'Give a role to Mia Member' }).first().click()
      const dialog = adam.getByRole('dialog', { name: 'Give a role to Mia Member' })
      await dialog.getByLabel('Role').selectOption('Administrator')
      await dialog.getByRole('textbox', { name: 'Why?' }).fill('Adam leaves today')
      await dialog.getByRole('button', { name: 'Give the role' }).click()
      await expect(main(adam)).toContainText('Mia Member has the role “Administrator” now.')
      await mia.goto(`${kiel.address}/areas/kiel/access`)
      const his = mia.getByRole('listitem').filter({ hasText: ADMIN }).first()
      await his.getByRole('button', { name: 'Adam Admin has left' }).click()
      await his.getByRole('button', { name: 'Take every role away' }).click()
      await expect(main(mia)).toContainText('Adam Admin has no role in this area any more.')
      await adam.goto(`${kiel.address}/areas/kiel/runs`)
      await expect(h1(adam)).toHaveText('There is no such area, or you have no role in it')

      // The Owner takes Adam out of the organisation, after a look at what needs somebody else
      await page.goto(studio(`/access/people/${people.adam}`))
      await expect(page.locator('[data-person-card="leaves"]')).toBeVisible(SOON)
      await page.locator('[data-person-way="members"]').click()
      const row = page.getByRole('row').filter({ hasText: ADMIN })
      await chooseForMember(row, 'remove', row.getByRole('button', { name: 'Remove Adam Admin' }))
      await page.getByRole('dialog').or(page.getByRole('alertdialog')).getByRole('button', { name: 'Remove', exact: true }).click()
      await expect(row).toHaveCount(0)
      await page.goto(studio(`/access/people/${people.adam}`))
      await expect(page.locator('[data-person-gone]')).toBeVisible()
      await inStudio(browser, ADMIN, async (gone) => {
        await gone.goto(studio(''))
        await expect(gone.locator('body')).toContainText('Page not found')
      })
      // what Adam decided stays on the record, with the name
      await victor.goto(`${kiel.address}/areas/kiel/access/roles?search=${encodeURIComponent(FINANCE)}`)
      await expect(victor.getByRole('table', { name: 'Who had which role, and when' })).toContainText('given by Adam Admin')
    })
  } finally {
    await company?.close()
  }
})
