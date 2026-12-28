/** The pages of notes without a browser (FLW-8): what each person is offered, what a closed note, one without its step and one of somebody else say. */
import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { I18nextProvider } from 'react-i18next'
import { renderToStaticMarkup } from 'react-dom/server'
import { lookAt } from '@nexgile/agent-spec/files'
import { PACKAGE_LIMITS, type PackageNote } from '@nexgile/agent-spec/schema'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { pictureOf } from '@nexgile/agent-picture'
import { example } from '../../edit/__tests__/examples'
import { NewNotePanel, NoteGonePanel, NotePanel, type NoteChanges } from '../NotePanel'
import { NoteRow, NotesList } from '../NotesList'

setupI18n()
const { error } = console
let quiet: { mockRestore(): void }
beforeAll(() => {
  quiet = spyOn(console, 'error').mockImplementation((...said: unknown[]) => {
    if (!String(said[0]).includes('useLayoutEffect does nothing on the server')) error(...said)
  })
})
afterAll(() => quiet.mockRestore())

const nothing = () => {}
const html = (node: React.ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>).replaceAll('\u00a0', ' ')
const refund = example('refund')
const picture = pictureOf('workflows/refund.yaml', lookAt(refund, 'workflows/refund.yaml')?.value)
const note = (more: Partial<PackageNote> = {}): PackageNote => ({ id: 'a', text: 'Is **this** <b>right</b>?', at: { workflow: 'refund', step: 'invoice' }, by: 'Eddie Editor', on: '2026-12-28', ...more }) as PackageNote
const changes = (me = 'Eddie Editor', isLocked = false): NoteChanges => ({
  me, isLocked, people: [], onMention: nothing, write: () => true, answer: () => true, rewrite: () => true, colour: nothing, toStep: nothing, toFree: nothing, close: nothing, openAgain: nothing, remove: nothing,
})
const page = (shown: PackageNote, does: NoteChanges | null, isHere = true) => html(<NotePanel note={shown} picture={picture} isHere={isHere} draftsOf="x" changes={does} onClose={nothing} back={null} />)
const has = (text: string, ...names: string[]) => names.map((name) => text.includes(name))
const EVERYTHING = ['data-note-rewrite', 'data-note-place', 'data-note-colour-choice', 'data-note-close=""', 'data-note-delete', 'data-comment-input']

describe('the page of a note', () => {
  test('its author has everything, somebody else not the text, and who only reads has nothing', () => {
    expect(has(page(note(), changes()), ...EVERYTHING)).toEqual([true, true, true, true, true, true])
    expect(has(page(note(), changes('Mia')), ...EVERYTHING)).toEqual([false, true, true, true, true, true])
    expect(has(page(note(), null), ...EVERYTHING)).toEqual([false, false, false, false, false, false])
  })
  test('HTML is a text, and Markdown is not', () => {
    const shown = page(note(), null)
    expect(shown).toContain('<strong')
    expect(shown).toContain('&lt;b&gt;right&lt;/b&gt;')
  })
  test('a closed one says who and when, and can be opened again', () => {
    const shown = page(note({ closed: { by: 'Mia Member', on: '2026-12-29' } }), changes())
    expect(shown).toContain('Closed by Mia Member on Dec 29, 2026')
    expect(has(shown, 'data-note-open-again', 'data-note-close=""')).toEqual([true, false])
  })
  test('one whose step or whole workflow is gone says so, and offers the steps that are there', () => {
    const gone = page(note({ at: { workflow: 'refund', step: 'was-here' } }), changes())
    expect(gone).toContain('The step “was-here” is gone')
    expect(gone).toContain('<option value="step invoice">')
    expect(page(note({ at: { workflow: 'old', step: 'a' } }), changes(), false)).toContain('The workflow “old” is gone')
  })
  test('while a question is open nothing can be pressed, and a full note takes no more answers', () => {
    expect(page(note(), changes('Eddie Editor', true)).match(/disabled=""/g)!.length).toBeGreaterThan(4)
    const full = page(note({ answers: Array.from({ length: PACKAGE_LIMITS.noteAnswers }, () => ({ text: 'a', by: 'b', on: '2026-12-28' })) }), changes())
    expect(full).toContain('This note has 100 answers')
    expect(full).not.toContain('data-comment-input')
  })
  test('a new one, one too many, one that is gone and one that cannot be read', () => {
    const fresh = (isFull: boolean) => html(<NewNotePanel draft={note()} isFull={isFull} picture={picture} draftsOf="x" changes={changes()} onColour={nothing} onStep={nothing} onFree={nothing} onClose={nothing} />)
    expect(has(fresh(false), 'data-comment-input', 'value="step invoice" selected=""')).toEqual([true, true])
    expect(has(fresh(true), 'data-comment-input', 'This project has 500 notes')).toEqual([false, true])
    expect(html(<NoteGonePanel broken={null} onClose={nothing} />)).toContain('Somebody deleted it')
    expect(html(<NoteGonePanel broken="notes/a.yaml" onClose={nothing} />)).toContain('notes/a.yaml')
  })
})

describe('the list', () => {
  const place = (shown: PackageNote) => ({ words: 'step' in shown.at ? shown.at.step : 'free', isGone: false })
  const list = (notes: PackageNote[], mayWrite = true) => html(<NotesList notes={notes} placeOf={place} mayWrite={mayWrite} onOpen={nothing} onClose={nothing} />)
  test('without a note it says what to do first, but not to who only reads', () => {
    expect(list([])).toContain('Press “Note” below the picture')
    expect(list([], false)).not.toContain('Press “Note”')
  })
  test('one note, a search from six on, and the closed ones folded in', () => {
    expect(has(list([note()]), '1 open note', 'data-find-note', '<details')).toEqual([true, false, false])
    const many = list([...Array.from({ length: 5 }, (_, n) => note({ id: `n${n}` })), note({ id: 'done', closed: { by: 'a', on: '2026-12-29' } })])
    expect(has(many, '5 open notes', 'data-find-note', 'One closed note', '<details open')).toEqual([true, true, true, false])
    expect(list([note({ closed: { by: 'a', on: '2026-12-29' } })])).toMatch(/<details[^>]* open=""/)
  })
  test('a row has the words without the signs of Markdown, and how many answered', () => {
    const row = html(<NoteRow note={note({ answers: [{ text: 'a', by: 'b', on: '2026-12-28' }] })} place={null} onOpen={nothing} />)
    expect(has(row, 'Is this &lt;b&gt;right&lt;/b&gt;?', 'One answer', '**')).toEqual([true, true, false])
  })
})
