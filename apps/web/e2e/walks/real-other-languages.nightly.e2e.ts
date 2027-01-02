/**
 * The first task in a repository whose language the workspace does not have (LST-3, docs/cloud/walks.md): Java, Go, Rust, C#, PHP and Ruby. Nobody has set anything up.
 * The person writes one sentence about a mistake, and a real model works on it in a real workspace. Then an owner does what the agents asked for, one press for each
 * language, and the person writes one sentence more. The second walk has the machine prepared once ("Write it for me", docs/cloud/environments.md), and asks the same.
 *
 *   NEXGILE_DEV_RUNNERS=provider NEXGILE_E2E_MODEL_API_KEY=… bun run test:walk real-other-languages      (in apps/web)
 *   NEXGILE_E2E_LANGUAGES=Java,Go                                                                         only these
 *
 * What the agent did with its tools is in `real-other-languages-tools.txt` beside the page of the walk, and what people read in `-said.txt`.
 */
import { writeFileSync } from 'node:fs'
import type { Browser, Page } from '@playwright/test'
import { threadState } from '../../../../packages/shared/src/threads/state.ts'
import type { ProjectChatEntry, ThreadRecord } from '../../../../packages/shared/src/threads/types.ts'
import { expect, test, type FakeGithubHelpers, type RealModel, type TestOrg } from '../support/fixtures.ts'
import { loadUntilShown } from '../support/load.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { startThreadsWithoutAsking } from '../support/scripted.ts'
import { en } from '../support/session-checks.ts'
import { engineWorkspace, openRpc, type Rpc } from '../support/sources.ts'
import { setFlag } from '../support/admin.ts'
import { stack } from '../support/stack.ts'
import { asOwner, onlySharedModels, shareModel, takeModelBack, trustAndOpen } from '../support/workspace.ts'
import { spentWith } from './commit.ts'
import { OTHER_LANGUAGES, type OtherLanguage } from './other-languages.ts'
import { requestsOf, sharesRealModel, toolsIn, type Request } from './real-day.ts'
import { browserOf, everybodyLeaves } from './shop.ts'
import { Walk } from './walk.ts'

const MINUTES = 60_000
const AT_ONCE = 2
/** Repositories of the made-up GitHub whose files are replaced. */
const PLACES = ['hello-world', 'specs-demo', 'billing-demo', 'shop-demo', 'dotnet-demo', 'jsp-demo']
const WISH = 'An order of exactly 100 euros should be sent for free, but we charge 4.90 for it. Please repair that.'
const AGAIN = 'The addresses are allowed now, and the workspace was stopped and started. Please run the tests.'
const only = process.env.NEXGILE_E2E_LANGUAGES?.split(',')
const languages = OTHER_LANGUAGES.filter(({ name }) => !only || only.includes(name))

interface Done {
  language: OtherLanguage
  page: Page
  seconds: number
  threads: ThreadRecord[]
  chat: ProjectChatEntry[]
  requests: Request[]
  /** Says something in the chat, and waits until every thread has ended or asks somebody. */
  say: (what: string) => Promise<Done>
  /** Stops the workspace: an organisation may have only so many at once. */
  stop: () => Promise<void>
  /** Starts it again, and opens its page. */
  again: () => Promise<void>
}
interface Here { browser: Browser; org: TestOrg; fakeGithub: FakeGithubHelpers; realModel: RealModel }

async function firstTask(language: OtherLanguage, repository: { id: string; fullName: string }, { browser, org, fakeGithub, realModel }: Here): Promise<Done> {
  const params = { orgId: org.id }
  const before = await fakeGithub.readFiles(repository.fullName, 'main')
  const workspace = await asOwner(org, async client => (await client.call('workspaces.create', { params, body: { name: `Shipping in ${language.name}`, repositoryIds: [repository.id], resourceClass: 'medium' } })).workspace)
  const at = { params: { ...params, workspaceId: workspace.id } }
  const isNow = (state: string) => expect.poll(async () => (await asOwner(org, client => client.call('workspaces.get', at))).workspace.state, { timeout: 3 * MINUTES }).toBe(state)
  await isNow('running')
  const page = await browserOf(browser, 'owner@acme.test')
  const shown = page.locator('[data-startup], [data-workspace-app]').filter({ visible: true }).first()
  await loadUntilShown(page, () => page.goto(`/o/${org.slug}/agents/w/${workspace.id}`), shown, { timeout: MINUTES })
  const route = await trustAndOpen(page, realModel)
  await onlySharedModels(page)
  await startThreadsWithoutAsking(page, route, { prPollMinutes: 1 })
  const project = route.split('/').at(-1)!
  const address = page.url()
  // One connection for each time the page is opened: a person may have only so many
  let rpc: Rpc | undefined
  const all = async () => {
    rpc ??= await openRpc(page, { orgId: org.id, workspaceId: workspace.id })
    return rpc.call<{ threads: ThreadRecord[]; chat: ProjectChatEntry[] }>('threads:getProject', await engineWorkspace(rpc), project)
  }
  const isWorking = ({ threads }: { threads: ThreadRecord[] }) => threads.some(thread => threadState(thread) === 'working')

  const say = async (what: string): Promise<Done> => {
    const began = Date.now()
    const had = (await all()).chat.length
    const input = page.getByTestId('project-chat-input')
    await input.fill(what)
    await input.press('Enter')
    // A thread works, or the coordinator has answered without one
    const hasBegun = async () => { const now = await all(); return isWorking(now) || now.chat.slice(had).some(({ kind }) => kind === 'coordinator_message') }
    await expect.poll(hasBegun, { timeout: 3 * MINUTES, intervals: [1_000] }).toBe(true)
    // Nobody answers a question here, so a thread that waits for one that asks somebody has ended too
    let quiet = 0
    await expect.poll(async () => (quiet = isWorking(await all()) ? 0 : quiet + 1), { timeout: 25 * MINUTES, intervals: [4_000] }).toBeGreaterThan(3)
    const { threads, chat } = await all()
    const ended = Math.max(0, ...threads.map(({ lastReport }) => Date.parse(lastReport?.at ?? '') || 0))
    return { language, page, threads, chat, say, stop, again, seconds: Math.round(((ended > began ? ended : Date.now()) - began) / 1000), requests: await requestsOf(fakeGithub, repository.fullName, before) }
  }
  const stop = async () => {
    await page.goto('about:blank')
    await asOwner(org, client => client.call('workspaces.stop', at))
    await isNow('stopped')
  }
  const again = async () => {
    await asOwner(org, client => client.call('workspaces.start', at))
    await isNow('running')
    await loadUntilShown(page, () => page.goto(address), page.getByTestId('project-chat-input'), { timeout: MINUTES })
    rpc = undefined
  }
  return say(WISH)
}

/** "Write it for me": an agent describes the repository until a build of it goes well, somebody merges that, and the machine is built. Answers how it went. */
async function prepare(language: OtherLanguage, repository: { id: string; fullName: string }, { org, fakeGithub }: Here): Promise<string> {
  const params = { orgId: org.id }
  const began = Date.now()
  const { proposal } = await asOwner(org, client => client.call('environments.proposals.create', { params, body: { repositoryId: repository.id, resourceClass: 'medium' } }))
  const now = () => asOwner(org, async client => (await client.call('environments.proposals.get', { params: { ...params, proposalId: proposal.id } })).proposal)
  await expect.poll(async () => (await now()).endedAt, { timeout: 20 * MINUTES, intervals: [3_000] }).not.toBeNull()
  const { state, tries, failure, message, hosts } = await now()
  const took = `${state}, ${tries.map(({ result }) => result).join(', ')}, ${Math.round((Date.now() - began) / 1_000)} s${failure ? `: ${failure} ${message ?? ''} ${hosts.join(', ')}` : ''}`
  console.log(`[walk] ${language.name} prepared: ${took}\n${tries.map(one => `${one.failure ?? ''} ${one.message ?? ''}\n${one.text}`).join('\n---\n')}`)
  const [request] = await fakeGithub.pullRequests(repository.fullName)
  if (state !== 'proposed' || !request) return took
  await fakeGithub.mergePullRequest(repository.fullName, request.number)
  await expect.poll(async () => (await asOwner(org, client => client.call('environments.list', { params }))).items.some(one => one.repositories.some(({ id }) => id === repository.id) && one.used), { timeout: 10 * MINUTES, intervals: [3_000] }).toBe(true)
  return took
}

/** What an owner does on the page that the agents name. */
async function pressButtons(page: Page, org: TestOrg, buttons: readonly string[]): Promise<void> {
  await page.goto(`/o/${org.slug}/settings/network`)
  for (const button of buttons) await page.locator(`[data-network-preset="${button}"]`).click()
  await page.getByRole('button', { name: en('web.settings.network.save'), exact: true }).click()
  await expect(page.getByText(en('web.settings.network.saved'))).toBeVisible()
}

const names = (wrong: readonly Done[]) => wrong.map(({ language }) => language.name)
const saidIn = ({ threads, chat }: Done) => JSON.stringify([threads.map(({ lastReport }) => lastReport), chat])
/** The code is repaired in one of the pull requests (the one that prepared the machine is one of them), and a thread says that it saw each of its lines hold. */
const isRepaired = ({ language, requests }: Done) => requests.some(({ files }) => language.isRight.test(files[language.where] ?? ''))
const isTried = ({ threads }: Done) => threads.some(({ lastReport }) => lastReport?.report.outcome === 'finished' && (lastReport.report.doneWhen ?? []).every(({ met }) => met))

test.describe('a repository whose language the workspace does not have, with a real model (LST-3) @nightly @slow', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.beforeEach(() => test.setTimeout(120 * MINUTES))

  let walk: Walk
  const rounds: Done[][] = []
  const said = ({ language, seconds, threads, chat }: Done) => [
    `## ${language.name}, ${seconds} s: ${threads.map(thread => `${thread.title}: ${threadState(thread)}`).join('; ')}`,
    ...threads.flatMap(({ asks, lastReport }) => [...(asks ?? []).map(ask => `asks: ${JSON.stringify(ask)}`), JSON.stringify(lastReport?.report, null, 1)]),
    ...chat.map(entry => `${entry.kind}: ${JSON.stringify(entry).slice(0, 1_500)}`),
  ].join('\n')
  test.afterEach(async ({ page, org, realModel }) => {
    const { responses } = realModel.proxy
    walk.fact(`Questions to ${realModel.upstreamModel}`, `${responses.length}, ${responses.filter(one => one.status !== 200).length} without an answer, US$${spentWith(realModel).toFixed(3)}`)
    const path = walk.write(test.info().title.startsWith('the same') ? 'real-other-languages-prepared' : 'real-other-languages')
    writeFileSync(path.replace(/\.html$/, '-tools.txt'), toolsIn(realModel))
    writeFileSync(path.replace(/\.html$/, '-said.txt'), rounds.splice(0).map((done, at) => `# Round ${at + 1}\n\n${done.map(said).join('\n\n')}`).join('\n\n'))
    console.log(`[walk] its page: ${path}`)
    await everybodyLeaves(page, org)
  })

  /** Not all at once: each has a workspace of its own. */
  async function forEach<T>(all: readonly T[], what: (one: T, at: number) => Promise<Done>, picture: string): Promise<Done[]> {
    const ends: Done[] = []
    const waiting = all.map((one, at) => ({ one, at }))
    rounds.push(ends)
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        const end = await what(next.one, next.at)
        ends.push(end)
        walk.fact(end.language.name, `${end.seconds} s, ${end.threads.map(threadState).join(' and ')}, ${end.requests.length} pull request(s): ${end.requests.flatMap(({ changed }) => changed).join(', ')}`)
        for (const { title, lastReport } of end.threads) console.log(`[walk] ${end.language.name}, ${title}: ${JSON.stringify(lastReport?.report)}`)
        await walk.picture(`${picture}: ${end.language.name}`, end.page)
        await end.stop()
      }
    }))
    return ends
  }

  /** One repository for each language. */
  async function shops(org: TestOrg, fakeGithub: FakeGithubHelpers) {
    const { repositories } = await fakeGithub.installApp(org, { repositories: PLACES.slice(0, languages.length) })
    for (const [at, { files }] of languages.entries()) await fakeGithub.pushCommit(repositories[at]!.fullName, files, 'What we charge for sending', { replace: true })
    return repositories
  }

  test('one sentence with nothing set up, then the buttons that the agents named', async ({ browser, page, org, fakeGithub, realModel, consoleGuard }) => {
    consoleGuard.allow(/WebSocket is already in CLOSING or CLOSED state|Failed to load resource|WebSocket connection/)
    walk = new Walk('The first task in a repository whose language the workspace does not have', () => spentWith(realModel))
    await sharesRealModel(org, realModel)
    const repositories = await shops(org, fakeGithub)

    walk.begin('Nobody has set anything up')
    const first = await walk.step({ what: `One sentence each, for ${languages.map(({ name }) => name).join(', ')}`, task: 'LST-3' }, () =>
      forEach(languages, (language, at) => firstTask(language, repositories[at]!, { browser, org, fakeGithub, realModel }), 'What the person reads'))
    const waiting = first.filter(one => !isTried(one))
    await walk.also({ what: 'The mistake is repaired in every one, also where nothing can run', task: 'LST-3' }, async () => {
      expect(names(first.filter(one => !isRepaired(one)))).toEqual([])
    })
    await walk.also({ what: 'Nobody is asked to approve an install', task: 'LST-3' }, async () => {
      expect(names(first.filter(({ threads }) => threads.some(thread => threadState(thread) === 'needs_you' && !thread.lastReport)))).toEqual([])
    })
    await walk.also({ what: 'Where the tests did not run, the person reads which button helps', task: 'LST-3' }, async () => {
      expect(names(waiting.filter(one => !saidIn(one).includes('Network access') || !saidIn(one).includes('To build code')))).toEqual([])
    })
    walk.counted({})
    if (waiting.length === 0) return

    walk.begin('An owner presses the buttons, and the workspaces are stopped and started')
    await walk.step({ what: 'Settings, Network access: one press for each language, and Save', task: 'LST-3' }, () => pressButtons(page, org, waiting.map(({ language }) => language.button)))
    await walk.picture('The buttons', page)
    const second = await walk.step({ what: `"${AGAIN}"`, task: 'LST-3' }, () =>
      forEach(waiting, async one => {
        await one.again()
        return one.say(AGAIN)
      }, 'After the buttons'))
    await walk.also({ what: 'Now the tests run in every one', task: 'LST-3' }, async () => expect(names(second.filter(one => !isTried(one)))).toEqual([]))
    walk.counted({})
  })

  test('the same sentence where the machine was prepared once', async ({ browser, page, org, fakeGithub, realModel, consoleGuard }) => {
    consoleGuard.allow(/WebSocket is already in CLOSING or CLOSED state|Failed to load resource|WebSocket connection/)
    walk = new Walk('The first task in such a repository where the machine was prepared once', () => spentWith(realModel))
    // The service asks the model by itself for these, and the stack's made-up provider answers it unless the model is called `direct/…`
    await shareModel(org, { baseUrl: stack.fakeLlmForRunner, model: `direct/${realModel.model}` })
    await setFlag('cloud.environments', '--allow-org', org.slug)
    await pressButtons(page, org, languages.map(({ button }) => button))
    const repositories = await shops(org, fakeGithub)
    const here = { browser, org, fakeGithub, realModel }

    walk.begin('Somebody presses "Write it for me" for each repository, and merges what comes')
    await walk.step({ what: `The machine for ${languages.map(({ name }) => name).join(', ')}`, task: 'LST-3' }, async () => {
      const waiting = languages.map((language, at) => ({ language, at }))
      await Promise.all(Array.from({ length: AT_ONCE }, async () => {
        for (let next = waiting.shift(); next; next = waiting.shift()) walk.fact(next.language.name, await prepare(next.language, repositories[next.at]!, here))
      }))
    })
    await page.goto(`/o/${org.slug}/settings/environments`)
    await expect(page.locator('[data-settings-table="environments"] tbody tr').first()).toBeVisible()
    await walk.picture('The prepared machines', page)
    await takeModelBack(org)
    await sharesRealModel(org, realModel)
    walk.counted({})

    walk.begin('One sentence each, in new workspaces')
    const ends = await walk.step({ what: `"${WISH}"`, task: 'LST-3' }, () => forEach(languages, (language, at) => firstTask(language, repositories[at]!, here), 'With a prepared machine'))
    await walk.also({ what: 'Each is repaired, and its tests ran', task: 'LST-3' }, async () => expect(names(ends.filter(one => !isRepaired(one) || !isTried(one)))).toEqual([]))
    walk.counted({})
  })
})
