/** The findings in the export of an organisation and of a person, as the archive holds them (SCN-1, OPS-07). */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { archiveOf } from '../../../specs/private-areas/__tests__/archive.ts'
import type { PrivateWorld } from '../../../specs/private-areas/__tests__/world.ts'
import { registerSecurityExportParts } from '../privacy.ts'
import { findingsWorld, type FindingsWorld, scan, weakFile } from './world.ts'

setDefaultTimeout(60_000)

let f: FindingsWorld
let tmp: string
const people = () => f.ctx.members.A
const archive = (who: keyof FindingsWorld['ctx']['members']['A'], path: string) =>
  archiveOf({ w: f.w, app: { deps: f.w.deps, call: f.w.call }, P: people() } as unknown as PrivateWorld, who as never, path, tmp)
const rowsOf = (files: Record<string, string>, table: string) => (files[`tables/${table}.jsonl`] ?? '').split('\n').filter(Boolean).map((line) => JSON.parse(line))

beforeAll(async () => {
  f = await findingsWorld('findings-export')
  tmp = mkdtempSync(join(tmpdir(), 'export-findings-'))
  registerSecurityExportParts(f.w.deps.git)
  await f.anew()
  await f.take(scan({ 'src/users.ts': weakFile('users', 3) }))
  const [row] = await f.rows()
  const said = await f.w.call(people().editor, 'POST', `/api/v1/orgs/${f.org}/security/findings/state`, { findings: [{ id: row!.id, version: row!.version }], state: 'not_a_problem', reason: 'Only a test calls it 🧨' })
  expect(said.status).toBe(200)
})
afterAll(async () => {
  rmSync(tmp, { recursive: true, force: true })
  await f?.close()
})

test('an organisation gets the whole list, where it was seen, what was said and each take-in', async () => {
  const files = await archive('owner', `/api/v1/orgs/${f.org}/exports`)
  const findings = rowsOf(files, 'security_findings')
  expect(findings).toHaveLength(3)
  expect(findings.find((r) => r.state === 'not_a_problem')).toMatchObject({ path: 'src/users.ts', kind: 'sql_injection', state_reason: 'Only a test calls it 🧨', state_by: people().editor.userId })
  expect(rowsOf(files, 'security_finding_places')).toHaveLength(3)
  expect(rowsOf(files, 'security_finding_places')[0]).toMatchObject({ source_kind: 'own_scan', branch: 'main', commit_sha: 'a'.repeat(40) })
  expect(rowsOf(files, 'security_takes')).toEqual([expect.objectContaining({ found: 3, added: 3 })])
  expect(rowsOf(files, 'security_finding_events').filter((e) => e.what === 'state')).toEqual([expect.objectContaining({ from_state: 'new', to_state: 'not_a_problem', by_user: people().editor.userId })])
})

test('somebody who may not open the repository at the Git host does not get its findings in the export either', async () => {
  await f.w.t.admin`insert into org_git_settings (org_id, agent_reads_person_access) values (${f.org}, true) on conflict (org_id) do update set agent_reads_person_access = true`
  try {
    const files = await archive('owner', `/api/v1/orgs/${f.org}/exports`)
    for (const table of ['security_findings', 'security_finding_places', 'security_finding_events', 'security_takes']) expect([table, rowsOf(files, table)]).toEqual([table, []])
    expect(files['manifest.json']).toContain('only the findings of repositories that the person who asked may open')
    expect(Object.values(files).join('\n')).not.toContain('src/users.ts')
  } finally {
    await f.w.t.admin`update org_git_settings set agent_reads_person_access = false where org_id = ${f.org}`
  }
})

test('a person gets what they said, and nothing of what others said', async () => {
  const mine = JSON.parse((await archive('editor', '/api/v1/me/export'))['security-findings.json']!)
  expect(mine).toEqual([expect.objectContaining({ orgId: f.org, what: 'state', from: 'new', to: 'not_a_problem', reason: 'Only a test calls it 🧨' })])
  expect(JSON.parse((await archive('admin', '/api/v1/me/export'))['security-findings.json']!)).toEqual([])
})
