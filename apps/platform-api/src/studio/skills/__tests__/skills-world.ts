/** Two organisations, the fake GitHub, and people who fill the library of skills (LIB-2) through platform-api. */
import { expect } from 'bun:test'
import { bytesOfDraft, wordsOf } from '@nexgile/agent-spec/files'
import { filesOfReady } from '@nexgile/agent-spec/app-store'
import { StudioPackage, StudioProject, StudioProjectTexts, StudioSaved, StudioSkill, StudioSkillList, type StudioFileInput, type StudioSkillDecide, type StudioSkillGiven, type StudioSkillNew, type StudioSkillWrite, type StudioTextTake } from '@nexgile/platform-client'
import { addMember, uniqueEmail, type OrgsWorld, type Person } from '../../../../test/helpers/two-orgs.ts'
import { gitWorld, type GitWorld } from '../../git/__tests__/git-world.ts'

type Answer = Awaited<ReturnType<OrgsWorld['call']>>
export type Folder = Record<string, string | Uint8Array>

export const errorOf = (answer: { body: unknown }) => (answer.body as { error: { code: string; message: string; details?: Record<string, any> } }).error
export const textOf = (name: string, description: string, body: string): string => new TextDecoder().decode(bytesOfDraft(`skills/${name}/SKILL.md`, { name, description, body }))

/** A small picture, and bytes that are no text. */
export const PICTURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array.from({ length: 200 }, (_, at) => (at * 37) % 256)])
export const LETTERS: Folder = {
  'SKILL.md': textOf('refund-letters', 'How a letter about a refund is written.', 'Begin with the reason, not with the rule.\nFor the days late, run scripts/days_late.py with both dates.\n'),
  'examples/three-letters.md': '# Three letters\n\nDear customer,\n',
  'assets/head.png': PICTURE,
  'scripts/days_late.py': 'import sys\nfrom datetime import date\n\nprint((date.fromisoformat(sys.argv[2]) - date.fromisoformat(sys.argv[1])).days)\n',
}
export const sent = (folder: Folder) => Object.entries(folder).map(([path, content]) => ({ path, content: typeof content === 'string' ? content : wordsOf(content) }))
export const zipOf = (folder: Folder, name = 'refund-letters.zip') => ({ kind: 'zip' as const, name, files: sent(folder) })
export const byHand = (folder: Folder, deleted: string[] = []) => ({ kind: 'hand' as const, files: sent(folder), deleted })

export interface SkillsWorld extends Omit<GitWorld, 'decide'> {
  base: string
  /** An editor beside the one of the organisation, and somebody who may approve and is no admin. */
  other: Person
  approver: Person
  flag(on: boolean): Promise<void>
  create(body?: Partial<StudioSkillNew>, who?: Person): Promise<Answer>
  /** A skill that waits. */
  taken(body?: Partial<StudioSkillNew>, who?: Person): Promise<StudioSkill>
  write(id: string, body: Partial<StudioSkillWrite> & { given: StudioSkillGiven }, who?: Person): Promise<Answer>
  wrote(id: string, base: number, folder: Folder, more?: Partial<StudioSkillWrite> & { deleted?: string[] }, who?: Person): Promise<StudioSkill>
  decide(id: string, version: number, body?: Partial<StudioSkillDecide>, who?: Person): Promise<Answer>
  /** Approved by the admin. */
  approved(id: string, version: number, seen?: StudioSkillDecide['seen']): Promise<StudioSkill>
  /** A skill that projects can take. */
  open(body?: Partial<StudioSkillNew>): Promise<StudioSkill>
  get(id: string, version?: number, who?: Person): Promise<StudioSkill>
  list(who?: Person): Promise<StudioSkillList['skills']>
  leave(files?: StudioFileInput[], who?: Person): Promise<string>
  take(projectId: string, textId: string, body?: Partial<StudioTextTake>, who?: Person): Promise<Answer>
  took(projectId: string, textId: string, body?: Partial<StudioTextTake>): Promise<StudioSaved>
  /** "2", "1 changed", "own" or null: what the project has of a skill. */
  has(projectId: string, textId: string): Promise<string | null>
  /** The files of a skill in the newest version of a project. */
  folderIn(projectId: string, name?: string): Promise<Record<string, string>>
}

export async function skillsWorld(tag: string): Promise<SkillsWorld> {
  const g = await gitWorld(tag)
  const { w, c, A } = g
  const base = `/api/v1/orgs/${A}/studio`
  const { editor, admin, viewer, owner } = c.members.A
  const [other, approver] = [await w.signIn(uniqueEmail(`${tag}-other`)), await w.signIn(uniqueEmail(`${tag}-approver`))]
  await addMember(w, A, other, 'editor')
  await addMember(w, A, approver, 'viewer')
  await w.t.admin`update memberships set studio_approver = true where org_id = ${A} and user_id = ${approver.userId}`
  const ok = <T>(schema: { parse: (value: unknown) => T }, answer: Answer, status = 200): T => {
    expect([answer.status, answer.text.slice(0, 600)]).toEqual([status, expect.any(String)])
    return schema.parse(answer.body)
  }
  const world: SkillsWorld = {
    ...g, base, other, approver,
    async flag(on) {
      await w.t.admin`delete from feature_flags where key = 'studio.gaps.lib'`
      await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('studio.gaps.lib', ${{ enabled: on, ...(on && { percent: 100 }) }}::jsonb, now(), 'test')`
      await w.deps.flags.refresh()
    },
    create: (body = {}, who = editor) => w.call(who, 'POST', `${base}/skills`, { title: 'Refund letters', given: zipOf(LETTERS), ...body }),
    taken: async (body, who) => ok(StudioSkill, await world.create(body, who), 201),
    write: (id, body, who = editor) => w.call(who, 'POST', `${base}/skills/${id}/versions`, { base: 1, ...body }),
    wrote: async (id, at, folder, { deleted = [], ...more } = {}, who = editor) => ok(StudioSkill, await world.write(id, { base: at, given: byHand(folder, deleted), ...more }, who)),
    decide: (id, version, body = {}, who = admin) => w.call(who, 'POST', `${base}/skills/${id}/versions/${version}/decide`, { decision: 'approve', ...body }),
    approved: async (id, version, seen = []) => ok(StudioSkill, await world.decide(id, version, { seen })),
    async open(body) {
      const { skill, shown } = await world.taken(body)
      return world.approved(skill.id, 1, [...new Set(shown.notices.map(({ code }) => code))])
    },
    get: async (id, version, who = viewer) => ok(StudioSkill, await w.call(who, 'GET', `${base}/skills/${id}${version === undefined ? '' : `?version=${version}`}`)),
    list: async (who = viewer) => ok(StudioSkillList, await w.call(who, 'GET', `${base}/skills`)).skills,
    async leave(files, who = editor) {
      const ready = [...(await filesOfReady('leave-request'))].map(([path, bytes]) => ({ path, content: wordsOf(bytes) }))
      return ok(StudioProject, await w.call(who, 'POST', `${base}/projects`, { title: 'Leave', files: files ?? ready }), 201).id
    },
    async take(projectId, textId, body = {}, who = editor) {
      const [{ version }, { skill }] = [ok(StudioProject, await w.call(owner, 'GET', `${base}/projects/${projectId}`)), await world.get(textId, undefined, owner)]
      return w.call(who, 'POST', `${base}/projects/${projectId}/texts/take`, { textId, version: skill.version ?? 1, base: version, ...body })
    },
    took: async (projectId, textId, body) => ok(StudioSaved, await world.take(projectId, textId, body)),
    async has(projectId, textId) {
      const one = ok(StudioProjectTexts, await w.call(viewer, 'GET', `${base}/projects/${projectId}/texts`)).texts.find(({ text }) => text.id === textId)
      return one ? (one.isNameTaken ? 'own' : one.has && `${one.has.version}${one.has.changed ? ' changed' : ''}`) : 'not there'
    },
    async folderIn(projectId, name = 'refund-letters') {
      const { version } = ok(StudioProject, await w.call(viewer, 'GET', `${base}/projects/${projectId}`))
      const { files } = ok(StudioPackage, await w.call(viewer, 'GET', `${base}/projects/${projectId}/versions/${version}/package`))
      return Object.fromEntries(files.filter(({ path }) => path.startsWith(`skills/${name}/`)).map(({ path, content }) => [path.slice(`skills/${name}/`.length), content]))
    },
  }
  return world
}
