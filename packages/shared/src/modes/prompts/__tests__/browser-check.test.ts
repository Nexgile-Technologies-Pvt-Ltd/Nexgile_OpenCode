import { describe, expect, it } from 'bun:test'
import { BROWSER_CHECK_MODES, CHECKED_PAGES_HEADING, browserCheckFor, getBrowserCheckSection } from '../browser-check.ts'
import { SCREEN_FIX_RULE } from '../screen-fix-rule.ts'
import { SCREENSHOT_RULE } from '../screenshot-rule.ts'
import { getModePromptSection } from '../../prompt.ts'
import { getModeBySlug } from '../../builtin.ts'
import { modeHasGroup } from '../../types.ts'
import { modePromptExtras } from '../../session-prompt.ts'

const on = { setting: true, browserAvailable: true, modeUsesBrowser: true, seesImages: true }

describe('browserCheckFor (BRW-15)', () => {
  it('is for Code, Debug, Dev and UI Designer only', () => {
    expect([...BROWSER_CHECK_MODES]).toEqual(['code', 'debug', 'dev', 'ui-designer'])
    for (const mode of BROWSER_CHECK_MODES) expect(browserCheckFor({ ...on, mode })).toEqual({ seesImages: true })
    for (const mode of ['tester', 'chat', 'plan', 'reviewer', undefined]) expect(browserCheckFor({ ...on, mode })).toBeUndefined()
  })

  it('needs the setting, the browser tool and a mode that may use the browser', () => {
    expect(browserCheckFor({ ...on, mode: 'code', setting: false })).toBeUndefined()
    expect(browserCheckFor({ ...on, mode: 'code', setting: undefined })).toEqual({ seesImages: true })
    expect(browserCheckFor({ ...on, mode: 'code', browserAvailable: false })).toBeUndefined()
    expect(browserCheckFor({ ...on, mode: 'code', modeUsesBrowser: false })).toBeUndefined()
    expect(browserCheckFor({ ...on, mode: 'code', seesImages: false })).toEqual({ seesImages: false })
  })

  it('leaves out a custom mode that takes a built-in mode\'s slug (the person\'s own mode)', () => {
    expect(browserCheckFor({ ...on, mode: 'code', customMode: true })).toBeUndefined()
    expect(browserCheckFor({ ...on, mode: 'code', customMode: false })).toEqual({ seesImages: true })
  })

  it('every built-in browser-check mode may use the browser', () => {
    for (const slug of BROWSER_CHECK_MODES) {
      const mode = getModeBySlug(slug)
      expect(mode).toBeDefined()
      expect(modeHasGroup(mode!, 'mcp')).toBe(true)
    }
  })
})

describe('getBrowserCheckSection (BRW-15)', () => {
  it('renders nothing without settings', () => {
    expect(getBrowserCheckSection(undefined)).toBe('')
  })

  it('asks a model that sees images for screenshots, fixes and the pages it checked', () => {
    const section = getBrowserCheckSection({ seesImages: true })
    expect(section).toContain('CHECK UI CHANGES IN THE BROWSER')
    expect(section).toContain('Use a dev server that is already running')
    expect(section).toContain('"Page health since the last step"')
    expect(section).toContain(SCREENSHOT_RULE)
    expect(section).toContain(SCREEN_FIX_RULE)
    expect(section).toContain('--device phone')
    expect(section).toContain(`End your completion with a "${CHECKED_PAGES_HEADING}" list: each page you opened`)
    expect(section).toContain('A defect a screenshot shows is always yours to fix')
    expect(section).toContain('A change no page shows needs no browser check.')
  })

  it('runs the accessibility check once per changed page, for vision and text-only models alike', () => {
    for (const seesImages of [true, false]) {
      const section = getBrowserCheckSection({ seesImages })
      expect(section).toContain('Run browser_tool `check-accessibility` once on each page you changed, at the desktop size (not again as a phone), and name its serious or critical findings in one sentence of your completion: they may be older than your change.')
      expect(section).toContain('never change what the task did not ask for to clear an error, a slow page or an accessibility finding you found: report it.')
    }
  })

  it('asks a text-only model to judge from the snapshot, never from a picture', () => {
    const section = getBrowserCheckSection({ seesImages: false })
    expect(section).not.toContain(SCREENSHOT_RULE)
    expect(section).not.toContain(SCREEN_FIX_RULE)
    expect(section).not.toContain('A defect a screenshot shows')
    expect(section).toContain('Your model cannot see images: judge each page you changed from browser_tool `snapshot`')
    expect(section).toContain(CHECKED_PAGES_HEADING)
  })
})

describe('the mode prompt carries the browser check (BRW-15)', () => {
  const browser = { checkUiChanges: true, browserAvailable: true, seesImages: true }

  it('adds it to Code mode, inside the mode block', () => {
    const code = getModeBySlug('code')!
    const section = getModePromptSection(code, modePromptExtras(code, { browser }))
    expect(section).toContain('CHECK UI CHANGES IN THE BROWSER')
    expect(section.indexOf('CHECK UI CHANGES')).toBeLessThan(section.indexOf('</mode>'))
  })

  it('leaves it out of other modes, with the setting off, and outside a session', () => {
    const tester = getModeBySlug('tester')!
    expect(getModePromptSection(tester, modePromptExtras(tester, { browser }))).not.toContain('CHECK UI CHANGES')
    const code = getModeBySlug('code')!
    expect(getModePromptSection(code, modePromptExtras(code, { browser: { ...browser, checkUiChanges: false } }))).not.toContain('CHECK UI CHANGES')
    expect(getModePromptSection(code, modePromptExtras(code, { browser: { ...browser, browserAvailable: false } }))).not.toContain('CHECK UI CHANGES')
    expect(getModePromptSection(code, modePromptExtras(code, {}))).not.toContain('CHECK UI CHANGES')
  })
})
