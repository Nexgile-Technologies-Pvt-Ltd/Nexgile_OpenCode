/** Connected Runtimes for the tests of the page over all of them (OBS-5): made up, but each word of them comes over the signed link. */
import type { StudioLinkAgent, StudioLinkAgentDay, StudioLinkAreaNow, StudioLinkDay, StudioLinkNumber } from '@nexgile/agent-spec/studio-link'
import { StudioAllRuntimes, StudioRuntimeMade, type StudioAreaLine } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { MadeUpRuntime, type Sent } from '../../runtimes/__tests__/made-up-runtime.ts'
import { agent } from '../../registry/__tests__/registry-world.ts'
import { unitsWorld, type UnitsWorld } from '../../units/__tests__/units-world.ts'

export const DAY = 86_400_000
export interface AreaGiven {
  id: string
  isTest?: boolean
  active?: ReadonlyArray<{ package: string; version: string; digest: string }>
}
export class Program extends MadeUpRuntime {
  override areas: object[] = []
  has(...areas: readonly AreaGiven[]): this {
    this.areas = areas.map(({ id, isTest = false, active = [] }) => ({ id, isTest, open: 0, active, models: [] }))
    return this
  }
  now(areas: ReadonlyArray<Partial<StudioLinkAreaNow> & { id: string }>, keepsBack: readonly StudioLinkNumber[] = []): Promise<Sent> {
    return this.send('POST', '/now', JSON.stringify({ keepsBack, areas: areas.map((area) => ({ waiting: null, budget: null, ...area })) }))
  }
}
export interface AllWorld extends UnitsWorld {
  /** `days` from today, as the database writes it. */
  day(days?: number): string
  /** A Runtime that was paired and has said which areas it has. */
  connect(name: string, areas: readonly AreaGiven[], unitId?: string): Promise<Program>
  /** A project with these agents, and the name of its package. */
  agents(title: string, ids: readonly string[], who?: Person): Promise<{ id: string; package: string }>
  /** A release of it for real work, as if somebody had signed it `daysAgo`. */
  sign(project: { id: string; package: string }, version: string, more?: { by?: Person | null; daysAgo?: number; forTests?: boolean }): Promise<{ package: string; version: string; digest: string }>
  /** Who answers for an agent. */
  answers(projectId: string, agent: string, owner: { userId: string } | { role: string }): Promise<void>
  page(who?: Person, days?: number): Promise<StudioAllRuntimes>
  /** The line of an area of the page. */
  line(page: StudioAllRuntimes, runtime: string, area?: string | null): StudioAreaLine
}
export type { StudioLinkAgent, StudioLinkAgentDay, StudioLinkDay }

export async function allWorld(tag: string): Promise<AllWorld> {
  const s = await unitsWorld(tag)
  const { w, c, ok } = s
  return {
    ...s,
    day: (days = 0) => new Date(w.clock.now + days * DAY).toISOString().slice(0, 10),
    async connect(name, areas, unitId) {
      // an address may pair ten times in a minute, and a person may change sixty things
      w.clock.now += 61_000
      const { runtime, pairing } = StudioRuntimeMade.parse(await ok(c.members.A.admin, 'POST', '/runtimes', { name }))
      const program = new Program(w, w.clock).has(...areas)
      const paired = await program.pair(pairing.code)
      if (paired.status !== 200) throw new Error(`pairing answered ${paired.status}`)
      await program.news()
      if (unitId) await w.t.admin`update studio_runtimes set unit_id = ${unitId} where id = ${runtime.id}`
      return program
    },
    async agents(title, ids, who = c.members.A.editor) {
      const id = await s.project(title, who, { files: ids.map((one) => agent(one, `The ${one}`)) })
      return { id, package: `package-${id}` }
    },
    async sign({ id: projectId, package: named }, version, { by = c.members.A.owner, daysAgo = 0, forTests = false } = {}) {
      const [id, signing, report] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
      const digest = new Bun.CryptoHasher('sha256').update(id).digest('hex')
      const at = new Date((w.clock.now += 1_000) - daysAgo * DAY)
      const { admin } = w.t
      await admin`insert into studio_signing_keys (id, org_id, name, public_key, key_id, created_at, replaced_at) values (${signing}, ${s.A}, 'Key', 'a public key', ${digest}, now(), now())`
      await admin`insert into studio_test_reports (id, org_id, project_id, digest, source, report, added_at) values (${report}, ${s.A}, ${projectId}, ${digest}, 'file', '{}', now())`
      await admin`
        insert into studio_releases (id, org_id, project_id, project_version, package, version, digest, for_tests, state, report_id, asked_at, asked_words, reviewed_at, reviewed_words, statement, signed_with,
          published_by, published_at, file_digest, file_bytes)
        values (${id}, ${s.A}, ${projectId}, 1, ${named}, ${version}, ${digest}, ${forTests}, 'published', ${report}, now(), 'Please', now(), 'Yes', '{}'::bytea, ${signing}, ${by?.userId ?? null}, ${at}, ${digest}, 16)`
      return { package: named, version, digest }
    },
    async answers(projectId, one, owner) {
      await w.t.admin`
        insert into studio_registry_notes (org_id, project_id, agent, owner_id, owner_role, changed_by, changed_at)
        values (${s.A}, ${projectId}, ${one}, ${'userId' in owner ? owner.userId : null}, ${'role' in owner ? owner.role : null}, ${c.members.A.owner.userId}, now())`
    },
    page: async (who = c.members.A.owner, days = 7) => StudioAllRuntimes.parse(await ok(who, 'GET', `/all-runtimes?days=${days}`)),
    line(page, runtime, area = null) {
      const line = page.lines.find((one) => one.runtime.name === runtime && one.area === area)
      if (!line) throw new Error(`no line of ${runtime} / ${area}, but ${page.lines.map((one) => `${one.runtime.name} / ${one.area}`).join(', ')}`)
      return line
    },
  }
}
