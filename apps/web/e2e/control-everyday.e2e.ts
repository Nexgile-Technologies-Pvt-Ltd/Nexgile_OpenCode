/**
 * The walk of the epic "Control for a company" (#2303) over its pages, on the local stack and without a container: every switch of the epic is on at the same
 * time, the organisation is a German one, and its owner has a phone of 390 px and the keyboard. Each page is filled as in a company that uses it (people near
 * the end of their budget, somebody who asks for more, a role, two sets of rules, a rule that found something, a plugin that waits for a look), and then every
 * window and menu that the page can open is opened, each of its choices is made once, it is sent empty, and it is left again.
 *
 * What each page does is in the tests of its own: `budgets`, `group-budgets`, `roles`, `groups`, `rule-sets`, `address-list`, `message-rules`, `plugins`,
 * `own-use`, `own-secrets`, `own-source-account`, `repository-rights`, `benefit`, `customer-key`.
 */
import type { PlatformClient } from '@nexgile/platform-client'
import type { Page } from '@playwright/test'
import { setFlag } from './support/admin.ts'
import { seedPast, shopPast } from './support/benefit.ts'
import { seedSpend } from './support/budgets.ts'
import { everyWindow } from './support/every-window.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { hasLoaded } from './support/layout.ts'
import { setLanguages, wordsIn } from './support/languages.ts'
import { shot } from './support/looks-right.ts'
import { localStack } from './support/notifications.ts'
import { addOwnSecret } from './support/own-secrets.ts'
import { signedInRequestContext, signInAs } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { pluginFiles, putPlugin, sendPlugin } from './support/plugins.ts'
import { giveRole, makeGroup, makeRole } from './support/roles.ts'
import { giveSet, makeSet } from './support/rule-sets.ts'
import { allowFakeGithubFavicon } from './support/workspace.ts'
import { literal, systemSql } from './specs/support/chat-turns.ts'

test.skip(!localStack(), 'needs the local stack: its scripts set the switches')

const SWITCHES = [
  'cloud.person_budgets', 'cloud.own_roles', 'cloud.rule_sets', 'cloud.ip_list', 'cloud.repository_rights', 'cloud.personal_sign_ins', 'cloud.personal_secrets',
  'cloud.customer_keys', 'cloud.adoption_numbers', 'cloud.message_rules', 'cloud.plugin_rules', 'cloud.person_commits',
]
/** The name of the plan is what the operator of the platform wrote. */
const WRITTEN = '[data-usage-plan-name]'
const german = wordsIn('de')
const PHONE = { width: 390, height: 844 }

const allOn = async (org: TestOrg, isOn: boolean) => { for (const flag of SWITCHES) await setFlag(flag, ...(isOn ? ['--enabled', 'true', '--allow-org'] : ['--remove-allow-org']), org.slug) }

// the page of the groups is also there for chats that are shared with one
test.use({ viewport: PHONE, hasTouch: true, partsOff: ['cloud.shared_chats'] })
test.afterEach(async ({ page, org }) => {
  await setLanguages(page.request, org, false)
  await allOn(org, false)
})

/** A company that uses all of it: who is in it, what they spent, what they may, and what waits for somebody. */
interface Company { mia: string; eddie: string; victor: string; requestId: string; roleId: string; setId: string }

async function company(page: Page, org: TestOrg, addMember: (org: TestOrg, email: string, role: 'editor' | 'viewer' | 'admin') => Promise<string>): Promise<Company> {
  const client = platformClient(page.request), params = { orgId: org.id }
  const [mia, eddie, victor] = [await addMember(org, 'member@acme.test', 'editor'), await addMember(org, 'editor@acme.test', 'editor'), await addMember(org, 'viewer@acme.test', 'viewer')]
  const budget = { work: 'all', period: 'month', warnPercent: 80 } as const
  await client.call('budgets.create', { params, body: { ...budget, scope: 'organization', amountUsd: 2_000 } })
  await client.call('budgets.create', { params, body: { ...budget, scope: 'each_person', amountUsd: 25 } })
  await client.call('budgets.create', { params, body: { ...budget, scope: 'person', userId: mia, amountUsd: 20 } })
  const payments = await makeGroup(client, org, 'Zahlungen', [mia, eddie])
  await client.call('budgets.groups.create', { params, body: { ...budget, groupId: payments, share: 'shared', amountUsd: 40, ownerId: null } })
  await seedSpend(org, [
    { userId: eddie, usd: 21.5 }, { userId: mia, usd: 20.4, work: 'thread' }, { userId: null, usd: 266, work: 'automation' }, { userId: null, usd: 0, model: 'nobody-knows-its-price', priced: false },
  ])
  let requestId = ''
  const miasRequest = await signedInRequestContext('member@acme.test')
  try {
    const { ask } = await platformClient(miasRequest.request).call('budgets.ask', { params, body: { scope: 'group', groupId: payments, work: 'all', period: 'month', amountUsd: 30, untilDay: new Date().toISOString().slice(0, 10), reason: 'Die Umstellung der Kasse' } })
    requestId = ask.id
  } finally { await miasRequest.request.dispose() }
  const reviewer = await makeRole(client, org, { name: 'Freigabe', rights: ['cowork.comment', 'cowork.approve'] })
  await giveRole(client, org, reviewer.id, [victor], true)
  const strict = await makeSet(client, org, { name: 'Streng', rules: { mode: 'ask', mergeWhenReady: false } })
  await makeSet(client, org, { name: 'Zum Ausprobieren', rules: { mergeWhenReady: false } })
  await giveSet(client, org, strict.id, [{ kind: 'group', id: payments }])
  const { rule } = await client.call('messageRules.create', { params, body: { name: 'Kontonummern', what: { kind: 'personal', kinds: ['iban'] }, then: 'hide', on: true, setId: null } })
  await systemSql([
    `insert into message_rule_hits (org_id, id, at, rule_id, rule_name, kind, count, outcome, place, user_id) select '${org.id}', gen_random_uuid(), now() - n * interval '1 minute', '${rule.id}', ${literal(rule.name)}, 'iban', 1, 'hidden', 'message', '${eddie}' from generate_series(1, 3) n`,
    `insert into message_rule_days (org_id, rule_id, day, hits) values ('${org.id}', '${rule.id}', (now() at time zone 'utc')::date, 3)`,
  ])
  await putPlugin(client, org, 'kasse', 'everybody', pluginFiles('kasse', '1.0.0', {}, 'Liest und schreibt Belege'))
  await sendPlugin(client, org, 'kasse', pluginFiles('kasse', '2.0.0', {}, 'Liest und schreibt Belege'))
  await putPlugin(client, org, 'spiele', 'forbidden', pluginFiles('spiele', '1.0.0', {}, 'Spiele'))
  await addOwnSecret(client as never, org, 'DATABASE_PASSWORD', 'made-up-for-the-walk')
  const past = shopPast()
  await seedPast(org, { ...past, groups: past.groups!.map(name => `Team ${name}`) })
  return { mia, eddie, victor, requestId, roleId: reviewer.id, setId: strict.id }
}

/** The settings of the organisation that the epic made or changed, and what stands on each of them for somebody who may open it. */
const SETTINGS: ReadonlyArray<readonly [name: string, ready: string]> = [
  ['usage', '[data-budgets]'],
  ['roles', 'main h1'],
  ['groups', 'main h1'],
  ['rule-sets', '[data-rule-sets]'],
  ['message-rules', '[data-settings-table="message-rules"]'],
  ['plugins', '[data-plugin="kasse"]'],
  ['sign-in-data', 'main h1'],
  ['secrets', '[data-personal-secrets="ready"]'],
  ['git', 'main h1'],
  ['benefit', 'main h1'],
]
const ownPages = (org: TestOrg) => [
  ['own-use', `/account/usage?space=${org.slug}`, `[data-account-usage-of="${org.slug}"]`],
  ['own-secrets', `/account/secrets?org=${org.id}`, '[data-own-secrets="ready"]'],
  ['own-sign-ins', `/account/connected-apps?org=${org.id}`, 'main h1'],
] as const

const only = process.env.NEXGILE_WALK_ONLY?.split(',')

/** Opens the page, in German, and every window of it. */
async function walk(page: Page, org: TestOrg, name: string, address: string, ready: string): Promise<string[]> {
  const open = async () => {
    await expect(async () => {
      // a page of the account has the language of the organisation where the person was last, and that may be in the window of another test
      if (address.startsWith('/account')) await platformClient(page.request).call('me.currentOrg.set', { body: { orgId: org.id } })
      await page.goto(address)
      await expect(page.locator(ready).first()).toBeVisible({ timeout: 8_000 })
      await expect(page.locator('html')).toHaveAttribute('lang', 'de', { timeout: 8_000 })
    }).toPass({ timeout: 60_000 })
  }
  await open()
  const opened = await everyWindow(page, name, open, { except: WRITTEN })
  console.log(`[control] ${name}: ${opened.length} windows: ${opened.join(', ')}`)
  return opened
}

async function inGerman(page: Page, org: TestOrg): Promise<void> {
  await setLanguages(page.request, org, true)
  await platformClient(page.request).call('orgs.language.set', { params: { orgId: org.id }, body: { language: 'de' } })
}

test('the pages of who may do what, and what it may cost, in German, on a phone and by keyboard alone: every window of them is opened, filled and left @slow', async ({ page, org, addMember, fakeGithub, consoleGuard }) => {
  test.setTimeout(1_500_000)
  // forms are sent empty, and the platform refuses what the page lets through
  consoleGuard.allow(/Failed to load resource|net::ERR_/)
  allowFakeGithubFavicon(consoleGuard)
  await allOn(org, true)
  await inGerman(page, org)
  await fakeGithub.installApp(org, { repositories: ['shop-demo', 'hello-world'] })
  await company(page, org, addMember as never)
  for (const [name, address, ready] of [...SETTINGS.map(([name, ready]) => [name, `/o/${org.slug}/settings/${name}`, ready] as const), ...ownPages(org)]) {
    if (!only || only.includes(name)) await test.step(name, () => walk(page, org, name, address, ready))
  }
})

/** What each part of the epic says to somebody who sends by hand what no page offers to them: `done`, or the status. */
async function sentByHand(client: PlatformClient, org: TestOrg, { mia, requestId, roleId, setId }: Company): Promise<Record<string, number | string>> {
  const params = { orgId: org.id }
  const says = (call: Promise<unknown>) => call.then(() => 'done', (error: { status?: number }) => error.status ?? String(error))
  return {
    budget: await says(client.call('budgets.create', { params, body: { scope: 'person', userId: mia, work: 'all', period: 'day', warnPercent: 80, amountUsd: 999 } })),
    moreMoney: await says(client.call('budgets.answer', { params: { ...params, requestId }, body: { answer: 'yes', amountUsd: 30 } })),
    weeklyRule: await says(client.call('budgets.rule.set', { params, body: { on: true, amountUsd: 5 } })),
    role: await says(client.call('roles.create', { params, body: { name: 'Alles', rights: ['cowork.comment'] } })),
    roleToOneself: await says(client.call('roles.give', { params: { ...params, roleId }, body: { to: [{ kind: 'person', id: mia }], only: false } })),
    group: await says(client.call('studio.groups.create', { params, body: { name: 'Eigene' } })),
    ruleSet: await says(client.call('ruleSets.create', { params, body: { name: 'Locker', rules: { mergeWhenReady: false } } })),
    ruleSetGone: await says(client.call('ruleSets.delete', { params: { ...params, setId }, query: { expectedVersion: 1 } })),
    messageRule: await says(client.call('messageRules.create', { params, body: { name: 'Nichts', what: { kind: 'keys' }, then: 'note', on: true, setId: null } })),
    addresses: await says(client.call('addressList.set', { params, body: { version: 0, mode: 'watch', entries: [], anywhere: [], ask: '' } })),
    secretsOfPeople: await says(client.call('personalSecrets.setRules', { params, body: { allowed: false, names: [], wins: 'organization', expectedVersion: 0 } })),
    ownKey: await says(client.call('customerKey.set', { params, body: { settings: { cloud: 'aws', role: 'arn:aws:iam::123456789012:role/nexgile', key: 'arn:aws:kms:eu-central-1:123456789012:key/00000000-0000-4000-8000-000000000000' }, version: null } })),
    benefit: await says(client.call('benefit.settings.set', { params, body: { requestMinutes: 1, lookMinutes: 1, peopleShown: true, expectedVersion: 1 } })),
  }
}

test('somebody who may decide nothing of it: an Editor and a Viewer are offered nothing that is refused, somebody of another organisation learns nothing, and what they send by hand is refused @slow', async ({ page, browser, org, addMember, fakeGithub, consoleGuard }) => {
  test.setTimeout(900_000)
  consoleGuard.allow(/Failed to load resource|net::ERR_/)
  allowFakeGithubFavicon(consoleGuard)
  await allOn(org, true)
  await inGerman(page, org)
  await fakeGithub.installApp(org, { repositories: ['shop-demo'] })
  const made = await company(page, org, addMember as never)
  const count = async () => {
    const client = platformClient(page.request), params = { orgId: org.id }
    return {
      budgets: (await client.call('budgets.list', { params })).budgets.length, roles: (await client.call('roles.list', { params })).own.length,
      sets: (await client.call('ruleSets.list', { params })).items.length, rules: (await client.call('messageRules.get', { params })).items.length,
    }
  }
  const before = await count()

  const asPerson = async (email: string, act: (page: Page) => Promise<void>) => {
    const context = await browser.newContext({ viewport: PHONE, hasTouch: true, locale: 'de-DE' })
    try {
      const own = await context.newPage()
      await signInAs(own, email)
      await act(own)
    } finally { await context.close() }
  }
  for (const [who, email] of [['editor', 'member@acme.test'], ['viewer', 'viewer@acme.test']] as const) {
    await test.step(who, () => asPerson(email, async own => {
      const opens: string[] = []
      for (const [name] of SETTINGS) {
        await own.goto(`/o/${org.slug}/settings/${name}`)
        await hasLoaded(own)
        // on a busy machine the page can still be empty here, and an empty page would count as one that opens
        await expect(own.locator('main h1').first()).toBeVisible({ timeout: 60_000 })
        const closed = own.getByText(german['web.settings.notAllowedTitle']!, { exact: true })
        if (await closed.count() > 0) continue
        opens.push(name)
        if (!only || only.includes(name)) await walk(own, org, `${who}-${name}`, `/o/${org.slug}/settings/${name}`, 'main h1')
      }
      // everybody may know what it costs and which code is connected
      expect(opens).toEqual(['usage', 'git'])
      await expect(own.locator('nav a[href*="/settings/"]').filter({ hasText: german['web.roles.title']! })).toHaveCount(0)
      for (const [name, address, ready] of ownPages(org)) if (!only || only.includes(name)) await walk(own, org, `${who}-${name}`, address, ready)
      const answers = await sentByHand(platformClient(own.request), org, made)
      // that somebody else asked for more is nothing that they learn
      expect(answers, `what an ${who} sends by hand`).toEqual({ ...Object.fromEntries(Object.keys(answers).map(key => [key, 403])), moreMoney: 404 })
    }))
  }
  await test.step('somebody of another organisation', () => asPerson('owner@globex.test', async own => {
    for (const [name] of SETTINGS) {
      await own.goto(`/o/${org.slug}/settings/${name}`)
      await hasLoaded(own)
      await expect(own.getByText(/Streng|Freigabe|Kontonummern|Zahlungen|kasse|Mia Member/)).toHaveCount(0)
    }
    await shot(own, 'stranger')
    const answers = await sentByHand(platformClient(own.request), org, made)
    expect(answers, 'what a stranger sends by hand').toEqual(Object.fromEntries(Object.keys(answers).map(key => [key, 404])))
  }))
  expect(await count()).toEqual(before)
})

test('with the switches off everything is as it was before: no page of the epic is in the settings, each address says so, and the pages that were there before show nothing of it @slow', async ({ page, org, addMember, fakeGithub, consoleGuard }) => {
  test.setTimeout(600_000)
  consoleGuard.allow(/Failed to load resource|net::ERR_/)
  allowFakeGithubFavicon(consoleGuard)
  await allOn(org, true)
  await inGerman(page, org)
  await fakeGithub.installApp(org, { repositories: ['shop-demo'] })
  await company(page, org, addMember as never)
  await allOn(org, false)
  const failed: string[] = []
  page.on('response', response => { if (response.status() >= 400) failed.push(`${response.status()} ${response.request().method()} ${new URL(response.url()).pathname}`) })
  await page.setViewportSize({ width: 1280, height: 900 })
  const own = ['roles', 'groups', 'rule-sets', 'message-rules', 'plugins', 'sign-in-data', 'benefit']
  // the page takes a switch over when it is read again
  await expect(async () => {
    await page.goto(`/o/${org.slug}/settings/general`)
    await hasLoaded(page)
    for (const name of own) await expect(page.locator(`a[href$="/settings/${name}"]`)).toHaveCount(0, { timeout: 500 })
  }).toPass({ timeout: 60_000 })
  await shot(page, 'off-settings')
  for (const name of own) {
    await page.goto(`/o/${org.slug}/settings/${name}`)
    await hasLoaded(page)
    await expect(page.locator('main').getByText(german['web.flags.disabled']!), name).toBeVisible()
    await expect(page.getByText(/Streng|Freigabe|Kontonummern|Zahlungen|kasse/)).toHaveCount(0)
  }
  for (const [address, parts] of [
    [`/o/${org.slug}/settings/usage`, '[data-budgets], #budget-requests'],
    [`/o/${org.slug}/settings/secrets`, '[data-personal-secrets]'],
    [`/o/${org.slug}/settings/git`, '[data-repository-rule]'],
    // another organisation of the same person may have them
    [`/account/usage?space=${org.slug}`, `[data-account-usage-of="${org.slug}"]`],
    [`/account/secrets?org=${org.id}`, `[data-own-secrets-of="${org.slug}"]`],
  ] as const) {
    await page.goto(address)
    await hasLoaded(page)
    await expect(page.locator(parts), address).toHaveCount(0)
    await shot(page, `off-${address.split('?')[0]!.split('/').slice(-2).join('-')}`)
  }
  expect(failed.filter(line => !/ 40[0-9]? /.test(line)), 'nothing is asked for that is not there').toEqual([])
  // on again, and all of it is still there
  await setFlag('cloud.rule_sets', '--enabled', 'true', '--allow-org', org.slug)
  await expect(async () => {
    await page.goto(`/o/${org.slug}/settings/rule-sets`)
    await expect(page.locator('[data-rule-set]').first()).toContainText('Streng', { timeout: 3_000 })
  }).toPass({ timeout: 60_000 })
})
