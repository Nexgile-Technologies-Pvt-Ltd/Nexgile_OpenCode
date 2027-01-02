/**
 * DSI-5 (#1099): the project's Figma settings (`../FigmaSettings.tsx`, `../model.ts`) with the English strings: each state
 * of a file in words, when it is asked, who gets which button, the setting, and the refusals. The dialogs need a page:
 * `e2e/specs/specs-figma-frames.e2e.ts` walks through them in Chromium.
 */
import { describe, expect, test } from 'bun:test'
import { FIGMA_FILE_REASONS, FIGMA_FILE_STATES, FigmaFile, KNOWLEDGE_CONNECTION_PROBLEMS, PlatformApiError } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { FigmaFileCard, ReadyOnlyField, type FigmaFileCardProps } from '../FigmaSettings'
import { canAsk, figmaProblem, fileLinkOf, isDue, stateSentence, STATE_WORDS } from '../model'

const NOW = Date.parse('2026-12-23T12:00:00.000Z')
const nothing = () => {}
const file = (over: Partial<FigmaFile> = {}): FigmaFile =>
  FigmaFile.parse({
    id: '00000000-0000-4000-8000-000000000001', name: 'Checkout', url: 'https://www.figma.com/design/Made0Up', connection: { id: '00000000-0000-4000-8000-000000000002', name: 'Designs' }, state: 'followed', problem: null,
    waitUntil: null, askedAt: '2026-12-23T09:00:00.000Z', nextAskAt: '2026-12-24T09:00:00.000Z', hears: false, frames: 3, createdAt: '2026-12-01T10:00:00.000Z', ...over,
  })
const card = (over: Partial<FigmaFile> = {}, props: Partial<FigmaFileCardProps> = {}) =>
  render(<FigmaFileCard file={file(over)} locale="en" now={NOW} canChoose canManage enabled asking={false} problem={null} onAsk={nothing} onRemove={nothing} {...props} />)
/** The actions of a card that can be pressed, and the others in brackets. */
const buttons = (html: string) => [...html.matchAll(/<button([^>]*data-figma-action="(\w+)"[^>]*)>/g)].map(([, attrs, action]) => (attrs!.includes('aria-disabled="true"') ? `(${action})` : action))

describe('a file', () => {
  test('that is followed: its connection, its link, how many frames are shown, when Figma was asked and is asked next', () => {
    const html = card()
    const text = textOf(html)
    for (const part of ['Checkout', 'Followed', 'Through Designs', 'Frames that requirements show', '3', 'Figma was asked', 'Asked again', 'Dec 24']) expect(text).toContain(part)
    expect(html).toContain('href="https://www.figma.com/design/Made0Up"')
    expect(html).not.toContain('data-figma-file-hint')
    expect(html).not.toContain('data-figma-file-hears')
    expect(textOf(card({ hears: true }))).toContain('Figma tells Nexgile when somebody changed this file.')
  })
  test('each state has its word, and all but the good one say what it means', () => {
    for (const state of FIGMA_FILE_STATES) {
      const over = { state, problem: state === 'failing' ? 'credential_refused' : state === 'closed' ? 'file_closed' : null, ...(state === 'waiting' ? { waitUntil: '2026-12-23T12:30:00.000Z', nextAskAt: '2026-12-23T12:30:00.000Z' } : {}), ...(state === 'disconnected' ? { connection: null, nextAskAt: null } : {}) }
      const text = textOf(card(over))
      expect(text).toContain(en(STATE_WORDS[state].key))
      expect([state, card(over).includes('data-figma-file-hint')]).toEqual([state, state !== 'followed'])
    }
    expect(textOf(card({ state: 'waiting', waitUntil: '2026-12-23T12:30:00.000Z' }))).toMatch(/Figma asked Nexgile to wait\. It goes on at .*30/)
    expect(textOf(card({ state: 'failing', problem: 'credential_refused' }))).toContain('The sign-in was refused.')
    expect(textOf(card({ state: 'failing', problem: 'frame_too_large' }))).toContain('A frame of this file holds too much to be read.')
    for (const problem of [...KNOWLEDGE_CONNECTION_PROBLEMS, 'something_new', null]) {
      const words = stateSentence({ state: 'failing', problem, waitUntil: null }, String)!
      expect([problem, en(words.key, words.values)]).toEqual([problem, expect.stringMatching(/^[A-Z].*\.$/)])
    }
  })
  test('when it is asked next: a time, in the next minute, or once a requirement shows a frame of it', () => {
    expect([isDue(file(), NOW), isDue(file({ nextAskAt: '2026-12-23T11:59:59.000Z' }), NOW), isDue(file({ nextAskAt: null }), NOW), isDue(file({ state: 'waiting', nextAskAt: '2026-12-23T11:00:00.000Z' }), NOW)]).toEqual([false, true, false, false])
    expect(textOf(card({ nextAskAt: '2026-12-23T11:59:59.000Z' }))).toContain('In the next minute')
    expect(textOf(card({ nextAskAt: null, frames: 0, askedAt: null }))).toContain('When a requirement shows one of its frames')
    expect(textOf(card({ nextAskAt: null, frames: 0, askedAt: null }))).toContain('Not yet')
  })
  test('the buttons: who chooses files removes them, who manages the project asks; only what has something to ask', () => {
    expect(buttons(card())).toEqual(['ask', 'remove'])
    expect(buttons(card({}, { canChoose: false }))).toEqual(['ask'])
    expect(buttons(card({}, { canChoose: false, canManage: false }))).toEqual([])
    expect(FIGMA_FILE_STATES.filter((state) => canAsk({ state, frames: 1 }))).toEqual(['followed', 'failing', 'closed'])
    expect(canAsk({ state: 'followed', frames: 0 })).toBe(false)
    expect(buttons(card({ state: 'waiting' }))).toEqual(['(ask)', 'remove'])
    expect(buttons(card({ state: 'disconnected', connection: null }))).toEqual(['remove'])
    expect(buttons(card({ nextAskAt: '2026-12-23T11:59:59.000Z' }))).toEqual(['(ask)', 'remove'])
    expect(buttons(card({}, { asking: true }))).toEqual(['(ask)', 'remove'])
    // the switch is off: nothing asks Figma, taking a file away goes on
    expect(buttons(card({}, { enabled: false }))).toEqual(['(ask)', 'remove'])
    for (const label of ['Ask now: Checkout', 'Remove: Checkout']) expect(card()).toContain(`aria-label="${label}"`)
  })
  test('RPL-9: in a project that can only be read it is removed there and not asked for, and nothing says when it would be', () => {
    const html = card({ hears: true }, { canManage: false, isOnlyRead: true })
    expect(buttons(html)).toEqual(['remove'])
    expect([textOf(html).includes('Rests: read only'), textOf(html).includes('Followed'), html.includes('data-figma-file-hears')]).toEqual([true, false, false])
    expect(textOf(card({ state: 'failing', problem: 'credential_refused' }, { isOnlyRead: true }))).not.toContain('The sign-in was refused.')
    expect([textOf(card()).includes('Asked again'), textOf(html).includes('Asked again')]).toEqual([true, false])
  })
  test('a name that tries to be markup is text', () => {
    expect(card({ name: '<img src=x onerror=alert(1)>' })).not.toContain('<img')
  })
})

describe('the setting', () => {
  test('is a checkbox with its hint; somebody who may not manage the project reads it', () => {
    const field = (on: boolean, canManage: boolean) => render(<ReadyOnlyField on={on} canManage={canManage} saving={false} problem={null} onChange={nothing} />)
    expect(textOf(field(false, true))).toContain('Only frames that are ready for development')
    expect(field(true, true)).toContain('checked=""')
    expect(field(false, true)).not.toContain('disabled=""')
    expect(field(true, false)).toContain('disabled=""')
  })
})

describe('the form and its refusals', () => {
  test('the link of a file or of anything in it; not another page of Figma, nor another site', () => {
    expect(fileLinkOf(' www.figma.com/design/Made0Up/Checkout?node-id=1-2 ')).toBe('https://www.figma.com/design/Made0Up/Checkout?node-id=1-2')
    expect(fileLinkOf('https://www.figma.com/file/Made0Up')).toBe('https://www.figma.com/file/Made0Up')
    for (const other of ['', 'Checkout', 'https://www.figma.com/files/recent', 'https://example.com/design/Made0Up']) expect([other, fileLinkOf(other)]).toEqual([other, null])
  })
  test('each reason of the server has its own sentence', () => {
    const words = (error: unknown) => {
      const problem = figmaProblem(error, () => '14:05')
      return en(problem.key, problem.values)
    }
    const conflict = (reason: string, more: Record<string, unknown> = {}) => words(new PlatformApiError({ status: 409, code: 'conflict', message: 'x', details: { reason, ...more } }))
    const said = FIGMA_FILE_REASONS.filter((reason) => reason !== 'not_a_link').map((reason) => conflict(reason))
    expect(new Set(said).size).toBe(said.length)
    expect(conflict('wait', { until: '2026-12-23T14:05:00.000Z' })).toBe('Figma asked Nexgile to wait. Try again at 14:05.')
    expect(conflict('connection_failed', { problem: 'credential_expired' })).toBe('What it signs in with has ended. Ask your IT for a new one.')
    expect(words(new PlatformApiError({ status: 422, code: 'limit_reached', message: 'x', details: { limit: 'figma_files_per_project', max: 20 } }))).toBe('20 files are the most for one project. Remove one first.')
    expect(words(new PlatformApiError({ status: 503, code: 'feature_disabled', message: 'x' }))).toBe('Reading from Figma is turned off for now. The frames that were read stay.')
    expect(words(new PlatformApiError({ status: 400, code: 'validation_failed', message: 'x', details: [{ path: 'link', reason: 'not_a_link' }] }))).toContain('Enter the link of a file in Figma.')
  })
})
