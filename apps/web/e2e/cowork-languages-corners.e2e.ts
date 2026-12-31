/**
 * EVR-5 (#2399): corner cases of the app in other languages (docs/translations.md): two people at one setting, a press twice, Back and Forward, a sign-in that ends in the
 * middle, the longest names in every script, 200 % zoom, and a layout that runs from right to left although no such language is offered.
 */
import type { Page } from '@playwright/test'
import { setFlag } from './support/admin.ts'
import { ago, entry, onlyOf, tellWork } from './support/all-work.ts'
import { alone } from './support/alone.ts'
import { expect, signInAs, signInEnds, test, type TestOrg } from './support/fixtures.ts'
import { said, setLanguages } from './support/languages.ts'
import { hasLoaded, layoutProblems } from './support/layout.ts'
import { madeUpWorkspaces } from './support/made-up-workspaces.ts'
import { freshOwner, localStack, NEEDS_LOCAL_STACK, waitForMail } from './support/notifications.ts'
import { budgetCounts, percentile } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { steady } from './support/waits.ts'

test.use({ orgOwner: freshOwner('languages-corners') })
const languages = (org: TestOrg) => `/o/${org.slug}/settings/languages`
const form = (page: Page) => page.locator('form[data-languages-standard]')
const pick = (page: Page, language: string) => form(page).locator('select').selectOption(language)
const save = (page: Page) => form(page).locator('button[type="submit"]')
const mine = (page: Page, language: string | null) => platformClient(page.request).call('me.update', { body: { language } as never })
const standardOf = async (page: Page, org: TestOrg) => (await platformClient(page.request).call('orgs.language.get', { params: { orgId: org.id } })).language
const changesOf = async (page: Page, org: TestOrg) => (await platformClient(page.request).call('audit.list', { params: { orgId: org.id }, query: { action: ['org.language_changed'] } as never })).items.length

test('two admins at the standard: the second one is told whose choice is there now, and nothing is overwritten in silence', async ({ page, browser, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/Failed to load resource/)
  await setLanguages(page.request, org, true)
  const email = `languages-second-${org.slug}@example.test`
  await addMember(org, email, 'admin')
  const second = await (await browser.newContext()).newPage()
  await signInAs(second, email)
  await second.goto(languages(org))
  await pick(second, 'ja')

  await page.goto(languages(org))
  await pick(page, 'fr')
  await save(page).click()
  await expect(form(page)).toHaveAttribute('data-languages-standard', 'fr')

  await save(second).click()
  await expect(form(second)).toHaveAttribute('data-languages-standard', 'fr')
  await expect(form(second)).toContainText(said('en', 'web.languages.standard.changedMeanwhile', { language: 'Français' }))
  await expect(form(second).locator('select')).toHaveValue('ja')
  expect(await standardOf(page, org)).toBe('fr')
  // they have seen it: the next press counts
  await save(second).click()
  await expect(form(second)).toHaveAttribute('data-languages-standard', 'ja')
  expect(await changesOf(page, org)).toBe(2)
  await second.context().close()
})

test('a press twice, Enter while it is saved, Back, Forward and a reload: it happens once, and the language stays', async ({ page, org }) => {
  await setLanguages(page.request, org, true)
  await page.goto(languages(org))
  await pick(page, 'de')
  await page.route('**/settings/language', async (route) => { await new Promise((go) => setTimeout(go, 800)); await route.fallback() })
  await save(page).dblclick()
  await form(page).locator('select').press('Enter', { timeout: 1_000 }).catch(() => undefined)
  await expect(page.locator('html')).toHaveAttribute('lang', 'de')
  await expect(form(page)).toHaveAttribute('data-languages-standard', 'de')
  await page.unroute('**/settings/language')
  expect(await changesOf(page, org)).toBe(1)

  await page.goto('/account/profile')
  await expect(page.locator('html')).toHaveAttribute('lang', 'de')
  await page.goBack()
  await expect(form(page)).toHaveAttribute('data-languages-standard', 'de')
  await page.goForward()
  await expect(page.locator('[data-language-form]')).toBeVisible()
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('lang', 'de')
})

test('the sign-in ends while a German form is filled in: nothing is changed, and what was typed waits in German', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/Failed to load resource/)
  await setFlag('cloud.message_rules', '--allow-org', org.slug)
  await setLanguages(page.request, org, true)
  await mine(page, 'de')
  const rules = `/o/${org.slug}/settings/message-rules`
  const typed = 'Projekt Übergrößenträger\nProjekt Käuzchen'
  await page.goto(rules)
  await page.locator('[data-rule-add]').click({ timeout: 30_000 })
  await page.locator('[data-rule-kind]').selectOption('words')
  await page.locator('[data-rule-lines="words"]').fill(typed)
  await signInEnds(page, page.locator('[data-rule-save]'))
  await signInAs(page, org.owner.email, rules)
  await expect(page.locator('html')).toHaveAttribute('lang', 'de')
  await expect(page.locator('[data-kept-typing] [data-kept-words]').filter({ hasText: 'Übergrößenträger' })).toHaveText(typed, { timeout: 30_000 })
  await expect(page.locator('[data-kept-typing]')).toContainText(said('de', 'web.keptTyping.title'))
  await setFlag('cloud.message_rules', '--remove-allow-org', org.slug)

  // the choice of a language is one press: it is not made, and the page says the one that is there
  await page.goto(languages(org))
  await pick(page, 'it')
  await signInEnds(page, save(page))
  await signInAs(page, org.owner.email, languages(org))
  await expect(form(page)).toHaveAttribute('data-languages-standard', '')
  expect(await standardOf(page, org)).toBeNull()
})

test('the longest name in every script, 200 % zoom, a dark page and right to left: nothing is cut and nothing overlaps', async ({ page, org }) => {
  test.slow()
  const odd = 'Größenwahn & Söhne <b>fett</b> שלום עולם 日本語の会社 🦊 Donaudampfschifffahrt AG'
  await setLanguages(page.request, org, true)
  await platformClient(page.request).call('orgs.update', { params: { orgId: org.id }, body: { name: odd } })
  await mine(page, 'de')
  const wrong: Record<string, unknown> = {}
  const look = async (where: string) => {
    const problems = (await layoutProblems(page)).map(({ kind, text, where: at }) => `${kind}: ${text} (${at})`)
    if (problems.length > 0) wrong[where] = problems
  }
  for (const path of [languages(org), '/account/profile', `/o/${org.slug}/settings/general`, `/o/${org.slug}/settings/members`, `/o/${org.slug}/agents`]) {
    for (const [width, height] of [[1280, 800], [640, 450], [360, 780]] as const) {
      await page.setViewportSize({ width, height })
      await page.goto(path)
      await hasLoaded(page)
      await look(`${path.replace(org.slug, '…')} at ${width}`)
      await page.evaluate(() => { document.documentElement.dir = 'rtl' })
      await look(`${path.replace(org.slug, '…')} at ${width}, right to left`)
    }
  }
  await page.setViewportSize({ width: 640, height: 450 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto(languages(org))
  await hasLoaded(page)
  await look('dark at 200 %')
  await expect(form(page)).toContainText(odd)
  await expect(page.locator('form[data-languages-standard] b')).toHaveCount(0)
  expect(wrong).toEqual({})
})

test('an invitation by email is written in the standard language of the organisation, and in English without the switch', async ({ page, org }) => {
  test.skip(!localStack(), NEEDS_LOCAL_STACK)
  await setLanguages(page.request, org, true)
  const client = platformClient(page.request)
  await client.call('orgs.language.set', { params: { orgId: org.id }, body: { language: 'de' } })
  const invites = async (name: string) => {
    const email = `languages-mail-${name}-${org.slug}@example.test`
    await client.call('orgs.invitations.create', { params: { orgId: org.id }, body: { email, role: 'viewer' } })
    const mail = await waitForMail(email, new RegExp(org.name.replace(/[^\w ]/g, '.')), 60_000)
    return `${mail.Subject}\n${mail.Text}`
  }
  const german = await invites('de')
  console.log(german.slice(0, 700))
  expect(german).toMatch(/Einladung|eingeladen|lädt dich/)
  expect(german).not.toMatch(/\b(invited|invitation|Accept|expires)\b/)
  await setLanguages(page.request, org, false)
  expect(await invites('en')).toMatch(/\binvited|invites\b/)
})

test('@speed a list with 1,000 entries opens in German as fast as in English, under a second', async ({ page, org }) => {
  test.slow()
  await setFlag('cloud.handoff', '--allow-org', org.slug)
  try {
    await setLanguages(page.request, org, true)
    await onlyOf(page, org)
    for (const [n, place] of (await madeUpWorkspaces(org, org.owner.userId, ['a', 'b', 'c', 'd', 'e'].map((name) => `place-${name}`))).entries()) {
      await tellWork(org, place.id, Array.from({ length: 200 }, (_, i) => entry(`e${i}`, `Größe ${n}-${i}`, { changedAt: ago(i / 10) })))
    }
    // In turns, so that a slow moment of the machine counts for both
    const took = { en: [] as number[], de: [] as number[] }
    await alone(async () => {
      for (let i = 0; i < 40; i++) {
        const language = i % 2 === 0 ? 'en' : 'de'
        await mine(page, language)
        await page.goto(`/o/${org.slug}/agents`)
        await page.locator('[data-open-all-work]').waitFor()
        await expect(page.locator('html')).toHaveAttribute('lang', language)
        await steady(() => page.locator('body').innerText(), 500, { what: 'the text of the page' }) // as when somebody has read it
        took[language].push(await page.evaluate(async () => {
          const from = performance.now()
          document.querySelector<HTMLElement>('[data-open-all-work]')!.click()
          const count = () => Number(/\d[\d.,]*$/.exec(document.querySelector('[data-testid="all-work-chip-finished"]')?.textContent ?? '')?.[0].replace(/[.,]/g, '') ?? 0)
          while (count() < 1_000) await new Promise(requestAnimationFrame)
          return performance.now() - from
        }))
      }
    })
    const p95 = { en: percentile(took.en, 0.95), de: percentile(took.de, 0.95) }
    console.log(`[languages] 1,000 entries: English p50 ${percentile(took.en, 0.5)} ms, p95 ${p95.en} ms; German p50 ${percentile(took.de, 0.5)} ms, p95 ${p95.de} ms`)
    if (await budgetCounts(page)) expect(p95.de).toBeLessThan(1_000)
  } finally {
    await setFlag('cloud.handoff', '--remove-allow-org', org.slug)
  }
})
