/** SPC-10 test data: work items as step 6's routes answer them. */
import type { WorkItemDetail, WorkItemEvent } from '@nexgile/platform-client'
import { PROJECT_ID } from '../../__tests__/fixtures'
import type { ItemContextState } from '../ItemContext'

const noop = () => {}
/** The Context section of an item that rests on nothing. */
export const NO_CONTEXT: ItemContextState = {
  context: { links: [], notShared: [], total: 0 } as never,
  loadFailed: false, canWrite: true, busy: false, problem: null, picker: null, adding: false, pending: null,
  onReload: noop, onOpenAdd: noop, onCancelAdd: noop, onAddDocument: noop, onRetryHeadings: noop, onUnlink: noop,
}

export const SPEC_ID = '00000000-0000-4000-8000-000000000c01'
export const DOC_ID = '00000000-0000-4000-8000-000000000d01'
export const ME = '00000000-0000-4000-8000-0000000000e1'
export const OTHER = '00000000-0000-4000-8000-0000000000e2'
const T0 = '2026-12-01T10:00:00.000Z'

let n = 0x900
const id = () => `00000000-0000-4000-8000-${(++n).toString(16).padStart(12, '0')}`

export function workItem(overrides: Partial<WorkItemDetail> = {}): WorkItemDetail {
  return {
    id: id(),
    key: 'NEX-3',
    number: 3,
    projectId: PROJECT_ID,
    specId: SPEC_ID,
    title: 'Create the User model',
    status: 'ready',
    priority: 'medium',
    type: 'feature',
    assigneeId: null,
    assigneeName: null,
    assigneeFormer: false,
    parentId: null,
    parentKey: 'NEX-2',
    phaseId: null,
    startDate: null,
    dueDate: null,
    labels: [],
    description: { purpose: '', acceptance: [], outOfScope: '' },
    requirementIds: ['1.2'],
    blockedReason: null,
    blockedBy: null,
    taskRef: { specId: SPEC_ID, documentId: DOC_ID, taskId: '2.1' },
    orderKey: null,
    detachedAt: null,
    pendingLink: false,
    createdBy: ME,
    createdAt: T0,
    updatedAt: T0,
    version: 4,
    waitsFor: [],
    blocks: [],
    links: [],
    children: [],
    criteria: [{ id: '1.2', text: 'WHEN a user signs up THE system SHALL store the user.' }],
    ...overrides,
  }
}

export function event(overrides: Partial<WorkItemEvent> = {}): WorkItemEvent {
  return { id: id(), field: 'status', old: 'ready', new: 'done', source: 'person', actorUserId: ME, actorName: 'Dana Owner', sourceRef: null, at: T0, ...overrides }
}
