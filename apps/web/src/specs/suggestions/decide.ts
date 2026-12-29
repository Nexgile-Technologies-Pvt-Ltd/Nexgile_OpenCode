/**
 * Who may accept and reject here (SPC-04, SPC-07). An Editor decides suggestions; on an approved document only
 * somebody who may reopen its phase does, since accepting changes the approved text (the server checks both,
 * `lockedDecisionCheck`). The panel, the review bar and the agent's panel ask this before they offer the buttons.
 */
import type { SpecApprovals } from '@nexgile/platform-client'
import { SPEC_DOC_FILE_NAMES, type SpecDocKind } from '@nexgile/spec-model/types'
import { useSpecApprovals, type ApprovalsState } from '../approvals/store'
import type { SpecDocumentContext } from '../editor/registries'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { documentFileName, type DocumentName } from '../phase'

/** `needs_reopen`: the person decides suggestions, but the document is approved and they may not reopen it. */
export type DecideRight = 'yes' | 'no' | 'needs_reopen'

type Place = Pick<SpecDocumentContext, 'allowed' | 'locked' | 'specId' | 'kind' | 'documentId' | 'part'>

/** The document whose approval an accepted suggestion takes back; null while nothing is approved. */
export function lockedFileOf(ctx: Pick<Place, 'locked' | 'specId' | 'kind'>, documentName: DocumentName = documentFileName): string | null {
  return ctx.locked && ctx.specId && Object.hasOwn(SPEC_DOC_FILE_NAMES, ctx.kind) ? documentName(ctx.kind as SpecDocKind) : null
}

/** While the approvals are not known (not read yet, or not readable) the buttons stay, and the server decides. */
export function decideRight(ctx: Place, approvals: SpecApprovals | null): DecideRight {
  if (!ctx.allowed.includes('suggestion.decide')) return 'no'
  if (lockedFileOf(ctx) === null) return 'yes'
  // approving, and so reopening, is for people with a role on the whole project; who has a part does not read the approvals
  if (ctx.part) return 'needs_reopen'
  const phase = approvals?.phases.find((p) => p.documentId === ctx.documentId)
  return phase?.state === 'approved' && !phase.mayReopen ? 'needs_reopen' : 'yes'
}

const valueOf = (state: ApprovalsState | null): SpecApprovals | null => (state?.status === 'ready' ? state.value : null)

/** {@link decideRight} of the page's document; the spec's approvals are read only where they matter. */
export function useDecideRight(client: SpecsClient, ctx: SpecDocumentContext): DecideRight {
  const matters = lockedFileOf(ctx) !== null && !ctx.shared && !ctx.part && ctx.allowed.includes('suggestion.decide')
  const { state } = useSpecApprovals(client, ctx.orgId, matters ? ctx.specId : null)
  return decideRight(ctx, valueOf(state))
}
