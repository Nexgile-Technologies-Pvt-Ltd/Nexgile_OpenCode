/**
 * From one sentence to a spec that is being written (docs/cloud/home.md, "Specs begin with one question"): the project
 * when there is none yet, the code and the documents that are there already, the spec, and the agent's first draft of its
 * requirements.
 *
 * Each step has its own `Idempotency-Key` for the same words, and a project that was made is kept, so pressing again after
 * a failure makes nothing twice. An agent that cannot draft now (no AI model is connected, the limit is used up) is no
 * reason to stop: the spec is there, and its page says what is missing.
 */
import { AGENT_JOB_LIMITS, type Spec, type SpecProjectDetail, type SpecProjectListItem } from '@nexgile/platform-client'
import { firstSentence, titleOf, TITLE_MAX } from '../../home/title-of'
import { codeOf, detailString } from '../../shell/errors'
import { makeOnce, type Once } from '../../studio/once'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { suggestProjectKey, KEY_MAX } from '../key-suggest'
import { WORK_ITEM_EDITORS } from '../permissions'
import { placesRead, readDocuments, type DocumentDeps, type ReadDocuments } from './documents'

/** Another key when the first one is another project's, which the person may not even see. */
const KEY_TRIES = 6
const KEY_WITHOUT_LETTERS = 'PRJ'
/** Characters kept for the number, so that the address of the spec holds it too. */
const NUMBER_ROOM = 6

/** `key` and its variants: `NC`, `NC2`, `NC3` … */
export function projectKeys(name: string): string[] {
  const key = suggestProjectKey(name) || KEY_WITHOUT_LETTERS
  return Array.from({ length: KEY_TRIES }, (_, index) => (index === 0 ? key : `${key.slice(0, KEY_MAX - 1)}${index + 1}`))
}

/** The projects a person may begin a spec in, the one with the latest work first. */
export function startableProjects(projects: readonly SpecProjectListItem[]): SpecProjectListItem[] {
  return projects
    .filter(project => project.kind !== 'programme' && WORK_ITEM_EDITORS.includes(project.myRole))
    .sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt) || a.name.localeCompare(b.name))
}

/** The spec of the project that has the name already, and the number for another one of the same name. */
export interface Twin {
  slug: string
  number: number
}

/** The spec a start was refused for (409 `conflict` `slug_taken`); null for every other failure. */
export function twinOf(error: unknown): Twin | null {
  const slug = detailString(error, 'reason') === 'slug_taken' ? detailString(error, 'slug') : undefined
  return slug ? { slug, number: Number(/-(\d+)$/.exec(detailString(error, 'suggestedSlug') ?? '')?.[1] ?? 2) } : null
}

/** The parts of a sentence end here: `…, so that`, `… (by email)`, `… – and`. */
const PART_END = /^(.*\S)\s*(?:[,;:،؛、，；：]|\s[–—-]\s|\s\()/u

/** The sentence up to the last of its parts that fits, if that has three words or more: no page is called `… the day before, so…`. */
function wholePart(text: string, max: number): string | null {
  const chars = Array.from(firstSentence(text))
  if (chars.length <= max) return null
  // the sign that ends a part of exactly this length, and a space on both sides of it
  const part = PART_END.exec(chars.slice(0, max + 3).join(''))?.[1]
  return part && Array.from(part).length <= max && part.split(' ').length >= 3 ? part : null
}

/** The name of a spec from the words it began with; `number` for another one of the same name: `Basket (2)`. */
export function specNameOf(text: string, number?: number): string {
  const max = number ? TITLE_MAX - NUMBER_ROOM : TITLE_MAX
  const name = wholePart(text, max) ?? titleOf(text, max)
  return number ? `${name} (${number})` : name
}

export interface StartSpec {
  text: string
  /** Another spec of a name that is there (`Twin`). */
  number?: number
  /** A project that is there, or the name of a new one. */
  project: { id: string; key: string } | { name: string }
  /** The Git repository the agent reads before it writes; null: none, or the project has its own already. */
  repositoryId?: string | null
  /** Documents that are not in the project yet. */
  files?: readonly File[]
  /** Places of a document system that were connected to the project just now: their files are copied first. */
  sourceIds?: readonly string[]
  /** Other systems that the agent of the project may ask from now on (docs/specs/other-systems.md), by the ids of their connections. */
  systemIds?: readonly string[]
}

/** What a start does at the moment; `documents` with how many of them are read. */
export type StartStep = { at: 'project' | 'code' | 'systems' | 'places' | 'spec' } | { at: 'documents'; read: number; total: number }

/** The project with what the person has already, before the first page of it. */
export interface PreparedProject {
  project: { id: string; key: string }
  documents: ReadDocuments
}

export interface StartedSpec {
  projectKey: string
  spec: Pick<Spec, 'id' | 'slug'>
  /** The agent writes the first draft. */
  drafting: boolean
  /** The documents the agent does not have for this draft, by name. */
  missing: Pick<ReadDocuments, 'late' | 'unreadable'>
}

export class SpecStarter {
  private readonly once: Once = makeOnce()
  /** The project this page made, by its name: a spec that fails after it goes into the same one at the next press. */
  private made: { name: string; project: SpecProjectDetail } | null = null
  /** The documents that were read, so that pressing again does not send them again. */
  private read: { projectId: string; files: readonly File[]; documents: ReadDocuments } | null = null

  constructor(private readonly client: SpecsClient, private readonly orgId: string, private readonly deps: Omit<DocumentDeps, 'client'> = {}) {}

  /** The project `name`, if this page made it: whoever goes on later goes on with it. */
  madeAs(name: string): SpecProjectDetail | null {
    return this.made?.name === name ? this.made.project : null
  }

  /** The new project `name`, made now: a place in a document system is connected to a project that is there. */
  async project(name: string): Promise<SpecProjectDetail> {
    if (this.made?.name === name) return this.made.project
    const keys = projectKeys(name)
    for (const [index, key] of keys.entries()) {
      const body = { name, key, description: null, visibility: 'private' as const }
      try {
        const project = await this.once(body, idempotencyKey => this.client.call('specs.projects.create', { params: { orgId: this.orgId }, body }, { idempotencyKey }))
        this.made = { name, project }
        return project
      } catch (error) {
        if (codeOf(error) !== 'key_taken' || index === keys.length - 1) throw error
      }
    }
    throw new Error('unreachable')
  }

  private async connect(projectId: string, gitRepositoryId: string): Promise<void> {
    const body = { gitRepositoryId }
    await this.once({ ...body, projectId }, idempotencyKey => this.client.call('specs.repositories.connect', { params: { orgId: this.orgId, projectId }, body }, { idempotencyKey })).catch((error: unknown) => {
      // It is there already
      if (detailString(error, 'reason') !== 'repository_connected') throw error
    })
  }

  private async documents(projectId: string, files: readonly File[], onStep: (step: StartStep) => void): Promise<ReadDocuments> {
    const before = this.read
    if (before && before.projectId === projectId && before.files.length === files.length && before.files.every((file, index) => file === files[index])) return before.documents
    onStep({ at: 'documents', read: 0, total: files.length })
    const documents = await readDocuments({ ...this.deps, client: this.client }, { orgId: this.orgId, projectId }, files, read => onStep({ at: 'documents', read, total: files.length }))
    this.read = { projectId, files, documents }
    return documents
  }

  /** The project, its code, and what is read before a word is written. On the new screens the page **New change** goes on from here. */
  async prepare({ project: chosen, repositoryId, files = [], sourceIds = [], systemIds = [] }: Omit<StartSpec, 'text' | 'number'>, onStep: (step: StartStep) => void = () => {}): Promise<PreparedProject> {
    onStep({ at: 'project' })
    const project = 'id' in chosen ? chosen : await this.project(chosen.name)
    if (repositoryId) {
      onStep({ at: 'code' })
      await this.connect(project.id, repositoryId)
    }
    if (systemIds.length > 0) {
      onStep({ at: 'systems' })
      for (const connectionId of systemIds) await this.client.call('specs.systems.set', { params: { orgId: this.orgId, projectId: project.id, connectionId }, body: { on: true } })
    }
    const documents = files.length > 0 ? await this.documents(project.id, files, onStep) : { ready: [], late: [], unreadable: [], files: [], refused: [] }
    if (sourceIds.length > 0) {
      onStep({ at: 'places' })
      await placesRead({ ...this.deps, client: this.client }, { orgId: this.orgId, projectId: project.id }, sourceIds)
    }
    return { project, documents }
  }

  async start({ text, number, ...there }: StartSpec, onStep: (step: StartStep) => void = () => {}): Promise<StartedSpec> {
    const { project, documents } = await this.prepare(there, onStep)
    onStep({ at: 'spec' })
    const body = { name: specNameOf(text, number), type: 'feature' as const, flow: 'requirements-first' as const, designLevel: 'high-level' as const, description: text.trim() }
    const spec = await this.once({ ...body, project: project.id }, idempotencyKey => this.client.call('specs.specs.create', { params: { orgId: this.orgId, projectId: project.id }, body }, { idempotencyKey }))
    const sources = documents.ready.slice(0, AGENT_JOB_LIMITS.sourcesMax).map(file => ({ kind: 'knowledgeFile' as const, id: file.id }))
    const draft = { kind: 'draft' as const, target: 'requirements' as const, specId: spec.id, ...(sources.length > 0 ? { sources } : {}) }
    const drafting = await this.once(draft, idempotencyKey => this.client.call('specs.agentJobs.create', { params: { orgId: this.orgId, projectId: project.id }, body: draft }, { idempotencyKey })).then(() => true, () => false)
    return { projectKey: project.key, spec, drafting, missing: { late: documents.late, unreadable: documents.unreadable } }
  }
}
