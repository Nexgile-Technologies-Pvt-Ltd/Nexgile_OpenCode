/**
 * DFT-2, the same on every connected host (GitLab, Azure DevOps, Bitbucket): the check of a pull request finds what the code and
 * both documents say differently, the host's comment names it with a link, a decision changes that line, and the merge makes it
 * count. The suite of each host gives its own way to open, to comment and to merge; `drift.integration.ts` has GitHub's.
 */
import { expect } from 'bun:test'
import type { OrgTx } from '@nexgile/db'
import type { OrgsWorld, Person, WorldApp } from '../../../test/helpers/two-orgs.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { GitEventBus } from '../../modules/git/event-bus.ts'
import { specsActivityJobKind } from '../../specs/activity.ts'
import { createSpec, type SpecsContext } from '../../specs/store.ts'
import { DIFFERENCES_COMMENT_SUBSCRIBER } from '../differences/comment.ts'
import { registerDifferences, startDifferencePushes } from '../differences/index.ts'
import { DIFFERENCES_PULL_REQUEST_JOB } from '../differences/pull-request.ts'
import { GITHUB_WRITE_JOB } from '../github-writes.ts'
import { CODE, DESIGN, REQUIREMENTS } from './differences-world.ts'

export const BASKET_FILE = 'jobs/clear-baskets.ts'
export const BASKET_FILES = { [BASKET_FILE]: CODE(60) }
/** What the agent answers under `differences`; the second one is made up, and is left out. */
export const BASKET_DIFFERENCES = [
  {
    question: 'How long is a basket kept?',
    documents: [
      { document: 'requirements', place: '2.2', quote: 'The shop SHALL keep a saved basket for 90 days.', value: '90 days' },
      { document: 'design', place: 'Clean-up of baskets', quote: 'It deletes baskets that nobody opened for 90 days.', value: '90 days' },
    ],
    code: [{ path: BASKET_FILE, line: 6, extract: 'const KEEP_DAYS = 60', value: '60 days' }],
    opinion: { side: 'text', reason: '60 days appears in no document.' },
  },
  { question: 'How many baskets?', documents: [{ document: 'design', place: 'Overview', quote: 'The shop has a store for baskets.', value: '' }], code: [{ path: BASKET_FILE, line: 1, extract: 'const MOST_BASKETS = 7', value: '7' }], opinion: { side: 'code', reason: 'x' } },
]

export interface OnHost {
  w: OrgsWorld
  app: WorldApp
  orgId: string
  registry: JobRegistry
  bus: GitEventBus
  sctx: SpecsContext
  people: { owner: Person; editor: Person; viewer: Person; ownerB: Person }
  projectId: string
  gitRepositoryId: string
  run(kind: string): Promise<Array<Error | null>>
  /** Opens a pull request with `BASKET_FILES` and checks it with an answer that has `BASKET_DIFFERENCES`; its number. */
  check(): Promise<number>
  /** The one comment of Nexgile on it. */
  comment(number: number): string
  /** Merges it on the host and passes on what the host's webhook says. */
  merge(number: number): Promise<void>
  /** The line of the host's status, where it has one. */
  status(number: number): string
}

export async function differenceFromCheckToMerge(h: OnHost): Promise<void> {
  const org = `/api/v1/orgs/${h.orgId}/spec-projects/${h.projectId}/differences`
  await h.w.t.db.withOrg(
    h.orgId,
    async (tx: OrgTx) => {
      const { spec } = await createSpec(tx, h.sctx, { userId: h.people.owner.userId, source: 'person' }, h.projectId, { name: 'Baskets', type: 'feature', markdown: { requirements: REQUIREMENTS(), design: DESIGN() } })
      await tx.named('test.item_of_spec')`update work_items set spec_id = ${spec.id} where project_id = ${h.projectId} and number = 1`
    },
    { userId: h.people.owner.userId },
  )
  registerDifferences(h.registry, h.app.deps)
  const stop = startDifferencePushes(h.app.deps, h.bus)
  const settle = async () => {
    for (const kind of [DIFFERENCES_PULL_REQUEST_JOB, specsActivityJobKind(DIFFERENCES_COMMENT_SUBSCRIBER), GITHUB_WRITE_JOB, GITHUB_WRITE_JOB]) expect((await h.run(kind)).filter(Boolean).map((e) => e!.message)).toEqual([])
  }
  const all = async () => {
    const res = await h.app.call(h.people.viewer, 'GET', `${org}?state=all`)
    expect(res.status).toBe(200)
    return res.body.items as Array<Record<string, any>>
  }
  const line = (number: number) => h.comment(number).split('\n').find((l) => l.startsWith('- [Difference 1]('))
  try {
    const number = await h.check()
    await settle()
    const [d, ...more] = await all()
    expect(more).toEqual([])
    expect(d).toMatchObject({ number: 1, state: 'open', beforeMerge: true, waits: false, question: 'How long is a basket kept?', pullRequest: { number } })
    expect(d!.places.map((p: Record<string, any>) => [p.kind, p.value, p.code?.lineFrom ?? null])).toEqual([['requirement', '90 days', null], ['design', '90 days', null], ['code', '60 days', 6]])
    expect(h.comment(number)).toContain('**The code and the documents say different things**')
    expect(line(number)).toContain(`/differences/1) \`How long is a basket kept?\` In \`${BASKET_FILE}\`, line 6: \`60 days\`; the requirements and the design say something else. Open:`)
    expect(h.comment(number)).not.toContain('90 days')
    expect(h.status(number)).toContain('1 difference between code and documents')
    expect((await h.app.call(h.people.ownerB, 'GET', `${org}/1`)).status).toBe(404)

    const decided = await h.app.call(h.people.editor, 'POST', `${org}/1/decide`, { answer: 'code_wrong', reason: 'Ninety days were agreed.' })
    expect(decided.status).toBe(200)
    await settle()
    expect(line(number)).toContain('**Decided:** the documents are right, so the code has to change.')
    expect(h.comment(number)).not.toContain('Ninety days')

    await h.merge(number)
    await settle()
    const [after, ...others] = await all()
    expect(others).toEqual([])
    expect(after).toMatchObject({ number: 1, state: 'code_wrong', beforeMerge: false, pullRequest: { number, title: expect.stringContaining('-1 Smaller basket table'), mergedAt: expect.any(String) } })
    expect(after!.places.find((p: Record<string, any>) => p.kind === 'code').by.name.length).toBeGreaterThan(0)
  } finally {
    stop()
    await h.w.t.admin`update work_items set spec_id = null where project_id = ${h.projectId} and number = 1`
  }
}
