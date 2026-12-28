/** Units of an organisation for the tests of ORG-3: the world of ORG-1, and what each test makes in a tree. */
import { StudioUnitDetail, StudioUnitList, type StudioUnitRight } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { accessWorld, type AccessWorld } from '../../access/__tests__/access-world.ts'

export type Given = ReadonlyArray<readonly [Person, StudioUnitRight]>
export interface UnitsWorld extends AccessWorld {
  /** A unit, made by the Owner, with these people in it. */
  unit(name: string, parentId?: string | null, people?: Given): Promise<string>
  give(unitId: string, who: Person, may: StudioUnitRight): Promise<string>
  /** The names of the units that somebody sees, with the way to each. */
  tree(who: Person): Promise<string[]>
  look(unitId: string, who?: Person): Promise<StudioUnitDetail>
  /** A release of a project as if somebody had signed it. Answers the digest of its package. */
  release(projectId: string, name: string, state?: 'published' | 'taken_back'): Promise<string>
  /** Takes away what a test before made. */
  clear(): Promise<void>
}

export async function unitsWorld(tag: string): Promise<UnitsWorld> {
  const s = await accessWorld(tag)
  const { owner } = s.c.members.A
  const give: UnitsWorld['give'] = async (unitId, who, may) => (await s.ok(owner, 'POST', `/units/${unitId}/people`, { kind: 'person', id: who.userId, may })).id
  const { admin } = s.w.t
  return {
    ...s,
    give,
    async clear() {
      for (const table of ['studio_releases', 'studio_projects', 'studio_runtimes', 'studio_texts', 'studio_store_entries', 'org_units']) await admin`delete from ${admin(table)} where org_id = ${s.A}`
    },
    async release(projectId, name, state = 'published') {
      const [key, report, digest] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), new Bun.CryptoHasher('sha256').update(name).digest('hex')]
      const back = state === 'taken_back' ? new Date() : null
      await admin`insert into studio_signing_keys (id, org_id, name, public_key, key_id, created_at, replaced_at) values (${key}, ${s.A}, ${name}, 'made up', ${key.replaceAll('-', '').repeat(2)}, now(), now())`
      await admin`insert into studio_test_reports (id, org_id, project_id, project_version, digest, source, report, added_at) values (${report}, ${s.A}, ${projectId}, 1, ${digest}, 'file', '{}'::bytea, now())`
      await admin`
        insert into studio_releases (id, org_id, project_id, project_version, package, version, digest, state, report_id, asked_at, asked_words, reviewed_at, reviewed_words, statement, signed_with, published_at, file_digest, file_bytes, taken_back_at, taken_back_words)
        values (${Bun.randomUUIDv7()}, ${s.A}, ${projectId}, 1, ${name}, '1.0.0', ${digest}, ${state}, ${report}, now(), 'Please', now(), 'Yes', '{}'::bytea, ${key}, now(), ${digest}, 3, ${back}, ${back && 'Wrong'})`
      await admin`insert into studio_release_files (org_id, release_id, archive) select org_id, id, 'abc'::bytea from studio_releases where org_id = ${s.A} and digest = ${digest}`
      return digest
    },
    async unit(name, parentId = null, people = []) {
      const { unit } = StudioUnitDetail.parse(await s.ok(owner, 'POST', '/units', { name, parentId }))
      for (const [who, may] of people) await give(unit.id, who, may)
      return unit.id
    },
    async tree(who) {
      const { units } = StudioUnitList.parse(await s.ok(who, 'GET', '/units'))
      const wayOf = (id: string | null): string[] => {
        const unit = units.find((one) => one.id === id)
        return unit ? [...wayOf(unit.parentId), unit.name] : []
      }
      return units.map(({ id }) => wayOf(id).join(' / ')).sort()
    },
    look: async (unitId, who = owner) => StudioUnitDetail.parse(await s.ok(who, 'GET', `/units/${unitId}`)),
  }
}
