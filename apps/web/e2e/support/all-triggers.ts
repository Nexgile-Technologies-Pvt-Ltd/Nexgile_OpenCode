/**
 * Everything that starts a task (AUT-1 to AUT-3, docs/cloud/start-a-task.md), as it really happens: a push at GitHub, a pipeline at GitLab, a word in a channel
 * of Slack, a label in Jira, an alarm of Grafana, a number of the company map that falls, and everything in Specs. For the walk over the whole epic (`cowork-automations-walk.e2e.ts`).
 */
import { createHash, randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { TASK_TRIGGER_TYPES, type PlatformClient, type TaskTrigger, type TaskTriggerType } from '@nexgile/platform-client'
import { connected, copied, inStep, order as orderJira, ownJira } from '../specs/support/own-jira.ts'
import { openDocument } from '../specs/support/spec-editor.ts'
import type { SpecsTeam } from '../specs/support/specs-fixtures.ts'
import { deliveries, makeWatch } from './company-map-watched.ts'
import { expect, type FakeGithubHelpers } from './fixtures.ts'
import { REVIEW_HOSTS } from './review-hosts.ts'
import { connectSlack, linkSlackAccount, slack, SLACK_BOT } from './slack.ts'
import { stack } from './stack.ts'
import type { StartsWorkspace } from './task-starts.ts'
import { asOwner } from './workspace.ts'

export interface Happening {
  trigger: TaskTrigger
  /** Has it happen once more; the words that only this one has and that its run is told. */
  happens(n: number): Promise<string>
}
type Project = { id: string; key: string }

const CHANNEL = 'shop-errors'
const once = () => ({ idempotencyKey: randomUUID() })
/** Other ways open pull requests and issues in the same repository, and each push has a pipeline: these start only with what is theirs by its name. */
const NAMED: Partial<Record<TaskTriggerType, string>> = { pr_opened: 'title', issue_opened: 'title', ci_finished: 'name' }
const about = (type: TaskTriggerType, name = '') => ({ filters: NAMED[type] ? [{ field: NAMED[type], op: 'starts_with', value: name }] : [], requireWriteAccess: false })

/**
 * One of each kind, each in a place of its own: what one of them does would start the task of another. `page` is the owner's, for what only a page can do.
 * `atTheEnd` takes what has to be put away after the test.
 */
export async function allTriggers(page: Page, ws: StartsWorkspace, github: FakeGithubHelpers, repository: { id: string; fullName: string }, tag: string, atTheEnd: (work: () => Promise<void>) => void): Promise<Record<TaskTriggerType, Happening>> {
  const org = { orgId: ws.org.id }
  const ask = <T>(fn: (client: PlatformClient) => Promise<T>): Promise<T> => asOwner(ws.org, fn)
  let made = 0
  const project = (): Promise<Project> =>
    ask(async (client) => {
      const key = `W${String.fromCharCode(65 + Math.floor(made / 26))}${String.fromCharCode(65 + (made++ % 26))}`
      const { id } = await client.call('specs.projects.create', { params: org, body: { name: `Shop ${key} ${tag}`, key, visibility: 'private', description: null } }, once())
      return { id, key }
    })
  const team = { org: ws.org, orgId: ws.org.id, orgSlug: ws.org.slug, owner: { ...ws.org.owner, page, request: page.request }, people: {} } as unknown as SpecsTeam

  // Specs
  const spec = async (p: Project, name: string) => {
    const one = await ask((client) => client.call('specs.specs.create', { params: { ...org, projectId: p.id }, body: { name, type: 'feature' } }, once()))
    return { id: one.id, slug: one.slug, requirements: one.documents.find(({ kind }) => kind === 'requirements')!.id, one }
  }
  const phase = (specId: string) => ({ ...org, specId, phase: 'requirements' as const })
  const approve = async ({ id, requirements }: { id: string; requirements: string }) => {
    const { revision } = await ask((client) => client.call('specs.document.get', { params: { ...org, documentId: requirements } }))
    await ask((client) => client.call('specs.phases.approve', { params: phase(id), body: { revision } }))
  }
  const item = (p: Project, title: string, more: { labels?: string[] } = {}) => ask((client) => client.call('specs.workItems.create', { params: { ...org, projectId: p.id }, body: { title, ...more } }, once()))
  const testCase = (p: Project, title: string) =>
    ask((client) => client.call('specs.testCases.create', { params: { ...org, projectId: p.id }, body: { title, steps: [{ action: 'Pay', expected: 'It is paid' }], status: 'active' } }, once())).then(({ testCase: made }) => made)
  const note = async (p: Project, name: string, text: string) => {
    const bytes = Buffer.from(text)
    const file = { name, contentType: 'text/markdown', sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }
    const [to] = (await ask((client) => client.call('specs.knowledge.project.upload', { params: { ...org, projectId: p.id }, body: { files: [file] } }, once()))).uploads
    const sent = await fetch(to!.url, { method: 'PUT', headers: to!.headers, body: bytes })
    if (!sent.ok) throw new Error(`the file was not taken: ${sent.status}`)
    await ask((client) => client.call('objects.complete', { params: { ...org, objectId: to!.objectId } }))
    await expect.poll(async () => (await ask((client) => client.call('specs.knowledge.get', { params: { ...org, fileId: to!.fileId } }))).file.status, { timeout: 60_000, message: `${name} was read` }).toBe('ready')
  }
  const inSpecs = async (type: TaskTriggerType, filters: object, happens: (p: Project, words: string) => Promise<unknown>): Promise<Happening> => {
    const p = await project()
    return {
      trigger: { type, projectId: p.id, ...filters } as TaskTrigger,
      async happens(n) {
        const words = `${type.replaceAll('_', ' ')} ${n} ${tag}`
        await happens(p, words)
        return words
      },
    }
  }

  // GitLab, which tells by its webhook
  const at = await REVIEW_HOSTS[0].make()
  const { installation, repositories } = await ask((client) => client.call('git.connections.create', { params: org, body: at.connect as never }))
  const hook = await ask((client) => client.call('git.connections.webhook', { params: { ...org, installationId: installation.id }, body: {} }))
  await at.hook!({ url: hook.url, secret: hook.secretToken! })
  const gitlab = repositories.find(({ fullName }) => fullName === at.fullName)!.id
  const news = (type: TaskTriggerType, body: (words: string, n: number) => object): Happening => ({
    trigger: { type, repositoryId: gitlab, ...about(type, type.replaceAll('_', '-')) } as TaskTrigger,
    async happens(n) {
      const words = `${type.replaceAll('_', '-')}-${n}-${tag}`
      await at.news!({ by: 'mia', ...body(words, n) })
      return words
    },
  })
  const ofGithub = (type: TaskTriggerType, happens: (words: string, n: number) => Promise<unknown>): Happening => ({
    trigger: { type, repositoryId: repository.id, ...about(type, type.replaceAll('_', ' ')) } as TaskTrigger,
    async happens(n) {
      const words = `${type.replaceAll('_', ' ')} ${n} ${tag}`
      await happens(words, n)
      return words
    },
  })
  const pull = (words: string) => github.openPullRequest(repository.fullName, { title: words, head: words.replaceAll(' ', '-'), files: { [`notes/${words.replaceAll(' ', '-')}.md`]: `${words}\n` } })

  // Jira
  const desk = await project()
  const jira = await ownJira()
  const tickets: Record<string, string[]> = {}
  for (const type of ['ticket_labeled', 'ticket_assigned', 'ticket_status']) {
    tickets[type] = []
    for (const n of [1, 2, 3]) tickets[type].push((await orderJira<{ key: string }>('ticket', { product: 'cloud', project: jira.key, title: `${type.replaceAll('_', ' ')} ${n} ${tag}`, type: 'Bug' })).key)
  }
  await page.goto('/')
  const trackerId = await copied(team, desk.id, await connected(team, jira), jira, 9)
  await inStep(team, trackerId, jira)
  const ticket = (type: TaskTriggerType, filters: object, change: object): Happening => ({
    trigger: { type, trackerId, ...filters } as TaskTrigger,
    async happens(n) {
      await orderJira('ticket', { product: 'cloud', key: tickets[type]![n - 1], ...change })
      return `${type.replaceAll('_', ' ')} ${n} ${tag}`
    },
  })

  // Slack
  await connectSlack(page, ws.org)
  await slack.does('channel', { name: CHANNEL, people: ['mia', 'olivia'] })
  await slack.does('invite', { person: 'olivia', channel: CHANNEL })
  await slack.does('say', { person: 'olivia', text: 'link' })
  let olivia: string | undefined
  await expect.poll(async () => (olivia = (await slack.state()).channels.find((one) => one.type === 'im')?.members.find((one) => one !== SLACK_BOT)), { timeout: 30_000, message: 'the app talks to Olivia' }).toBeTruthy()
  await linkSlackAccount(page, 'olivia', olivia!)
  const programs = await ask((client) => client.call('chatPrograms.list', { params: org }))
  let roomId = ''
  await expect.poll(async () => {
    const { items } = await ask((client) => client.call('chatPrograms.rooms', { params: org, query: { limit: 50 } }))
    return (roomId = items.find((one) => one.name === CHANNEL && one.programId === programs.items[0]!.id)?.id ?? '')
  }, { timeout: 30_000, message: 'the channel is known' }).not.toBe('')

  // an alarm of the team's monitoring
  const shop = await project()
  const alarms = await ask((client) => client.call('specs.feedbackAlarms.make', { params: { ...org, projectId: shop.id }, body: { madeAt: null } }))

  // a number of the company map, of a database with the deliveries of yesterday
  const source = await deliveries(page, ws.org)
  atTheEnd(source.close)
  const watch = await makeWatch(page, ws.org)

  const pulls: number[] = []
  // these were there before: what happens before the first look at a pull request belongs to its opening
  const known: Record<'pr_updated' | 'pr_draft', number[]> = { pr_updated: [], pr_draft: [] }
  for (const n of [1, 2, 3]) {
    known.pr_updated.push(await pull(`pr updated ${n} ${tag}`))
    known.pr_draft.push(await at.open({ branch: `pr-draft-${n}-${tag}`, title: `pr draft ${n} ${tag}`, files: { [`draft-${n}.md`]: `${n}\n` } }))
  }
  const all: Partial<Record<TaskTriggerType, Happening>> = {
    chat_message: {
      trigger: { type: 'chat_message', roomId, words: ['error'] },
      async happens(n) {
        await slack.does('say', { person: 'mia', channel: CHANNEL, text: `An error in the basket, number ${n} ${tag}`, mention: false })
        return `An error in the basket, number ${n} ${tag}`
      },
    },
    chat_marked: {
      trigger: { type: 'chat_marked', roomId, marks: ['bug'] },
      async happens(n) {
        const { ts } = await slack.does('say', { person: 'mia', channel: CHANNEL, text: `The page is slow, number ${n} ${tag}`, mention: false })
        await slack.does('react', { person: 'olivia', channel: CHANNEL, ts, reaction: 'bug' })
        return `The page is slow, number ${n} ${tag}`
      },
    },
    number_watched: {
      trigger: { type: 'number_watched', watchId: watch.id },
      async happens(n) {
        const params = { ...org, watchId: watch.id }
        const onTime = 31 - 2 * n
        await source.yesterday(40, onTime)
        // what was told is not told again for three days. Another limit begins anew
        const { version } = (await ask((client) => client.call('companyMapWatched.one', { params }))).watch
        await ask((client) => client.call('companyMapWatched.change', { params, body: { expectedVersion: version, rule: { is: 'under', limit: String(95 - n) } } }))
        await ask((client) => client.call('companyMapWatched.lookNow', { params }))
        const value = `${(100 * onTime) / 40}`
        await expect.poll(async () => { const { last } = (await ask((client) => client.call('companyMapWatched.one', { params }))).watch; return last && !last.isOld ? [last.state, last.value] : null }, { timeout: 60_000, message: 'the look told of it' }).toEqual(['told', value])
        return value
      },
    },
    alarm: {
      trigger: { type: 'alarm', projectId: shop.id, severities: ['critical'] },
      async happens(n) {
        // alarms that differ in a number only are one
        const title = `${['Checkout', 'Search', 'Basket'][n - 1]} is down ${tag}`
        const answer = await fetch(`${stack.web}${new URL(alarms.url).pathname}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: title, title, service: title.split(' ')[0]!.toLowerCase(), severity: 'critical' }) })
        expect(answer.status).toBe(200)
        return title
      },
    },
    ticket_labeled: ticket('ticket_labeled', { labels: ['error'] }, { labels: ['error'] }),
    ticket_assigned: ticket('ticket_assigned', {}, { assignee: { name: 'Eddie Editor', email: 'eddie@fabrikam.test' } }),
    ticket_status: ticket('ticket_status', { to: ['In Progress'] }, { status: 'In Progress' }),
    code_push: {
      trigger: { type: 'code_push', repositoryId: repository.id, branches: ['main'] },
      async happens(n) {
        const file = `pushed-${n}-${tag}.md`
        await github.pushCommit(repository.fullName, { [file]: `${n}\n` }, `Push ${n}`)
        await github.sendWebhook('push', undefined, { repo: repository.fullName })
        return file
      },
    },
    pr_opened: ofGithub('pr_opened', async (words) => pulls.push(await pull(words))),
    // each of these is about a pull request of its own, which waits for no one else
    pr_updated: ofGithub('pr_updated', (words, n) => github.pushToPullRequest(repository.fullName, known.pr_updated[n - 1]!, { 'more.md': `${words}\n` })),
    pr_merged: ofGithub('pr_merged', async (words) => github.mergePullRequest(repository.fullName, await pull(words))),
    review_given: ofGithub('review_given', async (words) => github.changePullRequest(repository.fullName, await pull(words), 'reviews', { state: 'CHANGES_REQUESTED', login: 'eddie', body: 'Who tests the empty basket?' })),
    comment_written: ofGithub('comment_written', async (words) => github.changePullRequest(repository.fullName, pulls[0] ?? (await pull(words)), 'comment', { login: 'eddie', body: words })),
    pr_draft: {
      trigger: { type: 'pr_draft', repositoryId: gitlab, ...about('pr_draft') } as TaskTrigger,
      async happens(n) {
        await at.draft!(known.pr_draft[n - 1]!)
        return `pr draft ${n} ${tag}`
      },
    },
    ci_finished: news('ci_finished', (name) => ({ what: 'run', branch: 'main', result: 'failed', name })),
    release_published: news('release_published', (title, n) => ({ what: 'release', tag: `v${n}.0-${tag}`, title, text: 'Receipts by email.' })),
    deployment_finished: news('deployment_finished', (environment) => ({ what: 'deployment', environment, result: 'passed', branch: 'main' })),
    issue_opened: news('issue_opened', (title) => ({ what: 'issue', title, text: 'Since Monday.' })),
    issue_labeled: {
      trigger: { type: 'issue_labeled', repositoryId: gitlab, ...about('issue_labeled') } as TaskTrigger,
      async happens(n) {
        const words = `issue labeled ${n} ${tag}`
        const { id } = await at.news!({ what: 'issue', title: words, by: 'mia' })
        await at.news!({ what: 'label', issue: id, label: 'error', by: 'mia' })
        return words
      },
    },
    document_created: await inSpecs('document_created', { kinds: ['requirements'] }, spec),
    document_edited: await inSpecs('document_edited', { kinds: ['requirements'], quietMinutes: 5 }, async (p, words) => {
      const made = await spec(p, words)
      await openDocument(page, team, { project: p, spec: made.one } as never, 'requirements')
      await page.locator('[data-spec-editor-content]').click()
      await page.keyboard.press('Control+End')
      await page.keyboard.type(` A receipt comes within a minute, ${words}.`)
      await expect(page.locator('[data-save-state]').or(page.locator('[data-collab-status]')).first()).toBeVisible()
    }),
    knowledge_file_added: await inSpecs('knowledge_file_added', {}, (p, words) => note(p, `${words}.md`, `# Opening hours\n\n${words}\n`)),
    knowledge_file_changed: await inSpecs('knowledge_file_changed', {}, async (p, words) => {
      await note(p, `${words}.md`, `# Prices\n\nA bag costs 20.\n`)
      await note(p, `${words}.md`, `# Prices\n\nA bag costs 25, ${words}.\n`)
    }),
    work_item_created: await inSpecs('work_item_created', { labels: ['error'] }, (p, words) => item(p, words, { labels: ['error'] })),
    work_item_labeled: await inSpecs('work_item_labeled', { labels: ['build it'] }, async (p, words) => {
      const { key, version } = await item(p, words)
      await ask((client) => client.call('specs.workItems.update', { params: { ...org, key }, body: { version, labels: ['build it'] } }))
    }),
    work_item_status: await inSpecs('work_item_status', { from: ['backlog'], to: ['ready'] }, async (p, words) => {
      const { key, version } = await item(p, words)
      await ask((client) => client.call('specs.workItems.update', { params: { ...org, key }, body: { version, status: 'ready' } }))
    }),
    feedback_created: await inSpecs('feedback_created', {}, (p, title) => ask((client) => client.call('specs.feedback.submit', { params: { ...org, projectId: p.id }, body: { title, body: 'I paid three days ago.' } }, once()))),
    test_case_created: await inSpecs('test_case_created', {}, testCase),
    test_case_edited: await inSpecs('test_case_edited', { quietMinutes: 5 }, async (p, words) => {
      const { id, version } = await testCase(p, `Before ${words}`)
      await ask((client) => client.call('specs.testCases.update', { params: { ...org, caseId: id }, body: { version, title: words } }))
    }),
    test_run_completed: await inSpecs('test_run_completed', { failedOnly: true }, async (p, name) => {
      const { id: caseId } = await testCase(p, `Case of ${name}`)
      const { run } = await ask((client) => client.call('specs.testRuns.create', { params: { ...org, projectId: p.id }, body: { name, caseIds: [caseId] } }, once()))
      const params = { ...org, runId: run.id }
      await ask((client) => client.call('specs.testRuns.start', { params }))
      const [execution] = (await ask((client) => client.call('specs.testRuns.executions', { params, query: {} } as never)) as { items: Array<{ id: string; version: number }> }).items
      await ask((client) => client.call('specs.testExecutions.update', { params: { ...org, executionId: execution!.id }, body: { version: execution!.version, result: 'fail', comment: 'It is not paid' } }))
      await ask((client) => client.call('specs.testRuns.end', { params }))
    }),
    bug_reported: await inSpecs('bug_reported', {}, (p, title) => ask((client) => client.call('specs.testBugs.create', { params: { ...org, projectId: p.id }, body: { title, description: 'Press Pay twice.' } }, once()))),
    review_requested: await inSpecs('review_requested', { phases: ['requirements'] }, async (p, words) => {
      const { id } = await spec(p, words)
      await ask((client) => client.call('specs.phases.requestReview', { params: phase(id), body: { userIds: [ws.org.owner.userId] } }))
    }),
    phase_approved: await inSpecs('phase_approved', { phases: ['requirements'] }, async (p, words) => approve(await spec(p, words))),
    phase_reopened: await inSpecs('phase_reopened', {}, async (p, words) => {
      const made = await spec(p, words)
      await approve(made)
      await ask((client) => client.call('specs.phases.reopen', { params: phase(made.id), body: { reason: 'Something is missing' } }))
    }),
    release_frozen: await inSpecs('release_frozen', {}, async (p, name) => {
      const { id } = await spec(p, `In ${name}`)
      await ask((client) => client.call('specs.releases.create', { params: { ...org, projectId: p.id }, body: { name, kind: 'baseline', freeze: true, scope: { type: 'specs', specIds: [id] } } }, once()))
    }),
  }
  expect(TASK_TRIGGER_TYPES.filter((type) => !all[type]), 'every trigger has its way to happen').toEqual([])
  return all as Record<TaskTriggerType, Happening>
}
