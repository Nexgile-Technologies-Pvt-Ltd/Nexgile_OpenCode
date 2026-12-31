/**
 * STU-7 on PostgreSQL through platform-api: the comparison of two versions of a project as a page gets it. Who may ask is in
 * ../../projects/__tests__/studio-projects.integration.ts, and what a comparison says in compare.test.ts and who.test.ts.
 * Run by `bun run test:platform studio-compare` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { STUDIO_PROJECT_LIMITS, StudioComparison, StudioProject, StudioSaved } from '@nexgile/platform-client'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { ACTION, AGENT, RULE, WORKFLOW, edit, refund, without, type Files } from './helpers.ts'

setDefaultTimeout(120_000)

let w: OrgsWorld
let c: TwoOrgContext
let A = ''

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'stu7http')
  A = c.orgA.id
}, 120_000)
beforeEach(() => {
  w.clock.now += 61_000
})
afterAll(() => w?.close(), 60_000)

const at = (id: string, rest = '') => `/api/v1/orgs/${A}/studio/projects/${id}${rest}`
const sent = (files: Files) => Object.entries(files).map(([path, content]) => ({ path, content }))
const changeOf = (from: Files, to: Files) => ({ files: sent(to).filter(({ path, content }) => from[path] !== content), deleted: Object.keys(from).filter((path) => to[path] === undefined) })

/** A project with these versions, each one saved by somebody. */
async function project(versions: Array<{ files: Files; who?: Person; message?: string }>): Promise<string> {
  const editor = c.members.A.editor
  const made = await w.call(versions[0]!.who ?? editor, 'POST', at('').slice(0, -1), { title: 'Refunds', files: sent(versions[0]!.files) })
  expect([made.status, made.text.slice(0, 300)]).toEqual([201, expect.any(String)])
  const { id } = StudioProject.parse(made.body)
  for (const [index, { files, who, message }] of versions.entries()) {
    if (index === 0) continue
    const saved = await w.call(who ?? editor, 'POST', at(id, '/versions'), { base: index, message: message ?? '', ...changeOf(versions[index - 1]!.files, files) })
    expect(StudioSaved.parse(saved.body)).toMatchObject({ saved: true, version: { version: index + 1 } })
  }
  return id
}
async function compare(id: string, query: string, who: Person = c.members.A.viewer): Promise<StudioComparison> {
  const answer = await w.call(who, 'GET', at(id, `/compare?${query}`))
  expect([answer.status, answer.status === 200 ? '' : answer.text]).toEqual([200, ''])
  return StudioComparison.parse(answer.body)
}
const only = (compared: StudioComparison, key: string) => {
  const found = compared.changes.filter((change) => change.key === key)
  expect(found.map(({ key }) => key)).toEqual([key])
  return found[0]!
}

describe('the comparison of two versions', () => {
  test('who changed what, when, by hand or with the assistant, over several versions', async () => {
    const { owner, editor } = c.members.A
    const v2 = edit(refund, ACTION, 'max: "5000.00"', 'max: "6000.00"')
    const v3 = edit(edit(v2, WORKFLOW, 'deadline: 48h', 'deadline: 72h'), AGENT, 'timeout: 5m', 'timeout: 4m')
    const v4 = edit(v3, ACTION, 'max: "6000.00"', 'max: "8000.00"')
    const v5 = edit(v4, ACTION, 'title: Book a refund', 'title: Pay a refund back')
    const id = await project([{ files: refund }, { files: v2, who: owner, message: 'A little more' }, { files: v3 }, { files: v4 }, { files: v5, who: owner }])
    await w.t.admin`update studio_versions set made_by = 'assistant' where project_id = ${id} and version = 4`

    const all = await compare(id, 'from=1&to=5')
    expect([all.from, all.to, all.total]).toEqual([1, 5, { riskier: 2, unclear: 0, neutral: 1, safer: 1 }])
    expect(only(all, 'action.limit')).toMatchObject({ risk: 'riskier', before: { max: '5000.00' }, after: { max: '8000.00' }, by: [4, 2], sure: true })
    expect(only(all, 'entry.title')).toMatchObject({ before: 'Book a refund', after: 'Pay a refund back', by: [5], sure: true })
    expect(only(all, 'agent.timeout')).toMatchObject({ risk: 'safer', by: [3], sure: true })
    expect(all.versions.map(({ version, madeBy, author }) => [version, madeBy, author?.id])).toEqual([[5, 'person', owner.userId], [4, 'assistant', editor.userId], [3, 'person', editor.userId], [2, 'person', owner.userId], [1, 'person', editor.userId]])
    expect(all.versions.find(({ version }) => version === 2)).toMatchObject({ message: 'A little more', at: expect.any(String) })

    // any two versions, and back
    expect((await compare(id, 'from=2&to=3')).changes.map(({ key, by }) => [key, by])).toEqual([['step.deadline', [3]], ['agent.timeout', [3]]])
    const back = await compare(id, 'from=5&to=1')
    expect([back.total, only(back, 'action.limit').by]).toEqual([{ riskier: 1, unclear: 0, neutral: 1, safer: 2 }, [4, 2]])
  })

  test('the first version, a version with itself, and one that took an older one again', async () => {
    const v2 = edit(refund, ACTION, 'max: "5000.00"', 'max: "6000.00"')
    const id = await project([{ files: refund }, { files: v2 }])
    const first = await compare(id, 'to=1')
    expect([first.from, first.versions.length, first.format.before, first.changes.every(({ kind }) => kind === 'added')]).toEqual([null, 1, null, true])
    expect((await compare(id, 'from=2&to=2')).changes).toEqual([])
    expect(StudioSaved.parse((await w.call(c.members.A.editor, 'POST', at(id, '/versions/1/restore'), { base: 2 })).body).version.version).toBe(3)
    expect(await compare(id, 'from=1&to=3')).toMatchObject({ changes: [], form: [], unreadable: [] })
    expect(only(await compare(id, 'from=2&to=3'), 'action.limit')).toMatchObject({ risk: 'safer', by: [3] })
    // without the first version there is an action more, and version 1 to 3 wrote it
    expect(only(await compare(id, 'to=3'), 'action')).toMatchObject({ by: [3, 2, 1], sure: true })
  })

  test('two people whose changes were joined: each one has their own', async () => {
    const id = await project([{ files: refund }, { files: edit(refund, ACTION, 'max: "5000.00"', 'max: "6000.00"'), who: c.members.A.owner }])
    const mine = edit(refund, ACTION, 'title: Book a refund', 'title: Pay back')
    expect(StudioSaved.parse((await w.call(c.members.A.editor, 'POST', at(id, '/versions'), { base: 1, files: [{ path: ACTION, content: mine[ACTION]! }] })).body)).toMatchObject({ saved: true, version: { version: 3, joined: true } })
    const compared = await compare(id, 'from=1&to=3')
    expect([only(compared, 'action.limit').by, only(compared, 'entry.title').by]).toEqual([[2], [3]])
  })

  test('a file with another name, and one that is gone', async () => {
    const v2 = edit(refund, AGENT, 'timeout: 5m', 'timeout: 6m')
    const v3: Files = { ...without(v2, AGENT), 'agents/reader.yaml': v2[AGENT]!.replace('id: letter-reader', 'id: reader') }
    const v4 = edit(v3, WORKFLOW, 'agent: letter-reader', 'agent: reader')
    const id = await project([{ files: refund }, { files: v2 }, { files: v3 }, { files: v4 }, { files: without(v4, 'tests/small-refund.yaml') }])
    const renamed = only(await compare(id, 'from=2&to=5'), 'agent')
    expect(renamed).toMatchObject({ kind: 'renamed', file: 'agents/reader.yaml', before: 'letter-reader', after: 'reader', by: [3], sure: true, line: { before: 1, after: 1 } })
    expect(only(await compare(id, 'from=2&to=5'), 'test')).toMatchObject({ kind: 'removed', risk: 'riskier', by: [5], sure: true })
    expect(only(await compare(id, 'from=5&to=2'), 'agent')).toMatchObject({ kind: 'renamed', before: 'reader', after: 'letter-reader', by: [3] })
  })

  test('drafts: no head, a file with a mistake, nothing at all', async () => {
    const id = await project([{ files: {} }, { files: { [RULE]: refund[RULE]! } }, { files: { [RULE]: `${refund[RULE]}more: yes\n` } }, { files: refund }])
    expect((await compare(id, 'from=1&to=2')).changes.map(({ key, kind }) => [key, kind])).toEqual([['rule', 'added']])
    expect(await compare(id, 'from=2&to=3')).toMatchObject({ changes: [], unreadable: [{ file: RULE, before: false, after: true }] })
    expect((await compare(id, 'to=1')).changes).toEqual([])
  })

  test('a quote of a document that the person may not open is not in the answer, and the rest of the change is', async () => {
    const quote = 'Refunds above 500 euros need a second person.'
    const id = await project([{ files: refund }, { files: edit(refund, ACTION, quote, 'Refunds above 900 euros need a second person.') }])
    const quotes = async (who: Person) => only(await compare(id, 'from=1&to=2', who), 'entry.source').quotes!
    // no document of this name in the organisation: the quote is all that there is
    expect((await quotes(c.members.A.viewer)).before[0]!.text).toBe(quote)

    const file = Bun.randomUUIDv7()
    const spec = Bun.randomUUIDv7()
    await w.t.admin.begin(async (tx) => {
      await tx`insert into spec_projects (id, org_id, key, name, visibility, created_by) values (${spec}, ${A}, 'STUX', 'For a few', 'private', ${c.members.A.owner.userId})`
      await tx`insert into spec_project_members (org_id, project_id, user_id, role) values (${A}, ${spec}, ${c.members.A.owner.userId}, 'owner')`
    })
    await w.t.admin`insert into knowledge_files (id, org_id, project_id, name, kind, current_version, status, created_by) values (${file}, ${A}, ${spec}, 'refund-policy.pdf', 'file', 1, 'ready', ${c.members.A.owner.userId})`
    const closed = await quotes(c.members.A.editor)
    expect([closed.before[0], closed.after[0]!.text]).toEqual([{ kind: 'document', ref: 'refund-policy.pdf', text: null }, null])
    const answer = await w.call(c.members.A.editor, 'GET', at(id, '/compare?from=1&to=2'))
    expect(answer.text).not.toContain('need a second person')
    expect((await quotes(c.members.A.owner)).after[0]!.text).toBe('Refunds above 900 euros need a second person.')
    // the same name once more, where everybody may read it
    await w.t.admin`insert into knowledge_files (id, org_id, name, kind, current_version, status, created_by) values (${Bun.randomUUIDv7()}, ${A}, 'refund-policy.pdf', 'file', 1, 'ready', ${c.members.A.owner.userId})`
    expect((await quotes(c.members.A.editor)).before[0]!.text).toBe(quote)
  })

  test('a version of another branch: each change has the version of this branch that made it, or none when it was made over there', async () => {
    const { editor, owner } = c.members.A
    const main = await project([{ files: refund }, { files: edit(refund, AGENT, 'timeout: 5m', 'timeout: 6m') }])
    const made = await w.call(editor, 'POST', at(main, '/branches'), { name: 'higher-limit' })
    expect([made.status, made.text.slice(0, 300)]).toEqual([201, expect.any(String)])
    const branch = (made.body as { id: string }).id
    const v2 = edit(refund, AGENT, 'timeout: 5m', 'timeout: 6m')
    const save = async (id: string, base: number, from: Files, to: Files, who = editor) =>
      expect(StudioSaved.parse((await w.call(who, 'POST', at(id, '/versions'), { base, ...changeOf(from, to) })).body)).toMatchObject({ saved: true, version: { version: base + 1 } })
    // on the branch: a limit, a file that goes, and the title of the action twice. On the main one: a deadline, the timeout again, and a new rule
    const b2 = without(edit(v2, ACTION, 'max: "5000.00"', 'max: "8000.00"'), 'tests/small-refund.yaml')
    await save(branch, 1, v2, b2)
    await save(branch, 2, b2, edit(b2, ACTION, 'title: Book a refund', 'title: Pay it back'), owner)
    const m3 = edit(edit(v2, WORKFLOW, 'deadline: 48h', 'deadline: 72h'), AGENT, 'timeout: 6m', 'timeout: 7m')
    await save(main, 2, v2, { ...m3, 'ontology/rules/second.yaml': refund[RULE]!.replace('id: refund-allowed', 'id: second') })

    const seen = await compare(branch, `of=${main}&from=3&to=3`)
    expect([seen.from, seen.to, seen.of]).toMatchObject([3, 3, { id: main, name: 'main', version: { version: 3, author: { id: editor.userId } } }])
    const makers = Object.fromEntries(seen.changes.map(({ key, kind, by, sure }) => [`${key} ${kind}`, [by, sure]]))
    expect(makers).toEqual({ 'action.limit changed': [[2], true], 'entry.title changed': [[3], true], 'test removed': [[2], true], 'step.deadline changed': [[], true], 'agent.timeout changed': [[], true], 'rule removed': [[], true] })
    expect(seen.versions.map(({ version, author }) => [version, author?.id])).toEqual([[3, owner.userId], [2, editor.userId]])
    // the other way round, the makers are those of the main one after the branch began
    const back = await compare(main, `of=${branch}&from=3&to=3`)
    expect(back.of).toMatchObject({ id: branch, name: 'higher-limit' })
    expect(Object.fromEntries(back.changes.map(({ key, by }) => [key, by]))).toEqual({ 'action.limit': [], 'entry.title': [], test: [], 'step.deadline': [3], 'agent.timeout': [3], rule: [3] })
    // where nothing is different, and before the branch began
    expect(await compare(branch, `of=${main}&from=2&to=1`)).toMatchObject({ changes: [], total: { riskier: 0, unclear: 0, neutral: 0, safer: 0 }, of: { id: main } })
    expect((await compare(main, `of=${branch}&from=1&to=1`)).changes.map(({ key, by }) => [key, by])).toEqual([['agent.timeout', []]])
    // a branch with itself is the comparison of two versions
    const own = await compare(branch, `of=${branch}&from=1&to=3`)
    expect([own.of, only(own, 'action.limit').by]).toEqual([undefined, [2]])

    // two branches of the same project, of which neither is the main one
    const second = ((await w.call(editor, 'POST', at(main, '/branches'), { name: 'second', from: branch })).body as { id: string }).id
    expect((await compare(second, `of=${branch}&from=1&to=1`)).changes.map(({ key, by }) => [key, by])).toEqual([['action.limit', []], ['test', []], ['entry.title', []]])
    expect((await compare(second, `of=${main}&from=2&to=1`)).changes).toHaveLength(3)

    // another project, one of the other organisation, a deleted branch and a version that is not there are all not there
    const other = await project([{ files: refund }])
    for (const query of [`of=${other}&from=1&to=1`, `of=${Bun.randomUUIDv7()}&from=1&to=1`, `of=${main}&from=9&to=1`, `of=${main}&from=1&to=9`]) expect([query, (await w.call(editor, 'GET', at(branch, `/compare?${query}`))).status]).toEqual([query, 404])
    expect((await w.call(editor, 'GET', at(branch, '/compare?of=main&from=1&to=1'))).status).toBe(400)
    expect((await w.call(c.members.B.owner, 'GET', at(branch, `/compare?of=${main}&from=1&to=1`))).status).toBe(404)
    expect((await w.call(editor, 'DELETE', at(main, `/branches/${second}?version=1`))).status).toBe(204)
    expect((await w.call(editor, 'GET', at(branch, `/compare?of=${second}&from=1&to=1`))).status).toBe(404)
    // whoever opens it reads which branch it was, and where the project is
    expect((await w.call(editor, 'GET', at(second))).body).toMatchObject({ error: { code: 'not_found', details: { reason: 'project_deleted', branch: { name: 'second', main } } } })
  })

  test('versions that are not there, a query that is none, a deleted project', async () => {
    const id = await project([{ files: refund }])
    for (const [query, status] of [['to=2', 404], ['from=2&to=1', 404], ['from=9&to=9', 404], ['', 400], ['from=1', 400], ['to=0', 400], ['to=x', 400], ['from=0&to=1', 400], ['to=1&more=1', 400], [`to=${STUDIO_PROJECT_LIMITS.versionNumber}`, 404], [`to=${STUDIO_PROJECT_LIMITS.versionNumber + 1}`, 400]] as const) {
      expect([query, (await w.call(c.members.A.viewer, 'GET', at(id, `/compare?${query}`))).status]).toEqual([query, status])
    }
    expect((await w.call(c.members.A.editor, 'DELETE', at(id))).status).toBe(204)
    const gone = await w.call(c.members.A.viewer, 'GET', at(id, '/compare?to=1'))
    expect([gone.status, gone.text.includes('project_deleted')]).toEqual([404, true])
  })

  test('a person who left: the version stays, without a name', async () => {
    const id = await project([{ files: refund }, { files: edit(refund, AGENT, 'timeout: 5m', 'timeout: 6m') }])
    await w.t.admin`update studio_versions set created_by = null where project_id = ${id} and version = 2`
    expect((await compare(id, 'from=1&to=2')).versions[0]).toMatchObject({ version: 2, author: null })
  })

  test('200 files with 30 changes answer in under 2 seconds, and so do 60 versions of one file', async () => {
    let first = { ...refund }
    for (let i = 0; Object.keys(first).length < 200; i++) first = { ...first, [`ontology/rules/rule-${i}.yaml`]: refund[RULE]!.replace('id: refund-allowed', `id: rule-${i}`) }
    let next = edit(first, ACTION, 'max: "5000.00"', 'max: "8000.00"')
    for (let i = 0; i < 29; i++) next = edit(next, `ontology/rules/rule-${i}.yaml`, 'title: When', `title: From ${i} on, when`)
    const id = await project([{ files: first }, { files: next }])
    let start = performance.now()
    const compared = await compare(id, 'from=1&to=2')
    const large = performance.now() - start
    expect([compared.changes.length, compared.changes[0]!.key]).toEqual([30, 'action.limit'])

    const versions = Array.from({ length: 60 }, (_, i) => ({ files: edit(refund, ACTION, 'max: "5000.00"', `max: "${5000 + i}.00"`) }))
    const many = await project(versions)
    start = performance.now()
    expect(only(await compare(many, 'from=1&to=60'), 'action.limit')).toMatchObject({ by: Array.from({ length: 20 }, (_, i) => 60 - i), sure: true })
    const long = performance.now() - start
    console.log(`200 files: ${large.toFixed()} ms; 60 versions: ${long.toFixed()} ms`)
    expect(Math.max(large, long)).toBeLessThan(2_000)
  })
})
