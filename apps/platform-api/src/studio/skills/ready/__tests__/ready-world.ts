/** The world of the library of skills (`../../__tests__/skills-world.ts`) with what people do with the ready skills. */
import { expect } from 'bun:test'
import { contentOfReadySkill, READY_SKILLS, type ReadyFiles } from '@nexgile/agent-spec/skills/ready'
import {
  StudioProject, StudioReadyInProject, StudioReadyNewer, StudioReadySkillOne, StudioReadySkills, StudioReadyTrying, StudioSaved, StudioSkill,
  type StudioReadyTake, type StudioReadyTakeInto, type StudioReadyTakeNewer, type StudioReadyTakeNewerIn,
} from '@nexgile/platform-client'
import { uniqueEmail, addMember, type OrgsWorld, type Person } from '../../../../../test/helpers/two-orgs.ts'
import { skillsWorld, type SkillsWorld } from '../../__tests__/skills-world.ts'
import { StudioPackage } from '@nexgile/platform-client'

type Answer = Awaited<ReturnType<OrgsWorld['call']>>

const minutes = await contentOfReadySkill('meeting-minutes')
/** The two versions of "Minutes of a meeting" that there are. */
export const MINUTES = { old: minutes.before['1.0']!, new: minutes.files }

export interface ReadyWorld extends SkillsWorld {
  B: string
  /** Before each test: no skill and no project of the one before. */
  clean(): Promise<void>
  ready(who?: Person): Promise<StudioReadySkills['skills']>
  one(id: string, who?: Person, orgId?: string): Promise<StudioReadySkillOne>
  /** Into the library. */
  takeIn(id: string, body?: Partial<StudioReadyTake>, who?: Person): Promise<Answer>
  takenIn(id: string, body?: Partial<StudioReadyTake>, who?: Person): Promise<StudioSkill>
  /** Into a project, over its newest version. */
  takeInto(projectId: string, id: string, body?: Partial<StudioReadyTakeInto>, who?: Person): Promise<Answer>
  tookInto(projectId: string, id: string, body?: Partial<StudioReadyTakeInto>, who?: Person): Promise<StudioSaved>
  tried(id: string, language: 'en' | 'de', who?: Person): Promise<StudioReadyTrying>
  copiesIn(projectId: string, who?: Person): Promise<StudioReadyInProject['copies']>
  /** The files of the newest version. */
  filesIn(projectId: string, who?: Person): Promise<Record<string, string>>
  saveIn(projectId: string, files: Record<string, string>, deleted?: string[], who?: Person): Promise<StudioSaved>
  /** The files of a skill as a project has them. */
  folderOf(name: string, files: ReadyFiles): Record<string, string>
  compare(projectId: string, name: string, who?: Person): Promise<StudioReadyNewer>
  renew(projectId: string, name: string, body?: Partial<StudioReadyTakeNewerIn>, who?: Person): Promise<Answer>
  compareIn(textId: string, who?: Person): Promise<Answer>
  renewIn(textId: string, body?: Partial<StudioReadyTakeNewer>, who?: Person): Promise<Answer>
}

export const versionOf = (id: string): string => READY_SKILLS.find((one) => one.id === id)?.version ?? '1.0'

export async function readyWorld(tag: string): Promise<ReadyWorld> {
  const s = await skillsWorld(tag)
  const { w, c } = s
  const { editor, admin, owner } = c.members.A
  const B = c.orgB.id
  const second = await w.signIn(uniqueEmail(`${tag}-second`))
  await addMember(w, s.A, second, 'editor')
  const ok = <T>(schema: { parse: (value: unknown) => T }, answer: Answer, status = 200): T => {
    expect([answer.status, answer.text.slice(0, 600)]).toEqual([status, expect.any(String)])
    return schema.parse(answer.body)
  }
  const versionIn = async (projectId: string, who: Person) => ok(StudioProject, await w.call(who, 'GET', `${s.base}/projects/${projectId}`)).version
  const world: ReadyWorld = {
    ...s, B,
    async clean() {
      w.clock.now += 61_000
      await s.flag(true)
      await w.t.admin`delete from studio_texts where org_id = ${s.A}`
      await w.t.admin`delete from studio_projects where org_id = ${s.A}`
    },
    ready: async (who = editor) => ok(StudioReadySkills, await w.call(who, 'GET', `${s.base}/ready-skills`)).skills,
    one: async (id, who = editor, orgId = s.A) => ok(StudioReadySkillOne, await w.call(who, 'GET', `/api/v1/orgs/${orgId}/studio/ready-skills/${id}`)),
    takeIn: (id, body = {}, who = editor) => w.call(who, 'POST', `${s.base}/ready-skills/${id}/take`, { version: versionOf(id), language: 'en', ...body }),
    takenIn: async (id, body, who) => ok(StudioSkill, await world.takeIn(id, body, who), 201),
    async takeInto(projectId, id, body = {}, who = editor) {
      const base = body.base ?? await versionIn(projectId, owner)
      return w.call(who, 'POST', `${s.base}/projects/${projectId}/ready-skills`, { readyId: id, version: versionOf(id), language: 'en', ...body, base })
    },
    tookInto: async (projectId, id, body, who) => ok(StudioSaved, await world.takeInto(projectId, id, body, who)),
    tried: async (id, language, who = editor) => ok(StudioReadyTrying, await w.call(who, 'POST', `${s.base}/ready-skills/${id}/try`, { language }), 201),
    copiesIn: async (projectId, who = editor) => ok(StudioReadyInProject, await w.call(who, 'GET', `${s.base}/projects/${projectId}/ready-skills`)).copies,
    async filesIn(projectId, who = editor) {
      const { files } = ok(StudioPackage, await w.call(who, 'GET', `${s.base}/projects/${projectId}/versions/${await versionIn(projectId, who)}/package`))
      return Object.fromEntries(files.map(({ path, content }) => [path, content]))
    },
    async saveIn(projectId, files, deleted = [], who = editor) {
      const base = await versionIn(projectId, who)
      return ok(StudioSaved, await w.call(who, 'POST', `${s.base}/projects/${projectId}/versions`, { base, files: Object.entries(files).map(([path, content]) => ({ path, content })), deleted }))
    },
    folderOf: (name, files) => Object.fromEntries(Object.entries(files).map(([path, content]) => [`skills/${name}/${path}`, content])),
    compare: async (projectId, name, who = editor) => ok(StudioReadyNewer, await w.call(who, 'GET', `${s.base}/projects/${projectId}/ready-skills/${name}`)),
    async renew(projectId, name, body = {}, who = editor) {
      const base = body.base ?? await versionIn(projectId, admin)
      return w.call(who, 'POST', `${s.base}/projects/${projectId}/ready-skills/${name}`, { newest: versionOf('meeting-minutes'), ...body, base })
    },
    compareIn: (textId, who = editor) => w.call(who, 'GET', `${s.base}/skills/${textId}/ready`),
    renewIn: (textId, body = {}, who = editor) => w.call(who, 'POST', `${s.base}/skills/${textId}/ready`, { newest: versionOf('meeting-minutes'), base: 1, ...body }),
  }
  return world
}
