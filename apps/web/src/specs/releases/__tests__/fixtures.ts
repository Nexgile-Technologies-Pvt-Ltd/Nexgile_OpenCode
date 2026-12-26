/** SCP-4 test data: a release, what it holds and a comparison, as the platform client returns them. */
import type { Release, ReleaseCheck, ReleaseCompare, ReleaseContents, ReleaseDocument, ReleaseDocumentChange, ReleaseRequirementChange, ReleaseSpec } from '@nexgile/platform-client'

/** A UUID that ends in `n`. */
export const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
export const RELEASE_ID = uid(900)

export function release(over: Partial<Release> = {}): Release {
  return {
    id: RELEASE_ID,
    projectId: uid(1),
    name: 'June 2027',
    kind: 'baseline',
    state: 'frozen',
    date: null,
    note: '',
    scope: { type: 'project' },
    repositories: [],
    version: 2,
    counts: { documents: 6, specs: 1, features: 2, approvals: 1, workItems: 2, testCases: 0, openPoints: 1, pendingSuggestions: 0, unapprovedPhases: 1 },
    createdAt: '2027-06-01T08:00:00.000Z',
    createdBy: uid(2),
    createdByName: 'Olivia Owner',
    updatedAt: '2027-06-01T08:00:00.000Z',
    frozenAt: '2027-06-01T09:00:00.000Z',
    frozenBy: uid(2),
    frozenByName: 'Olivia Owner',
    ...over,
  }
}

export function held(n: number, over: Partial<ReleaseDocument> = {}): ReleaseDocument {
  return { documentId: uid(n), kind: 'steering', name: `doc-${n}`, title: `Document ${n}`, path: `.nexgile/steering/doc-${n}.md`, spec: null, parentId: null, position: null, approved: false, revision: 1, versionId: uid(1000 + n), sizeBytes: 100, ...over }
}

const checkout = { id: uid(50), slug: 'checkout', title: 'Checkout', type: 'feature' as const }

/** A small frozen project: a feature with one under it, a steering document, a skill and a spec with two documents. */
export const documents: ReleaseDocument[] = [
  held(10, { kind: 'requirements', name: null, title: 'Requirements', path: '.nexgile/specs/checkout/requirements.md', spec: checkout, approved: true }),
  held(11, { kind: 'design', name: null, title: 'Design', path: '.nexgile/specs/checkout/design.md', spec: checkout }),
  held(16, { kind: 'contract', name: 'orders.yaml', title: 'orders.yaml', path: '.nexgile/specs/checkout/api/orders.yaml', spec: checkout }),
  held(12, { kind: 'steering', name: 'tech', title: 'Tech stack', path: '.nexgile/steering/tech.md' }),
  held(13, { kind: 'skill', name: 'plan', title: 'Plan', path: '.nexgile/skills/plan/SKILL.md' }),
  held(14, { kind: 'feature', name: 'payments', title: 'Payments', path: '.nexgile/features/payments.md' }),
  held(15, { kind: 'feature', name: 'cards', title: 'Cards', path: '.nexgile/features/cards.md', parentId: uid(14) }),
]

export const specs: ReleaseSpec[] = [{ ...checkout, phases: [{ phase: 'requirements', approved: true }, { phase: 'design', approved: false }] }]

export function contents(over: Partial<ReleaseContents> = {}): ReleaseContents {
  return { release: release(), allowed: [], documents, specs, approvals: [], featureLinks: [], controlLists: [], ...over }
}

export function check(over: Partial<ReleaseCheck> = {}): ReleaseCheck {
  return { documents: 12, specs: 2, pendingSuggestions: 0, openPoints: 0, unapprovedPhases: 0, blockedBy: [], secrets: { documents: 0, first: [] }, ...over }
}

export function documentChange(over: Partial<ReleaseDocumentChange> = {}): ReleaseDocumentChange {
  return { documentId: uid(10), change: 'changed', kind: 'requirements', title: 'Requirements', spec: { id: checkout.id, title: checkout.title }, text: true, renamed: false, fromTitle: null, fromSpecTitle: null, moved: false, ...over }
}

export function requirementChange(over: Partial<ReleaseRequirementChange> = {}): ReleaseRequirementChange {
  return { documentId: uid(10), spec: { id: checkout.id, title: checkout.title }, change: 'changed', id: '1', fromId: '1', title: 'Pay by card', fromTitle: 'Pay by card', textChanged: false, criteria: [], ...over }
}

export function compare(over: Partial<ReleaseCompare> = {}): ReleaseCompare {
  return {
    projectId: uid(1),
    from: { releaseId: RELEASE_ID, name: 'June 2027', at: '2027-06-01T09:00:00.000Z' },
    to: { releaseId: null, name: null, at: '2027-07-01T09:00:00.000Z' },
    otherScope: false,
    complete: true,
    counts: { documents: { added: 0, removed: 0, changed: 1, unchanged: 3 }, requirements: { added: 0, removed: 0, changed: 1, renumbered: 0 }, approvals: { gained: 0, lost: 0 } },
    documents: [documentChange()],
    requirements: [requirementChange()],
    approvals: [],
    ...over,
  }
}
