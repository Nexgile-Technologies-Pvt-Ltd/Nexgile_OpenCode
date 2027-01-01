/**
 * Changes of test cases, test runs, bugs, feedback, themes and members, and alarms of a monitoring tool, fourteen of them in one project in the same moment, chosen by chance.
 * Nobody may get an error of ours: a deadlock is one ("Something went wrong on our side"). It says nothing for sure in a few seconds, so it
 * runs only when it is asked for, best after a change to how rows are held (docs/cloud/database.md, "Writing queries"):
 *   CHANCE_MS=60000 TEST_DATABASE_URL=… bun test ./apps/platform-api/src/testing/__tests__/at-once.integration.ts
 * An error names the changes that ran beside each other; CHANGES='run.assign exec.pass' runs just these. PostgreSQL's log has both statements.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { EMPTY_THEME_CASE } from '@nexgile/platform-client'
import { authHeaders } from '../../../test/helpers/sign-in.ts'
import { addMember, BASE, orgsWorld, twoOrgs, uniqueEmail, type Answer, type OrgsWorld, type Person } from '../../../test/helpers/two-orgs.ts'
import { mergeThemes } from '../../feedback/agent-changes.ts'
import { ApiError } from '../../http/errors.ts'
import { bytesOf, csv } from '../../specs/config-tables/__tests__/made-up-tables.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../specs/store.ts'
import { ZEPHYR_ROWS } from '../imports/__tests__/made-up-exports.ts'

const CHANCE_MS = Number(process.env.CHANCE_MS ?? 0)
const AT_ONCE = 14

interface Thing {
  id: string
  version: number
  updatedAt: string
}
interface Scene {
  projectId: string
  specId: string
  run: Thing
  cases: Thing[]
  executions: Thing[]
  bugs: Thing[]
  messages: Thing[]
  themes: Thing[]
  items: Thing[]
  /** Where the monitoring sends its alarms. */
  alarms: string
}

let w: OrgsWorld
let orgId = ''
let made = 0
const P = {} as Record<'owner' | 'admin' | 'editor', Person>

beforeAll(async () => {
  if (!CHANCE_MS) return
  w = await orgsWorld()
  const c = await twoOrgs(w)
  orgId = c.orgA.id
  P.owner = c.members.A.owner
  for (const role of ['admin', 'editor'] as const) {
    P[role] = await w.signIn(uniqueEmail(`at-once-${role}`))
    await addMember(w, orgId, P[role], role)
  }
}, 120_000)

afterAll(async () => {
  await w?.close()
})

const pick = <T,>(of: readonly T[]): T => of[Math.floor(Math.random() * of.length)]!
const mixed = <T,>(of: readonly T[]): T[] => [...of].sort(() => Math.random() - 0.5)
const ids = (of: readonly Thing[]) => of.map((x) => x.id)
const call = (who: Person, method: string, path: string, body?: unknown) => w.call(who, method, `/api/v1/orgs/${orgId}${path}`, body)

async function done(who: Person, method: string, path: string, body?: unknown) {
  const answer = await call(who, method, path, body)
  if (answer.status >= 300) throw new Error(`${method} ${path} answered ${answer.status} ${answer.text}`)
  return answer.body
}

const ALARMS = ['Queue is full', 'Payments are slow', 'Disk is full', 'Export stopped']

/** One call of the monitoring: some of its alarms in any order, each going on or over. */
async function alarm(s: Pick<Scene, 'alarms'>, names = mixed(ALARMS).slice(0, 3)): Promise<Pick<Answer, 'status' | 'text'>> {
  const at = (ms: number) => new Date(w.clock.now + ms).toISOString()
  const alerts = names.map((name) => ({ status: pick(['firing', 'firing', 'resolved']), labels: { alertname: name, service: 'billing' }, annotations: { summary: name }, startsAt: at(-60_000), endsAt: at(0) }))
  const res = await w.fetch(s.alarms, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ version: '4', status: 'firing', alerts }) } as RequestInit)
  return { status: res.status, text: await res.text() }
}

const LINE = 'The export has all rows'
/** The file of another tool, with the names of this time: what came in before is changed. */
async function bring(s: Pick<Scene, 'projectId'>, who: Person, name: string): Promise<Pick<Answer, 'status' | 'text'>> {
  const file = bytesOf(csv(ZEPHYR_ROWS.map((row, r) => row.map((cell, i) => (r > 0 && cell !== '' && ZEPHYR_ROWS[0]![i] === 'Name' ? `${name} ${r}` : cell))), ','))
  const headers = { ...authHeaders(who, new URL(BASE).origin), 'content-type': 'text/csv' }
  const res = await w.fetch(`${BASE}/api/v1/orgs/${orgId}/spec-projects/${s.projectId}/test-cases/imports?tool=Zephyr`, { method: 'POST', headers, body: file as never })
  return { status: res.status, text: await res.text() }
}

/** A project with three test cases and those of another tool, a run of two of them, two bugs, six messages (two sorted, two from alarms), three themes and two work items. */
async function scene(): Promise<Scene> {
  const letter = (n: number) => String.fromCharCode(65 + (n % 26))
  const key = `O${letter(made)}${letter(Math.floor(made / 26))}${letter(Math.floor(made / 676))}`
  made++
  // each scene has the limits of its minutes and hours unused
  w.clock.now += 1_500_000
  const ctx: SpecsContext = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1_000_000 }, now: () => w.clock.now }
  const { projectId, specId } = await w.t.db.withOrg(
    orgId,
    async (tx) => {
      const by = { userId: P.owner.userId, source: 'person' as const }
      const project = await createProject(tx, ctx, by, { name: `At once ${key}`, key, description: '', visibility: 'private' })
      await putMember(tx, ctx, by, project.id, P.admin.userId, 'owner')
      await putMember(tx, ctx, by, project.id, P.editor.userId, 'editor')
      const { spec } = await createSpec(tx, ctx, by, project.id, { name: 'At once', type: 'feature' })
      return { projectId: project.id, specId: spec.id }
    },
    { userId: P.owner.userId },
  )
  const inProject = (what: string, body: unknown) => done(P.owner, 'POST', `/spec-projects/${projectId}/${what}`, body)
  const s: Scene = { projectId, specId, run: null as never, cases: [], executions: [], bugs: [], messages: [], themes: [], items: [], alarms: '' }
  for (const n of [1, 2, 3]) s.cases.push((await inProject('test-cases', { title: `Case ${n}`, steps: [{ action: 'Do it', expected: 'It works' }], status: 'active' })).testCase)
  s.run = (await inProject('test-runs', { name: 'Run', caseIds: ids(s.cases).slice(0, 2), testerId: P.editor.userId })).run
  if (made % 3 > 0) s.run = (await done(P.owner, 'POST', `/test-runs/${s.run.id}/start`)).run
  s.executions = (await done(P.owner, 'GET', `/test-runs/${s.run.id}/executions`)).items
  for (const n of [1, 2]) s.bugs.push((await inProject('test-bugs', { title: `Bug ${n}`, description: 'It stops', executionId: s.executions[0]!.id })).bug)
  for (const n of [1, 2, 3]) s.themes.push((await inProject('themes', { title: `Theme ${n}` })).theme)
  for (const n of [1, 2, 3, 4]) await inProject('feedback', { title: `Message ${n}`, body: 'The export is slow and it stops' })
  s.alarms = `${BASE}${new URL((await inProject('feedback-alarms', { madeAt: null })).url).pathname}`
  const { status, text } = await alarm(s, ALARMS.slice(0, 2))
  if (status >= 300) throw new Error(`the first alarms answered ${status} ${text}`)
  s.messages = (await done(P.owner, 'GET', `/spec-projects/${projectId}/feedback`)).items
  for (const n of [0, 1]) s.messages[n] = (await done(P.owner, 'PATCH', `/feedback/${s.messages[n]!.id}`, { themeId: s.themes[n]!.id, updatedAt: s.messages[n]!.updatedAt })).item
  for (const n of [1, 2]) s.items.push((await inProject('work-items', { title: `Work ${n}`, description: { acceptance: [LINE] } })))
  const brought = await bring(s, P.owner, 'Before')
  if (brought.status >= 300) throw new Error(`the first import answered ${brought.status} ${brought.text}`)
  s.cases.push(...(await done(P.owner, 'GET', `/spec-projects/${projectId}/test-cases?q=SHOP-T1`)).items)
  return s
}

const { problem: _, ...EMPTY } = EMPTY_THEME_CASE

/** `mergeThemes` is what an agent's proposal does once a person takes it; it has no route of its own. */
async function merge(s: Scene, who: Person): Promise<Pick<Answer, 'status' | 'text'>> {
  const [into, from] = mixed(s.themes) as [Thing, Thing]
  const env = { audit: w.deps.auditSink, now: () => w.clock.now }
  try {
    await w.t.db.withOrg(orgId, (tx) => mergeThemes(tx, env, { userId: who.userId }, s.projectId, into.id, [from.id], { stale: true }), { userId: who.userId })
    return { status: 200, text: '' }
  } catch (e) {
    return { status: e instanceof ApiError ? 409 : 500, text: String(e) }
  }
}

type Change = (s: Scene, who: Person) => Promise<Pick<Answer, 'status' | 'text'>>
const message = (body: (s: Scene) => object): Change => (s, who) => {
  const m = pick(s.messages)
  return call(who, 'PATCH', `/feedback/${m.id}`, { ...body(s), updatedAt: m.updatedAt })
}
const theme = (body: (s: Scene) => object): Change => (s, who) => call(who, 'PATCH', `/themes/${pick(s.themes).id}`, body(s))
const ofTheme = (what: string, body?: (s: Scene) => object, method = 'POST'): Change => (s, who) => call(who, method, `/themes/${pick(s.themes).id}/${what}`, body?.(s))
const link = (body: (s: Scene) => object): Change => (s, who) => call(who, 'POST', '/feedback-links', body(s))
const inProject = (method: string, what: string, body?: (s: Scene) => object): Change => (s, who) => call(who, method, `/spec-projects/${s.projectId}/${what}`, body?.(s))
const ofRun = (method: string, what: string, body?: (s: Scene) => object): Change => (s, who) => call(who, method, `/test-runs/${s.run.id}${what}`, body?.(s))
const execution = (body: () => object): Change => (s, who) => {
  const e = pick(s.executions)
  return call(who, 'PATCH', `/test-executions/${e.id}`, { version: e.version, ...body() })
}
const ofBug = (method: string, what: (s: Scene) => string, body?: (s: Scene) => object): Change => (s, who) => call(who, method, `/test-bugs/${pick(s.bugs).id}${what(s)}`, body?.(s))

const CHANGES: Record<string, Change> = {
  'message.sort': message((s) => ({ themeId: pick(s.themes).id })),
  'message.duplicate': (s, who) => {
    const [one, other] = mixed(s.messages) as [Thing, Thing]
    return call(who, 'PATCH', `/feedback/${one.id}`, { duplicateOf: other.id, updatedAt: one.updatedAt })
  },
  'message.decline': message(() => ({ status: 'declined' })),
  'message.forgetSender': (s, who) => call(who, 'DELETE', `/feedback/${pick(s.messages).id}/sender`),
  'message.new': inProject('POST', 'feedback', () => ({ title: 'More', body: 'More words' })),
  'alarm.send': (s) => alarm(s),
  'alarm.sendOne': (s) => alarm(s, [pick(ALARMS)]),
  'alarm.stop': inProject('DELETE', 'feedback-alarms'),
  'theme.new': inProject('POST', 'themes', () => ({ title: 'New' })),
  'theme.merge': merge,
  'theme.labels': theme(() => ({ labelsAdd: [pick(['one', 'two', 'three', 'four'])] })),
  'theme.archive': theme(() => ({ status: 'archived' })),
  'theme.ship': theme(() => ({ status: 'shipped' })),
  'theme.assign': theme(() => ({ assigneeId: P.editor.userId })),
  'theme.live': ofTheme('live', () => ({})),
  'theme.workItem': ofTheme('work-items'),
  'theme.spec': ofTheme('specs', () => ({})),
  'theme.quote': ofTheme('quotes', (s) => ({ itemId: pick(s.messages).id, text: 'The export', start: 0, end: 10 })),
  'theme.case': ofTheme('case', () => ({ ...EMPTY, problem: 'Slow', state: 'idea', updatedAt: null }), 'PUT'),
  'link.message': link((s) => ({ fromKind: 'item', fromId: pick(s.messages).id, toKind: 'work_item', toId: pick(s.items).id })),
  'link.theme': link((s) => ({ fromKind: 'theme', fromId: pick(s.themes).id, toKind: 'work_item', toId: pick(s.items).id })),
  'link.spec': link((s) => ({ fromKind: 'theme', fromId: pick(s.themes).id, toKind: 'spec', toId: s.specId })),
  'form.change': inProject('PATCH', 'feedback-form', () => ({ enabled: Math.random() < 0.5 })),
  'form.rotate': inProject('POST', 'feedback-form/rotate'),
  'case.new': inProject('POST', 'test-cases', () => ({ title: 'New', steps: [{ action: 'Do it', expected: 'It works' }], status: 'draft' })),
  'case.several': inProject('POST', 'test-cases/bulk', (s) => ({ ids: ids(mixed(s.cases)), labelsAdd: [pick(['one', 'two', 'three'])], defaultAssigneeId: P.editor.userId })),
  'case.deleteSeveral': inProject('POST', 'test-cases/bulk', (s) => ({ ids: ids(mixed(s.cases)).slice(0, 2), delete: true })),
  'case.change': (s, who) => call(who, 'PATCH', `/test-cases/${pick(s.cases).id}`, { version: 1, title: 'Changed', workItems: [pick(s.items).id], labels: ['two', 'five'] }),
  'case.line': inProject('POST', 'line-tests', (s) => ({ item: pick(s.items).id, line: { criterion: null, text: LINE }, [pick(['add', 'add', 'remove'])]: ids(mixed(s.cases)).slice(0, 2) })),
  'case.import': (s, who) => bring(s, who, pick(['After', 'Later'])),
  'case.delete': (s, who) => call(who, 'DELETE', `/test-cases/${pick(s.cases).id}`),
  'case.comment': (s, who) => call(who, 'POST', `/test-cases/${pick(s.cases).id}/comments`, { body: 'Seen' }),
  'run.new': inProject('POST', 'test-runs', (s) => ({ name: 'Another', caseIds: ids(mixed(s.cases)), testerId: P.editor.userId })),
  'run.change': ofRun('PATCH', '', (s) => ({ version: s.run.version, name: 'Renamed', ownerId: P.admin.userId })),
  'run.delete': ofRun('DELETE', ''),
  'run.addCases': ofRun('POST', '/cases', (s) => ({ caseIds: [s.cases[2]!.id], testerId: P.editor.userId })),
  'run.start': ofRun('POST', '/start'),
  'run.end': ofRun('POST', '/end'),
  'run.assign': ofRun('POST', '/executions/assign', (s) => ({ ids: ids(mixed(s.executions)), testerId: pick([P.admin, P.editor]).userId })),
  'execution.fail': execution(() => ({ result: 'fail', comment: 'It stops', fileBug: { title: 'Broken', description: 'It stops' } })),
  'execution.pass': execution(() => ({ result: 'pass' })),
  'execution.skip': execution(() => ({ result: pick(['blocked', 'skipped']), comment: 'No machine' })),
  'execution.tester': execution(() => ({ testerId: P.admin.userId })),
  'bug.new': inProject('POST', 'test-bugs', (s) => ({ title: 'Found', description: 'It stops', executionId: pick(s.executions).id })),
  'bug.change': (s, who) => {
    const b = pick(s.bugs)
    return call(who, 'PATCH', `/test-bugs/${b.id}`, { version: b.version, status: pick(['planned', 'resolved', 'unresolved']), assigneeId: P.editor.userId })
  },
  'bug.delete': ofBug('DELETE', () => ''),
  'bug.newItem': ofBug('POST', () => '/work-items', () => ({ create: true })),
  'bug.linkItem': ofBug('POST', () => '/work-items', (s) => ({ workItem: pick(s.items).id })),
  'bug.unlinkItem': ofBug('DELETE', (s) => `/work-items/${pick(s.items).id}`),
  'bug.regressionCase': ofBug('POST', () => '/regression-case'),
  'bug.comment': ofBug('POST', () => '/comments', () => ({ body: 'Seen' })),
  'item.status': (s, who) => call(who, 'PATCH', `/work-items/${pick(s.items).id}`, { version: 1, status: pick(['in_progress', 'done']) }),
  'item.delete': (s, who) => call(who, 'DELETE', `/work-items/${pick(s.items).id}`),
  'member.remove': (s, who) => call(who, 'DELETE', `/spec-projects/${s.projectId}/members/${P.editor.userId}`),
  'member.role': (s, who) => call(who, 'PUT', `/spec-projects/${s.projectId}/members/${P.editor.userId}`, { role: pick(['viewer', 'editor']) }),
}

test.skipIf(!CHANCE_MS)(
  'fourteen changes of one project in the same moment: nobody gets an error of ours',
  async () => {
    const wanted = (process.env.CHANGES ?? '').split(' ').filter(Boolean)
    const names = wanted.length > 0 ? wanted : Object.keys(CHANGES)
    const problems: string[] = []
    const wentThrough = new Set<string>()
    let rounds = 0
    for (const until = Date.now() + CHANCE_MS; Date.now() < until; rounds++) {
      const s = await scene()
      const chosen = Array.from({ length: AT_ONCE }, () => pick(names))
      const answers = await Promise.all(chosen.map((name, n) => CHANGES[name]!(s, n % 2 === 0 ? P.owner : P.admin)))
      for (const [n, { status, text }] of answers.entries()) {
        if (status < 300) wentThrough.add(chosen[n]!)
        if (status >= 500) problems.push(`${chosen[n]}: ${status} (${text.slice(0, 160)}) beside ${chosen.join(' ')}`)
      }
    }
    console.log(`${rounds} rounds; never went through: ${names.filter((name) => !wentThrough.has(name)).join(' ') || 'none'}`)
    expect(problems).toEqual([])
  },
  3_600_000,
)
