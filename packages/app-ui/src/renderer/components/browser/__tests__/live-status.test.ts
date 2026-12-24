/**
 * WEB-08: who has a cloud browser, as the web app's Browser panel reads RUN-14's state. Input goes to the page only
 * from the member who has it, or on a manual browser nobody has; never from a viewer, and not after the runner said
 * `not-holder`. Another member's sign-in withholds the picture; an editor watching another member's takeover reads
 * "View only"; the owner gets "Take it from".
 */
import { describe, expect, test } from 'bun:test'
import { BROWSER_LIVE_VIEW_TEXT, type BrowserInstanceInfo } from '@nexgile/shared/protocol'
import { livePanelState } from '../live-status'

const base: BrowserInstanceInfo = {
  id: 'b1',
  url: 'about:blank',
  title: '',
  favicon: null,
  isLoading: false,
  canGoBack: false,
  canGoForward: false,
  boundSessionId: 's1',
  ownerType: 'session',
  ownerSessionId: 's1',
  isVisible: false,
  agentControlActive: true,
  themeColor: null,
}
const ana = { sub: 'u-ana', name: 'Ana' }
const ben = { sub: 'u-ben', name: 'Ben' }
const taken = (kind: 'user' | 'request' | 'challenge', holder?: { sub: string; name: string }): BrowserInstanceInfo => ({ ...base, takeover: { kind, since: 1, ...(holder ? { holder } : {}) } })
const keys = (state: ReturnType<typeof livePanelState>) => state.lines.map(line => line.key)

describe('input', () => {
  test('the agent\'s session before Take over: watch-only; after it, the holder\'s input goes', () => {
    expect(livePanelState(base, { sub: ana.sub, role: 'editor', mayInput: true }).interactive).toBe(false)
    const mine = livePanelState(taken('user', ana), { sub: ana.sub, role: 'editor', mayInput: true })
    expect(mine).toMatchObject({ interactive: true, holding: true, withheld: false, otherHolder: null })
  })

  test('the person\'s own tab takes input at once; once the runner says another member opened it, no more', () => {
    const manual = { ...base, ownerType: 'manual' as const, boundSessionId: null, ownerSessionId: null }
    // Its page is laid out for the panel too, or a page made for 1280 pixels is shown at a third of its size
    expect(livePanelState(manual, { sub: ana.sub, role: 'editor', mayInput: true })).toMatchObject({ interactive: true, holding: false, fitted: true })
    expect(livePanelState(manual, { sub: ana.sub, role: 'editor', mayInput: true }, true)).toMatchObject({ interactive: false, fitted: false })
    expect(livePanelState(base, { sub: ana.sub, role: 'editor', mayInput: true }).fitted).toBe(false)
  })

  test('a viewer, or a role RUN-10 does not let send input, never sends any', () => {
    expect(livePanelState(taken('user', ana), { sub: ana.sub, role: 'viewer', mayInput: false }).interactive).toBe(false)
    expect(livePanelState({ ...base, ownerType: 'manual' }, { sub: ana.sub, role: 'editor', mayInput: false }).interactive).toBe(false)
  })

  test('the page is laid out for the panel of the person who may use it: after Take over, and at once in a tab they opened', () => {
    const editor = { sub: ana.sub, role: 'editor' as const, mayInput: true }
    const manual = { ...base, ownerType: 'manual' as const, boundSessionId: null, ownerSessionId: null }
    expect(livePanelState(manual, editor).fitted).toBe(true)
    expect(livePanelState(taken('user', ana), editor).fitted).toBe(true)
    // Watched only: the agent's page, another member's, one the runner refuses, and everything a viewer sees
    expect(livePanelState(base, editor).fitted).toBe(false)
    expect(livePanelState(taken('user', ben), editor).fitted).toBe(false)
    expect(livePanelState(manual, editor, true).fitted).toBe(false)
    expect(livePanelState(manual, { sub: ana.sub, role: 'viewer', mayInput: false }).fitted).toBe(false)
  })

  test('no browser: nothing', () => {
    expect(livePanelState(undefined, { sub: ana.sub, role: 'owner', mayInput: true })).toEqual({ interactive: false, holding: false, fitted: false, withheld: false, otherHolder: null, lines: [] })
  })
})

describe('another member has it', () => {
  test('Ben (an editor) watches Ana\'s takeover: her name in the session bar, "View only" here, no input, no Take over', () => {
    const state = livePanelState(taken('user', ana), { sub: ben.sub, role: 'editor', mayInput: true })
    expect(state).toMatchObject({ interactive: false, holding: false, withheld: false, otherHolder: ana })
    expect(keys(state)).toEqual([BROWSER_LIVE_VIEW_TEXT.viewOnly, BROWSER_LIVE_VIEW_TEXT.agentWaiting])
    expect(state.lines[1]!.values).toEqual({ name: 'Ana' })
  })

  test('the owner watching gets "Take it from Ana"', () => {
    const state = livePanelState(taken('user', ana), { sub: 'u-owner', role: 'owner', mayInput: true })
    expect(keys(state)).toEqual([BROWSER_LIVE_VIEW_TEXT.viewOnly, BROWSER_LIVE_VIEW_TEXT.agentWaiting, BROWSER_LIVE_VIEW_TEXT.ownerTakeOver])
  })

  test('a viewer reads "View only" with its reason, once', () => {
    const state = livePanelState(taken('user', ana), { sub: 'u-viewer', role: 'viewer', mayInput: false })
    expect(keys(state)).toEqual([BROWSER_LIVE_VIEW_TEXT.viewOnly, BROWSER_LIVE_VIEW_TEXT.viewOnlyHint, BROWSER_LIVE_VIEW_TEXT.agentWaiting])
  })

  test.each(['request', 'challenge'] as const)('Ana signs in after a %s: Ben gets no picture and reads that she signs in', (kind) => {
    const state = livePanelState(taken(kind, ana), { sub: ben.sub, role: 'editor', mayInput: true })
    expect(state.withheld).toBe(true)
    expect(keys(state)).toContain(BROWSER_LIVE_VIEW_TEXT.signingIn)
    // Ana herself sees her page
    expect(livePanelState(taken(kind, ana), { sub: ana.sub, role: 'editor', mayInput: true })).toMatchObject({ withheld: false, interactive: true, holding: true })
  })

  test('Ana still signs in when the request that asked her has ended: Ben gets no picture', () => {
    const info = taken('user', ana)
    info.takeover!.signingIn = true
    const state = livePanelState(info, { sub: ben.sub, role: 'editor', mayInput: true })
    expect(state.withheld).toBe(true)
    expect(keys(state)).toContain(BROWSER_LIVE_VIEW_TEXT.signingIn)
  })

  test('a request nobody took yet withholds nothing and takes no input until Take over', () => {
    const state = livePanelState(taken('request'), { sub: ben.sub, role: 'editor', mayInput: true })
    expect(state).toMatchObject({ withheld: false, interactive: false, otherHolder: null })
  })

  test('a holder without a display name is "Another member"', () => {
    const state = livePanelState(taken('user', { sub: ana.sub, name: '  ' }), { sub: ben.sub, role: 'editor', mayInput: true })
    expect(state.lines[1]).toEqual({ key: BROWSER_LIVE_VIEW_TEXT.agentWaiting, values: { name: '' }, nameKey: BROWSER_LIVE_VIEW_TEXT.anotherMember })
  })
})

test('what the session bar says already (who drives, paused) is not repeated', () => {
  const paused = { ...base, pause: { paused: true, held: null } }
  expect(keys(livePanelState(paused, { sub: ana.sub, role: 'editor', mayInput: true }))).toEqual([])
  expect(keys(livePanelState(taken('user', ana), { sub: ana.sub, role: 'editor', mayInput: true }))).toEqual([])
})
