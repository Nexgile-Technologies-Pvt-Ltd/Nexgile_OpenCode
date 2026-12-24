/**
 * Who has a cloud browser, and what that leaves this person in the web app's Browser panel (WEB-08). The runner
 * decides (RUN-14, `packages/browser-host/src/takeover.ts`); this only reads its state, so the panel draws the same:
 *
 * - **Input** goes to the page from the member who has the browser (after Take over), or, while nobody has it, from
 *   the person on a manual browser (their own tab; the runner refuses one another member opened, and the panel then
 *   stops sending). A viewer never sends input; the agent's sessions take none before Take over.
 * - **Withheld:** while another member has it after the agent's request or security check, the runner sends this
 *   person no picture (RUN-14 step 5).
 * - **Lines** under the session bar: RUN-14's `browserLiveViewStatus`, less what the session bar already says (who
 *   drives, paused), plus "View only" for an editor while another member has it. The owner's "Take it from" line is
 *   a button.
 */

import { BROWSER_LIVE_VIEW_TEXT, browserLiveViewStatus, type BrowserInstanceInfo, type BrowserLiveViewLine } from '@nexgile/shared/protocol'
import type { WorkspaceAccess } from '../../host/types'

export interface LivePanelState {
  /** Input goes to the page. */
  interactive: boolean
  /** This person has the browser. */
  holding: boolean
  /** The page is laid out for this person's panel (`browser-pane:set-view-size`): they have it, or it is their own tab. */
  fitted: boolean
  /** Another member signs in: no picture for this person. */
  withheld: boolean
  /** The member who has it, when it is not this person. */
  otherHolder: { sub: string; name: string } | null
  /** The lines under the session bar, in order; `ownerTakeOver` is the owner's button. */
  lines: BrowserLiveViewLine[]
}

/** Lines the session bar says already: who drives the agent's session, and Pause. */
const SAID_BY_SESSION_BAR = new Set<string>([
  BROWSER_LIVE_VIEW_TEXT.holder,
  BROWSER_LIVE_VIEW_TEXT.holderYou,
  BROWSER_LIVE_VIEW_TEXT.agentWaitingForYou,
  BROWSER_LIVE_VIEW_TEXT.agentPaused,
])

export function livePanelState(
  info: BrowserInstanceInfo | undefined,
  me: {
    /** The gateway's `sub` (`AppHost.memberId`). */
    sub: string | undefined
    role: WorkspaceAccess
    /** RUN-10's table lets this role send `browser-pane:input`. */
    mayInput: boolean
  },
  /** The runner answered this person's input `not-holder` since the browser's state last changed. */
  refusedNotHolder = false,
): LivePanelState {
  const takeover = info?.takeover
  const holder = takeover?.holder ?? null
  const holding = !!holder && !!me.sub && holder.sub === me.sub
  const otherHolder = holder && !holding ? holder : null
  const withheld = !!otherHolder && (takeover?.kind === 'request' || takeover?.kind === 'challenge')
  const ownManual = info?.ownerType === 'manual' && !takeover
  const interactive = !!info && me.mayInput && me.role !== 'viewer' && !refusedNotHolder && (holding || ownManual)
  const lines: BrowserLiveViewLine[] = info
    ? browserLiveViewStatus(info, { sub: me.sub ?? '', role: me.role }).filter(line => !SAID_BY_SESSION_BAR.has(line.key))
    : []
  // An editor watches while another member has it: say so, as a viewer's view says
  if (otherHolder && me.role !== 'viewer') lines.unshift({ key: BROWSER_LIVE_VIEW_TEXT.viewOnly })
  return { interactive, holding, fitted: holding || interactive, withheld, otherHolder, lines }
}
