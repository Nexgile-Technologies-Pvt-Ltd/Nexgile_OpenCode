/**
 * The ready skills (BLD-6, docs/agents/skills.md#ready-skills): know-how for tasks that every company has, in our own words, in English and in German. They come with the program and
 * not from the internet, so a closed network has them too. Each has its text, files beside it, what it needs, ten cases, and a version.
 *
 * Whoever takes one has a copy that they can change. The head of the copy says which skill and which version it is a copy of (`./copy.ts`), so a copy also knows it after a way through
 * Git or a zip, in a branch, and when somebody goes back to an old version of a project. All versions that ever were come with the program: a copy is compared with the one that it is of.
 *
 * They are written in `packages/agent-spec/ready-skills/<id>`, and `scripts/ready-skills.ts` makes modules of them, so that nobody loads the texts of one that they do not look at.
 */
import { findProjects, type Found } from '../../app-store/find.ts'
import { SHELF } from './files/shelf.ts'
import { READY_SKILL_IDS, type ReadySkillId } from './ids.ts'

export { READY_SKILL_IDS, type ReadySkillId } from './ids.ts'
export { copyFrom, READY_COPY, readyCopyOf, sayCopy, type ReadyCopy } from './copy.ts'
export { projectOfSkill, TRY_AGENT, type ProjectOfSkill } from './project.ts'

/** What a skill is for, in the order in which a page offers them. */
export const READY_SKILL_AREAS = ['files', 'letters', 'finance', 'it', 'research', 'people'] as const
export type ReadySkillArea = (typeof READY_SKILL_AREAS)[number]
/** The languages in which each of them is written. In whatever language somebody writes to the agent, it answers in that one. */
export const READY_SKILL_LANGUAGES = ['en', 'de'] as const
export type ReadySkillLanguage = (typeof READY_SKILL_LANGUAGES)[number]

/** What an agent needs beside the skill, or it can only do a part of the work. */
export interface ReadySkillNeeds {
  /** A model that sees, for scans and photos. */
  sees?: true
  /** Tables that the agent may ask (docs/agents/questions.md). */
  tables?: true
  /** Something to look things up in: a knowledge base, documents or the web. */
  sources?: true
  /** The agent has to be allowed to write files of these kinds (`write_files`). */
  writes?: ReadonlyArray<'docx' | 'xlsx' | 'pptx' | 'pdf'>
}

export interface ReadySkillWords {
  title: string
  /** What it does, in a few words below its title. */
  line: string
  /** When somebody needs it. */
  when: string
}

/** How its ten cases ended with a real model, once with the skill and once without it. */
export interface ReadySkillMeasured {
  version: string
  model: string
  /** The model that judged. */
  judge: string
  day: string
  /** Cases, each as often as `runs` says. */
  cases: number
  runs: number
  with: number
  without: number
}

export interface ReadySkill {
  id: ReadySkillId
  version: string
  areas: readonly ReadySkillArea[]
  needs: ReadySkillNeeds
  words: Readonly<Record<ReadySkillLanguage, ReadySkillWords>>
  /** Further words with which people look for it, in both languages. */
  search: string
  /** Its programs, below `scripts/`. They run in the sealed box only. */
  programs: readonly string[]
  cases: number
  /** The newest version first. */
  changes: ReadonlyArray<{ version: string; what: string }>
  /** Null: nobody has measured this version with a real model yet. */
  measured: ReadySkillMeasured | null
}

/** One of the ten cases: what somebody says, with what files, and what a good answer holds. */
export interface ReadySkillCase {
  id: string
  title: string
  /** The language in which the person writes. */
  in: string
  says: string
  files?: ReadonlyArray<{ name: string; text: string }>
  has?: readonly string[]
  has_not?: readonly string[]
  /** Questions about the answer, each to be answered with yes. */
  judge?: readonly string[]
}

export type ReadyFiles = Readonly<Record<string, string>>
/** As `scripts/ready-skills.ts` writes it. The paths are those in the folder of the skill. */
export interface ReadySkillFiles {
  files: Readonly<Record<ReadySkillLanguage, ReadyFiles>>
  /** The versions before this one, by their numbers. */
  before: Readonly<Record<string, Readonly<Record<ReadySkillLanguage, ReadyFiles>>>>
  cases: readonly ReadySkillCase[]
}

/** All of them, in the order in which a page shows them. */
export const READY_SKILLS: readonly ReadySkill[] = SHELF

export const isReadySkillId = (id: string): id is ReadySkillId => (READY_SKILL_IDS as readonly string[]).includes(id)
export const readySkill = (id: ReadySkillId): ReadySkill => READY_SKILLS.find((one) => one.id === id)!

/** Its texts and its cases, loaded when somebody asks for them. */
export const contentOfReadySkill = async (id: ReadySkillId): Promise<ReadySkillFiles> => (await (await import('./files/index.ts')).READY_SKILL_FILES[id]()).default

/** Finds skills in the words of people, as the app store finds projects: without a model and without a request. */
export const findReadySkills = (search: string, all: readonly ReadySkill[] = READY_SKILLS): Found<ReadySkill> =>
  findProjects(all, search, ({ words: { en, de }, search: more, id }) => ({ title: `${en.title} ${de.title}`, description: `${en.line} ${en.when} ${de.line} ${de.when}`, words: `${more} ${id}` }))

/** Whether `a` is a newer version than `b`: 1.10 is newer than 1.9. */
export function isNewerVersion(a: string, b: string): boolean {
  const [x, y] = [a, b].map((version) => version.split('.').map(Number)) as [number[], number[]]
  for (let at = 0; at < Math.max(x.length, y.length); at++) if ((x[at] ?? 0) !== (y[at] ?? 0)) return (x[at] ?? 0) > (y[at] ?? 0)
  return false
}
