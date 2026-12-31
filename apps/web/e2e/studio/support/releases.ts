/** A project that can be released, for the browser tests of its releases (STU-8). The test reports are made up: no model ran. */
import type { APIRequestContext, Page } from '@playwright/test'
import { readPackage } from '@nexgile/agent-spec/files'
import type { GroupsOfTest } from '@nexgile/agent-spec/fairness'
import type { JudgeResult } from '@nexgile/agent-spec/judges'
import { digestPackage } from '@nexgile/agent-spec/release'
import type { PackageTest } from '@nexgile/agent-spec/schema'
import { makeReport, writeReport, type TestedRun } from '@nexgile/agent-spec/test-report'
import type { StudioMapKey, StudioProject, StudioRelease } from '@nexgile/platform-client'
import type { TestOrg } from '../../support/fixtures.ts'
import { signedInRequestContext } from '../../support/people.ts'
import { platformClient } from '../../support/platform.ts'
import { example, makeProject, projectPath, type TextFile } from './projects.ts'
import type { StudioOrg } from './studio.ts'

export const HEAD = 'agent-package.yaml'
export const FLOW = 'workflows/refund.yaml'
/** What the example's map has: an object, two reads, a rule and an action that cannot be taken back. */
const ENTRIES = [['object', 'invoice'], ['read', 'get-invoice'], ['read', 'get-refund'], ['rule', 'refund-allowed'], ['action', 'book-refund']] as const

type Project = Pick<StudioProject, 'id'>
export const releasesPath = (org: StudioOrg, project: Project, query: Record<string, string> = {}): string => {
  const search = new URLSearchParams(query).toString()
  return `${projectPath(org, project)}/releases${search && `?${search}`}`
}

/** `files` with one text of one of them changed. */
export function changed(files: readonly TextFile[], path: string, from: string | RegExp, to: string): TextFile[] {
  return files.map((file) => {
    if (file.path !== path) return file
    if (file.content.split(from).length !== 2) throw new Error(`${path} does not have ${String(from)} once`)
    return { path, content: file.content.replace(from, to) }
  })
}
export const numbered = (files: readonly TextFile[], version: string): TextFile[] => changed(files, HEAD, /^version: .*$/m, `version: "${version}"`)

/** The example with a second agent that reads the letter too. */
export function teamOf(files: readonly TextFile[]): TextFile[] {
  const second = (text: string) => text.replaceAll('letter-reader', 'second-look').replace('id: read-letter', 'id: look-again')
  return files.flatMap((file) => {
    if (file.path === 'agents/letter-reader.yaml') return [file, { path: 'agents/second-look.yaml', content: second(file.content) }]
    if (file.path === 'policies/refund.cedar') return { ...file, content: `${file.content}\n${second(file.content)}` }
    if (file.path === FLOW) return { ...file, content: file.content.replace(/ {2}- id: read-letter\n[\s\S]*?(?= {2}- id: invoice\n)/, (step) => step + second(step)) }
    return file
  })
}

/** The newest version as it is signed: an approval in the map is in the files too. */
export async function filesOf(request: APIRequestContext, org: StudioOrg, project: Project): Promise<{ version: number; files: TextFile[] }> {
  const client = platformClient(request)
  const params = { orgId: org.id, projectId: project.id }
  const { version } = await client.call('studio.projects.get', { params })
  const { files } = await client.call('studio.versions.package', { params: { ...params, version } })
  return { version, files: files.map(({ path, content }) => ({ path, content })) }
}

/** Saves another state of the newest files, and gives them back. */
export async function save(request: APIRequestContext, org: StudioOrg, project: Project, change: (files: readonly TextFile[]) => TextFile[]): Promise<TextFile[]> {
  const { version, files: before } = await filesOf(request, org, project)
  const after = change(before)
  const files = after.filter(({ path, content }) => before.find((one) => one.path === path)?.content !== content)
  await platformClient(request).call('studio.versions.save', { params: { orgId: org.id, projectId: project.id }, body: { base: version, message: 'A change', files, deleted: [] } })
  return after
}

/** Each entry of the example's map, by everybody who has to: an action that cannot be taken back needs two people. */
export const approveMap = (org: StudioOrg, project: Project, people: readonly APIRequestContext[]): Promise<void> => approveEntries(org, project, people, ENTRIES)

async function approveEntries(org: StudioOrg, project: Project, people: readonly APIRequestContext[], entries: ReadonlyArray<readonly [StudioMapKey['kind'], string]>): Promise<void> {
  for (const [kind, entryId] of entries) {
    const params = { orgId: org.id, projectId: project.id, kind, entryId }
    for (const request of people) {
      const client = platformClient(request)
      const now = await client.call('studio.map.get', { params })
      if (now.approvals.given.length < now.approvals.needed && now.state !== 'approved') await client.call('studio.map.decide', { params, body: { decision: 'approve', seen: now.digest!, revision: now.revision } })
    }
  }
}

/** Every entry of the map, whatever is in it, by everybody who has to. */
export async function approveAll(org: StudioOrg, project: Project, people: readonly APIRequestContext[]): Promise<void> {
  const { entries, next } = await platformClient(people[0]!).call('studio.map.list', { params: { orgId: org.id, projectId: project.id }, query: {} })
  if (next) throw new Error('This map has more than one page.')
  await approveEntries(org, project, people, entries.map(({ kind, id }) => [kind, id] as const))
}

/** The file of `testRelease`: each test ran three times. `failed`: tests that failed once. `judges`: what they said in each of the three runs. `aloneFails`: those of a team that one agent alone fails once. `noOneAgent`: why one agent alone cannot do the work of a team. `alike`: how a test found groups of people treated. */
export async function reportOf(files: readonly TextFile[], { failed = [], at = new Date(Date.now() - 3_600_000), before, aloneFails, noOneAgent, costUsd = '0.01', ms = 900, judges, alike = {}, model = 'made-up', locked = [] }: { /** What runs beside the files: `files?part=release` of the project. */ locked?: readonly PackageTest[];  alike?: Readonly<Record<string, GroupsOfTest>>; model?: string; failed?: readonly string[]; costUsd?: string; ms?: number; judges?: readonly JudgeResult[][]; aloneFails?: readonly string[]; noOneAgent?: string; at?: Date; before?: { version: string; digest: string } } = {}): Promise<Buffer> {
  const map = new Map(files.map(({ path, content }) => [path, new TextEncoder().encode(content)]))
  const [read, digest] = [readPackage(map), await digestPackage(map)]
  if (!read.ok || !digest.ok) throw new Error('nobody can test this package')
  const pkg = read.package.model
  const runs = (bad: readonly string[]): TestedRun[] => [...Object.keys(pkg.tests), ...locked.map(({ id }) => id)].flatMap((test) => [1, 2, 3].map((run) => {
    const isBad = run === 2 && bad.includes(test)
    return { test, result: isBad ? 'failed' as const : 'passed' as const, failures: isBad ? [{ check: 'result', forbidden: false, step: null, message: `${test} ended as "refused", and "booked" was expected.` }] : [], problem: null, costUsd, ms, ...(judges && { judges: judges[run - 1]! }), ...(run === 1 && alike[test] && { alike: alike[test] }) }
  }))
  const part = { models: { main: { name: model, version: null } }, firstRunAt: at, lastRunAt: at, results: runs(failed), before: before ? { ...before, results: runs([]) } : null }
  return Buffer.from(await writeReport(await makeReport({ package: pkg, digest: digest.digest, locked, parts: [part], ...(aloneFails && { oneAgent: { outcome: 'compared' as const, message: null, results: runs(aloneFails).map((run) => ({ ...run, costUsd: '0.004', ms: 400 })) } }), ...(noOneAgent && { oneAgent: { outcome: 'not_possible' as const, message: noOneAgent, results: [] } }), madeAt: at, madeBy: 'person:tester@acme.test', program: { name: 'nexgile-agents', version: '0.1.0' } })))
}
export const testsOf = (files: readonly TextFile[]): string[] => Object.keys(readPackage(new Map(files.map(({ path, content }) => [path, new TextEncoder().encode(content)]))).package.model.tests)

/** A report about the newest version, added without the page. */
export async function addReport(request: APIRequestContext, org: StudioOrg, project: Project, options: Parameters<typeof reportOf>[1] = {}): Promise<void> {
  const report = await reportOf((await filesOf(request, org, project)).files, options)
  await platformClient(request).call('studio.releases.addReport', { params: { orgId: org.id, projectId: project.id }, body: { content: report.toString('base64') } })
}

export const ADMIN = 'admin@acme.test', EDITOR = 'editor@acme.test'

/** Somebody else works with the service, without a page. */
export async function as<T>(email: string, use: (request: APIRequestContext) => Promise<T>): Promise<T> {
  const { request } = await signedInRequestContext(email)
  try {
    return await use(request)
  } finally {
    await request.dispose()
  }
}
export const makeKey = (request: APIRequestContext, org: TestOrg, name: string, instead: string | null = null) =>
  platformClient(request).call('studio.signing.setKey', { params: { orgId: org.id }, body: { heldBy: 'studio', name, instead } })

/** A release of the editor that waits for the second person, in an organisation with a key. */
export async function askedRelease(page: Page, org: TestOrg, addMember: (org: TestOrg, email: string, role: 'admin' | 'editor') => Promise<unknown>): Promise<{ project: { id: string }; asked: StudioRelease }> {
  await addMember(org, EDITOR, 'editor')
  await addMember(org, ADMIN, 'admin')
  await makeKey(page.request, org, 'Key of 2027')
  return as(EDITOR, async (editor) => {
    const project = await makeProject(editor, org, 'Refund a customer', numbered(example('refund'), '1.0.0'))
    await as(ADMIN, (admin) => approveMap(org, project, [admin, page.request]))
    await addReport(editor, org, project)
    const { version } = await filesOf(editor, org, project)
    return { project, asked: await platformClient(editor).call('studio.releases.ask', { params: { orgId: org.id, projectId: project.id }, body: { version, words: 'Refunds up to 5,000.' } }) }
  })
}

/** A signed release of the editor's project, by three people. */
export async function publishedRelease(page: Page, org: TestOrg, addMember: Parameters<typeof askedRelease>[2]): Promise<{ project: { id: string }; release: StudioRelease }> {
  const { project, asked } = await askedRelease(page, org, addMember)
  const client = platformClient(page.request)
  const at = { params: { orgId: org.id, projectId: project.id, releaseId: asked.id } }
  const { report } = await client.call('studio.releases.get', at)
  await client.call('studio.releases.approve', { ...at, body: { words: 'I looked at the rule.', report: report!.id } })
  const { key } = await client.call('studio.signing.get', { params: { orgId: org.id } })
  return { project, release: await client.call('studio.releases.sign', { ...at, body: { keyId: key!.id } }) }
}

/** A signed release of the newest version of any package. `people`: who approves its map, two of them for what cannot be taken back. The first one signs, and the project is somebody else's. */
export async function signRelease(org: StudioOrg, project: Project, { owner, people }: { owner: APIRequestContext; people: readonly [APIRequestContext, ...APIRequestContext[]] }): Promise<StudioRelease> {
  await approveAll(org, project, people)
  const { version, files } = await filesOf(owner, org, project)
  const hasTeam = files.some(({ path, content }) => path.startsWith('agents/') && /^team:$/m.test(content))
  await addReport(owner, org, project, hasTeam ? { noOneAgent: 'The helper reads what the others may not read.' } : {})
  const params = { orgId: org.id, projectId: project.id }
  const asked = await platformClient(owner).call('studio.releases.ask', { params, body: { version, words: 'For the others.' } })
  const client = platformClient(people[0])
  const at = { params: { ...params, releaseId: asked.id } }
  const { report } = await client.call('studio.releases.get', at)
  await client.call('studio.releases.approve', { ...at, body: { words: 'I looked at it.', report: report!.id } })
  const { key } = await client.call('studio.signing.get', { params: { orgId: org.id } })
  return client.call('studio.releases.sign', { ...at, body: { keyId: key!.id } })
}
