/**
 * The decision record of a run (CNS-5): for a workflow that says that it decides about a person, what was decided, why, with which data,
 * and how the person asks for a review. Once as data, and once as a page to print and hand out.
 *
 * Whoever sees the values of the case reads it, and whoever has the role that the workflow names for the review: they cannot
 * look at a decision again without it.
 */
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { getRunFacts, listAreaPeople, listRuns, namesOfIds, type RunFacts, type RunSummary } from '@nexgile/agent-runtime/store'
import { DECISION_PAGE_POLICY, decisionPage, DecisionReader, type DecisionRecord } from '@nexgile/agent-runtime/telemetry'
import { z } from 'zod'
import type { Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Id } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { namesOutside } from '../inbox/outside-view.ts'
import { errorWords } from '../log.ts'
import type { Runtime } from '../runtime.ts'
import { maySeeValues, readerOf, rolesOf } from '../runs/may-see.ts'
import { othersDataOf } from '../runs/others-data.ts'

/** Whether there is a decision record that the caller may read. */
export async function hasDecisionRecord(runtime: Runtime, pack: AgentPackage | null, run: RunSummary, facts: RunFacts, caller: Caller, area: string): Promise<boolean> {
  const about = pack ? workflowOf(pack, run)?.decides_about : undefined
  return about !== undefined && run.endedAt !== null && !facts.valuesDeleted && !facts.recordDeleted && mayRead(caller, area, about.review.by) && !(await restsOnOthersData(runtime, area, caller, run.id, about.review.by))
}

const workflowOf = (pack: AgentPackage, run: RunSummary) => (Object.hasOwn(pack.workflows, run.workflow) ? pack.workflows[run.workflow] : undefined)
const withoutRole = (role: string): string => role.replace(/^role:/, '')
const isReviewer = (caller: Caller, area: string, reviewer: string): boolean => rolesOf(caller, area).has(withoutRole(reviewer))
const mayRead = (caller: Caller, area: string, reviewer: string): boolean => maySeeValues(caller, area) || isReviewer(caller, area, reviewer)
/** The record names the data. An operator does not see what was read with the own access of a person; who reviews the decision has to. */
const restsOnOthersData = async (runtime: Runtime, area: string, caller: Caller, runId: string, reviewer: string): Promise<boolean> =>
  !isReviewer(caller, area, reviewer) && (await othersDataOf(runtime, area, runId, readerOf(caller, area))).isThere

async function decisionOf(runtime: Runtime, area: string, caller: Caller, runId: string): Promise<DecisionRecord> {
  const { store, record, releases, log } = runtime
  const found = await store.inArea(area, async (tx) => {
    const [run] = await listRuns(tx, { ids: [runId], limit: 1 })
    const facts = run && (await getRunFacts(tx, run.id))
    return facts ? { run, facts } : null
  }, 'runs.decision')
  // Who may read nothing here hears the same of every run, whether it is there and whatever its workflow does
  const seesAll = maySeeValues(caller, area)
  const no = (error: HttpError): HttpError => (seesAll ? error : new HttpError('forbidden', 'Only an operator, an auditor, or who has the role for the review of this decision may read it.'))
  if (!found) throw no(new HttpError('not_found', 'There is no such run in this area.'))
  const { run, facts } = found
  const pack = await releases.load(area, facts.release.digest).catch((err: unknown) => {
    log.warn('decision_without_package', { area, ...errorWords(err) })
    throw no(new HttpError('unavailable', 'The release of this run cannot be read at the moment. Try again in a minute.', { reason: 'not_now' }))
  })
  if (!pack) throw no(new HttpError('not_found', 'The release of this run cannot be opened any more, and without it nobody can say what its rules were called.'))
  const workflow = workflowOf(pack, run)
  if (!workflow?.decides_about) throw no(new HttpError('not_found', 'The workflow of this run does not say that it decides about a person, so there is no decision record.'))
  if (!mayRead(caller, area, workflow.decides_about.review.by)) throw no(new HttpError('forbidden', ''))
  if (facts.valuesDeleted || facts.recordDeleted) throw new HttpError('not_found', 'The personal data of this case was deleted, and with it the reasons and the data of the decision.')
  if (run.endedAt === null) throw new HttpError('conflict', 'This run is not over. The decision record comes with its end.', { reason: 'not_over' })
  if (await restsOnOthersData(runtime, area, caller, run.id, workflow.decides_about.review.by)) throw new HttpError('forbidden', 'This decision rests on data that was read with the own access of a person. Only an auditor, or who has the role for the review of this decision, may read it.')

  const reader = new DecisionReader(pack, workflow)
  for await (const event of record.each({ areaId: area, runId: run.id })) {
    // half of what happened is no reason to give to a person
    if (event.event.type === 'newer') throw new HttpError('unavailable', 'A newer version of the Runtime wrote a part of this record, and this one does not know what it says. Ask for the decision record when the newer version runs again.', { reason: 'newer' })
    reader.add(event)
  }
  const { package: name, caseKey, isTest, createdAt, endedAt } = run
  return reader.result({ areaId: area, runId: run.id, caseKey, isTest, package: { name, version: facts.release.version, digest: facts.release.digest }, startedAt: createdAt, endedAt })
}

const RunPath = z.object({ area: z.string(), run: Id })
const FORMAT = 'docs/agents/telemetry.md, "The decision record"'

export const decisionRoutes = [
  route({
    id: 'runs.decision',
    method: 'GET',
    path: '/api/v1/areas/:area/runs/:run/decision',
    who: { kind: 'any_role' },
    summary: 'The decision record of a run that is over, when its workflow decides about a person: what was decided, why, with which data, and how to ask for a review. For an operator, an auditor, and who has the role for the review. An operator reads none that rests on data that was read with the own access of a person.',
    params: RunPath,
    errors: ['conflict'],
    answer: { own: `\`{ "format": "nexgile.decision-record/v1", "decision", "reasons", "data", "ai", "review", … }\`: ${FORMAT}`, type: 'application/json' },
    handle: async ({ runtime, area, caller, params }) => Response.json(await decisionOf(runtime, area, caller, params.run)),
  }),
  route({
    id: 'runs.decision_page',
    method: 'GET',
    path: '/api/v1/areas/:area/runs/:run/decision/page',
    who: { kind: 'any_role' },
    summary: 'The same as a page to print. The first part is for the person about whom was decided, the second sheet for the people who work here.',
    params: RunPath,
    query: z.object({ language: z.enum(['en', 'de']).default('en') }),
    errors: ['conflict'],
    answer: { own: 'The page, as HTML that needs nothing from outside', type: 'text/html' },
    handle: async ({ runtime, area, caller, params, query }) => {
      const record = await decisionOf(runtime, area, caller, params.run)
      const { names, reviewers } = await runtime.store.inArea(area, async (tx) => ({
        names: (await namesOfIds(tx, { people: record.people, keys: [] })).people,
        reviewers: (await listAreaPeople(tx, { role: withoutRole(record.review.role) })).map(({ name }) => name),
      }), 'runs.decision')
      const all = { ...names, ...(await namesOutside(runtime, area, record.people)) }
      return new Response(decisionPage(record, { language: query.language, names: all, reviewers }), {
        headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': DECISION_PAGE_POLICY },
      })
    },
  }),
]
