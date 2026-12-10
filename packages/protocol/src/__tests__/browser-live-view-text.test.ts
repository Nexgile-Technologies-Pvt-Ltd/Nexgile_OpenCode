/**
 * RUN-14 step 8: the words the web app's Browser panel shows about who has a cloud browser
 * (`BROWSER_LIVE_VIEW_TEXT`, `browserLiveViewStatus`), checked against `en.json` and the runner's rules.
 */
import { describe, expect, it } from 'bun:test'
import en from '../../../shared/src/i18n/locales/en.json'
import { BROWSER_LIVE_VIEW_TEXT, browserLiveViewStatus, type BrowserLiveViewLine } from '../browser-live-view'

const strings = en as Record<string, string>
const A = { sub: 'member-a', name: 'Member A' }

/** The lines as the panel shows them, in English. */
const shown = (lines: BrowserLiveViewLine[]) =>
  lines.map(line => strings[line.key]!.replace('{{name}}', line.nameKey ? strings[line.nameKey]! : line.values?.name ?? ''))

describe('the Browser panel\'s words for a cloud browser', () => {
  it('has every key in en.json, under cloud.browser, with {{name}} where a name goes', () => {
    for (const key of Object.values(BROWSER_LIVE_VIEW_TEXT)) {
      expect(key.startsWith('cloud.browser.')).toBe(true)
      expect(typeof strings[key]).toBe('string')
    }
    for (const key of [BROWSER_LIVE_VIEW_TEXT.holder, BROWSER_LIVE_VIEW_TEXT.signingIn, BROWSER_LIVE_VIEW_TEXT.agentWaiting, BROWSER_LIVE_VIEW_TEXT.ownerTakeOver]) {
      expect(strings[key]).toContain('{{name}}')
    }
  })

  it('names the member who has the browser to the others, and says the agent waits for them (A3c)', () => {
    expect(shown(browserLiveViewStatus({ takeover: { kind: 'user', holder: A } }, { sub: 'member-b', role: 'editor' }))).toEqual([
      'Member A has the browser',
      'The agent\'s next step waits until Member A gives the browser back.',
    ])
  })

  it('tells the holder it is theirs', () => {
    expect(shown(browserLiveViewStatus({ takeover: { kind: 'user', holder: A } }, { sub: 'member-a', role: 'editor' }))).toEqual([
      'You have the browser',
      'The agent\'s next step waits until you give the browser back.',
    ])
  })

  it('says another member is signing in after the agent\'s request or a security check (C36)', () => {
    for (const kind of ['request', 'challenge'] as const) {
      expect(shown(browserLiveViewStatus({ takeover: { kind, holder: A } }, { sub: 'member-b', role: 'editor' }))[0]).toBe('Member A is signing in. You will see the page again when they give it back.')
      expect(shown(browserLiveViewStatus({ takeover: { kind, holder: A } }, { sub: 'member-a', role: 'editor' }))[0]).toBe('You have the browser')
    }
  })

  it('shows a viewer "view only", with who has the browser first', () => {
    expect(shown(browserLiveViewStatus({}, { sub: 'v', role: 'viewer' }))).toEqual(['View only', 'You can watch this browser. An editor or the workspace\'s owner can take it over.'])
    expect(shown(browserLiveViewStatus({ takeover: { kind: 'user', holder: A } }, { sub: 'v', role: 'viewer' }))[0]).toBe('Member A has the browser')
  })

  it('offers the owner to take the browser from the member who has it (D11), and nobody else', () => {
    expect(shown(browserLiveViewStatus({ takeover: { kind: 'user', holder: A } }, { sub: 'owner-1', role: 'owner' })).at(-1)).toBe('Take it from Member A')
    expect(browserLiveViewStatus({ takeover: { kind: 'user', holder: A } }, { sub: 'member-b', role: 'editor' }).some(l => l.key === BROWSER_LIVE_VIEW_TEXT.ownerTakeOver)).toBe(false)
    expect(browserLiveViewStatus({ takeover: { kind: 'user', holder: { sub: 'owner-1', name: 'Olivia' } } }, { sub: 'owner-1', role: 'owner' }).some(l => l.key === BROWSER_LIVE_VIEW_TEXT.ownerTakeOver)).toBe(false)
  })

  it('says the agent is paused when nobody has the browser and someone pressed Pause', () => {
    expect(shown(browserLiveViewStatus({ pause: { paused: true } }, { sub: 'member-b', role: 'editor' }))).toEqual(['The agent is paused here. Its next step waits for Step or Resume.'])
    expect(browserLiveViewStatus({ pause: { paused: false } }, { sub: 'member-b', role: 'editor' })).toEqual([])
  })

  it('says nothing while the agent drives and nobody has it, or an agent request waits for someone to take it', () => {
    expect(browserLiveViewStatus({}, { sub: 'member-b', role: 'editor' })).toEqual([])
    expect(browserLiveViewStatus({ takeover: { kind: 'challenge' } }, { sub: 'member-b', role: 'editor' })).toEqual([])
  })

  it('stands "Another member" in for a holder whose token has no display name', () => {
    expect(shown(browserLiveViewStatus({ takeover: { kind: 'user', holder: { sub: 'member-c', name: '  ' } } }, { sub: 'member-b', role: 'owner' }))).toEqual([
      'Another member has the browser',
      'The agent\'s next step waits until Another member gives the browser back.',
      'Take it from Another member',
    ])
  })
})
