/**
 * An auditor has nothing but the export of the audit log, months later: who wrote what is in a release, who approved it, who signed it, who
 * took it back, and who tried what they may not? The answers have to be those of Studio's own pages. Run by
 * `bun run test:platform studio/releases/__tests__/auditor`.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { AuditPlatformEventRecord as Row } from '@nexgile/shared/audit/types'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { sealAll } from '../../../audit/sealer.ts'
import { REFUND } from '../../ontology/__tests__/map-world.ts'
import { closePackageReading } from '../../reading/index.ts'
import { DAY, HEAD, releasesWorld, type ReleasesWorld } from './releases-world.ts'

setDefaultTimeout(60_000)

let r: ReleasesWorld
let A: Record<'owner' | 'admin' | 'editor' | 'viewer', Person>
beforeAll(async () => {
  r = await releasesWorld('auditor')
  ;({ A } = r.m.c.members)
})
afterAll(async () => {
  closePackageReading()
  await r?.m.w.close()
})

/** A table that nobody uses yet. */
const PARCEL = {
  id: 'parcel', title: 'The parcel', table: 'public.parcel', key: ['id'], fields: { id: { type: 'integer' } }, source: { kind: 'database', ref: 'orders', place: 'public.parcel', found_by: { method: 'key' } },
  owner: 'role:shop-lead', valid: { from: '2020-01-01', until: null },
}
const SAID = ['asked', 'approved', 'refused', 'withdrawn', 'published', 'taken_back'] as const
type Said = Partial<Record<(typeof SAID)[number], string | null>>

/** What the log alone says about each release of a project, by its id. */
function releasesIn(rows: readonly Row[], projectId: string) {
  const found = new Map<string, { version: unknown; digests: Set<unknown>; projectVersion: unknown; said: Said; writers: string[] }>()
  let signedUpTo = 0
  const own = rows.filter((row) => row.target?.id === projectId && row.outcome === 'success')
  for (const row of own) {
    const what = SAID.find((one) => row.action === `studio.release.${one}`)
    if (!what) continue
    const { releaseId, version, digest, projectVersion } = row.details
    const release = found.get(releaseId as string) ?? { version, digests: new Set(), projectVersion, said: {}, writers: [] }
    release.said[what] = row.actor.id
    if (digest) release.digests.add(digest)
    if (what === 'asked') {
      const changes = own.filter(({ action }) => ['studio.project.created', 'studio.version.saved', 'studio.version.restored'].includes(action))
      // a project begins with its first version
      const since = changes.filter(({ details: { version = 1 } }) => (version as number) > signedUpTo && (version as number) <= (projectVersion as number))
      // who approves an entry of the map writes that they did, and changes nothing; but others may have written what comes in with it
      const people = since.flatMap(({ actor, details: { madeBy, writtenBy = [] } }) => [...(madeBy === 'review' ? [] : [actor.id ?? 'nobody']), ...(writtenBy as string[])])
      release.writers = [...new Set(people)].sort()
    }
    if (what === 'published') signedUpTo = release.projectVersion as number
    found.set(releaseId as string, release)
  }
  return found
}

test('the export alone says who wrote, approved, signed and took back each release, and who tried what they may not', async () => {
  const { key } = await r.haveKey()
  const id = await r.ready()
  const other = await r.ready(REFUND.map((file) => (file.path === HEAD ? { ...file, content: file.content.replace('name: refund', 'name: refund-abroad') } : file)))
  const wrote = new Map<string, string[]>()
  const ask = async (project: string) => {
    const release = await r.ask(project)
    wrote.set(release.id, (await r.get(project, release.id)).editors.people.map(({ person }) => person.id).sort())
    return release
  }
  // the first one goes all the way, and is taken back later
  const first = await ask(id)
  expect((await r.refused(r.call(A.viewer, 'POST', id, `/releases/${first.id}/approve`, { words: 'Fine.', report: first.id }))).status).toBe(403)
  await r.approve(id, first.id)
  await r.sign(id, first.id)
  // the second one is refused, the third one withdrawn, and the last one still waits
  await r.number(id, '1.1.0')
  await r.addReport(id)
  const second = await ask(id)
  expect((await r.call(A.admin, 'POST', id, `/releases/${second.id}/refuse`, { words: 'The limit is too high.' })).status).toBe(200)
  const third = await ask(id)
  expect((await r.call(A.editor, 'POST', id, `/releases/${third.id}/withdraw`)).status).toBeLessThan(300)
  await r.number(id, '1.2.0')
  // the owner puts in what a program found, and somebody else approves it: the version is of the admin, and its words are the owner's
  expect((await r.m.w.call(A.owner, 'POST', r.m.url(id, '/drafts'), { from: 'from-sql', entries: [{ kind: 'object', content: PARCEL }] })).status).toBe(200)
  await r.m.approve(id, 'object/parcel', A.admin)
  await r.addReport(id)
  const last = await ask(id)
  expect((await r.call(A.owner, 'POST', id, `/releases/${first.id}/take-back`, { words: 'It paid twice.' })).status).toBe(200)
  await r.approve(other, (await ask(other)).id)

  // the export has what is sealed, which a job does every minute
  await sealAll(r.m.w.t.db)
  const now = r.m.w.clock.now
  const asked = await r.m.w.call(A.admin, 'POST', `/api/v1/orgs/${r.m.c.orgA.id}/audit-events/export`, { from: new Date(now - DAY).toISOString(), to: new Date(now + DAY).toISOString(), format: 'jsonl' })
  expect(asked.status).toBe(200)
  const rows = asked.text.trim().split('\n').map((line) => JSON.parse(line) as { type: string }).filter((line): line is Row => line.type === 'platform_event')

  const found = releasesIn(rows, id)
  expect([...found.keys()]).toEqual([first.id, second.id, third.id, last.id])
  for (const [releaseId, { version, digests, projectVersion, said, writers }] of found) {
    const { release } = await r.get(id, releaseId)
    const by = (step: { by: { id: string } | null } | null) => step?.by?.id
    expect([release.version, release.projectVersion]).toEqual([version as string, projectVersion as number])
    expect([by(release.asked), by(release.reviewed), by(release.published), by(release.takenBack)]).toEqual([said.asked!, (said.approved ?? said.refused)!, said.published!, said.taken_back!])
    // one release is one package: every step was about the same files
    expect([...digests]).toEqual([release.digest])
    // Studio shows who wrote only as long as somebody can still decide: later the log is the only place
    expect(wrote.get(releaseId)!).toEqual(writers)
  }
  expect(wrote.get(last.id)).toEqual([A.owner.userId, A.editor.userId].sort())
  const states = (await r.list(id)).releases.map(({ id: one, state }) => [one, state])
  expect(states).toEqual([[last.id, 'asked'], [third.id, 'withdrawn'], [second.id, 'refused'], [first.id, 'taken_back']])
  // whoever approved a release wrote nothing in it, and the log is enough to see that
  for (const { said, writers } of [...found.values(), ...releasesIn(rows, other).values()]) if (said.approved) expect(writers).not.toContain(said.approved)

  // which key signed it, since when it signs, and who gave it
  const signed = rows.find(({ action, details }) => action === 'studio.release.published' && details.releaseId === first.id)!
  expect(signed.details.fingerprint).toBe(key!.keyId)
  expect(rows.find(({ action, details }) => action === 'studio.signing.key_set' && details.fingerprint === key!.keyId)).toMatchObject({ actor: { type: 'user', id: A.owner.userId }, details: { heldBy: 'studio' } })
  expect(signed.details.fileDigest).toBe((await r.get(id, first.id)).release.published!.file.digest)
  // the report that the approval counted on is one that somebody added, about the same files
  const yes = rows.find(({ action, details }) => action === 'studio.release.approved' && details.releaseId === first.id)!
  expect(rows.find(({ action, details }) => action === 'studio.test_report.added' && details.reportId === yes.details.reportId)).toMatchObject({ actor: { type: 'user', id: A.editor.userId }, details: { digest: first.digest, result: 'passed' } })
  // every entry of the map that the release needs has the people who approved it
  expect(new Set(rows.filter(({ action, target, details }) => action === 'studio.entry.approved' && target?.id === id && details.entry === 'action/book-refund').map((row) => row.actor.id))).toEqual(new Set([A.admin.userId, A.owner.userId]))
  // who tried what they may not
  expect(rows.filter(({ outcome, actor }) => outcome === 'denied' && actor.id === A.viewer.userId)).toMatchObject([{ action: 'authz.denied' }])
  // nothing that anybody wrote stands in it
  for (const words of ['I read every change', 'The limit is too high', 'It paid twice', 'A lower limit', 'Acme releases', A.editor.email]) expect(asked.text).not.toContain(words)
})
