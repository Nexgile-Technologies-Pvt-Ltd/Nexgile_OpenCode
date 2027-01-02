/**
 * LRN-3: the notes on an automation's page, read directly (`notes-model.ts`) and through the rendered view with the real English
 * strings: the four parts with where each note comes from, who may change them, the words that wait for room, the switch, the
 * earlier versions, and the sentence of each refusal. The browser test (`specs-automations.e2e.ts`) uses the section as a person does.
 */
import { describe, expect, test } from 'bun:test'
import { AUTOMATION_LIMITS, AUTOMATION_NOTE_PARTS, PlatformApiError, type AutomationNote, type AutomationNotes, type AutomationNoteVersion } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { charsAfter, NOTE_PART_KEYS, noteDraftChange, noteLine, notesProblem } from '../notes-model'
import { AutomationNotesView, type AutomationNotesViewProps } from '../NotesParts'

const RUN = '00000000-0000-4000-8000-00000000b001'
const NOW = Date.parse('2026-12-27T12:00:00.000Z')
const AT = '2026-12-25T12:00:00.000Z'
const SCRIPT = '<script>alert(1)</script>'

const byRun = { kind: 'run', runId: RUN, at: AT } as const
const byPerson = { kind: 'person', name: 'Eddie Editor', at: AT } as const
const note = (no: number, text: string, over: Partial<AutomationNote> = {}): AutomationNote => ({ no, part: 'decided', text, source: byRun, ...over })
const page = (notes: AutomationNote[], over: Partial<AutomationNotes> = {}): AutomationNotes => ({
  keeps: true, isRead: true, version: notes.length > 0 ? 3 : 0, notes, chars: notes.reduce((n, x) => n + [...x.text].length, 0), noRoom: [], canManage: true, ...over,
})
const nothing = () => undefined
const view = (p: AutomationNotes, over: Partial<AutomationNotesViewProps> = {}) =>
  render(
    <AutomationNotesView
      orgSlug="acme-dev" projectKey="NEX" now={NOW} loaded={{ status: 'ready', page: p }} draft={null} busy={false} problem={null} done={null} clearing={false} versions={null}
      onRetry={nothing} onDraft={nothing} onSave={nothing} onRemove={nothing} onAskClear={nothing} onClear={nothing} onKeeps={nothing} onVersions={nothing} onMoreVersions={nothing} onRestore={nothing} onUndo={nothing}
      {...over}
    />,
  )
const problem = (status: number, code: string, details?: unknown) => notesProblem(new PlatformApiError({ status, code: code as PlatformApiError['code'], message: 'x', ...(details === undefined ? {} : { details }) }))

describe('the notes', () => {
  test('stand under their part, in its order, as text, each with its run or its person', () => {
    const html = view(page([note(4, 'Who owns y?', { part: 'open' }), note(1, `Rounding is fine. ${SCRIPT}`, { source: byPerson }), note(2, 'A is the shop in Aachen.', { part: 'names' }), note(3, 'Old specs.', { part: 'leave_out', source: { ...byRun, runId: null } })]))
    expect([...html.matchAll(/data-automation-notes-part="(\w+)"/g)].map((m) => m[1])).toEqual([...AUTOMATION_NOTE_PARTS])
    const text = textOf(html)
    for (const part of AUTOMATION_NOTE_PARTS) expect(text).toContain(en(NOTE_PART_KEYS[part]))
    expect([html.includes(SCRIPT), text.includes(SCRIPT)]).toEqual([false, true])
    expect(text).toContain('Eddie Editor, 2 days ago')
    // a run whose record is gone is said without a link
    expect([html.match(/data-automation-note-run/g)?.length, text.match(/From a run, 2 days ago/g)?.length]).toEqual([2, 3])
    expect(html).toContain(`/o/acme-dev/specs/NEX/automations/runs/${RUN}`)
  })

  test('nobody wrote one yet: what comes here is said; an automation that does not run the agent shows nothing, unless it has old notes', () => {
    expect(textOf(view(page([])))).toContain(en('specs.automations.notes.emptyAdd'))
    const reader = textOf(view(page([], { canManage: false })))
    expect([reader.includes('No notes yet.'), reader.includes('add a note yourself')]).toEqual([true, false])
    expect(view(page([], { isRead: false }))).toBe('')
    expect(textOf(view(page([note(1, 'Old.')], { isRead: false })))).toContain('no run reads these notes')
  })

  test('a reader sees notes, sources and versions, and no button that changes something', () => {
    const own = view(page([note(1, 'One.')]))
    const read = view(page([note(1, 'One.')], { canManage: false }))
    for (const button of ['note-change', 'note-remove', 'notes-add', 'notes-clear', 'notes-switch']) expect([button, own.includes(`data-automation-${button}=`), read.includes(`data-automation-${button}=`)]).toEqual([button, true, false])
    expect(read).toContain('data-automation-notes-versions=')
    expect(textOf(view(page([note(1, 'One.')], { canManage: false, keeps: false })))).toContain('Notes are turned off')
  })

  test('the words that wait for room are shown with their run', () => {
    const html = view(page([note(1, 'One.')], { noRoom: [{ runId: RUN, at: AT, part: 'open', text: 'Waits.' }] }))
    expect(textOf(html)).toContain(en('specs.automations.notes.waitingHint'))
    expect(html).toContain('data-automation-notes-waiting="1"')
  })

  test('the switch says "Do not keep notes" and is on when none are kept', () => {
    expect(view(page([]))).toMatch(/role="switch" aria-checked="false"/)
    expect(view(page([], { keeps: false }))).toMatch(/role="switch" aria-checked="true"/)
  })

  test('all buttons are locked while a change is on its way', () => {
    const html = view(page([note(1, 'One.')]), { busy: true })
    expect(html.match(/<button/g)!.length).toBe(html.match(/<button[^>]*disabled=""/g)!.length)
  })
})

describe('typing a note', () => {
  test('a new one has its part; it counts the characters of the note and of the page', () => {
    const html = view(page([note(1, 'One.')]), { draft: { no: null, part: 'open', was: '', text: 'Two?' } })
    expect(html).toContain('data-automation-note-form="new"')
    expect(textOf(html)).toContain('4 of 500 characters')
    expect(html).toContain('data-automation-notes-chars="8"')
    expect(html).not.toContain('data-automation-notes-add=')
  })

  test('nothing, only spaces, or the same words cannot be saved', () => {
    const saves = (draft: { no: number | null; was: string; text: string }) => !/<button[^>]*disabled=""[^>]*data-automation-note-save/.test(view(page([note(1, 'One.')]), { draft: { part: 'decided', ...draft } }))
    expect([saves({ no: null, was: '', text: '' }), saves({ no: null, was: '', text: '   ' }), saves({ no: 1, was: 'One.', text: ' One. ' }), saves({ no: 1, was: 'One.', text: 'Two.' })]).toEqual([false, false, false, true])
  })

  test('words for which there is no room are told before they are sent', () => {
    const full = page(Array.from({ length: 8 }, (_, i) => note(i + 1, String(i).repeat(499))))
    const html = view(full, { draft: { no: null, part: 'open', was: '', text: 'More than eight.' } })
    expect(textOf(html)).toContain(en('specs.automations.notes.errors.full'))
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-automation-note-save/)
    // the same note made shorter fits
    expect(textOf(view(full, { draft: { no: 1, part: 'decided', was: '0'.repeat(499), text: 'Short.' } }))).not.toContain(en('specs.automations.notes.errors.full'))
  })

  test('what somebody changed meanwhile stands beside what is typed', () => {
    const html = view(page([note(1, 'Theirs.')]), { draft: { no: 1, part: 'decided', was: 'Before.', text: 'Mine.' } })
    expect(textOf(html)).toContain('It now says: Theirs.')
  })

  test('counts as the server does, makes one line of pasted lines, and sends what it was changed from', () => {
    const p = page([note(1, '🦄🦄')])
    expect([p.chars, charsAfter(p, null), charsAfter(p, { no: null, part: 'open', was: '', text: ' 🦄 ' }), charsAfter(p, { no: 1, part: 'decided', was: '🦄🦄', text: 'x' }), charsAfter(p, { no: 9, part: 'decided', was: 'gone', text: 'x' })]).toEqual([2, 2, 3, 1, 3])
    expect([noteLine('a \r\n b\n\nc'), noteLine('x'.repeat(600)).length]).toEqual(['a b c', AUTOMATION_LIMITS.noteChars])
    const began = performance.now()
    expect(noteLine(`a${' '.repeat(200_000)}b`)).toStartWith('a  ')
    expect(performance.now() - began).toBeLessThan(1_000)
    expect(noteDraftChange({ no: null, part: 'names', was: '', text: ' A ' })).toEqual({ op: 'add', part: 'names', text: 'A' })
    expect(noteDraftChange({ no: 3, part: 'names', was: 'B', text: ' A ' })).toEqual({ op: 'change', no: 3, was: 'B', text: 'A' })
  })
})

describe('earlier versions', () => {
  const v = (version: number, over: Partial<AutomationNoteVersion> = {}): AutomationNoteVersion => ({ version, kind: 'person', runId: null, person: 'Eddie Editor', restoredVersion: null, at: AT, added: [], removed: [], notes: 1, ...over })
  const items = [v(3, { kind: 'restored', restoredVersion: 1, person: null }), v(2, { kind: 'run', runId: RUN, person: null, added: [{ part: 'open', text: `Came. ${SCRIPT}` }], removed: [{ part: 'decided', text: 'Went.' }] }), v(1)]

  test('say who, what came and what went; the one of now cannot be brought back', () => {
    const html = view(page([note(1, 'One.')]), { versions: { items, nextCursor: '1' } })
    const text = textOf(html)
    for (const words of ['Version 3', 'Back to version 1', 'As it is now', 'Added: Came.', 'Removed: Went.', 'Show older versions']) expect(text).toContain(words)
    expect(html).not.toContain(SCRIPT)
    expect([...html.matchAll(/data-automation-notes-restore="(\d+)"/g)].map((m) => m[1])).toEqual(['2', '1'])
    expect(view(page([note(1, 'One.')], { canManage: false }), { versions: { items, nextCursor: null } })).not.toContain('data-automation-notes-restore')
  })

  test('Undo is offered while the page is as the change left it', () => {
    const p = page([note(1, 'One.')])
    expect(view(p, { done: { key: 'specs.automations.notes.removed', version: 3 } })).toContain('data-automation-notes-undo')
    for (const version of [0, 2]) expect(view(p, { done: { key: 'specs.automations.notes.removed', version } })).not.toContain('data-automation-notes-undo')
  })
})

test('each refusal has its sentence', () => {
  expect([problem(409, 'version_conflict', { reason: 'note_changed' }).key, problem(422, 'secret_in_page').key, problem(422, 'limit_reached', { limit: 'automation_notes' }).key]).toEqual([
    'specs.automations.notes.errors.changed', 'specs.automations.notes.errors.secret', 'specs.automations.notes.errors.full',
  ])
  for (const status of [403, 404, 429, 503] as const) expect(en(problem(status, { 403: 'forbidden', 404: 'not_found', 429: 'rate_limited', 503: 'unavailable' }[status]).key)).not.toContain('specs.')
})
