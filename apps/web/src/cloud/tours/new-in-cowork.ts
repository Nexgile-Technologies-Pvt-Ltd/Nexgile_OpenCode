import { guidePath } from '../../guides/guides'
import type { CurrentOrg } from '../../shell/OrgRoute'

export interface PlaceOfTours { orgId: string; userId: string }
export interface NewInCoworkProps {
  org: CurrentOrg
  userId: string
  /** The line was closed: the keyboard goes on in the message. */
  onClosed(): void
}

/** The guide in a tab of its own: what the person wrote in the chat stays as it is. */
export const openNewInCowork = (): void => void window.open(guidePath('whats-new-cowork'), '_blank', 'noopener,noreferrer')
