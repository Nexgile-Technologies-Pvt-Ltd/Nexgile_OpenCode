/**
 * Said on `window` when a person applied a proposal of an answer in this tab, so the page beside the agent drawer reads
 * what it shows again. Pages of documents, work items and tests learn it from the project's event stream; feedback and
 * themes have no events, so their pages listen here (`useAppliedFeedback`).
 */
import { useEffect, useRef } from 'react'
import type { AgentChatProposal } from '@nexgile/platform-client'

export const PROPOSAL_APPLIED = 'nexgile:proposal-applied'

export interface AppliedProposal {
  orgId: string
  kind: AgentChatProposal['kind']
}

export function announceAppliedProposal(applied: AppliedProposal): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent<AppliedProposal>(PROPOSAL_APPLIED, { detail: applied }))
}

/** Whether a `PROPOSAL_APPLIED` event changed the feedback of this organisation. */
export function changedFeedback(event: Event, orgId: string): boolean {
  const applied = (event as CustomEvent<AppliedProposal | undefined>).detail
  return applied?.kind === 'feedback' && applied.orgId === orgId
}

/** Whether a `PROPOSAL_APPLIED` event changed anything of this organisation. */
export const changedHere = (event: Event, orgId: string): boolean => (event as CustomEvent<AppliedProposal | undefined>).detail?.orgId === orgId

/** Calls `onApplied` each time something of the organisation was applied in this tab: what the person did themselves shows at once, without the project's events. */
export function useAppliedProposal(orgId: string, onApplied: () => void, isAbout: (event: Event, orgId: string) => boolean = changedHere): void {
  const latest = useRef(onApplied)
  latest.current = onApplied
  useEffect(() => {
    const listen = (event: Event) => {
      if (isAbout(event, orgId)) latest.current()
    }
    window.addEventListener(PROPOSAL_APPLIED, listen)
    return () => window.removeEventListener(PROPOSAL_APPLIED, listen)
  }, [orgId, isAbout])
}

/** Calls `onApplied` each time a change to the organisation's feedback was applied from the agent's answer in this tab. */
export const useAppliedFeedback = (orgId: string, onApplied: () => void): void => useAppliedProposal(orgId, onApplied, changedFeedback)
