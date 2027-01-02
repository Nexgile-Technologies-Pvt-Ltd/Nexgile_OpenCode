/**
 * The walk over "Control for a company" (epic #2303): somebody founds a company, and it gets its rules from nothing with the pages alone, never with a call of the API.
 * Eight people then try what they may and what they may not do. One of them reaches the end of their budget, asks for more, gets less and goes on; a rule is loosened
 * and tightened while somebody works.
 *
 * `WALK_HOW=mouse` (usual), `keyboard` or `finger` (a phone, 390 pixels wide). `bun run test:walk company-from-pages` in apps/web, while
 * `bun run cloud:dev --web=dist` runs with workspaces.
 */
import { randomBytes } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import type { Browser, BrowserContext, Locator, Page } from '@playwright/test'
import { autoModeVerdict, lastUserText } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from '../support/admin.ts'
import { goTo } from '../support/elsewhere.ts'
import { expect, test } from '../support/fixtures.ts'
import { GITHUB_ACCOUNTS, signedInAtGithub, unlinkGithub } from '../support/git-accounts.ts'
import { loadUntilShown } from '../support/load.ts'
import { atProvider, pressOnProvider, recordOrg } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { askedBy, hasTools } from '../support/scripted.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { stack } from '../support/stack.ts'
import { trustRepositories } from '../support/workspace.ts'
import { Hands, HOW, type How } from './hands.ts'

const how: How = HOW.find((one) => one === process.env.WALK_HOW) ?? 'mouse'
const PHONE = { width: 390, height: 844 }
const tag = randomBytes(3).toString('hex')

/** What the plan built for a company; who runs the platform switches it on, so this is no step of the company. */
const SWITCHES = [
  'cloud.person_budgets', 'cloud.own_roles', 'cloud.ip_list', 'cloud.repository_rights', 'cloud.rule_sets', 'cloud.personal_sign_ins', 'cloud.personal_secrets',
  'cloud.adoption_numbers', 'cloud.message_rules', 'cloud.plugin_rules', 'cloud.settings_api',
]

/** Who Ed is at GitHub. */
const AT_GITHUB = 'acme-editor'

/** One answer costs one US dollar: 10,000 tokens at 100 US dollars for a million. */
const ONE_DOLLAR = { prompt_tokens: 0, completion_tokens: 10_000 }

interface Somebody { name: string; email: string; page: Page; hands: Hands; context: BrowserContext }
const NAMES = { fiona: 'Fiona Founder', adam: 'Adam Admin', rita: 'Rita Reviewer', ed: 'Ed Editor', mia: 'Mia Maker', theo: 'Theo Temp', vic: 'Vic Visitor', olga: 'Olga Other' } as const
type Who = keyof typeof NAMES
const emailOf = (who: Who) => `${who}@${who === 'olga' ? `other-${tag}` : `strict-${tag}`}.test`

const dialog = (page: Page, name: string) => page.locator(`dialog[data-settings-dialog="${name}"]`)
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })

async function somebody(browser: Browser, who: Who): Promise<Somebody> {
  const context = await browser.newContext(how === 'finger' ? { viewport: PHONE, hasTouch: true, isMobile: true } : { viewport: { width: 1280, height: 800 } })
  const page = await context.newPage()
  // what lies under something else is a find, not a reason to wait for an hour
  page.setDefaultTimeout(20_000)
  return { name: NAMES[who], email: emailOf(who), page, hands: new Hands(page, how), context }
}

/** Signs somebody in who was never here, as the development sign-in does it. */
async function signsIn({ page, email }: Somebody, start: () => Promise<unknown>): Promise<void> {
  await start()
  await atProvider(page)
  await page.getByLabel('Someone else:').fill(email)
  await pressOnProvider(page, page.getByRole('button', { name: 'Sign in', exact: true }))
}

/** The companies that `afterEach` takes away. */
const made: Array<{ orgId: string; slug: string; owner: Somebody }> = []
/** Who linked the GitHub account: it counts for one person in all companies, so it is free again afterwards. */
let linked: Somebody | null = null
test.use({ hasForItself: GITHUB_ACCOUNTS })
test.afterEach(async () => {
  if (linked) await unlinkGithub(linked.page).catch(() => {})
  linked = null
  for (const { orgId, slug, owner } of made.splice(0)) {
    await owner.page.goto('about:blank').catch(() => {})
    await platformClient(owner.context.request).call('orgs.delete', { params: { orgId }, body: { confirmSlug: slug } })
  }
})

test('a company gets its rules from nothing with the pages alone, and they hold for eight people', async ({ page: unused, browser, consoleGuard, fakeGithub, scriptedModel }) => {
  test.setTimeout(50 * 60_000)
  consoleGuard.allow(/status of 403/)
  void unused
  const since = Date.now()
  const note = (words: string) => {
    const line = `${Math.round((Date.now() - since) / 1_000)}s\t${words}`
    console.log(`[company] ${line}`)
    appendFileSync(test.info().outputPath('company.tsv'), `${line}\n`)
  }
  const people = Object.fromEntries(await Promise.all((Object.keys(NAMES) as Who[]).map(async (who) => [who, await somebody(browser, who)]))) as Record<Who, Somebody>
  const { fiona, adam } = people
  let slug = ''

  /** What did not hold. The company has to stand before anything is tried; after that each scene is tried, whatever came of the others. */
  const wrong: string[] = []
  let stands = false
  const scene = (name: string, body: () => Promise<void>) => test.step(name, async () => {
    try {
      await body()
      note(`ok\t${name}`)
    } catch (error) {
      note(`NOT\t${name}\t${String(error).slice(0, 400).replaceAll('\n', ' ')}`)
      wrong.push(name)
      for (const [who, { page }] of Object.entries(people)) if (page.url() !== 'about:blank') await shot(page, `broken-${wrong.length}-${who}`).catch(() => {})
      if (!stands) throw error
    }
  })
  /** Opens a page of the settings as its administrator finds it: from the list of pages. */
  const settings = async (who: Somebody, nav: string, shown: Locator): Promise<void> => {
    const entry = who.page.locator(`[data-settings-nav="${nav}"]`)
    await loadUntilShown(who.page, () => who.page.goto(`/o/${slug}/settings/general`), who.page.locator('main h1').first())
    if (how === 'finger') await loadUntilShown(who.page, () => who.page.goto(`/o/${slug}/settings/${nav}`), shown)
    else {
      await who.hands.press(entry)
      await expect(shown).toBeVisible({ timeout: 20_000 })
    }
    expect(await sideways(who.page), `${nav}: nothing stands beside the screen`).toEqual([])
  }

  /** Somebody who was never here makes their company, on the first page that they see. */
  const founds = async (who: Somebody, name: string): Promise<string> => {
    const { page, hands } = who
    await signsIn(who, () => page.goto('/api/v1/auth/sign-in?returnTo=%2F'))
    await expect(page.locator('[data-first-run]')).toBeVisible({ timeout: 20_000 })
    await hands.write(page.getByLabel(en('web.firstRun.create.name'), { exact: true }), name)
    await hands.write(page.getByLabel(en('web.firstRun.name'), { exact: true }), who.name)
    await hands.tick(page.getByRole('checkbox'))
    await hands.press(page.locator('[data-first-run] button[type="submit"]'))
    const at = name.toLowerCase().replace(' ', '-')
    await expect(page).toHaveURL((url) => url.pathname.startsWith(`/o/${at}/`), { timeout: 30_000 })
    const { memberships } = (await (await page.request.get('/api/v1/me')).json()) as { memberships: Array<{ orgId: string; slug: string }> }
    recordOrg({ id: memberships[0]!.orgId, slug: at, owner: { email: who.email } })
    made.push({ orgId: memberships[0]!.orgId, slug: at, owner: who })
    return at
  }
  await scene('Fiona founds the company on the first page', async () => {
    slug = await founds(fiona, `Strict ${tag}`)
    await shot(fiona.page, '01-home')
  })
  for (const flag of SWITCHES) await setFlag(flag, '--enabled', 'true', '--allow-org', slug)

  const model = await scriptedModel((body) => {
    if (askedBy(body) === 'reviewer') return { content: autoModeVerdict('allow') }
    if (!hasTools(body)) return { text: 'A chat' }
    return { usage: ONE_DOLLAR, text: `Answer to: ${[...lastUserText(body).matchAll(/question \w+/g)].at(-1)?.[0] ?? 'something'}.` }
  })
  await scene('she connects the model of the company, with what it costs', async () => {
    const { page, hands } = fiona
    await settings(fiona, 'ai', page.locator('[data-ai-control="add"]'))
    await hands.press(page.locator('[data-ai-control="add"]'))
    const form = dialog(page, 'add-ai-connection')
    const field = (name: string) => form.locator(`[data-ai-field="${name}"]`)
    await hands.choose(field('preset'), 'custom')
    if (!(await field('name').isVisible())) await hands.press(form.locator('[data-ai-more]'))
    await hands.write(field('name'), 'House model')
    await hands.write(field('baseUrl'), model.baseUrl)
    await hands.write(field('models'), model.model)
    await hands.write(field('apiKey'), 'sk-made-up-key-of-the-walk')
    const fold = form.locator(`[data-ai-model-fold="${model.model}"]`)
    if (!(await fold.locator('[data-ai-model-field="outputPrice"]').isVisible())) await hands.press(fold.locator('summary'))
    for (const [name, value] of Object.entries({ inputPrice: '0', outputPrice: '100', contextWindow: '200000', maxOutputTokens: '16000' })) await hands.write(fold.locator(`[data-ai-model-field="${name}"]`), value)
    await shot(page, '02-model')
    await hands.press(form.locator('[data-ai-connection-save]'))
    await expect(form).toHaveCount(0, { timeout: 30_000 })
    await expect(page.locator('[data-settings-table="ai-connections"]')).toContainText('House model')
  })

  await scene('she invites six people and each comes in through their link', async () => {
    const { page, hands } = fiona
    await settings(fiona, 'members', page.locator('[data-settings-table="members"]'))
    const links: Partial<Record<Who, string>> = {}
    for (const [role, whom] of [['admin', ['adam']], ['editor', ['ed', 'mia', 'theo']], ['viewer', ['rita', 'vic']]] as Array<['admin' | 'editor' | 'viewer', Who[]]>) {
      await hands.press(page.getByRole('button', { name: en('web.settings.members.invite'), exact: true }))
      const form = page.locator('[data-invite-people]')
      await hands.write(form.getByLabel(en('web.settings.invite.addresses'), { exact: true }), whom.map(emailOf).join(' '))
      await hands.tick(form.locator(`[data-invite-role="${role}"]`).getByRole('radio'))
      await hands.press(page.locator('[data-invite-send]'))
      await expect(page.locator(`[data-invite-sent="${whom.length}"]`)).toBeVisible({ timeout: 20_000 })
      for (const who of whom) links[who] = await page.locator(`[data-invited="${emailOf(who)}"]`).getByRole('textbox', { name: en('web.settings.invite.done.linkFor', { email: emailOf(who) }) }).inputValue()
      if (role === 'viewer') await shot(page, '03-invited')
      await hands.press(page.getByRole('button', { name: en('web.settings.members.done') }))
      await expect(form).toHaveCount(0)
    }
    await Promise.all((Object.keys(links) as Who[]).map(async (who) => {
      const them = people[who]
      await them.page.goto(links[who]!)
      await them.hands.press(them.page.getByRole('button', { name: en('web.invite.signIn') }))
      await signsIn(them, () => them.hands.press(them.page.getByRole('button', { name: en('web.signIn.continue') })))
      // the terms first, then who they are and what they are invited to
      await them.hands.tick(them.page.getByRole('checkbox'))
      await them.hands.press(them.page.getByRole('button', { name: en('web.legal.accept.submit') }))
      const [name, accept] = [them.page.getByLabel(en('web.welcome.name.label'), { exact: true }), them.page.getByRole('button', { name: en('web.invite.accept') })]
      await expect(name.or(accept).first()).toBeVisible({ timeout: 20_000 })
      if (who === 'adam') await shot(them.page, '04-invitation')
      if (await name.isVisible()) await them.hands.write(name, them.name)
      await them.hands.press(accept)
      await expect(them.page).toHaveURL((url) => url.pathname.startsWith(`/o/${slug}/`), { timeout: 30_000 })
      // the sign-in gave them half a name: they write the whole one
      const own = them.page.locator('[data-name-form] input[name="name"]')
      await loadUntilShown(them.page, () => them.page.goto('/account/profile'), own)
      await them.hands.write(own, them.name)
      await them.hands.press(them.page.locator('[data-name-form] button[type="submit"]'))
      await expect.poll(async () => ((await (await them.page.request.get('/api/v1/me')).json()) as { user: { displayName: string } }).user.displayName).toBe(them.name)
    }))
    await founds(people.olga, `Other ${tag}`)
  })

  const repositories: string[] = []
  await scene('Adam connects GitHub and chooses two repositories', async () => {
    const { page, hands } = adam
    await settings(adam, 'git', page.locator('main h1').first())
    await hands.press(page.getByRole('button', { name: en('cloud.github.connect') }).first())
    await expect(page).toHaveURL(new RegExp(`^${stack.fakeGithub.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}/apps/`), { timeout: 20_000 })
    const account = await page.getByRole('textbox', { name: 'Account', exact: true }).inputValue()
    for (const name of ['hello-world', 'shop-demo']) {
      await page.getByRole('checkbox', { name: new RegExp(name) }).check()
      repositories.push(`${account}/${name}`)
    }
    await page.getByRole('button', { name: /install/i }).click()
    await expect(page.locator('[data-git-installed]')).toBeVisible({ timeout: 20_000 })
    await shot(page, '05-git')
  })

  await scene('he makes two groups', async () => {
    const { page, hands } = adam
    await settings(adam, 'groups', page.locator('[data-group-new]'))
    for (const [name, about, members] of [['Mobile', 'Everybody who builds the apps.', ['Ed Editor', 'Mia Maker']], ['Outside help', 'People of other companies.', ['Theo Temp']]] as const) {
      await hands.press(page.locator('[data-group-new]'))
      const form = dialog(page, 'group-form')
      await hands.write(form.locator('[data-group-name]'), name)
      await hands.write(form.locator('[data-group-description]'), about)
      await hands.press(form.locator('[data-group-save]'))
      await expect(form).toHaveCount(0)
      const card = page.locator('section[data-group]')
      await expect(card.getByRole('heading', { name })).toBeVisible()
      await hands.press(card.locator('[data-group-add]'))
      const adding = dialog(page, 'group-add')
      for (const one of members) {
        await hands.write(adding.getByRole('searchbox'), one)
        await hands.tick(adding.getByRole('checkbox', { name: one }))
      }
      await hands.press(adding.locator('[data-group-add-confirm]'))
      await expect(adding).toHaveCount(0)
      await expect(card.locator('[data-group-person]')).toHaveCount(members.length)
    }
    await shot(page, '06-groups')
  })

  await scene('he puts a role together: looks at changes and comments, and nothing else', async () => {
    const { page, hands } = adam
    await settings(adam, 'roles', page.locator('[data-role-new]'))
    await hands.press(page.locator('[data-role-new]'))
    const making = dialog(page, 'role-new')
    await hands.write(making.locator('[data-role-name]'), 'Reviewer')
    await hands.write(making.locator('[data-role-description]'), 'Reads changes, comments and approves. Starts nothing.')
    await hands.choose(making.locator('[data-role-from]'), 'viewer')
    await hands.press(making.locator('[data-role-create]'))
    await expect(making).toHaveCount(0)
    for (const right of ['cowork.comment', 'cowork.approve']) {
      const toggle = page.locator(`[data-role-right="${right}"]`).getByRole('switch')
      if (!(await toggle.isChecked())) await hands.press(toggle)
      await expect(toggle).toBeChecked()
    }
    await hands.press(page.locator('[data-role-save]'))
    await expect(page.locator('[data-role-saved]')).toHaveText(/\S/)
    await hands.press(page.locator('[data-role-give]'))
    const giving = dialog(page, 'role-give')
    await hands.write(giving.locator('[data-role-give-search]'), 'Rita')
    await expect(giving.locator('[data-role-candidate]')).toHaveCount(1)
    await hands.tick(giving.locator('[data-role-candidate]'))
    await hands.press(giving.locator('[data-role-give-confirm]'))
    await expect(giving).toHaveCount(0)
    await expect(page.locator('[data-role-holders]')).toContainText('Rita Reviewer')
    await shot(page, '07-role')
  })

  await scene('he says what may be spent: each person, one person, a group, the company', async () => {
    const { page, hands } = adam
    await settings(adam, 'usage', page.locator('[data-budget-add]'))
    const form = dialog(page, 'budget')
    const row = (name: string) => page.locator('tr[data-budget]', { has: page.getByRole('rowheader', { name }) })
    for (const { scope, person, amount, period } of [{ scope: 'each_person', amount: '25', period: 'day' }, { scope: 'person', person: 'Ed Editor', amount: '2', period: 'month' }, { scope: 'organization', amount: '500', period: 'month' }] as Array<{ scope: string; person?: string; amount: string; period: string }>) {
      await hands.press(page.locator('[data-budget-add]'))
      await hands.choose(form.locator('[data-budget-scope-field]'), scope)
      if (person) await hands.find(form.locator('[data-person-input]'), person)
      await hands.write(form.locator('[data-budget-amount-field]'), amount)
      await hands.choose(form.locator('[data-budget-period-field]'), period)
      await hands.press(form.locator('[data-budget-save]'))
      await expect(form).toHaveCount(0)
    }
    await expect(row('Ed Editor')).toBeVisible()
    await hands.press(page.locator('[data-group-budget-add]'))
    const shared = dialog(page, 'group-budget')
    await hands.tick(shared.locator('[data-group-option="Mobile"]'))
    await hands.write(shared.locator('[data-group-amount]'), '60')
    await hands.find(shared.locator('[data-person-input]'), 'Mia Maker')
    await hands.press(shared.locator('[data-group-budget-save]'))
    await expect(shared).toHaveCount(0)
    await expect(page.locator('tr[data-group-budget]')).toContainText('Mobile')
    await shot(page, '08-budgets')
  })

  await scene('he says from where people may sign in: first it only watches, then it holds', async () => {
    const { page, hands } = adam
    await settings(adam, 'sign-in-data', page.locator('[data-address-add]'))
    const entry = dialog(page, 'address-entry')
    await hands.press(page.locator('[data-address-add]').first())
    // this computer, and no other
    await hands.write(entry.locator('[data-address-range]'), '127.0.0.1')
    await hands.write(entry.locator('[data-address-name]'), 'Office')
    await hands.press(entry.locator('[data-address-save]'))
    await expect(entry).toHaveCount(0)
    await hands.press(page.locator('[data-mode="watch"]'))
    await expect(page.locator('[data-mode="watch"]')).toHaveAttribute('aria-pressed', 'true')
    await shot(page, '09-addresses')
  })

  await scene('he gives the strict set of rules to one repository and to the people of other companies', async () => {
    const { page, hands } = adam
    await settings(adam, 'rule-sets', page.locator('[data-rule-sets]'))
    await hands.press(page.locator('[data-rule-set-ready="strict"]'))
    const making = dialog(page, 'rule-set')
    await hands.press(making.locator('[data-rule-set-save]'))
    await expect(making).toHaveCount(0)
    await hands.press(page.locator('[data-rule-set] [data-rule-set-places]').first())
    const places = dialog(page, 'rule-set-places')
    await hands.tick(places.getByRole('checkbox', { name: 'shop-demo' }))
    await hands.press(places.locator('[data-rule-give]'))
    await expect(places.locator('[data-rule-place]')).toHaveCount(1)
    await hands.choose(places.getByLabel(en('web.settings.ruleSets.give.kind')), 'group')
    await hands.tick(places.getByRole('checkbox', { name: 'Outside help' }))
    await hands.press(places.locator('[data-rule-give]'))
    await expect(places.locator('[data-rule-place]')).toHaveCount(2)
    await shot(page, '10-rule-set')
    await page.keyboard.press('Escape')
    await expect(places).toHaveCount(0)
  })

  await scene('he says what may not go to a model', async () => {
    const { page, hands } = adam
    await settings(adam, 'message-rules', page.locator('[data-rule-add]'))
    for (const [kind, name] of [['keys', null], ['words', 'Names of projects']] as const) {
      await hands.press(page.locator('[data-rule-add]'))
      const form = dialog(page, 'message-rule')
      await hands.choose(form.locator('[data-rule-kind]'), kind)
      if (kind === 'words') {
        await hands.write(form.locator('[data-rule-lines="words"]'), 'Project Heron')
        await hands.tick(form.locator('[data-choice="then:refuse"]'))
        await hands.write(form.locator('[data-rule-name]'), name)
      }
      await hands.press(form.locator('[data-rule-save]'))
      await expect(form).toHaveCount(0)
    }
    await expect(page.locator('[data-settings-table="message-rules"] [data-row-key]')).toHaveCount(2)
    await hands.write(page.locator('[data-try-text]'), 'Tell me about Project Heron')
    await hands.press(page.locator('[data-try]'))
    await expect(page.locator('[data-tried="refuse"]')).toBeVisible()
    await shot(page, '11-message-rules')
  })

  stands = true

  // ── what holds ───────────────────────────────────────────────────────────
  const composer = (page: Page) => page.locator('[contenteditable="true"]').first()
  const answered = (page: Page, words: string) => page.getByRole('paragraph').filter({ hasText: `Answer to: ${words}.` })
  /** Writes into the chat that is open, as everybody does it: the field, the words, Enter or the button. */
  const writes = async ({ page, hands }: Somebody, words: string): Promise<void> => {
    await composer(page).fill(words)
    if (how === 'finger') await hands.press(page.getByRole('button', { name: en('shortcuts.sendMessage') }))
    else await page.keyboard.press('Enter')
  }
  const newChat = async ({ page, hands }: Somebody): Promise<void> => {
    const start = page.getByTestId('threads-panel-new-chat')
    if (!(await start.isVisible())) await hands.press(page.getByTestId('project-threads-button'))
    await hands.press(start)
    await expect(composer(page)).toBeVisible({ timeout: 30_000 })
    await expect.poll(() => decodeURIComponent(page.url()), { timeout: 30_000 }).toContain('/session/')
  }
  const seconds = (from: number) => `${((Date.now() - from) / 1_000).toFixed(1)} s`

  let workspace = ''
  const opensWorkspace = ({ page }: Somebody) => loadUntilShown(page, () => page.goto(`/o/${slug}/agents/w/${workspace}`), page.locator('[data-workspace-app]'), { timeout: 120_000 })
  await scene('Ed makes a workspace with one repository and asks two questions; then his two dollars are used', async () => {
    const { page, hands } = people.ed
    const box = page.getByRole('checkbox', { name: repositories[0]! })
    await loadUntilShown(page, () => page.goto(`/o/${slug}/agents/new`), box)
    await hands.tick(box)
    await shot(page, '12-new-workspace')
    await hands.press(page.getByRole('button', { name: en('cloud.newWorkspace.create') }))
    await expect(page).toHaveURL(/\/agents\/w\/[0-9a-f-]{36}/, { timeout: 30_000 })
    workspace = /\/w\/([0-9a-f-]{36})/.exec(page.url())![1]!
    await expect(page.locator('[data-workspace-app]')).toBeVisible({ timeout: 180_000 })
    await expect(composer(page).or(page.getByTestId('project-chat-input')).first()).toBeVisible({ timeout: 60_000 })
    await trustRepositories(page)
    await newChat(people.ed)
    for (const n of ['one', 'two']) {
      await writes(people.ed, `This is question ${n}`)
      await expect(answered(page, `question ${n}`)).toBeVisible({ timeout: 90_000 })
    }
    await writes(people.ed, 'This is question three')
    await expect(page.getByTestId('budget-end')).toHaveAttribute('data-waits', 'yes', { timeout: 60_000 })
    await shot(page, '13-budget-ended')
  })

  await scene('he asks for more where the work stopped; Adam gives less, and the work goes on by itself', async () => {
    const { page, hands } = people.ed
    await hands.press(page.getByTestId('budget-end').locator('[data-ask-for-more]'))
    const asking = dialog(page, 'ask-for-more')
    await expect(asking.locator('[data-ask-decides]')).toContainText('Adam Admin')
    await hands.write(asking.locator('[data-ask-amount]'), '20')
    await hands.write(asking.locator('[data-ask-reason]'), 'Two questions are left.')
    await shot(page, '14-asks')
    await hands.press(asking.locator('[data-ask-send]'))
    await expect(asking).toHaveCount(0)
    await expect(page.getByTestId('budget-end').locator('[data-ask-in-chat]')).toHaveAttribute('data-ask-in-chat', 'waiting')
    await settings(adam, 'usage', adam.page.locator('[data-budget-request]'))
    await expect(adam.page.locator('[data-budget-request]')).toContainText('Two questions are left.')
    await shot(adam.page, '15-request')
    await adam.hands.press(adam.page.locator('[data-ask-answer="less"]'))
    const from = Date.now()
    await expect(answered(page, 'question three')).toBeVisible({ timeout: 90_000 })
    note(`\tfrom the answer to the work that goes on: ${seconds(from)}`)
    await writes(people.ed, 'This is question four')
    await expect(answered(page, 'question four')).toBeVisible({ timeout: 60_000 })
  })

  await scene('a rule is loosened while Ed works, and tightened again', async () => {
    const { page } = people.ed
    const refused = page.getByText('does not let this go to a model')
    await writes(people.ed, 'This is question five about Project Heron')
    await expect(refused).toHaveCount(1, { timeout: 30_000 })
    await shot(page, '16-message-refused')
    const row = adam.page.locator('[data-settings-table="message-rules"] [data-row-key]').filter({ has: adam.page.locator('[data-rule="Names of projects"]') })
    await settings(adam, 'message-rules', row)
    const turn = async (on: boolean) => {
      await adam.hands.press(row.locator('[data-rule-change]'))
      const form = dialog(adam.page, 'message-rule')
      await adam.hands.tick(form.locator('[data-rule-on]'), on)
      await adam.hands.press(form.locator('[data-rule-save]'))
      await expect(form).toHaveCount(0)
      return Date.now()
    }
    const loose = await turn(false)
    await expect(async () => {
      await writes(people.ed, 'This is question six about Project Heron')
      await expect(answered(page, 'question six').first()).toBeVisible({ timeout: 8_000 })
    }).toPass({ timeout: 90_000 })
    note(`\tloosened, and it holds after ${seconds(loose)}`)
    const tight = await turn(true)
    await expect(async () => {
      const before = await refused.count()
      await writes(people.ed, 'This is question seven about Project Heron')
      await expect(refused).toHaveCount(before + 1, { timeout: 5_000 })
    }).toPass({ timeout: 90_000 })
    note(`\ttightened, and it holds after ${seconds(tight)}`)
  })

  await scene('each of them is offered the pages of the settings that are theirs, and a typed address shows no more', async () => {
    const offered = (page: Page) => page.locator('[data-settings-nav]').evaluateAll((all) => all.map((one) => one.getAttribute('data-settings-nav')!))
    const pagesOf: Partial<Record<Who, string[]>> = {}
    for (const who of ['fiona', 'adam', 'ed', 'rita', 'vic'] as const) {
      const { page } = people[who]
      await loadUntilShown(page, () => page.goto(`/o/${slug}/settings/general`), page.locator('main h1').first())
      pagesOf[who] = await offered(page)
      note(`\t${who} is offered ${pagesOf[who].length}: ${pagesOf[who].join(' ')}`)
    }
    for (const who of ['ed', 'rita', 'vic'] as const) {
      const { page } = people[who]
      const others = pagesOf.fiona!.filter((one) => !pagesOf[who]!.includes(one))
      expect(others, `${who} is not offered what only administrators set`).toEqual(expect.arrayContaining(['roles', 'groups', 'rule-sets', 'message-rules', 'plugins', 'sign-in-data', 'secrets', 'audit', 'benefit']))
      for (const id of others) {
        await loadUntilShown(page, () => page.goto(`/o/${slug}/settings/${id}`), page.locator('main h1, h1').first())
        // the list of pages on a phone is a field; a button or another field would be something to press
        expect([await page.locator('main button').count(), await page.locator('main :is(input, select, textarea):not(#settings-page-picker)').count()], `${who} at ${id}`).toEqual([0, 0])
      }
      note(`\t${who} typed the addresses of ${others.length} other pages: nothing to press on any of them`)
      await shot(page, `17-typed-${who}`)
    }
  })

  await scene('Vic, who may only look, and Rita, who reviews, are offered no start; somebody of another company finds nothing', async () => {
    for (const who of ['vic', 'rita'] as const) {
      const { page } = people[who]
      const main = page.locator('main').first()
      await loadUntilShown(page, () => page.goto(`/o/${slug}/agents`), page.locator('main h1, h1').first())
      await expect(main).not.toContainText(en('cloud.agents.loading'))
      await expect(main).not.toContainText('hello-world')
      await shot(page, `18-agents-${who}`)
      await page.goto(`/o/${slug}/agents/new`)
      await expect(main).toContainText(en('cloud.common.notAllowed'))
      await expect(page.getByRole('button', { name: en('cloud.newWorkspace.create') })).toHaveCount(0)
      await page.goto(`/o/${slug}/agents/w/${workspace}`)
      await expect(page.locator('h1').first()).toBeVisible()
      await expect(page.locator('[data-workspace-app]')).toHaveCount(0)
      await shot(page, `19-workspace-${who}`)
    }
    for (const path of ['agents', `agents/w/${workspace}`, 'settings/general', 'settings/usage']) {
      const { page } = people.olga
      await page.goto(`/o/${slug}/${path}`)
      await expect(page.locator('h1').first()).toBeVisible()
      const words = await page.locator('body').innerText()
      expect(words).toContain(en('web.shell.notFound.title'))
      expect(words).not.toContain(`Strict ${tag}`)
      expect(words).not.toContain('hello-world')
    }
  })

  await scene('Adam lets each person read only what GitHub lets them read: Ed is out of his own workspace at once, and in again when he links his account', async () => {
    const { page, hands } = adam
    await opensWorkspace(people.ed)
    await settings(adam, 'git', page.locator('[data-repository-rule]'))
    const sure = dialog(page, 'repository-rule')
    await hands.asksFor(page.locator('[data-choice="repository-rule:person"]'), sure)
    await shot(page, '20-rule-by-person')
    await hands.press(sure.getByRole('button', { name: en('web.settings.git.commitNames.takeAway') }))
    await expect(sure).toHaveCount(0)
    await expect(page.locator('[data-repository-rule]')).toHaveAttribute('data-repository-rule', 'person')
    const from = Date.now()
    await expect(people.ed.page.locator('[data-workspace-app]')).toHaveCount(0, { timeout: 30_000 })
    note(`\tEd's open workspace closes after ${seconds(from)}`)
    await shot(people.ed.page, '21-ed-is-out')
    await people.ed.page.goto(`/o/${slug}/agents/w/${workspace}`)
    const closed = people.ed.page.locator('[data-closed-for-you]')
    await expect(closed).toBeVisible()
    await shot(people.ed.page, '22-why')
    for (const [n, role] of (['write', 'none'] as const).entries()) await fakeGithub.setCollaboratorRole(repositories[n]!, AT_GITHUB, role)
    await signedInAtGithub(people.ed.page, AT_GITHUB)
    linked = people.ed
    await people.ed.hands.press(closed.locator('[data-rights-link]'))
    const mine = people.ed.page.locator(`[data-commit-accounts="${slug}"] [data-commit-account]`)
    await people.ed.hands.press(mine.locator('[data-commit-link]'))
    await expect(mine).toHaveAttribute('data-state', 'works')
    await opensWorkspace(people.ed)
    await people.ed.page.goto(`/o/${slug}/agents/new`)
    await expect(people.ed.page.locator('main')).toContainText(repositories[0]!)
    await expect(people.ed.page.locator('main')).not.toContainText(repositories[1]!)
    await shot(people.ed.page, '23-only-what-github-lets-him-read')
  })

  await scene('the list of addresses holds: Ed is refused from elsewhere, in the middle of his work, and goes on at the office', async () => {
    const { page, hands } = adam
    const away = '127.0.0.80'
    await settings(adam, 'sign-in-data', page.locator('[data-mode="on"]'))
    await hands.press(page.locator('[data-mode="on"]'))
    const sure = dialog(page, 'address-mode')
    await hands.press(sure.getByRole('button', { name: en('web.settings.addresses.onConfirm') }))
    // the programs of the company would be shut out, which is said and not done
    await expect(sure).toContainText('tick them under')
    await shot(page, '24-who-would-be-shut-out')
    await hands.press(sure.getByRole('button', { name: en('common.cancel') }))
    await hands.press(page.locator('[data-group="anywhere:service_tokens"]'))
    await expect(page.locator('[data-group="anywhere:service_tokens"]')).toBeChecked()
    await hands.press(page.locator('[data-mode="on"]'))
    await hands.press(sure.getByRole('button', { name: en('web.settings.addresses.onConfirm') }))
    await expect(sure).toHaveCount(0)
    await expect(page.locator('[data-mode="on"]')).toHaveAttribute('aria-pressed', 'true')
    await shot(page, '24-list-holds')
    const home = await goTo(people.ed.page, away)
    await people.ed.page.goto(`/o/${slug}/agents`)
    await expect(people.ed.page.locator('[data-address-refused]')).toBeVisible()
    await shot(people.ed.page, '25-refused-from-elsewhere')
    await home()
    await people.ed.hands.press(people.ed.page.locator('[data-refused-again]'))
    await expect(people.ed.page.locator('[data-address-refused]')).toHaveCount(0)
  })

  await scene('the record names who changed what, and Ed sees his own use', async () => {
    const { page } = adam
    await settings(adam, 'audit', page.locator('[data-audit-actor]').first())
    await shot(page, '26-record')
    const own = people.ed.page
    await loadUntilShown(own, () => own.goto('/account/usage'), own.locator('main h1, h1').first())
    await shot(own, '27-own-use')
    await settings(adam, 'plugins', page.locator('[data-plugin-add]').first())
    await shot(page, '28-plugins')
    await settings(adam, 'benefit', page.locator('main h1').first())
    await shot(page, '29-benefit')
  })

  await scene('with the switches off everything is as before the plan: nothing of it is offered, and nothing of it holds', async () => {
    for (const flag of SWITCHES) await setFlag(flag, '--remove-allow-org', slug, '--deny-org', slug)
    const off = Date.now()
    const { page } = adam
    await expect(async () => {
      await page.goto(`/o/${slug}/settings/general`)
      await expect(page.locator('main h1').first()).toBeVisible()
      await expect(page.locator('[data-settings-nav="rule-sets"], [data-settings-nav="message-rules"], [data-settings-nav="roles"], [data-settings-nav="plugins"], [data-settings-nav="benefit"]')).toHaveCount(0, { timeout: 2_000 })
    }).toPass({ timeout: 60_000 })
    await shot(page, '30-switches-off')
    await opensWorkspace(people.ed)
    await expect(composer(people.ed.page)).toBeVisible({ timeout: 60_000 })
    // a workspace that runs hears of a switch as it does of a rule: within a minute
    await expect(async () => {
      await writes(people.ed, 'This is question nine about Project Heron')
      await expect(answered(people.ed.page, 'question nine').first()).toBeVisible({ timeout: 8_000 })
    }).toPass({ timeout: 90_000 })
    note(`\tswitched off, and nothing holds after ${seconds(off)}`)
    await shot(people.ed.page, '31-works-as-before')
    // the company goes away, and no list of a switch keeps it
    for (const flag of SWITCHES) await setFlag(flag, '--remove-deny-org', slug)
  })
  expect(wrong).toEqual([])
})
