/**
 * From one sentence to a spec that is being written (docs/cloud/home.md, "Specs begin with one question"): the project
 * when there is none yet, the spec, and the agent's first draft of its requirements.
 *
 * Each step has its own `Idempotency-Key` for the same words, and a project that was made is kept, so pressing again after
 * a failure makes nothing twice. An agent that cannot draft now (no AI model is connected, the limit is used up) is no
 * reason to stop: the spec is there, and its page says what is missing.
 */
import type { Spec, SpecProjectDetail, SpecProjectListItem } from '@nexgile/platform-client'
import { titleOf } from '../../home/title-of'
import { codeOf } from '../../shell/errors'
import { makeOnce, type Once } from '../../studio/once'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { suggestProjectKey, KEY_MAX } from '../key-suggest'
import { WORK_ITEM_EDITORS } from '../permissions'

/** Another key when the first one is another project's, which the person may not even see. */
const KEY_TRIES = 6
const KEY_WITHOUT_LETTERS = 'PRJ'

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

export interface StartSpec {
  text: string
  /** A project that is there, or the name of a new one. */
  project: { id: string; key: string } | { name: string }
}

export interface StartedSpec {
  projectKey: string
  spec: Pick<Spec, 'id' | 'slug'>
  /** The agent writes the first draft. */
  drafting: boolean
}

export class SpecStarter {
  private readonly once: Once = makeOnce()
  /** The project this page made, by its name: a spec that fails after it goes into the same one at the next press. */
  private made: { name: string; project: SpecProjectDetail } | null = null

  constructor(private readonly client: SpecsClient, private readonly orgId: string) {}

  private async project(name: string): Promise<SpecProjectDetail> {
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

  async start({ text, project: chosen }: StartSpec): Promise<StartedSpec> {
    const project = 'id' in chosen ? chosen : await this.project(chosen.name)
    const body = { name: titleOf(text), type: 'feature' as const, flow: 'requirements-first' as const, designLevel: 'high-level' as const, description: text.trim() }
    const spec = await this.once({ ...body, project: project.id }, idempotencyKey => this.client.call('specs.specs.create', { params: { orgId: this.orgId, projectId: project.id }, body }, { idempotencyKey }))
    const draft = { kind: 'draft' as const, target: 'requirements' as const, specId: spec.id }
    const drafting = await this.once(draft, idempotencyKey => this.client.call('specs.agentJobs.create', { params: { orgId: this.orgId, projectId: project.id }, body: draft }, { idempotencyKey })).then(() => true, () => false)
    return { projectKey: project.key, spec, drafting }
  }
}
