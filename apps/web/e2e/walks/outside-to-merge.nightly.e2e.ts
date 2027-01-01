/**
 * From a message outside to a merged pull request (LST-1, docs/cloud/walks.md), with real workspace containers and the made-up services of the stack. Somebody asks
 * for work where they are: in a channel of Slack, with a ticket of Jira, or with a call to the API. The workspace sleeps at that moment. An agent works on a machine of its own and
 * opens the pull request in their name, the automatic review finds something, a check is red, a colleague opens the preview and writes what they see. All three reach
 * the agent by themselves, it repairs each one, and a person merges. Where it was asked, each step can be read.
 *
 *   NEXGILE_DEV_RUNNERS=provider NEXGILE_WALK_ROUNDS=3 bun run test:walk outside-to-merge      (in apps/web)
 *   (with NEXGILE_WALK_PLAIN=1: the rounds alone)
 *
 * Nothing else may use the made-up Slack meanwhile: it is one for the whole stack.
 */
import { execFileSync } from 'node:child_process'
import { randomBytes, randomInt } from 'node:crypto'
import { setTimeout as pause } from 'node:timers/promises'
import type { Browser, BrowserContext, Page } from '@playwright/test'
import type { CoworkThread } from '@nexgile/platform-client'
import { systemSql } from '../specs/support/chat-turns.ts'
import { platformScript, renewPlatform, setFlag } from '../support/admin.ts'
import { doorOf } from '../support/door.ts'
import { deleteOrg, expect, test, type FakeGithubHelpers, type StartScriptedModel, type TestOrg } from '../support/fixtures.ts'
import { unlinkGithub } from '../support/git-accounts.ts'
import { containerOf } from '../support/killed-runner.ts'
import { MADE_UP_CHATS } from '../support/made-up-chats.ts'
import { signInAs } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { commentAt } from '../support/previews.ts'
import { letPeopleWriteAsThemselves, linkMyGithub, setPullRequests } from '../support/pull-requests.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { startThreadsWithoutAsking } from '../support/scripted.ts'
import { en } from '../support/session-checks.ts'
import { slack } from '../support/slack.ts'
import { stack } from '../support/stack.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces, shareModels } from '../support/workspace.ts'
import { DOOR_NAMES, openDoor, type Asker, type Door, type DoorName } from './doors.ts'
import { wrongIn, type Left } from './steps.ts'
import { codeOf, FINDING, ORDER, pageOf, PAY, PRICES, REPORTS, storyModel, taskOf, titleOf, type StoryModel } from './story-model.ts'
import { Walk } from './walk.ts'

const ROUNDS = Number(process.env.NEXGILE_WALK_ROUNDS ?? 1)
const FLAGS = ['cloud.start_outside', 'cloud.thread_machines', 'cloud.auto_review', 'cloud.previews', 'cloud.person_budgets']
const LONG = 300_000
/** Their accounts at the made-up GitHub, where each is one person's. */
const ASKER = 'acme-editor'
const ownerOf = (org: TestOrg) => org.owner.email.replace(/^(.+)@(.+)\.test$/, '$2-$1')
/** The app of the shop is its folder `site`, as a server of files shows it. */
const SHOP = { 'site/index.html': '<!doctype html><html lang="en"><title>Shop</title><h1>Shop</h1></html>\n' }
const RUN = 'exec python3 -m http.server "$PORT" --bind 0.0.0.0 --directory site'

/** An organisation with everything that the story needs. */
interface Shop {
  org: TestOrg
  page: Page
  /** Who asks, and who looks at the preview, each in a browser of their own. */
  asker: Asker
  colleague: Page
  repository: { id: string; fullName: string }
  workspaceId: string
  model: StoryModel
  github: FakeGithubHelpers
  /** All threads of the organisation that came through a door. */
  threads(): Promise<CoworkThread[]>
}

const contexts: BrowserContext[] = []
async function browserOf(browser: Browser, email: string): Promise<Page> {
  const context = await browser.newContext({ baseURL: stack.web })
  contexts.push(context)
  const page = await context.newPage()
  page.setDefaultTimeout(60_000)
  await signInAs(page, email, '/account')
  return page
}

const sleeps = async ({ org, workspaceId }: Shop): Promise<void> => asOwner(org, async (client) => {
  const params = { orgId: org.id, workspaceId }
  if ((await client.call('workspaces.get', { params })).workspace.state !== 'stopped') await client.call('workspaces.stop', { params })
  await expect.poll(async () => (await client.call('workspaces.get', { params })).workspace.state, { timeout: LONG }).toBe('stopped')
})

/** Nobody works in the workspace, so it falls asleep by itself: the time that this takes is over at once. Only what nobody stopped by hand wakes for a report. */
const fallsAsleep = ({ org, workspaceId }: Shop): Promise<void> => expect.poll(async () => {
  await systemSql([`update workspaces set last_active_at = now() - interval '1 day', state_changed_at = now() - interval '1 day' where id = '${workspaceId}' and org_id = '${org.id}' and state = 'running'`])
  return asOwner(org, async client => (await client.call('workspaces.get', { params: { orgId: org.id, workspaceId } })).workspace.state)
}, { timeout: LONG, intervals: [5_000] }).toBe('stopped')

async function openShop({ page, browser, org, fakeGithub, scriptedModel, addMember }: {
  page: Page; browser: Browser; org: TestOrg; fakeGithub: FakeGithubHelpers; scriptedModel: StartScriptedModel; addMember: (org: TestOrg, email: string, role: 'editor' | 'viewer') => Promise<string>
}): Promise<Shop> {
  for (const flag of FLAGS) await setFlag(flag, '--enabled', 'true', '--allow-org', org.slug)
  await platformScript(['scripts/plans.ts', 'assign', '--org', org.id, '--plan', 'default', '--override', 'runners.running.max=8', '--operator', 'e2e'])
  const model = storyModel()
  const scripted = await scriptedModel(model.respond, { reply: 'Ready.' })
  await shareModels(org, scripted, { [scripted.model]: PRICES }, scripted.model)
  const userId = await addMember(org, 'editor@acme.test', 'editor')
  await addMember(org, 'member@acme.test', 'editor')
  await addMember(org, 'viewer@acme.test', 'viewer')
  const { workspace, installed, route } = await createReadyWorkspace(page, org, { fakeGithub, model: scripted }, { files: SHOP })
  const repository = installed.repositories[0]!
  await startThreadsWithoutAsking(page, route, { prPollMinutes: 1, worksOn: { own: true } })
  // its models are those of the organisation, whose prices are known, and the app of each thread is shared with its pull request
  await page.evaluate(async (runCommand) => {
    const { electronAPI: api } = window as unknown as { electronAPI: {
      setDefaultLlmConnection(slug: string): Promise<{ success: boolean; error?: string }>
      getWorkspaces(): Promise<Array<{ id: string }>>
      getProjects(id: string): Promise<Array<{ config: { slug: string } }>>
      saveProjectEnvironment(id: string, slug: string, environment: object): Promise<unknown>
      threads: { updateProjectSettings(id: string, slug: string, patch: object): Promise<unknown> }
    } }
    const chosen = await api.setDefaultLlmConnection('org-house')
    if (!chosen.success) throw new Error(chosen.error)
    const [opened] = await api.getWorkspaces()
    const [project] = await api.getProjects(opened!.id)
    await api.saveProjectEnvironment(opened!.id, project!.config.slug, { basePort: 3000, runCommand })
    await api.threads.updateProjectSettings(opened!.id, project!.config.slug, { previewInPullRequest: true })
  }, RUN)
  await page.goto('about:blank')
  await setPullRequests(page.request, org, true)
  await letPeopleWriteAsThemselves(org, page.request)
  await asOwner(org, async (client) => {
    await client.call('reviews.repositories.update', { params: { orgId: org.id, repositoryId: repository.id }, body: { isOn: true } })
    await client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: workspace.id, userId }, body: { role: 'editor' } })
  })
  const theirs = await browserOf(browser, 'editor@acme.test')
  await linkMyGithub(theirs, org, ASKER)
  await fakeGithub.setCollaboratorRole(repository.fullName, ownerOf(org), 'admin')
  await linkMyGithub(page, org, ownerOf(org))
  return {
    org, page, repository, model, github: fakeGithub, workspaceId: workspace.id,
    asker: { email: 'editor@acme.test', userId, page: theirs }, colleague: await browserOf(browser, 'member@acme.test'),
    threads: async () => (await doorOf({ orgId: org.id, userId: org.owner.userId, door: 'api' }).list()).threads,
  }
}

const threadOf = async (shop: Shop, cue: string): Promise<CoworkThread | undefined> => (await shop.threads()).find(({ title }) => title.includes(cue))
/** Waits until the thread is so. */
async function becomes(shop: Shop, cue: string, what: string, is: (thread: CoworkThread) => boolean, timeout = LONG): Promise<CoworkThread> {
  let now: CoworkThread | undefined
  await expect.poll(async () => {
    now = await threadOf(shop, cue)
    return now !== undefined && is(now) ? what : `${now?.state ?? 'no thread'} ${now?.error?.code ?? now?.pause ?? now?.question?.needs ?? ''}`
  }, { timeout, intervals: [500], message: `the thread of ${cue}: ${what}` }).toBe(what)
  return now!
}
const pullOf = async (shop: Shop, cue: string) => (await shop.github.pullRequests(shop.repository.fullName)).filter(({ title }) => title === titleOf(cue))
const text = (shop: Shop, path: string, ref: string) => shop.github.readFile(shop.repository.fullName, path, ref)

/** A person reads the pull request on its page, and merges it there. */
async function mergeByHand({ page, org, repository }: Shop, number: number, walk?: Walk): Promise<void> {
  await expect(async () => {
    await page.goto(`/o/${org.slug}/agents/pull-requests/${repository.id}/${number}`)
    await expect(page.locator(`[data-one-pull-request="${number}"][data-ready]`)).toBeVisible({ timeout: 10_000 })
  }).toPass({ timeout: 90_000 })
  await walk?.picture('The pull request before a person merges it', page)
  await page.locator('[data-merge]').click()
  await page.locator('[data-merge-now]').click()
  await expect(page.locator('[data-not-open]')).toHaveText(en('web.pullRequests.merge.done'), { timeout: 60_000 })
  await page.goto('about:blank')
}

/** What may happen before a step of the story: something dies there. */
const STOPS = ['the machine is there', 'the pull request', 'the review', 'the preview', 'the repairs', 'the merge'] as const
type Before = (step: (typeof STOPS)[number], cue: string) => Promise<void>

/** One whole story through `door`. `name`: what is different in this round. */
async function story(walk: Walk, shop: Shop, door: Door, { name, before = async () => {} }: { name?: string; before?: Before } = {}): Promise<string> {
  const { model, github, repository: { fullName }, colleague } = shop
  const cue = `cue${randomBytes(4).toString('hex')}`
  model.begin(cue)
  walk.begin(name)
  await sleeps(shop)
  await shop.page.goto('about:blank')

  const from = performance.now()
  const asked = await walk.step({ what: door.first, task: door.task }, async () => {
    const known = await door.ask(titleOf(cue), taskOf(cue))
    await expect.poll(async () => (await threadOf(shop, cue)) !== undefined, { timeout: 120_000, intervals: [250] }).toBe(true)
    return known
  })
  await before('the machine is there', cue)
  await walk.step({ what: 'A machine of its own, in a workspace that slept', task: 'MCH-2' }, () => becomes(shop, cue, 'it works', ({ state }) => !['queued', 'starting'].includes(state)))
  await before('the pull request', cue)
  const number = await walk.step({ what: 'A pull request in the name of who asked', task: 'PRQ-6' }, async () => {
    await expect.poll(async () => (await pullOf(shop, cue)).length, { timeout: LONG, intervals: [500] }).toBe(1)
    const [pull] = await pullOf(shop, cue)
    const [mine] = await github.openPullRequestsFrom(fullName, pull!.head.ref)
    expect(mine!.user.login).toBe(ASKER)
    return pull!.number
  })
  // a red check, as the host's own runs report one
  await github.changePullRequest(fullName, number, 'checks', { conclusion: 'failure' })
  await walk.step({ what: 'From the message to the pull request', task: door.task, goalSeconds: 360 }, async () => performance.now() - from, ms => ms)

  await before('the review', cue)
  await walk.step({ what: 'The automatic review finds one thing', task: 'PRQ-1' }, () =>
    expect.poll(async () => (await github.reviewComments(fullName, number)).filter(({ body }) => body.includes(FINDING)).length, { timeout: LONG, intervals: [500] }).toBe(1))

  await before('the preview', cue)
  const branch = (await pullOf(shop, cue))[0]!.head.ref
  await walk.step({ what: 'A colleague opens the preview and writes what they see', task: 'SHW-2' }, async () => {
    let address = ''
    await expect.poll(async () => {
      address = /\*\*See it running:\*\* (\S+)/.exec((await pullOf(shop, cue))[0]!.body ?? '')?.[1] ?? ''
      return address !== ''
    }, { timeout: LONG, intervals: [1_000], message: 'the pull request says where to see it' }).toBe(true)
    await colleague.goto(new URL(`/${cue}.html`, address).href)
    // the first visit says whose app it is, before anything of it is shown
    const pay = colleague.getByRole('button', { name: PAY })
    const first = colleague.locator('[data-preview="first"]').getByRole('button', { name: en('web.preview.first.open') })
    await expect(first.or(pay)).toBeVisible({ timeout: 120_000 })
    if (await first.isVisible()) await first.click()
    await expect(pay).toBeVisible({ timeout: 120_000 })
    const card = await commentAt(colleague, pay, `Say ${ORDER} ${cue} here, please`)
    await walk.picture('A colleague writes what they see', colleague)
    await card.getByRole('button', { name: 'Send to the thread' }).click()
    await colleague.goto('about:blank')
  })

  await before('the repairs', cue)
  await walk.step({ what: 'The agent repairs what the review, the check and the colleague said', task: 'PRQ-2' }, async () => {
    await expect.poll(() => model.heard.filter(one => one.startsWith(cue)).map(one => one.split(' ')[1]).sort(), { timeout: LONG }).toEqual(['check', 'comment', 'finding', 'task'])
    await expect.poll(async () => [
      (await text(shop, codeOf(cue), branch))?.includes('(total ?? 0) * rate'), (await text(shop, codeOf(cue), branch))?.includes('const rate = 0.9'), (await text(shop, pageOf(cue), branch))?.includes(`${ORDER}<`),
    ], { timeout: LONG, intervals: [1_000] }).toEqual([true, true, true])
    await github.changePullRequest(fullName, number, 'checks', { conclusion: 'success' })
    // GitHub says that somebody pushed; the made-up one says it when it is told to
    await github.changePullRequest(fullName, number, 'synchronize')
  })
  await walk.step({ what: 'The review reads it again, and nothing is left to do', task: 'PRQ-2' }, () =>
    expect.poll(async () => (await github.checkRuns(fullName, branch)).filter(({ name }) => name === 'Nexgile review').map(({ conclusion }) => conclusion), { timeout: LONG, intervals: [1_000] }).toEqual(['success']))

  await before('the merge', cue)
  await walk.step({ what: 'A person merges', task: 'PRQ-5' }, () => mergeByHand(shop, number, walk))
  expect(await text(shop, codeOf(cue), 'main')).toContain('(total ?? 0) * rate')
  await walk.step({ what: 'Where it was asked, each answer can be read', task: door.task }, async () => {
    await becomes(shop, cue, 'it has ended', ({ state, pullRequest }) => state === 'finished' && pullRequest?.state === 'merged')
    // The repairs come in any order, and a ticket has the report of the last one alone
    await door.says(asked, door.name === 'API' ? /merged/ : new RegExp([REPORTS.check, REPORTS.finding, REPORTS.comment].join('|')))
  })
  const thread = (await threadOf(shop, cue))!
  walk.fact('What the thread cost, as the platform says it', `US$${thread.costUsd.toFixed(3)}`)
  expect(thread.costKnown).toBe(true)
  // one thread, one pull request, each piece of work once
  const commits = (await github.commits(fullName, 'main')).map(({ commit }) => commit.message.split('\n')[0]!).filter(message => message.endsWith(cue))
  expect(commits.filter(message => !/^Merge/.test(message)).sort()).toEqual([`A basket without a total ${cue}`, `Take the voucher off once ${cue}`, `The rate of a voucher ${cue}`, `What the button says ${cue}`])
  walk.counted(await left(shop))
  return cue
}

const machinesOf = async ({ org, workspaceId }: Shop) => (await asOwner(org, client => client.call('threadMachines.list', { params: { orgId: org.id, workspaceId } }))).items

/** Asks for work through `door` and holds the agent back at the step after its first commit, where `during` puts something into the way. */
async function inTheMiddle(shop: Shop, door: Door, during: (cue: string) => Promise<void>): Promise<{ cue: string; asked: string }> {
  const cue = `cue${randomBytes(4).toString('hex')}`
  shop.model.begin(cue)
  const held = shop.model.holdAt((of, piece, step) => of === cue && piece === 'task' && step === 1)
  const asked = await door.ask(titleOf(cue), taskOf(cue))
  try {
    await held.reached
    await during(cue)
  } finally {
    held.open()
  }
  return { cue, asked }
}

/** It ended right: one pull request with the work in it once, which a person merges. */
async function endsRight(shop: Shop, cue: string): Promise<void> {
  await becomes(shop, cue, 'its pull request is open', ({ state, pullRequest }) => state === 'finished' && pullRequest !== null)
  const pulls = await pullOf(shop, cue)
  expect(pulls).toHaveLength(1)
  await mergeByHand(shop, pulls[0]!.number)
  // The Git host tells of it a moment later, and that wakes the workspace: whoever looks at it afterwards finds it at rest
  await becomes(shop, cue, 'its pull request is merged', ({ pullRequest }) => pullRequest?.state === 'merged')
  const made = (await shop.github.commits(shop.repository.fullName, 'main')).filter(({ commit }) => commit.message.startsWith(`Take the voucher off once ${cue}`))
  expect(made).toHaveLength(1)
}

const signal = (name: string, pids: readonly string[]) => execFileSync('kill', [`-${name}`, ...pids])
/** The made-up GitHub answers nobody meanwhile, as a host that is away: who asks it waits, or gives up. */
async function hostIsAway(ms: number, until: () => Promise<void> = async () => {}): Promise<void> {
  const pids = execFileSync('pgrep', ['-f', 'infra/dev/fake-github/server.ts'], { encoding: 'utf8' }).trim().split('\n')
  signal('STOP', pids)
  try {
    await until()
    await pause(ms)
  } finally {
    signal('CONT', pids)
  }
}

/** The story once more, in which a machine, the platform and the host each die once, before a step that chance chooses. The page says which. */
async function whileThreeDie(walk: Walk, shop: Shop, door: Door): Promise<void> {
  const dies: Record<string, () => Promise<void>> = {
    'A machine': async () => {
      let running: string[] = []
      await expect.poll(async () => {
        const machines = (await machinesOf(shop)).filter(({ state }) => state === 'running').map(({ id }) => id)
        running = [...machines, shop.workspaceId].map(containerOf).filter(Boolean)
        return running.length
      }, { timeout: 120_000 }).toBeGreaterThan(0)
      execFileSync('docker', ['kill', running[0]!])
    },
    'The platform': renewPlatform,
    'The Git host': () => hostIsAway(20_000),
  }
  // To go through a round again that went wrong: NEXGILE_WALK_STOPS names the three places, in this order, as its page does
  const again = process.env.NEXGILE_WALK_STOPS?.split(',')
  const at = Object.entries(dies).map(([what, die], i) => ({ what, die, stop: again?.[i] ?? STOPS[randomInt(STOPS.length)]! }))
  await story(walk, shop, door, {
    name: 'While three die',
    before: async (stop) => {
      for (const one of at.filter(one => one.stop === stop)) {
        walk.fact(`${one.what} dies`, `before: ${stop}`)
        await one.die()
      }
    },
  })
}

/** The four kinds of trouble, and somebody who may not. Each ends right, or stops with the reason and leaves nothing behind. */
async function withTrouble(walk: Walk, shop: Shop, door: Door): Promise<void> {
  const { org, asker, workspaceId, model, repository } = shop
  const params = { orgId: org.id }
  const wrong = (name: string) => () => shots(shop, `trouble-${door.name}-${name}`)

  await walk.also({ what: 'The workspace goes to sleep in the middle', task: 'MCH-2' }, async () => {
    const { cue, asked } = await inTheMiddle(shop, door, () => fallsAsleep(shop))
    await endsRight(shop, cue)
    // A ticket has the last report alone, and by then that may be the one of a repair
    await door.says(asked, new RegExp(door.name === 'API' ? cue : Object.values(REPORTS).join('|')))
  }, wrong('sleep'))

  await walk.also({ what: 'The Git host is away for a minute', task: 'DOR-1' }, async () => {
    let isBack = Promise.resolve()
    const { cue } = await inTheMiddle(shop, door, async () => { isBack = hostIsAway(60_000) })
    await isBack
    await endsRight(shop, cue)
  }, wrong('host'))

  await walk.also({ what: 'Who asked loses the workspace in the middle', task: 'DOR-1' }, async () => {
    const access = { params: { ...params, workspaceId, userId: asker.userId } }
    try {
      const { cue } = await inTheMiddle(shop, door, () => asOwner(org, async (client) => { await client.call('workspaces.access.remove', access) }))
      const thread = await becomes(shop, cue, 'it stopped', ({ state }) => state === 'stopped' || state === 'failed')
      expect([thread.error?.code, thread.pullRequest]).toEqual(['access_lost', null])
      expect(await pullOf(shop, cue)).toEqual([])
    } finally {
      await asOwner(org, client => client.call('workspaces.access.set', { ...access, body: { role: 'editor' } }))
    }
  }, wrong('right'))

  await walk.also({ what: 'The budget of who asked ends with the first steps, and more is given', task: 'CTL-1' }, async () => {
    const enough = 1_000
    let { budget } = await asOwner(org, client => client.call('budgets.create', { params, body: { scope: 'person', userId: asker.userId, work: 'all', period: 'month', amountUsd: enough, warnPercent: 80 } }))
    const allow = async (amountUsd: number) => {
      ({ budget } = await asOwner(org, client => client.call('budgets.update', { params: { ...params, budgetId: budget.id }, body: { expectedVersion: budget.version, amountUsd } })))
    }
    // What the work before this one cost comes in a little later: each answer says what they used by then
    for (let before = -1, end = Date.now() + LONG; before !== budget.usedUsd;) {
      if (Date.now() > end) throw new Error('what they used still grows')
      before = budget.usedUsd
      await pause(10_000)
      await allow(enough)
    }
    // Up to two cents more than that: the door lets them in, and the work costs six
    await allow(Math.ceil(budget.usedUsd * 100 + 1) / 100)
    const cue = `cue${randomBytes(4).toString('hex')}`
    model.begin(cue)
    await door.ask(titleOf(cue), taskOf(cue))
    await becomes(shop, cue, 'it waits for the budget', ({ pause: why, question }) => why === 'ai_budget' || question?.needs === 'budget')
    expect(await pullOf(shop, cue)).toEqual([])
    await allow(enough)
    await endsRight(shop, cue)
  }, wrong('budget'))

  await walk.also({ what: 'Somebody asks who may not: nothing begins, and the workspace sleeps on', task: door.task }, async () => {
    await sleeps(shop)
    const before = (await shop.threads()).length
    expect(await door.refused(taskOf('nobody'))).not.toContain(repository.fullName)
    expect((await shop.threads()).length).toBe(before)
    const { workspace } = await asOwner(org, client => client.call('workspaces.get', { params: { ...params, workspaceId } }))
    expect(workspace.state).toBe('stopped')
    expect(model.heard.filter(one => one.startsWith('nobody'))).toEqual([])
  }, wrong('refused'))
  await walk.also({ what: 'Afterwards nothing is at work, and no pull request is open', task: 'LST-1' }, async () => {
    expect(Object.values(await left(shop)).flat()).toEqual([])
  })
}

/** What everybody had in front of them when a story went wrong. */
async function shots({ page, asker, colleague }: Shop, name: string): Promise<void> {
  for (const [who, one] of Object.entries({ owner: page, asker: asker.page, colleague })) {
    await one.screenshot({ path: test.info().outputPath(`${name}-${who}.png`) }).catch(() => {})
  }
}

/** What is still open of everything that was asked. */
async function left(shop: Shop): Promise<Left> {
  return {
    'threads at work': (await shop.threads()).filter(({ state }) => !['finished', 'stopped', 'failed'].includes(state)).map(({ title, state }) => `${title} ${state}`),
    'open pull requests': (await shop.github.pullRequests(shop.repository.fullName)).filter(({ state }) => state === 'open').map(({ title }) => title),
    'requests that a made-up service refused': (await slack.state().catch(() => ({ problems: [] as unknown[] }))).problems.map(String),
  }
}

test.describe('from a message outside to a merged pull request (LST-1) @nightly @slow', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.beforeEach(({ consoleGuard, requestGuard }) => {
    consoleGuard.allow(/WebSocket is already in CLOSING or CLOSED state|Failed to load resource|WebSocket connection/)
    requestGuard.allow(MADE_UP_CHATS)
    requestGuard.allow(new URL(stack.fakeGithub).origin)
  })
  test.afterEach(async ({ page, org }) => {
    await page.goto('about:blank').catch(() => {})
    for (const context of contexts) for (const open of context.pages()) await unlinkGithub(open).catch(() => {})
    await unlinkGithub(page).catch(() => {})
    for (const context of contexts.splice(0)) await context.close()
    for (const flag of [...FLAGS, 'cloud.person_commits']) await setFlag(flag, '--remove-allow-org', org.slug)
    await setPullRequests(page.request, org, false)
    await deleteWorkspaces(org)
  })

  for (const name of DOOR_NAMES) {
    test(`${name}: ${ROUNDS} times in a row from the first words to the merge, once while three things die, and with trouble`, async ({ page, browser, org, fakeGithub, scriptedModel, addMember }) => {
      test.setTimeout(2_400_000 + ROUNDS * 900_000)
      const shop = await openShop({ page, browser, org, fakeGithub, scriptedModel, addMember })
      const door = await openDoor(name, shop)
      const walk = new Walk(`${name === 'API' ? 'A call to the API' : name} to a merged pull request`, shop.model.spentUsd)
      try {
        for (let round = 0; round < ROUNDS; round++) await story(walk, shop, door)
        if (!process.env.NEXGILE_WALK_PLAIN) {
          await whileThreeDie(walk, shop, door)
          await withTrouble(walk, shop, door)
        }
      } catch (error) {
        await shots(shop, `failed-${name}`)
        throw error
      } finally {
        console.log(`[walk] its page: ${walk.write(`outside-to-merge-${name.toLowerCase()}`)}`)
        await door.close()
      }
      expect(wrongIn(walk.rounds, walk.tried)).toEqual([])
    })
  }

  test('two stories at once in one repository, and a second organisation beside them that sees nothing of it', async ({ page, browser, org, fakeGithub, scriptedModel, addMember }) => {
    test.setTimeout(1_200_000)
    const first = await openShop({ page, browser, org, fakeGithub, scriptedModel, addMember })
    const theirs = await browserOf(browser, 'owner@globex.test')
    const hex = randomBytes(4).toString('hex')
    const me = await platformClient(theirs.request).call('me.get', {})
    const { org: made } = await platformClient(theirs.request).call('orgs.create', { body: { name: `E2E beside ${hex}`, slug: `e2e-beside-${hex}` } })
    const beside: TestOrg = { id: made.id, slug: made.slug, name: made.name, owner: { email: 'owner@globex.test', userId: me.user.id } }
    try {
      const second = await openShop({ page: theirs, browser, org: beside, fakeGithub, scriptedModel, addMember })
      const [ours, other] = [await openDoor('API', first), await openDoor('API', second)]
      const asked = [[first, ours], [first, ours], [second, other]] as const
      const cues = asked.map(([shop]) => {
        const cue = `cue${randomBytes(4).toString('hex')}`
        shop.model.begin(cue)
        return cue
      })
      await Promise.all(asked.map(([, door], i) => door.ask(titleOf(cues[i]!), taskOf(cues[i]!))))
      for (const [i, [shop]] of asked.entries()) await endsRight(shop, cues[i]!)
      // nothing of the one is in the other: no thread, no pull request, and not a word that its model was asked with
      expect((await first.threads()).map(({ title }) => title).sort()).toEqual([titleOf(cues[0]!), titleOf(cues[1]!)].sort())
      expect((await second.threads()).map(({ title }) => title)).toEqual([titleOf(cues[2]!)])
      expect(first.model.heard.some(one => one.startsWith(cues[2]!)) || second.model.heard.some(one => !one.startsWith(cues[2]!))).toBe(false)
      expect((await theirs.request.get(`/api/v1/orgs/${org.id}/workspaces/${first.workspaceId}`)).status()).toBe(404)
      expect((await theirs.request.get(`/api/v1/orgs/${beside.id}/workspaces/${first.workspaceId}`)).status()).toBe(404)
    } finally {
      for (const flag of [...FLAGS, 'cloud.person_commits']) await setFlag(flag, '--remove-allow-org', beside.slug)
      await deleteWorkspaces(beside)
      await deleteOrg(beside)
    }
  })
})
