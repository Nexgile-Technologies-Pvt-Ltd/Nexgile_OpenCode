/**
 * The story of LST-1 (docs/cloud/walks.md): somebody asks for work where they are, and it ends with a pull request that a person merges. It is told in two places with the same words: on the
 * stack of a developer (outside-to-merge.nightly.e2e.ts) and in an installation for one customer in a closed network (installation/installation.walk.ts). A `Scene` is such a place.
 */
import { randomBytes } from 'node:crypto'
import { expect, type Locator, type Page } from '@playwright/test'
import type { CoworkThread } from '@nexgile/platform-client'
import type { FakeGithubHelpers } from '../support/fixtures.ts'
import { commentAt } from '../support/previews.ts'
import { en } from '../support/session-checks.ts'
import type { Door } from './doors.ts'
import type { Left } from './steps.ts'
import { codeOf, FINDING, ORDER, pageOf, PAY, REPORTS, taskOf, titleOf, type StoryModel } from './story-model.ts'
import type { Walk } from './walk.ts'

export const LONG = 300_000
/** The app of the shop is its folder `site`, as a server of files shows it. */
export const SHOP = { 'site/index.html': '<!doctype html><html lang="en"><title>Shop</title><h1>Shop</h1></html>\n' }
const RUN = 'exec python3 -m http.server "$PORT" --bind 0.0.0.0 --directory site'

/** An organisation with everything that the story needs, and how to reach what it is about. */
export interface Scene {
  slug: string
  /** The owner, and who looks at the preview, each in a browser of their own. */
  page: Page
  colleague: Page
  repository: { id: string; fullName: string }
  /** The account at the Git host of who asks. */
  account: string
  /** Each thread has a machine of its own. Without it, it works in the workspace. */
  ownMachines: boolean
  model: StoryModel
  github: Pick<FakeGithubHelpers, 'pullRequests' | 'openPullRequestsFrom' | 'changePullRequest' | 'reviewComments' | 'checkRuns' | 'commits' | 'readFile'>
  /** All threads of the organisation that came through a door. */
  threads(): Promise<CoworkThread[]>
  /** Somebody stops the workspace, and it sleeps. */
  sleeps(): Promise<void>
  workspaceState(): Promise<string>
  /** What a made-up service refused. */
  refused(): Promise<string[]>
}

/**
 * The project of the workspace that is open on `page` starts threads without asking, asks the models of `connection`, which are the organisation's, so that their prices are known, and shares the
 * app of each thread with its pull request. `own`: a thread gets a machine of its own.
 */
export async function worksAsAShop(page: Page, connection: string, own: boolean): Promise<void> {
  await page.evaluate(async ([runCommand, connection, own]) => {
    const { electronAPI: api } = window as unknown as { electronAPI: {
      setDefaultLlmConnection(slug: string): Promise<{ success: boolean; error?: string }>
      getWorkspaces(): Promise<Array<{ id: string }>>
      getProjects(id: string): Promise<Array<{ config: { slug: string } }>>
      saveProjectEnvironment(id: string, slug: string, environment: object): Promise<unknown>
      threads: { updateProjectSettings(id: string, slug: string, patch: object): Promise<unknown> }
    } }
    const chosen = await api.setDefaultLlmConnection(connection)
    if (!chosen.success) throw new Error(chosen.error)
    const [opened] = await api.getWorkspaces()
    const [project] = await api.getProjects(opened!.id)
    await api.saveProjectEnvironment(opened!.id, project!.config.slug, { basePort: 3000, runCommand })
    await api.threads.updateProjectSettings(opened!.id, project!.config.slug, { startPolicy: 'start', prPollMinutes: 1, worksOn: { own }, previewInPullRequest: true })
  }, [RUN, connection, own] as const)
}

const threadOf = async (shop: Scene, cue: string): Promise<CoworkThread | undefined> => (await shop.threads()).find(({ title }) => title.includes(cue))
/** Waits until the thread is so. */
export async function becomes(shop: Scene, cue: string, what: string, is: (thread: CoworkThread) => boolean, timeout = LONG): Promise<CoworkThread> {
  let now: CoworkThread | undefined
  await expect.poll(async () => {
    now = await threadOf(shop, cue)
    return now !== undefined && is(now) ? what : `${now?.state ?? 'no thread'} ${now?.error?.code ?? now?.pause ?? now?.question?.needs ?? ''}`
  }, { timeout, intervals: [500], message: `the thread of ${cue}: ${what}` }).toBe(what)
  return now!
}
export const pullOf = async (shop: Scene, cue: string) => (await shop.github.pullRequests(shop.repository.fullName)).filter(({ title }) => title === titleOf(cue))
const text = (shop: Scene, path: string, ref: string) => shop.github.readFile(shop.repository.fullName, path, ref)

/** A person reads the pull request on its page, and merges it there. */
export async function mergeByHand({ page, slug, repository }: Pick<Scene, 'page' | 'slug' | 'repository'>, number: number, walk?: Walk): Promise<void> {
  await expect(async () => {
    await page.goto(`/o/${slug}/agents/pull-requests/${repository.id}/${number}`)
    await expect(page.locator(`[data-one-pull-request="${number}"][data-ready]`)).toBeVisible({ timeout: 10_000 })
  }).toPass({ timeout: 90_000 })
  await walk?.picture('The pull request before a person merges it', page)
  const [isNotOpen, mergeNow, news] = ['[data-not-open]', '[data-merge-now]', '[data-show-news]'].map(one => page.locator(one)) as [Locator, Locator, Locator]
  await expect(async () => {
    if (!(await isNotOpen.isVisible())) {
      // A repair that the agent pushed meanwhile is not merged unseen: the page asks the person to look at it first
      if (await news.isVisible()) await news.click({ timeout: 5_000 })
      if (!(await mergeNow.isVisible())) await page.locator('[data-merge]').click({ timeout: 10_000 })
      await mergeNow.click({ timeout: 10_000 })
    }
    await expect(isNotOpen).toHaveText(en('web.pullRequests.merge.done'), { timeout: 30_000 })
  }).toPass({ timeout: 150_000 })
  await page.goto('about:blank')
}

/** What may happen before a step of the story: something dies there. */
export const STOPS = ['the machine is there', 'the pull request', 'the review', 'the preview', 'the comment is there', 'the repairs', 'the merge'] as const
type Before = (step: (typeof STOPS)[number], cue: string) => Promise<void>

/** One whole story through `door`. `name`: what is different in this round. */
export async function story(walk: Walk, shop: Scene, door: Door, { name, before = async () => {} }: { name?: string; before?: Before } = {}): Promise<string> {
  const { model, github, repository: { fullName }, colleague } = shop
  const cue = `cue${randomBytes(4).toString('hex')}`
  model.begin(cue)
  walk.begin(name)
  await shop.sleeps()
  await shop.page.goto('about:blank')

  const from = performance.now()
  const asked = await walk.step({ what: door.first, task: door.task }, async () => {
    const known = await door.ask(titleOf(cue), taskOf(cue))
    await expect.poll(async () => (await threadOf(shop, cue)) !== undefined, { timeout: 120_000, intervals: [250] }).toBe(true)
    return known
  })
  await before('the machine is there', cue)
  await walk.step({ what: shop.ownMachines ? 'A machine of its own, in a workspace that slept' : 'The workspace, which slept, is at work', task: 'MCH-2' }, () => becomes(shop, cue, 'it works', ({ state }) => !['queued', 'starting'].includes(state)))
  await before('the pull request', cue)
  const number = await walk.step({ what: 'A pull request in the name of who asked', task: 'PRQ-6' }, async () => {
    await expect.poll(async () => (await pullOf(shop, cue)).length, { timeout: LONG, intervals: [500] }).toBe(1)
    const [pull] = await pullOf(shop, cue)
    const [mine] = await github.openPullRequestsFrom(fullName, pull!.head.ref)
    expect(mine!.user.login).toBe(shop.account)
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
    await before('the comment is there', cue)
    // Whoever leaves before it is sent takes the words along: the platform can die in the next moment. When it did, the card says so, and has a button for the same words
    const [sent, again] = [card.locator('form.sent'), card.getByRole('button', { name: en('web.preview.comment.again') })]
    await expect(async () => {
      if (await again.isVisible()) await again.click({ timeout: 5_000 })
      await expect(sent).toBeVisible({ timeout: 10_000 })
    }).toPass({ timeout: 200_000 })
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

/** It ended right: one pull request with the work in it once, which a person merges. */
export async function endsRight(shop: Scene, cue: string): Promise<void> {
  await becomes(shop, cue, 'its pull request is open', ({ state, pullRequest }) => state === 'finished' && pullRequest !== null)
  const pulls = await pullOf(shop, cue)
  expect(pulls).toHaveLength(1)
  await mergeByHand(shop, pulls[0]!.number)
  // The Git host tells of it a moment later, and that wakes the workspace: whoever looks at it afterwards finds it at rest
  await becomes(shop, cue, 'its pull request is merged', ({ pullRequest }) => pullRequest?.state === 'merged')
  const made = (await shop.github.commits(shop.repository.fullName, 'main')).filter(({ commit }) => commit.message.startsWith(`Take the voucher off once ${cue}`))
  expect(made).toHaveLength(1)
}

/** What is still open of everything that was asked. */
export async function left(shop: Pick<Scene, 'threads' | 'github' | 'repository' | 'refused'>): Promise<Left> {
  return {
    'threads at work': (await shop.threads()).filter(({ state }) => !['finished', 'stopped', 'failed'].includes(state)).map(({ title, state }) => `${title} ${state}`),
    'open pull requests': (await shop.github.pullRequests(shop.repository.fullName)).filter(({ state }) => state === 'open').map(({ title }) => title),
    'requests that a made-up service refused': await shop.refused(),
  }
}

/** Somebody asks who may not: nothing begins, and the workspace sleeps on. */
export async function nobodyBegins(walk: Walk, shop: Scene, door: Door, whenWrong?: () => Promise<void>): Promise<void> {
  await walk.also({ what: 'Somebody asks who may not: nothing begins, and the workspace sleeps on', task: door.task }, async () => {
    await shop.sleeps()
    const before = (await shop.threads()).length
    expect(await door.refused(taskOf('nobody'))).not.toContain(shop.repository.fullName)
    expect((await shop.threads()).length).toBe(before)
    expect(await shop.workspaceState()).toBe('stopped')
    expect(shop.model.heard.filter(one => one.startsWith('nobody'))).toEqual([])
  }, whenWrong)
}
