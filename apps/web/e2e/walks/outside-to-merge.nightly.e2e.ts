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
import { systemSql } from '../specs/support/chat-turns.ts'
import { platformScript, renewPlatform, setFlag } from '../support/admin.ts'
import { doorOf } from '../support/door.ts'
import { deleteOrg, expect, test, type FakeGithubHelpers, type StartScriptedModel, type TestOrg } from '../support/fixtures.ts'
import { unlinkGithub } from '../support/git-accounts.ts'
import { containerOf } from '../support/killed-runner.ts'
import { MADE_UP_CHATS } from '../support/made-up-chats.ts'
import { signInAs } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { letPeopleWriteAsThemselves, linkMyGithub, setPullRequests } from '../support/pull-requests.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { slack } from '../support/slack.ts'
import { stack } from '../support/stack.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces, shareModels } from '../support/workspace.ts'
import { DOOR_NAMES, openDoor, type Asker, type Door } from './doors.ts'
import { wrongIn } from './steps.ts'
import { becomes, endsRight, left, LONG, nobodyBegins, pullOf, SHOP, STOPS, story, worksAsAShop, type Scene } from './story.ts'
import { PRICES, REPORTS, storyModel, taskOf, titleOf } from './story-model.ts'
import { Walk } from './walk.ts'

const ROUNDS = Number(process.env.NEXGILE_WALK_ROUNDS ?? 1)
const FLAGS = ['cloud.start_outside', 'cloud.thread_machines', 'cloud.auto_review', 'cloud.previews', 'cloud.person_budgets']
/** Their accounts at the made-up GitHub, where each is one person's. */
const ASKER = 'acme-editor'
const ownerOf = (org: TestOrg) => org.owner.email.replace(/^(.+)@(.+)\.test$/, '$2-$1')

/** An organisation with everything that the story needs. */
interface Shop extends Scene {
  org: TestOrg
  asker: Asker
  workspaceId: string
  github: FakeGithubHelpers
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

type Place = Pick<Shop, 'org' | 'workspaceId'>
const workspaceState = ({ org, workspaceId }: Place) => asOwner(org, async client => (await client.call('workspaces.get', { params: { orgId: org.id, workspaceId } })).workspace.state)
const sleeps = async (place: Place): Promise<void> => {
  if ((await workspaceState(place)) !== 'stopped') await asOwner(place.org, async client => { await client.call('workspaces.stop', { params: { orgId: place.org.id, workspaceId: place.workspaceId } }) })
  await expect.poll(() => workspaceState(place), { timeout: LONG }).toBe('stopped')
}

/** Nobody works in the workspace, so it falls asleep by itself: the time that this takes is over at once. Only what nobody stopped by hand wakes for a report. */
const fallsAsleep = ({ org, workspaceId }: Shop): Promise<void> => expect.poll(async () => {
  await systemSql([`update workspaces set last_active_at = now() - interval '1 day', state_changed_at = now() - interval '1 day' where id = '${workspaceId}' and org_id = '${org.id}' and state = 'running'`])
  return workspaceState({ org, workspaceId })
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
  const { workspace, installed } = await createReadyWorkspace(page, org, { fakeGithub, model: scripted }, { files: SHOP })
  const repository = installed.repositories[0]!
  await worksAsAShop(page, 'org-house', true)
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
    org, slug: org.slug, page, repository, model, github: fakeGithub, workspaceId: workspace.id, account: ASKER, ownMachines: true,
    asker: { email: 'editor@acme.test', userId, page: theirs }, colleague: await browserOf(browser, 'member@acme.test'),
    threads: async () => (await doorOf({ orgId: org.id, userId: org.owner.userId, door: 'api' }).list()).threads,
    sleeps: () => sleeps({ org, workspaceId: workspace.id }),
    workspaceState: () => workspaceState({ org, workspaceId: workspace.id }),
    refused: async () => (await slack.state().catch(() => ({ problems: [] as unknown[] }))).problems.map(String),
  }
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
  const { org, asker, workspaceId, model } = shop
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

  await nobodyBegins(walk, shop, door, wrong('refused'))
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
