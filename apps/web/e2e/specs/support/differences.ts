/**
 * DFT: a project whose code and documents say different things, as a check leaves it. The shop is made up: the requirement and the design
 * keep a saved basket for 90 days, and `jobs/clear-baskets.ts` in the fake GitHub's `specs-demo` deletes it after 60.
 *
 * - `basketShop`: the project with both documents and the repository.
 * - `found`: what an agent would have found, written down by platform-api's own code (`scripts/spec-difference.ts`): the suite has no model
 *   for it. The marks on the documents and the messages follow from the stack's jobs, as after a real check.
 * - `remindAt`: what the hourly job would do for the project at that time, when nobody answered until then (DFT-5).
 * - `push`: a commit on the default branch, with its webhook.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import type { DecideDifferenceBody, Difference, Spec, SpecCommentThread, SpecProjectDetail, SpecsRole } from '@nexgile/platform-client'
import { platformScript } from '../../support/admin.ts'
import type { FakeGithubHelpers } from '../../support/fixtures.ts'
import { addProjectMember, clientOf, createProject, createSpec, expect, type SpecsTeam } from './specs-fixtures.ts'
import { seedDocuments } from './spec-editor.ts'

export const BASKET_JOB = 'jobs/clear-baskets.ts'
export const REQUIREMENT = 'THE SYSTEM SHALL keep a saved basket for 90 days'
export const DESIGN = 'It deletes the baskets that nobody opened for 90 days.'
export const QUESTION = 'How long is a basket kept?'

export const basketRequirements = (days = 90): string => `# Saved basket

## Requirements

### Requirement 1: The basket stays

#### Acceptance Criteria

1. THE SYSTEM SHALL show the same basket on every device
2. THE SYSTEM SHALL keep a saved basket for ${days} days
`
export const basketDesign = (days = 90): string => `# Saved basket

## Overview

The baskets are in one table.

## Clearing job

The job runs every night. It deletes the baskets that nobody opened for ${days} days.
`
export const basketJob = (days: number): string => `import { db } from '../db'

const DAY = 24 * 60 * 60 * 1000
/** Baskets that nobody opened for this long are deleted. */
const KEEP_DAYS = ${days}

export async function clearBaskets(now: Date) {
  await db.baskets.deleteOlderThan(new Date(now.getTime() - KEEP_DAYS * DAY))
}
`

export interface BasketShop {
  team: SpecsTeam
  project: SpecProjectDetail
  spec: Spec
  requirements: string
  design: string
  repository: { id: string; fullName: string }
  /** The newest commit of the default branch. */
  commit: string
  /** A commit with these files on the default branch; GitHub's webhook tells the platform. */
  push(files: Record<string, string>, message?: string): Promise<string>
}

/** `roles`: the people of the project beside the owner, by email. `days`: what the code says at first. `repository`: one that the organisation has already. */
export async function basketShop(team: SpecsTeam, fakeGithub: FakeGithubHelpers, roles: Record<string, SpecsRole> = {}, { name = 'Basket shop', key = 'SHOP', days = 60, repository: installed }: { name?: string; key?: string; days?: number; repository?: BasketShop['repository'] } = {}): Promise<BasketShop> {
  const repository = installed ?? (await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })).repositories.find((r) => r.fullName.endsWith('/specs-demo'))!
  const project = await createProject(team, { name, key, visibility: 'private' })
  for (const [email, role] of Object.entries(roles)) await addProjectMember(team, project.id, email, role)
  await clientOf(team).call('specs.repositories.connect', { params: { orgId: team.orgId, projectId: project.id }, body: { gitRepositoryId: repository.id } })
  const spec = await createSpec(team, project.id, { name: 'Saved basket', type: 'feature' })
  const of = (kind: string) => spec.documents.find((d) => d.kind === kind)!.id
  await seedDocuments(team, [
    { document: of('requirements'), markdown: basketRequirements() },
    { document: of('design'), markdown: basketDesign() },
  ])
  const shop: BasketShop = {
    team,
    project,
    spec,
    requirements: of('requirements'),
    design: of('design'),
    repository,
    commit: '',
    async push(files, message = 'A change') {
      shop.commit = await fakeGithub.pushCommit(repository.fullName, files, message)
      expect((await fakeGithub.sendWebhook('push', undefined, { repo: repository.fullName })).status).toBeLessThan(300)
      return shop.commit
    },
  }
  await shop.push({ [BASKET_JOB]: basketJob(days) }, 'Smaller basket table')
  return shop
}

export interface NewDifference {
  question: string
  /** `says` null: the document says nothing about it. */
  passages: Array<{ documentId: string; anchor: string; says?: string | null; value?: string }>
  /** `line`: the extract, one line or more of `text`. */
  code: Array<{ path: string; text: string; line: string; value?: string }>
  opinion?: { side: 'code' | 'text' | 'unsure'; reason?: string }
}
/** The difference of the shop as it is after `basketShop`: the documents 90 days, the code 60. */
export const basketDifference = (shop: BasketShop, more: Partial<NewDifference> = {}): NewDifference => ({
  question: QUESTION,
  passages: [
    { documentId: shop.requirements, anchor: '1.2', says: REQUIREMENT, value: '90 days' },
    { documentId: shop.design, anchor: 'Clearing job', says: DESIGN, value: '90 days' },
  ],
  code: [{ path: BASKET_JOB, text: basketJob(60), line: 'const KEEP_DAYS = 60', value: '60 days' }],
  opinion: { side: 'text', reason: '60 days stands in no document and in no meeting.' },
  ...more,
})

/** Where differences are written down: a project with its code. */
export type DifferencesAt = Pick<BasketShop, 'team' | 'project' | 'repository' | 'commit'>

let checks = 0
/** Writes the differences down as the automation's run would, and answers what became of each. `merged`: as the check of a merged pull request. */
export async function found(shop: DifferencesAt, differences: readonly NewDifference[], pullRequest?: { number: number; title: string; author: string }): Promise<Array<{ is: string; number: number }>> {
  const key = `e2e-${Date.now()}-${++checks}`
  const by = pullRequest
    ? { by: 'pull_request', key, commit: shop.commit, pullRequest: { repositoryId: shop.repository.id, ...pullRequest, mergedAt: new Date().toISOString() } }
    : { by: 'automation', key, commit: shop.commit, repositoryId: shop.repository.id }
  const rows = differences.map((d) => ({
    ...d,
    code: d.code.map(({ path, text, line, value }) => ({ repositoryId: shop.repository.id, commit: shop.commit, path, lineFrom: text.split('\n').indexOf(line.split('\n')[0]!) + 1, code: line, value, file: text.split('\n') })),
  }))
  const dir = mkdtempSync(join(tmpdir(), 'spec-difference-'))
  try {
    const file = join(dir, 'found.json')
    writeFileSync(file, JSON.stringify({ by, found: rows }))
    return JSON.parse((await platformScript(['scripts/spec-difference.ts', 'record', '--org', shop.team.orgId, '--project', shop.project.id, '--file', file])).trim())
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Asks others too about what nobody answered until `when`, and tells people, as the hourly job would (DFT-5). The page then shows that day. */
export const remindAt = async (shop: BasketShop, when: Date): Promise<{ asked: number; told: number }> =>
  JSON.parse((await platformScript(['scripts/spec-difference.ts', 'remind', '--org', shop.team.orgId, '--project', shop.project.id, '--at', when.toISOString()])).trim())

const at = (shop: BasketShop) => ({ orgId: shop.team.orgId, projectId: shop.project.id })
export const differenceOf = (shop: BasketShop, number = 1): Promise<Difference> => clientOf(shop.team).call('specs.differences.get', { params: { ...at(shop), number } })
export const decideDifference = (shop: BasketShop, body: DecideDifferenceBody, number = 1): Promise<Difference> => clientOf(shop.team).call('specs.differences.decide', { params: { ...at(shop), number }, body })
/** What waits for a person of the team, by their page. */
export const waitingFor = async (shop: BasketShop, page: Page): Promise<number> => (await clientOf(shop.team, page).call('specs.differences.counts', { params: at(shop) })).mine
export const reopenDifference = (shop: BasketShop, number = 1): Promise<Difference> => clientOf(shop.team).call('specs.differences.reopen', { params: { ...at(shop), number } })
/** The marks of the kind Differs on a document, open and resolved. */
export const marksOn = async (shop: BasketShop, documentId: string): Promise<SpecCommentThread[]> => (await clientOf(shop.team).call('specs.comments.listThreads', { params: { orgId: shop.team.orgId, documentId }, query: { status: 'all' } })).items.filter((t) => t.kind === 'differs')
