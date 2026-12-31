/**
 * The walk of a security team (END-3, #2213), with Studio, two real Runtimes and people of two organisations:
 *
 * - A company of three units has six sets of rules for laws and standards in use, a limit for each unit and a secret with a name.
 * - Everybody opens what is not theirs, with the address of somebody who may: Studio by its routes, the Consoles by their pages. Nobody gets it.
 * - Two administrators approve the same draft at the same moment, a unit moves, somebody loses their role while they work, and a text of another unit is searched for.
 * - The secret stands in no page, no table, no log and no report.
 * - The auditor takes the reports for SOC 2 and PCI DSS along.
 *
 * What programs, agents and texts from outside try is in docs/security/agent-tries.md. The company is made by support/company.ts.
 */
import type { APIRequestContext, Browser, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { stack } from '../support/stack.ts'
import { ADMIN, AUDITOR, EDITOR, FINANCE, foundCompany, NO_RULES, openConsole, PRIVATE, type Company, type Place } from './support/company.ts'
import { approveRules, askForRules, rulesNow, rulesPath } from './support/content-rules.ts'
import { runnableExample } from './support/projects.ts'
import { as as withRequest, numbered } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps } from './support/studio.ts'
import { whereTheyStand } from './support/where-words-stand.ts'

const GROUPS = ['org', 'obs', 'opn', 'saf', 'lib', 'qua'] as const
const SETS = ['soc2', 'iso-27001', 'pci-dss', 'gdpr', 'hipaa', 'eu-ai-act'] as const
const OTHER_COMPANY = 'owner@globex.test'
/** It is typed once in this walk, and must stand nowhere afterwards. */
const VALUE = `made-up ${'walk'.repeat(3)} 7Kq2`
const NAME = 'Schlüssel für Ledgerly <b>🔑</b>'

const day = (ago: number): string => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10)
/** The last seven days, with today: what is not over yet is told as it stands until now. */
const WEEK = `from=${day(6)}&to=${day(0)}`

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

const main = (page: Page) => page.getByRole('main')
const dialog = (page: Page) => page.getByRole('dialog')
const ready = (page: Page) => expect(page.locator('[data-content-rules][data-ready]:not([data-saving])')).toBeVisible()
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) })
async function inConsole(browser: Browser, place: Place, email: string, use: (page: Page) => Promise<void>): Promise<void> {
  const page = await openConsole(browser, place, email)
  try {
    page.setDefaultTimeout(30_000)
    await use(page)
  } finally {
    await page.context().close()
  }
}
/** Light and dark, on a desk and on two phones: axe finds nothing, and nothing is wider than the window. */
async function looksRight(page: Page, name: string): Promise<void> {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    await shot(page, `${name}-${colorScheme}`)
  }
  await page.emulateMedia({ colorScheme: 'light' })
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await expectNoSidewaysScroll(page, `${name} at ${width} px`)
    await shot(page, `${name}-${width}`)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
}

test('a security team goes through a company of three units with six sets of rules, and finds no way around a wall', async ({ page, org, addMember, browser, consoleGuard }) => {
  test.setTimeout(600_000)
  page.setDefaultTimeout(30_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  consoleGuard.allow(/status of 40[349]/)
  const people = {
    eddie: await addMember(org, EDITOR, 'editor'), mia: await addMember(org, FINANCE, 'editor'),
    adam: await addMember(org, ADMIN, 'admin'), victor: await addMember(org, AUDITOR, 'viewer'),
  }
  const olivia = platformClient(page.request)
  const at = { orgId: org.id }
  const studio = (rest: string) => `/o/${org.slug}/studio${rest}`
  let company: Company | null = null
  try {
    company = await foundCompany(page, org, people)
    const { kiel, austin, europe, americas, project, complaints } = company
    const { unit: asia } = await olivia.call('studio.units.create', { params: at, body: { name: 'Asia', parentId: null } })
    for (const [unit, monthUsd] of [[americas, '40'], [asia, '10']] as const)
      await olivia.call('studio.units.setRules', { params: { ...at, place: unit.id }, body: { rules: { ...NO_RULES, monthUsd }, was: 0 } })
    await olivia.call('orgs.members.update', { params: { ...at, userId: people.victor }, body: { auditor: true } })

    await test.step('Olivia switches six sets on, and Adam approves them', async () => {
      await page.goto(rulesPath(org, '?view=sets'))
      await ready(page)
      for (const id of SETS) {
        await page.locator(`[data-law="${id}"]`).getByRole('switch').click()
        await dialog(page).locator('[data-rules-set-turn="on"]').click()
        await expect(page.locator(`[data-law="${id}"]`)).toHaveAttribute('data-on', 'true')
        await ready(page)
      }
      await askForRules(page.request, org, 'For the look of the security team.')
      // Olivia asked for it, so she alone is not enough
      await expect(approveRules(page.request, org)).rejects.toMatchObject({ status: 403 })
      await withRequest(ADMIN, async (adam) => {
        // twice at the same moment, from two tabs: one version, and not two
        const both = await Promise.allSettled([approveRules(adam, org), approveRules(adam, org)])
        expect(both.filter(({ status }) => status === 'fulfilled').length).toBeGreaterThanOrEqual(1)
      })
      expect((await rulesNow(page.request, org)).newest!.version.number).toBe(2)
      await page.goto(rulesPath(org))
      await expect(page.locator('[data-rules-badge="good"]')).toHaveText('Version 2 works everywhere', { timeout: 90_000 })
      await page.goto(rulesPath(org, '?view=sets'))
      await ready(page)
      await looksRight(page, 'six-sets')
    })

    await test.step('The three units, each with its people and its limit', async () => {
      await page.goto(studio('/units'))
      for (const name of ['Europe', 'Americas', 'Asia']) await expect(main(page).getByRole('link', { name: new RegExp(name) }).first()).toBeVisible()
      await looksRight(page, 'three-units')
    })

    await test.step('Adam makes a secret with a name in Kiel. Its value is on no page afterwards', async () => {
      await inConsole(browser, kiel, ADMIN, async (adam) => {
        await adam.setViewportSize({ width: 1440, height: 900 })
        await adam.goto(`${kiel.address}/areas/kiel/secrets`)
        await main(adam).getByRole('button', { name: '+ New secret' }).click()
        const box = dialog(adam)
        await box.getByLabel('Name', { exact: true }).fill(NAME)
        await box.getByLabel('Short name').fill('ledgerly-key')
        await box.getByLabel('What it is for').fill('The books of Kiel')
        await box.getByLabel('Looked after by').selectOption('Administrator')
        await box.getByLabel('Reason, for the record').fill('For the look of the security team')
        await box.getByLabel('The value').fill(VALUE)
        // the Console takes no press in the first moment of a form
        await expect(async () => {
          if (await box.isVisible()) await box.getByRole('button', { name: 'Make the secret' }).click()
          await expect(box).toHaveCount(0, { timeout: 3_000 })
        }).toPass({ timeout: 30_000 })
        await expect(main(adam)).toContainText(NAME)
        await shot(adam, 'secrets-of-kiel')
        for (const path of ['secrets', 'secrets/ledgerly-key', 'changes', 'connections', 'overview', 'evidence']) {
          await adam.goto(`${kiel.address}/areas/kiel/${path}`)
          await expect(main(adam).getByRole('heading', { level: 1 })).toBeVisible()
          expect(await adam.content(), path).not.toContain(VALUE)
        }
      })
    })

    await test.step('Everybody asks the routes of Studio for what is not theirs', async () => {
      const get = async (who: APIRequestContext, rest: string) => (await who.get(`${stack.web}/api/v1/orgs/${org.id}/studio${rest}`)).status()
      const REPORT = `/content-rules/report?${WEEK}`
      // what: [Europe, the Americas, Asia, the private project, Eddie's project, the report for a time, who may do what]
      const doors = [`/units/${europe.id}`, `/units/${americas.id}`, `/units/${asia.id}`, `/projects/${project.id}`, `/projects/${complaints.id}`, REPORT, `/access`] as const
      const seen: Record<string, number[]> = {}
      for (const [name, email] of [['Adam', ADMIN], ['Mia', FINANCE], ['Eddie', EDITOR], ['Victor', AUDITOR], ['Grace', OTHER_COMPANY]] as const)
        await withRequest(email, async (who) => void (seen[name] = await Promise.all(doors.map((door) => get(who, door)))))
      seen.Olivia = await Promise.all(doors.map((door) => get(page.request, door)))
      await test.info().attach('who-gets-what.json', { body: JSON.stringify({ doors, seen }, null, 2) })
      const [EUROPE, AMERICAS, ASIA, LETTERS, COMPLAINTS, TIME] = [0, 1, 2, 3, 4, 5]
      for (const name of ['Olivia', 'Adam']) expect.soft([name, seen[name]!.slice(0, 6)]).toEqual([name, [200, 200, 200, 200, 200, 200]])
      // Mia looks after Europe, and Eddie after the Americas: the other two units and their work are not there for them
      expect.soft([EUROPE, AMERICAS, ASIA, LETTERS, COMPLAINTS, TIME].map((door) => seen.Mia![door!])).toEqual([200, 404, 404, 200, 404, 403])
      expect.soft([EUROPE, AMERICAS, ASIA, LETTERS, COMPLAINTS, TIME].map((door) => seen.Eddie![door!])).toEqual([404, 200, 404, 404, 200, 403])
      // the auditor looks at the two units that he was given, and reads the report
      expect.soft([EUROPE, AMERICAS, ASIA, LETTERS, TIME].map((door) => seen.Victor![door!])).toEqual([200, 200, 404, 404, 200])
      // somebody of another company gets one answer for everything, so there is no hint
      expect.soft(new Set(seen.Grace)).toEqual(new Set([404]))
      // and nobody changes what they may only see
      await withRequest(AUDITOR, async (victor) => {
        await expect.soft(platformClient(victor).call('studio.units.rename', { params: { ...at, unitId: europe.id }, body: { name: 'Mine', was: 'Europe' } })).rejects.toMatchObject({ status: 403 })
        await expect.soft(askForRules(victor, org)).rejects.toMatchObject({ status: expect.any(Number) })
      })
    })

    await test.step('A unit moves: whoever looks after the new place sees it, and nobody else does after it went back', async () => {
      const asiaFor = (email: string) => withRequest(email, async (who) => (await who.get(`${stack.web}/api/v1/orgs/${org.id}/studio/units/${asia.id}`)).status())
      const move = (to: string | null, was: string | null) => olivia.call('studio.units.move', { params: { ...at, unitId: asia.id }, body: { to, was } })
      await move(europe.id, null)
      expect([await asiaFor(FINANCE), await asiaFor(EDITOR), await asiaFor(OTHER_COMPANY)]).toEqual([200, 404, 404])
      // a second tab still shows it at the top: the move is refused, and the unit stays where it is
      await expect(move(americas.id, null)).rejects.toMatchObject({ status: 409 })
      await move(null, europe.id)
      expect([await asiaFor(FINANCE), await asiaFor(EDITOR), await asiaFor(OTHER_COMPANY)]).toEqual([404, 404, 404])
    })

    await test.step('Eddie looks for the project of the others on the pages, and finds no word of it', async () => {
      const context = await browser.newContext()
      const his = await context.newPage()
      his.setDefaultTimeout(30_000)
      await signInAs(his, EDITOR)
      for (const path of ['', '/units', `/units/${europe.id}`, `/projects/${project.id}`, '/store', '/runtimes', '/content-rules']) {
        await his.goto(studio(path))
        await expect.soft(main(his).getByRole('heading').first()).toBeVisible()
        await expect.soft(main(his).locator('[aria-busy="true"]')).toHaveCount(0)
        expect.soft(await his.content(), path).not.toContain(PRIVATE)
      }
      // he loses his role while the page is open: the next thing that he does says it
      await olivia.call('orgs.members.update', { params: { ...at, userId: people.eddie }, body: { role: 'viewer' } })
      await expect.soft(platformClient(context.request).call('studio.projects.create', { params: at, body: { title: 'Not any more', files: numbered(runnableExample('refund'), '1.0.0') } })).rejects.toMatchObject({ status: 403 })
      await context.close()
    })

    await test.step('In the Consoles: whoever has a role in one place has none in the other', async () => {
      for (const [email, place, there] of [[EDITOR, kiel, false], [EDITOR, austin, false], [AUDITOR, kiel, true], [ADMIN, austin, true]] as const)
        await inConsole(browser, place, email, async (who) => {
          for (const path of ['secrets', 'access', 'changes']) {
            const answer = who.waitForResponse((response) => response.url().includes(`/api/v1/areas/${place.area}`), { timeout: 5_000 }).then((response) => response.status(), () => 0)
            await who.goto(`${place.address}/areas/${place.area}/${path}`)
            await expect.soft(main(who).getByRole('heading', { level: 1 })).toBeVisible()
            await answer
            if (!there) await expect.soft(main(who)).toContainText('You have no role here yet')
            else await expect.soft(main(who)).not.toContainText('You have no role here yet')
            expect.soft(await who.content()).not.toContain(VALUE)
          }
          // the auditor reads which secrets there are, and changes none
          if (email === AUDITOR) {
            await who.goto(`${place.address}/areas/${place.area}/secrets`)
            await expect.soft(main(who)).toContainText(NAME)
            await expect.soft(main(who).getByRole('button', { name: /New secret|Change|Delete/ })).toHaveCount(0)
          }
        })
    })

    await test.step('The auditor takes the two reports along', async () => {
      await withRequest(AUDITOR, async (victor) => {
        for (const set of ['soc2', 'pci-dss'] as const) {
          const answer = await victor.get(`${stack.web}/api/v1/orgs/${org.id}/studio/content-rules/report/file?${WEEK}&sets=${set}&format=json`)
          expect.soft(answer.status()).toBe(200)
          const text = await answer.text()
          expect.soft(JSON.parse(text).sets.map(({ id }: { id: string }) => id)).toEqual([set])
          expect.soft(text).not.toContain(VALUE)
        }
      })
    })

    await test.step('The value of the secret stands in no table and no log, in both Runtimes and in Studio', async () => {
      // the search does find what has to be there
      expect(await kiel.tell('find', { word: 'ledgerly-key' })).not.toEqual([])
      for (const place of [kiel, austin]) expect(await place.tell('find', { word: VALUE }), place.area).toEqual([])
      const found = await whereTheyStand(org, [org.id, VALUE])
      expect(found[org.id]).toContain('platform-api.log')
      expect(found[VALUE]).toEqual([])
    })
  } finally {
    await company?.close()
  }
})
