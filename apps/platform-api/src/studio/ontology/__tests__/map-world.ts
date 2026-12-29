/** Two organisations with projects of Studio whose packages have a business map, for the tests of the review (ONT-6). */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import type { OrgTx } from '@nexgile/db'
import type { EntryKind } from '@nexgile/agent-ontology'
import { StudioMapConflict, StudioMapDecided, StudioMapEntry, StudioMapList, StudioPackage, StudioProject, StudioSaved, type StudioFileInput, type StudioMapDecide } from '@nexgile/platform-client'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'

/** The last day of the rule of `REFUND`. In the example it is the last day of 2027, after which nobody could approve it any more. */
export const LAST_DAY = 'until: 2099-12-31'

/** The made-up package of refunds, as its files say it: an object, two reads, a rule and an action that cannot be taken back. */
export const example = (name: string) => readTree(join(import.meta.dir, '../../../../../../packages/agent-spec/fixtures/v1', name))
export const REFUND: StudioFileInput[] = example('refund').map((file) => ({ ...file, content: file.content.replace('until: 2027-12-31', LAST_DAY) }))

function readTree(root: string, folder = ''): StudioFileInput[] {
  return readdirSync(join(root, folder), { withFileTypes: true }).flatMap((item) => {
    const path = folder === '' ? item.name : `${folder}/${item.name}`
    return item.isDirectory() ? readTree(root, path) : [{ path, content: readFileSync(join(root, path), 'utf8') }]
  })
}

const asDrafts = (files: readonly StudioFileInput[]): StudioFileInput[] => files.map((file) => ({ ...file, content: file.content.replace(/^state: approved$/m, 'state: draft') }))
/** The same package, but nobody said in a file that something is approved. */
export const DRAFTS = asDrafts(REFUND)
/** Tables that agents may be asked about, and numbers with one meaning (DAT-4), as drafts. */
export const SALES = asDrafts(example('sales'))

export interface MapWorld {
  w: OrgsWorld
  c: TwoOrgContext
  /** A project with these files, made by A's editor. */
  project(files?: StudioFileInput[]): Promise<string>
  /** Saves files on the newest version. */
  save(id: string, files: StudioFileInput[], deleted?: string[], who?: Person): Promise<number>
  file(id: string, path: string): Promise<string | undefined>
  map(id: string, query?: string, who?: Person): Promise<StudioMapList>
  entry(id: string, key: string, who?: Person): Promise<StudioMapEntry>
  send(id: string, key: string, body: StudioMapDecide, who?: Person): ReturnType<OrgsWorld['call']>
  /** A decision that has to go through. */
  decide(id: string, key: string, body: StudioMapDecide, who?: Person): Promise<StudioMapDecided>
  /** A decision that has to be refused with 409, and why. */
  refused(id: string, key: string, body: StudioMapDecide, who?: Person): Promise<StudioMapConflict>
  /** Approves the entry as it is now. */
  approve(id: string, key: string, who?: Person): Promise<StudioMapDecided>
  inA<T>(fn: (tx: OrgTx) => Promise<T>): Promise<T>
  url(id: string, rest?: string, orgId?: string): string
}

export const keyOf = (key: string): { kind: EntryKind; id: string } => ({ kind: key.split('/')[0] as EntryKind, id: key.split('/')[1]! })

export async function mapWorld(tag: string): Promise<MapWorld> {
  const w = await orgsWorld()
  const c = await twoOrgs(w, tag)
  const url = (id: string, rest = '', orgId = c.orgA.id) => `/api/v1/orgs/${orgId}/studio/projects/${id}/map${rest}`
  const base = `/api/v1/orgs/${c.orgA.id}/studio/projects`
  const ok = async (call: ReturnType<OrgsWorld['call']>, status = 200) => {
    const answer = await call
    expect([answer.status, answer.text.slice(0, 600)]).toEqual([status, expect.any(String)])
    return answer.body as unknown
  }
  const world: MapWorld = {
    w, c, url,
    async project(files = DRAFTS) {
      return StudioProject.parse(await ok(w.call(c.members.A.editor, 'POST', base, { title: 'Refunds', files }), 201)).id
    },
    async save(id, files, deleted = [], who = c.members.A.editor) {
      const { version } = StudioProject.parse(await ok(w.call(who, 'GET', `${base}/${id}`)))
      return StudioSaved.parse(await ok(w.call(who, 'POST', `${base}/${id}/versions`, { base: version, files, deleted }))).version.version
    },
    async file(id, path) {
      const { version } = StudioProject.parse(await ok(w.call(c.members.A.viewer, 'GET', `${base}/${id}`)))
      return StudioPackage.parse(await ok(w.call(c.members.A.viewer, 'GET', `${base}/${id}/versions/${version}/package`))).files.find((one) => one.path === path)?.content
    },
    map: async (id, query = '', who = c.members.A.admin) => StudioMapList.parse(await ok(w.call(who, 'GET', url(id, query)))),
    entry: async (id, key, who = c.members.A.admin) => StudioMapEntry.parse(await ok(w.call(who, 'GET', url(id, `/entries/${key}`)))),
    send: (id, key, body, who = c.members.A.admin) => w.call(who, 'POST', url(id, `/entries/${key}`), body),
    decide: async (id, key, body, who) => StudioMapDecided.parse(await ok(world.send(id, key, body, who))),
    async refused(id, key, body, who) {
      const answer = await world.send(id, key, body, who)
      expect([answer.status, answer.body.error?.code]).toEqual([409, 'conflict'])
      return StudioMapConflict.parse(answer.body.error.details)
    },
    async approve(id, key, who) {
      const now = await world.entry(id, key, who)
      return world.decide(id, key, { decision: 'approve', seen: now.digest!, revision: now.revision }, who)
    },
    inA: (fn) => w.t.db.withOrg(c.orgA.id, fn, { name: 'test' }),
  }
  return world
}
