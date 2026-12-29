/**
 * **Draft from a requirement** on the empty page of the designs, and **Make work items** on that of the work items (QAL-1). Whoever presses
 * them wants the thing itself, so the agent begins at once. Where only one page can be meant, it opens first and the draft comes there, as
 * with its own **Draft with agent**. Else the agent asks in the drawer which page to take.
 */
import type { AgentChatMessageContext, PlatformClient, Spec, SpecApprovals } from '@nexgile/platform-client'
import { navigateShell } from '../../shell/router'
import { askAtOnce, type AskOutcome } from '../agent/ask-at-once'
import { agentDrawerSnapshot } from '../agent/chat/drawer-state'
import { specPath } from '../paths'

export type DraftKind = 'design' | 'tasks'

export interface DraftNextInput {
  /** What is to be drafted of a page; null where the question is about none, such as the design of the code. */
  kind: DraftKind | null
  client: Pick<PlatformClient, 'call'>
  org: { orgId: string; slug: string }
  project: { id: string; key: string }
  /** The project's specs, read when they are needed. Without an answer the agent asks. */
  specs(): Promise<ReadonlyArray<Pick<Spec, 'id' | 'slug' | 'title' | 'documents'>>>
  /** The words for one page, and those with which the agent asks which one. */
  requestFor(title: string): string
  request: string
  source: string | null
  from: Element | null
}

/** Whether nobody wrote the document yet and it is its turn; false when that cannot be read. */
export function isInTurn({ phases, nextToWrite }: Pick<SpecApprovals, 'phases' | 'nextToWrite'>, kind: DraftKind): boolean {
  const phase = phases.find((one) => one.phase === kind)
  return nextToWrite === kind || (phase?.state === 'current' && phase.starter === true && phase.pendingSuggestions === 0)
}

/** What is asked about in the drawer now. */
const shownContext = (): AgentChatMessageContext | null => agentDrawerSnapshot().target?.context ?? null

export async function draftNext(input: DraftNextInput, { ask = askAtOnce, open = navigateShell }: { ask?: typeof askAtOnce; open?: (path: string) => void } = {}): Promise<AskOutcome | 'opened'> {
  const { kind, client, org, project, source, from } = input
  const at = { orgId: org.orgId, projectId: project.id }
  const askWhich = () => ask({ ...at, request: input.request, source, context: shownContext(), from })
  if (!kind) return askWhich()
  const meant = (await input.specs().catch(() => [])).filter((spec) => spec.documents.some((document) => document.kind === kind))
  const only = meant.length === 1 ? meant[0]! : null
  const approvals = only && (await client.call('specs.approvals.get', { params: { orgId: org.orgId, specId: only.id } }).catch(() => null))
  const isNext = approvals !== null && isInTurn(approvals, kind)
  // work items are made of a design; one that is not agreed, or is none yet, is a question for the agent
  if (!only || (kind === 'tasks' && !isNext)) return askWhich()
  open(specPath(org.slug, project.key, only.slug, kind))
  if (!isNext) return 'opened'
  const documentId = only.documents.find((document) => document.kind === kind)!.id
  return ask({ ...at, request: input.requestFor(only.title), source: null, context: { kind: 'document', documentId }, from: null })
}
