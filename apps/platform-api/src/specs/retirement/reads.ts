/** IMP-11: a feature's plan to be retired as this person sees it, with what the feature still has. Everything but the test cases is for whoever reads the feature. */
import type { OrgTx } from '@nexgile/db'
import { RETIREMENT_LIMITS, RETIREMENT_PARTS, type FeatureRetirement, type RetirementPerson, type RetirementWorkAnswer } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { DeputiesAt } from '../deputies/store.ts'
import { mayReadTests, mayWithTests, type ConnectedReader } from '../feature-connected.ts'
import { syncFeatureRules } from '../feature-rules.ts'
import { peopleOf } from '../parity/reads.ts'
import { requireProjectDoc } from '../project-docs.ts'
import { answersFor, approversOf, dayOf, mayApproveOwn, mayEditProject } from './service.ts'
import * as store from './store.ts'

const NOBODY: RetirementPerson = { userId: null, name: null }

export async function retirementJson(tx: OrgTx, reader: ConnectedReader, documentId: string, env: { enabled: boolean; now: number; deputies: DeputiesAt }): Promise<{ projectId: string; answer: FeatureRetirement }> {
  const { userId } = reader
  const doc = await requireProjectDoc(tx, documentId)
  if (doc.kind !== 'feature') throw new ApiError('conflict', 'Only a feature can be retired.', { details: { reason: 'not_feature' } })
  // the code and the test cases are those of the rules, so the rules are read up to the text first
  await syncFeatureRules(tx, doc.id, new Date(env.now))
  const plan = await store.currentPlan(tx, doc.id)
  const earlier = await store.earlierPlans(tx, doc.id, RETIREMENT_LIMITS.earlierShown)
  const edits = await mayEditProject(tx, userId, doc.projectId)
  const mayPlan = env.enabled && edits
  const people = mayPlan ? await approversOf(tx, doc.projectId) : []
  const own = mayPlan && (await mayApproveOwn(tx, people, userId))
  const answers = env.enabled && plan?.state === 'waiting' ? await answersFor(tx, plan, userId, env.deputies) : null

  const open = await store.openSpecs(tx, doc.id, plan?.specId ?? null, RETIREMENT_LIMITS.specsShown)
  const items = await store.openItems(tx, open.specs.map((s) => s.id), RETIREMENT_LIMITS.itemsShown)
  const decided = plan ? await store.workAnswers(tx, plan.id) : []
  const code = await store.codeOf(tx, doc.id)
  const cases = (await mayReadTests(tx, reader, doc.projectId)) ? await store.casesOf(tx, doc.id, RETIREMENT_LIMITS.casesShown) : null
  const made = await store.itemViews(tx, Object.values(plan?.parts ?? {}))
  const spec = plan?.specId ? await store.specRef(tx, plan.specId) : null

  const names = await peopleOf(tx, [plan?.approverId, ...decided.map((d) => d.decidedBy), ...[...(plan ? [plan] : []), ...earlier].flatMap((p) => [p.askedBy, p.decidedBy, p.backBy])])
  const person = (id: string | null): RetirementPerson => {
    const found = names(id)
    return found ? { userId: found.id, name: found.name } : NOBODY
  }
  const answerOf = (of: { specId?: string; workItemId?: string }): RetirementWorkAnswer | null => {
    const found = decided.find((d) => (of.specId ? d.specId === of.specId : d.workItemId === of.workItemId))
    return found ? { decision: found.decision, note: found.note, by: person(found.decidedBy), at: found.decidedAt.toISOString() } : null
  }
  const said = async (p: store.RetirementRow) => ({
    id: p.id,
    reason: p.reason,
    retireOn: p.retireOn,
    replacedBy: p.replacedBy ? await store.featureRef(tx, p.replacedBy) : null,
    askedBy: person(p.askedBy),
    askedAt: p.askedAt.toISOString(),
    decidedBy: p.decidedAt ? person(p.decidedBy) : null,
    decidedAt: p.decidedAt?.toISOString() ?? null,
    decisionNote: p.decisionNote,
    retiredAt: p.retiredAt?.toISOString() ?? null,
  })

  const answer: FeatureRetirement = {
    enabled: env.enabled,
    feature: { id: doc.id, name: doc.name ?? '', title: doc.title },
    mayPlan,
    mayDecide: answers?.may ?? false,
    standsInFor: answers?.standsInFor?.name ?? null,
    // also while the switch is off, so that no feature stays retired by mistake
    mayBringBack: edits && plan?.state === 'retired',
    today: dayOf(env.now),
    approvers: people.filter((p) => own || p.userId !== userId).map(({ userId, name }) => ({ userId, name })),
    plan: plan && {
      ...(await said(plan)),
      version: plan.version,
      state: plan.state as 'waiting' | 'approved' | 'retired',
      touched: plan.touched,
      told: plan.told,
      approver: person(plan.approverId),
      spec,
      parts: RETIREMENT_PARTS.map((part) => ({ part, item: made.get(plan.parts[part] ?? '') ?? null })),
    },
    specs: open.specs.map((s) => ({
      ...s,
      answer: answerOf({ specId: s.id }),
      items: items.filter((i) => i.specId === s.id).map(({ specId: _s, ...i }) => ({ ...i, answer: answerOf({ workItemId: i.id }) })),
    })),
    code: code.slice(0, RETIREMENT_LIMITS.codeShown),
    testCases: cases?.cases ?? null,
    mayDeprecate: (cases?.total ?? 0) > 0 && (await mayWithTests(tx, reader, doc.projectId, 'tests.write')),
    counts: { specs: open.total, code: code.length, testCases: cases?.total ?? null },
    earlier: [],
  }
  for (const p of earlier) answer.earlier.push({ ...(await said(p)), state: p.state as 'refused' | 'withdrawn' | 'brought_back', backBy: p.backAt ? person(p.backBy) : null, backAt: p.backAt?.toISOString() ?? null, backReason: p.backReason })
  return { projectId: doc.projectId, answer }
}
