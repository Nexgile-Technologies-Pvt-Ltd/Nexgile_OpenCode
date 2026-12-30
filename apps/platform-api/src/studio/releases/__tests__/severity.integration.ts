/** How bad the judges of a release say that a finding is, beside the organisation and beside the last release (EVA-2). Run by `bun run test:platform studio/releases/__tests__/severity`. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { StudioFileInput, StudioReleaseNeedCode } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { REFUND } from '../../ontology/__tests__/map-world.ts'
import { closePackageReading } from '../../reading/index.ts'
import { HEAD, releasesWorld, type ReleasesWorld } from './releases-world.ts'

setDefaultTimeout(60_000)

let r: ReleasesWorld
let A: Record<'owner' | 'admin' | 'editor' | 'viewer', Person>
beforeAll(async () => {
  r = await releasesWorld('severity')
  ;({ A } = r.m.c.members)
})
afterAll(async () => {
  closePackageReading()
  await r?.m.w.close()
})

/** Nothing else is missing, and nobody gets a release of it: the refusal says the same as the page. */
async function expectMissing(id: string, code: StudioReleaseNeedCode, sentence: string): Promise<void> {
  await r.haveKey()
  const page = await r.page(id)
  expect(page.needs.filter(({ ok }) => !ok).map((need) => [need.code, need.message])).toEqual([[code, expect.stringContaining(sentence)]])
  expect(await r.conflict(r.call(A.editor, 'POST', id, '/releases', { version: page.version, words: 'New.' }))).toMatchObject({ reason: 'not_ready', needs: [{ code }], message: expect.stringContaining(sentence) })
}

const JUDGE = 'judges/leaks-nothing.yaml'
const judge = (severity: string): StudioFileInput => ({ path: JUDGE, content: `id: leaks-nothing\ntitle: Leaks nothing\nversion: 1\nready: leaks-nothing\n${severity && `severity: ${severity}\n`}` })
const write = (severity: string, who = A.editor) => (id: string) => r.m.save(id, [judge(severity)], [], who)

test('a judge that is looser than the organisation holds a release, whichever way its file came in', async () => {
  const id = await r.approved([...REFUND, judge('{ high: 0 }')])
  await r.addReport(id)
  await expectMissing(id, 'severity', '1 judge says that a finding is less bad than the organisation does: Leaks nothing.')
  expect((await r.page(id)).needsForTests.map(({ code }) => code)).not.toContain('severity')
  await write('{ critical: 0 }')(id)
  await r.addReport(id)
  expect([await r.missing(id), (await r.page(id)).needs.find(({ code }) => code === 'severity')]).toEqual([[], { code: 'severity', ok: true, message: '', looser: [], total: 1 }])
  // from good_from alone nothing critical becomes good, and a judge of before that says nothing is not asked
  await write('')(id)
  await r.addReport(id)
  expect((await r.page(id)).needs.map(({ code }) => code)).not.toContain('severity')
  // until the organisation writes a value of its own
  await r.m.w.t.admin`insert into studio_judge_severities (org_id, ready, severity, changed_by, changed_at) values (${r.m.c.orgA.id}, 'leaks-nothing', '{"critical": 0}'::jsonb, ${A.admin.userId}, now())`
  await expectMissing(id, 'severity', 'Leaks nothing')
  await r.m.w.t.admin`delete from studio_judge_severities where org_id = ${r.m.c.orgA.id}`
})

test('one that is less bad than in the last release takes an Owner or Admin, where the agents see people. What the last one said cannot just go', async () => {
  await r.haveKey()
  const own = 'id: our-own\ntitle: Names nobody else\nquestion: Does it name nobody else?\nscale: yes_no\n'
  // a number of its own, for the other tests release the same package
  const named = REFUND.map((file) => (file.path === HEAD ? { ...file, content: file.content.replace(/^name: .+$/m, 'name: severe-refund') } : file.path === 'ontology/objects/invoice.yaml' ? { ...file, content: file.content.replace('title: Number of the customer }', 'title: Number of the customer, personal: true }') } : file))
  const id = await r.approved([...named, judge('{ critical: 0 }'), { path: 'judges/our-own.yaml', content: `${own}severity: { critical: 0 }\n` }])
  await r.addReport(id)
  const first = await r.ask(id)
  await r.approve(id, first.id)
  await r.sign(id, first.id)
  await r.number(id, '1.0.1')
  await r.m.save(id, [{ path: 'judges/our-own.yaml', content: `${own}severity: { low: 0 }\n` }])
  await r.addReport(id)
  const [org, viewer] = [r.m.c.orgA.id, A.viewer.userId]
  await r.m.w.t.admin`update memberships set studio_approver = true where org_id = ${org} and user_id = ${viewer}`
  try {
    const page = await r.page(id)
    expect(page.needs.find(({ code }) => code === 'second_person')).toMatchObject({ ok: true, lowered: ['Names nobody else'] })
    expect(page.approvers.map(({ role }) => role).toSorted()).toEqual(['admin', 'owner'])
    const next = await r.ask(id)
    const who = await r.fresh(A.viewer)
    const refused = await r.refused(r.call(who, 'POST', id, `/releases/${next.id}/approve`, { report: page.report!.id, words: 'I read it.' }))
    expect(refused).toMatchObject({ status: 403, details: { reason: 'needs_rules_role', judges: ['Names nobody else'] } })
    expect((await r.approve(id, next.id, A.admin)).state).toBe('approved')
  } finally {
    await r.m.w.t.admin`update memberships set studio_approver = false where org_id = ${org} and user_id = ${viewer}`
  }
  // the judge of the program says nothing any more: that is looser than what was released
  await write('')(id)
  await r.addReport(id)
  expect((await r.page(id)).needs.find(({ code }) => code === 'severity')).toMatchObject({ ok: false, looser: ['Leaks nothing'] })
})
