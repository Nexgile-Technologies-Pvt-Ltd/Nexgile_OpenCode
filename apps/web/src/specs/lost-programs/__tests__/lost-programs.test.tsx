/**
 * DBR-10 in the web app: what is still to be looked at, in words; how a session ended; the forms of a program and a screen; the
 * boxes that cover customer data; the cards with what nobody accepted and what no page said; a rule's source and the features
 * page. Rendered with `react-dom/server` and the real English strings; the requests, the covers in the uploaded file and the
 * dialogs run in the browser (`e2e/specs/specs-lost-programs.e2e.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { LOST_PROGRAM_LIMITS as L, PlatformApiError, PROGRAM_FIELD_KINDS, PROGRAM_SESSION_ERRORS, WANTED_KINDS, type LostProgram, type ProgramScreenJson } from '@nexgile/platform-client'
import { wantedThings } from '@nexgile/spec-model/program-screens'
import { en, render, textOf } from '../../__tests__/fixtures'
import { source } from '../../sources/__tests__/fixtures'
import { observationHref, SourceItem } from '../../sources/SourceList'
import { boxAfterKey, boxBetween, pixelsOf, type Box } from '../cover'
import { AboutPanel, DocumentPanel } from '../LostProgramPage'
import { ProgramRow } from '../LostProgramsPage'
import { emptyButton, emptyField, emptyMessage, FIELD_KIND_KEYS, lostProblem, marksOf, programBody, programFaults, programForm, programProblemField, readsAgain, screenBody, screenFaults, screenForm, sessionLive, sessionWords, WANTED_ACTION_KEYS, wantedWords, type ProgramForm, type ScreenForm, type Words } from '../model'
import { QuestionsPanel, ScreenCard, SessionPanel, WantedPanel, type ScreenActions } from '../parts'
import { Cover, pictureFault } from '../PictureDialog'
import { EDDIE, head, id, note, picture, program, screen, session, T0, tried, want } from './fixtures'

const noop = () => undefined
const said = (words: Words | null | undefined) => (words ? en(words.key, words.values) : null)
const refusal = (code: string, details: Record<string, unknown> = {}, status = 409) => new PlatformApiError({ status, code: code as never, message: 'no', details })
const faultsOf = (faults: ReadonlyMap<string, Words>) => Object.fromEntries([...faults].map(([at, words]) => [at, said(words)]))

describe('in words', () => {
  test('every kind of entry, field and action has its words', () => {
    expect(PROGRAM_FIELD_KINDS.map((k) => en(FIELD_KIND_KEYS[k]))).toEqual(['Text', 'Number', 'Date', 'Choice', 'Yes or no', 'File', 'Something else'])
    expect(WANTED_KINDS.map((k) => en(WANTED_ACTION_KEYS[k]))).toEqual(WANTED_KINDS.map((k) => ({ start: 'Add a screen', screen: 'Describe it', leads: 'Say where', limit: 'Add a tried value', empty: 'Add a tried value', picture: 'Add a picture' })[k]))
  })
  test('what is still to be looked at names the screen, the field and the side of the limit', () => {
    const of = (over: Parameters<typeof want>[0]) => said(wantedWords(want(over), 'New invoice'))
    expect(of({ kind: 'start', screenId: null, name: null, missing: null })).toBe('The first screen of the program')
    expect(of({ kind: 'screen', name: 'Refund', missing: null })).toBe('The screen “Refund”, which “New invoice” leads to')
    expect(of({ kind: 'leads', name: 'Cancel', missing: null })).toBe('Where the button “Cancel” on “New invoice” leads')
    expect(of({ missing: 'both' })).toBe('The limit of “Amount” on “New invoice”: a value it takes, and one it refuses')
    expect(of({ missing: 'taken' })).toBe('The limit of “Amount” on “New invoice”: a value it takes')
    expect(of({ missing: 'refused' })).toBe('The limit of “Amount” on “New invoice”: a value it refuses')
    expect(of({ missing: 'larger' })).toBe('The largest number that “Amount” on “New invoice” takes: no large one was tried')
    expect(of({ kind: 'empty', missing: null })).toBe('What happens when “Amount” on “New invoice” is left empty')
    expect(of({ kind: 'picture', name: null, missing: null })).toBe('A picture of “New invoice”')
    // a name with markup is text
    expect(said(wantedWords(want({ name: '<b>&</b>' }), 'A “B”'))).toContain('“<b>&</b>” on “A “B””')
  })
  test('the list that is made from the screens names every button, field and screen that it is about', () => {
    const seen = { id: id(1), number: 1, name: '主菜单', fields: [{ name: '金额', kind: 'number' as const, maxLength: 6, options: [] }], buttons: [{ name: '1 开票 Invoice', leadsTo: null }, { name: '2 退票', leadsTo: '退票 Refund' }], messages: [], hasPicture: false, tries: [] }
    expect(wantedThings([seen]).map((w) => said(wantedWords(w, seen.name)))).toEqual([
      'Where the button “1 开票 Invoice” on “主菜单” leads',
      'The screen “退票 Refund”, which “主菜单” leads to',
      'The limit of “金额” on “主菜单”: a value it takes, and one it refuses',
      'What happens when “金额” on “主菜单” is left empty',
      'A picture of “主菜单”',
    ])
  })
  test('every way a session ends has a sentence, and who stopped it is named', () => {
    const sentences = PROGRAM_SESSION_ERRORS.map((error) => said(sessionWords(session({ status: error === 'stopped' ? 'stopped' : 'failed', error })))!)
    expect(new Set(sentences).size).toBe(PROGRAM_SESSION_ERRORS.length)
    for (const s of sentences) expect(s).not.toMatch(/specs\.|\{\{/)
    expect(said(sessionWords(session({ status: 'stopped', error: 'stopped', stoppedBy: EDDIE })))).toBe('Eddie Editor stopped the agent. What it had found is kept.')
    expect(said(sessionWords(session({ status: 'failed', error: 'cost_limit' })))).toContain('its limit of $5.00.')
    expect((['queued', 'running', 'done'] as const).map((status) => said(sessionWords(session({ status }))))).toEqual(['The agent starts soon.', 'The agent goes through the program. What it finds appears below.', 'The agent has finished. What it found becomes rules once a person has accepted it.'])
    expect((['queued', 'running', 'done', 'failed', 'stopped'] as const).map((status) => sessionLive(session({ status })))).toEqual([true, true, false, false, false])
  })
  test('the page reads again while the agent works, and until what it named is compared with the pages', () => {
    expect(readsAgain(program())).toBe(false)
    expect(readsAgain(program({ session: session({ status: 'queued' }) }))).toBe(true)
    expect(readsAgain(program({ session: session(), screens: [screen()] }))).toBe(false)
    expect(readsAgain(program({ session: session(), screens: [screen({ checking: true })] }))).toBe(true)
  })
  test('each refusal says what can be done, and those that show an old page read it again', () => {
    const conflict = (reason: string) => lostProblem(refusal('conflict', { reason }))
    expect(said(conflict('name_taken'))).toBe('This project already has a program with this name.')
    expect(said(conflict('screen_name_taken'))).toBe('This program already has a screen with this name.')
    expect(said(conflict('production_address'))).toContain('belongs to the real system')
    expect(said(conflict('session_running'))).toContain('Wait until it has finished')
    for (const reason of ['not_a_test_system', 'screen_empty', 'nothing_new', 'document_locked', 'document_changed']) expect(said(conflict(reason)), reason).not.toMatch(/specs\.|\{\{/)
    for (const limit of ['lost_programs', 'lost_program_screens', 'lost_program_tries', 'lost_program_notes']) expect(said(lostProblem(refusal('limit_reached', { limit }, 422))), limit).toMatch(/has \d+ /)
    expect(said(lostProblem(refusal('feature_disabled', { flag: 'specs.lost_programs' }, 403)))).toBe('Programs without source are turned off for now.')
    expect(said(lostProblem(refusal('feature_disabled', { flag: 'specs.tests_agent' }, 403)))).toBe('The test agent is turned off for now.')
    expect(lostProblem(refusal('version_conflict')).stale).toBe(true)
    expect(lostProblem(refusal('not_found', {}, 404))).toMatchObject({ stale: true, gone: true })
    expect(said(lostProblem(refusal('invalid_agent_run', {}, 422)))).toContain('no address a browser can open')
    // the host is not allowed for the agent's machine: the owner's settings are linked
    expect(lostProblem(refusal('host_not_allowed', { host: 'invoices.test' }, 422)).key).toStartWith('specs.')
    // a reason that is a name of Object's own is not one of these
    expect(conflict('constructor').key).not.toContain('lostPrograms')
  })
})

describe('the form of a program', () => {
  const form = (over: Partial<ProgramForm> = {}): ProgramForm => ({ ...programForm(null), name: 'Invoices', ...over })
  test('an address needs the word of a person that it is a test system; without one the program is known from pictures', () => {
    expect(faultsOf(programFaults(form()))).toEqual({})
    expect(faultsOf(programFaults(form({ testAddress: 'https://invoices.test' })))).toEqual({ isTest: 'Say that this is a test system. On the real system, nothing may be tried.' })
    expect(faultsOf(programFaults(form({ testAddress: 'https://invoices.test', isTest: true })))).toEqual({})
    expect(faultsOf(programFaults(form({ testAddress: '   ' })))).toEqual({})
  })
  test('the longest texts go in, one character more does not', () => {
    const at = (n: number): Partial<ProgramForm> => ({ name: 'x'.repeat(L.nameChars + n), about: 'x'.repeat(L.aboutChars + n), testAddress: 'x'.repeat(L.addressChars + n), isTest: true, production: Array.from({ length: L.production + n }, (_, i) => `https://p${i}.example`).join('\n') })
    expect(faultsOf(programFaults(form(at(0))))).toEqual({})
    expect(faultsOf(programFaults(form(at(1))))).toEqual({ name: 'Use 200 characters or fewer.', about: 'Use 2,000 characters or fewer.', testAddress: 'Use 2,048 characters or fewer.', production: 'Enter 20 or fewer.' })
    expect(faultsOf(programFaults(form({ name: '  ' })))).toEqual({ name: 'Enter the name of the program.' })
  })
  test('what is sent is trimmed, one address a line, none twice', () => {
    expect(programBody(form({ name: ' Rechnung 98 🙂 ', about: ' ', production: ' https://a.example \n\nhttps://A.example\nhttps://b.example' }))).toEqual({ name: 'Rechnung 98 🙂', about: null, testAddress: null, isTest: false, production: ['https://A.example', 'https://b.example'] })
    expect(programForm(program())).toEqual({ name: 'Invoices 98', about: 'Prints the invoices.', testAddress: 'https://invoices.test/', isTest: true, production: 'https://invoices.example.com/' })
  })
  test('a refused program says it at the field', () => {
    expect(['name_taken', 'production_address', 'not_a_test_system', 'other'].map((reason) => programProblemField(refusal('conflict', { reason })))).toEqual(['name', 'testAddress', 'isTest', null])
    expect(programProblemField(refusal('validation_failed', [{ path: 'body.production', message: 'no' }] as never, 400))).toBe('production')
  })
})

describe('the form of a screen', () => {
  const form = (over: Partial<ScreenForm> = {}): ScreenForm => ({ ...screenForm(null, 'Menu'), ...over })
  test('takes over what is known, and sends it back unchanged', () => {
    const s = screen()
    expect(screenBody(screenForm(s))).toEqual({ name: s.name, place: s.place, fields: s.fields, buttons: s.buttons, messages: s.messages })
    expect(screenBody(form())).toEqual({ name: 'Menu', place: null, fields: [], buttons: [], messages: [] })
  })
  test('a row that nobody wrote into is left out; one that is half filled asks for its name', () => {
    expect(faultsOf(screenFaults(form({ fields: [emptyField(1)], buttons: [emptyButton(1)], messages: [emptyMessage(1)] })))).toEqual({})
    expect(screenBody(form({ fields: [emptyField(1)], buttons: [emptyButton(1)], messages: [emptyMessage(1)] }))).toMatchObject({ fields: [], buttons: [], messages: [] })
    expect(faultsOf(screenFaults(form({ name: '', fields: [{ ...emptyField(4), maxLength: '6' }], buttons: [{ ...emptyButton(5), leadsTo: 'Menu' }], messages: [{ ...emptyMessage(6), when: 'Save' }] })))).toEqual({
      name: 'Enter the name of the screen.',
      'field-4-name': 'Enter a name, or take the row away.',
      'button-5-name': 'Enter a name, or take the row away.',
      'message-6-text': 'Enter the message, or take the row away.',
    })
  })
  test('how many characters go in is a whole number from 1 on, and only of a text or a number', () => {
    const at = (maxLength: string, kind: 'text' | 'date' = 'text') => faultsOf(screenFaults(form({ fields: [{ ...emptyField(1), name: 'A', kind, maxLength }] })))
    for (const ok of ['', ' 1 ', '10000000']) expect(at(ok), ok).toEqual({})
    for (const wrong of ['0', '-1', '1.5', '10000001', 'six', '1e3']) expect(at(wrong), wrong).toEqual({ 'field-1-maxLength': 'Enter a whole number from 1 to 10,000,000.' })
    // left over from before its type was changed
    expect(at('six', 'date')).toEqual({})
    expect(screenBody(form({ fields: [{ ...emptyField(1), name: 'A', kind: 'date', maxLength: '6', options: 'x' }] })).fields).toEqual([{ name: 'A', kind: 'date', maxLength: null, options: [] }])
  })
  test('the same name twice, also in other letters, is said at the second', () => {
    const f = (n: number, name: string) => ({ ...emptyField(n), name })
    expect(faultsOf(screenFaults(form({ fields: [f(1, 'Amount'), f(2, 'Total'), f(3, ' amount ')] })))).toEqual({ 'field-3-name': 'This is there twice.' })
    expect(faultsOf(screenFaults(form({ messages: [{ id: 1, text: 'No.', when: 'a' }, { id: 2, text: 'No.', when: 'b' }] })))).toEqual({ 'message-2-text': 'This is there twice.' })
  })
  test('the choices of a field: one a line, none twice, 50 of them', () => {
    const of = (options: string) => form({ fields: [{ ...emptyField(1), name: 'Currency', kind: 'choice', options }] })
    expect(screenBody(of(' EUR \nUSD\n\neur')).fields![0]!.options).toEqual(['eur', 'USD'])
    expect(faultsOf(screenFaults(of(Array.from({ length: 50 }, (_, i) => `C${i}`).join('\n'))))).toEqual({})
    expect(faultsOf(screenFaults(of(Array.from({ length: 51 }, (_, i) => `C${i}`).join('\n'))))).toEqual({ 'field-1-options': 'Enter 50 or fewer.' })
    expect(faultsOf(screenFaults(of('x'.repeat(201))))).toEqual({ 'field-1-options': 'Use 200 characters or fewer.' })
  })
})

describe('covering a picture', () => {
  const box: Box = { id: 1, x: 0.4, y: 0.4, width: 0.2, height: 0.1 }
  test('a drag from any corner makes a box inside the picture; a press alone makes none', () => {
    expect(boxBetween(1, { x: 0.6, y: 0.5 }, { x: 0.4, y: 0.25 })).toEqual({ id: 1, x: 0.4, y: 0.25, width: 0.6 - 0.4, height: 0.25 })
    expect(boxBetween(1, { x: 0.5, y: 0.5 }, { x: 3, y: -2 })).toEqual({ id: 1, x: 0.5, y: 0, width: 0.5, height: 0.5 })
    expect(boxBetween(1, { x: 0.5, y: 0.5 }, { x: 0.5, y: 0.9 })).toBeNull()
    expect(boxBetween(1, { x: 2, y: 2 }, { x: 3, y: 3 })).toBeNull()
  })
  test('the arrow keys move it and with Shift size it, never out of the picture; other keys do nothing', () => {
    expect(boxAfterKey(box, 'ArrowLeft', false)!.x).toBeCloseTo(0.39)
    expect(boxAfterKey(box, 'ArrowDown', false, true)!.y).toBeCloseTo(0.45)
    expect(boxAfterKey(box, 'ArrowRight', true)!.width).toBeCloseTo(0.21)
    expect(boxAfterKey({ ...box, x: 0 }, 'ArrowLeft', false)!.x).toBe(0)
    expect(boxAfterKey({ ...box, x: 0.8 }, 'ArrowRight', false)!.x).toBeCloseTo(0.8)
    expect(boxAfterKey({ ...box, height: 0.01 }, 'ArrowUp', true)!.height).toBe(0.01)
    expect(boxAfterKey({ ...box, x: 0.8 }, 'ArrowRight', true, true)!.width).toBeCloseTo(0.2)
    expect(boxAfterKey(box, 'Enter', false)).toBeNull()
  })
  test('in pixels it covers a little more, never less, and never past the edge', () => {
    expect(pixelsOf({ id: 1, x: 0.101, y: 0.101, width: 0.1, height: 0.1 }, 99, 99)).toEqual({ x: 9, y: 9, width: 11, height: 11 })
    expect(pixelsOf({ id: 1, x: 0, y: 0, width: 1, height: 1 }, 801, 601)).toEqual({ x: 0, y: 0, width: 801, height: 601 })
    for (const [w, h] of [[1, 1], [7, 3], [1920, 1080]] as const) {
      const at = pixelsOf(box, w, h)
      expect(at.x).toBeLessThanOrEqual(box.x * w)
      expect(at.x + at.width).toBeGreaterThanOrEqual((box.x + box.width) * w - 1e-9)
      expect(at.y + at.height).toBeLessThanOrEqual(h)
    }
  })
  test('each cover is a button with a number, black, where it was drawn', () => {
    const html = render(createElement(Cover, { url: 'blob:x', name: 'invoice.png', boxes: [box, { ...box, id: 2, x: 0 }], busy: false, onBoxes: noop, onImage: noop, onBroken: noop }))
    expect([...html.matchAll(/aria-label="(Cover \d+)"/g)].map((m) => m[1])).toEqual(['Cover 1', 'Cover 2'])
    expect(html).toContain('left:40%;top:40%;width:20%;height:10%;background-color:#000')
    expect(html).toContain('alt="invoice.png"')
  })
  test('only pictures and recordings, not empty, up to their limits', () => {
    const f = (name: string, type: string, size = 100) => said(pictureFault({ name, type, size }))
    expect(said(pictureFault(null))).toBe('Choose a picture or a recording.')
    for (const [name, type] of [['a.png', 'image/png'], ['a.JPG', 'image/jpeg'], ['a.webp', ''], ['a.mp4', 'video/mp4'], ['a.webm', 'video/webm']] as const) expect(f(name, type), name).toBeNull()
    for (const [name, type] of [['a.svg', 'image/svg+xml'], ['a.pdf', 'application/pdf'], ['a.html', 'text/html'], ['a.mov', 'video/quicktime'], ['a', '']] as const) expect(f(name, type), name).toContain('This is not a picture or a recording.')
    expect(f('a.png', 'image/png', 0)).toBe('This file is empty. Choose another one.')
    // the photo of a telephone is made smaller, up to what a browser can open
    for (const [name, type] of [['a.png', 'image/png'], ['IMG_0001.HEIC', '']] as const) expect(f(name, type, 11 * 1024 * 1024), name).toBeNull()
    expect(f('a.png', 'image/png', 81 * 1024 * 1024)).toBe('This file is too large. Choose one up to 10 MB.')
    expect(f('a.mp4', 'video/mp4', 11 * 1024 * 1024)).toBeNull()
  })
})

const ACTIONS: ScreenActions = { onAccept: noop, onChange: noop, onPicture: noop, onTry: noop, onDelete: noop, onDeleteTry: noop, onDeletePicture: noop }
const card = (s: ProgramScreenJson, over: Partial<{ mayEdit: boolean; mayWrite: boolean; mayTry: boolean; open: boolean }> = {}) =>
  render(createElement(ScreenCard, { screen: s, mayEdit: true, mayWrite: true, mayTry: true, busy: false, open: true, onOpen: noop, actions: ACTIONS, ...over }))
const buttonsOf = (html: string) => [...html.matchAll(/data-lost-(accept|change|add-picture|add-try|delete-screen)=/g)].map((m) => m[1])
const badges = (html: string) => [...html.matchAll(/data-lost-badge="(\w+)"/g)].map((m) => m[1])

describe('a screen', () => {
  test('shows its fields with type and length, where its buttons lead, its messages and what was tried', () => {
    const html = card(screen({ tries: [tried(), tried({ id: id(301), value: '', answer: null, taken: true, pictureId: id(900) }), tried({ id: id(302), value: '999999', taken: true, answer: null, pictureId: id(901) })], pictures: [picture()] }))
    const text = textOf(html)
    expect(text).toContain('2 fields, 1 button, 1 message, and 3 values')
    expect(text).toMatch(/Amount\s+Number, up to 6 characters/)
    expect(text).toMatch(/Currency\s+Choice: EUR\s*, USD/)
    expect(text).toMatch(/Save\s+opens “Invoice saved”/)
    expect(text).toMatch(/Enter an amount\.\s+When: Save without an amount/)
    expect(text).toMatch(/Amount\s+1000000\s+Refused\s+The amount is too large\./)
    expect(text).toMatch(/Amount\s+left empty\s+Taken/)
    // a picture that was deleted is no link
    expect(html.split('>Picture</a>').length - 1).toBe(1)
    expect(badges(html)).toEqual(['accepted'])
    expect(buttonsOf(html)).toEqual(['change', 'add-picture', 'add-try', 'delete-screen'])
  })
  test('has a sign that it opens and closes, which its line in a row of its own would lose', () => {
    expect(card(screen(), { open: false }).split('</summary>')[0]).toMatch(/<svg[^>]*group-open:rotate-180/)
  })
  test('what came since it was accepted and what no page said are marked by word', () => {
    const s = screen({ byAgent: true, waits: true, added: ['Currency', 'Save → Invoice saved'], missing: ['Amount: 6', 'enter AN amount.'], tries: [tried({ waits: true }), tried({ id: id(301), missing: true })] })
    const html = card(s)
    expect(badges(html).filter((b) => b === 'missing').length).toBeGreaterThanOrEqual(1)
    expect(textOf(html)).toContain('Not seen on any page')
    expect(textOf(html)).toContain('2 things that the agent named here were not found on any page. They become no rules')
    expect(buttonsOf(html)[0]).toBe('accept')
    // several screens wait at once: each button says which one it accepts
    expect(html).toMatch(new RegExp(`aria-label="Accept what was seen: ${s.name}"[^>]*data-lost-accept`))
    const marks = marksOf(s)
    expect([marks.of('Currency'), marks.of('Amount'), marks.of('Enter an amount.')]).toEqual(['new', null, 'missing'])
  })
  test('is not accepted while it is compared with the pages, and not while there is nothing on it but a picture', () => {
    expect(badges(card(screen({ waits: true, checking: true })))[0]).toBe('checking')
    expect(buttonsOf(card(screen({ waits: true, checking: true })))).not.toContain('accept')
    const only = card(screen({ waits: true, acceptedAt: null, acceptedBy: null, fields: [], buttons: [], messages: [], pictures: [picture()] }))
    expect(textOf(only)).toContain('There is only a picture of this screen so far. Describe what it shows.')
    expect(buttonsOf(only)).toEqual(['change', 'add-picture', 'delete-screen'])
    expect(buttonsOf(card(screen({ waits: false, tries: [tried({ waits: true })] })))).toContain('accept')
  })
  test('a reader changes nothing; while the feature is off, whoever edits only deletes; no value is tried on the real system', () => {
    const s = screen({ waits: true, tries: [tried()], pictures: [picture()] })
    expect(card(s, { mayEdit: false, mayWrite: false, mayTry: false })).not.toContain('<button')
    const off = card(s, { mayWrite: false, mayTry: false })
    expect(buttonsOf(off)).toEqual(['delete-screen'])
    expect(off.match(/<button/g)!.length).toBe(3)
    expect(buttonsOf(card(s, { mayTry: false }))).not.toContain('add-try')
  })
  test('pictures load only once the card is open; a recording plays in place', () => {
    const s = screen({ pictures: [picture(), picture({ id: id(901), name: 'walk.webm', contentType: 'video/webm' })] })
    expect(card(s, { open: false })).not.toMatch(/<img|<video/)
    const html = card(s)
    expect(html.match(/<img/g)!.length).toBe(1)
    expect(html).toMatch(/<video[^>]*preload="none"/)
    expect(html).toContain('aria-label="Open invoice.png in a new tab"')
  })
  test('texts of the program are text, in any script', () => {
    const html = card(screen({ name: '<script>x</script>', messages: [{ text: 'المبلغ مطلوب <b>', when: null }], place: 'Menü › Rechnung 🙂' }))
    expect(html).not.toContain('<script>')
    expect(textOf(html)).toContain('المبلغ مطلوب <b>')
  })
})

describe('the page', () => {
  const panel = (over: Partial<LostProgram> = {}) => render(createElement(SessionPanel, { program: program(over), busy: false, onStart: noop, onStop: noop }))
  test('the agent is started only where it may be, and stopped by whoever edits', () => {
    expect(panel()).toContain('data-lost-start')
    expect(textOf(panel())).toContain('Start the agent')
    expect(textOf(panel({ session: session() }))).toContain('Start the agent again')
    const running = panel({ session: session({ status: 'running' }), mayStart: false })
    expect(running).toContain('data-lost-stop')
    expect(running).not.toContain('data-lost-start')
    expect(panel({ session: session({ status: 'running' }), mayStart: false, mayEdit: false })).not.toContain('<button')
    expect(textOf(panel({ mayStart: false }))).toContain('The agent cannot be started now')
    // on the real system the page says why above, and a program of pictures has nothing to open
    expect(textOf(panel({ mayStart: false, onProduction: true }))).not.toContain('The agent cannot be started now')
    expect(textOf(panel({ mayStart: false, kind: 'pictures', testAddress: null, test: null }))).toContain('This program has no address the agent could open.')
  })
  test('what a start costs at most stands beside it, and only there', () => {
    expect(textOf(panel({ mostUsd: 5 }))).toContain('This costs $5 at most.')
    expect(textOf(panel())).not.toContain('at most')
    expect(textOf(panel({ mostUsd: 5, session: session({ status: 'running' }) }))).not.toContain('at most')
    expect(en(lostProblem({ code: 'quota_exceeded', status: 402, message: 'refused', details: { limitKey: 'specs.agent.daily_cost', raisable: true } }).key)).toContain("reached today's cost limit")
  })
  test('how the last session ended, what it found, what it cost and who started it', () => {
    const text = textOf(panel({ session: session({ screens: 1, tries: 14 }) }))
    for (const part of ['The agent has finished.', 'Described: 1 screen. Tried: 14 values.', 'Cost: $0.42.', 'Started by Eddie Editor,']) expect(text).toContain(part)
    // an account that was deleted, and a session of a model that nobody entered a price for
    const other = textOf(panel({ session: session({ startedBy: null, costUsd: 0 }) }))
    expect(other).toContain('Cost: not known.')
    expect(other).not.toContain('$')
    expect(other).not.toContain('Started by')
    // one that ended before the agent did anything has no cost at all
    expect(textOf(panel({ session: session({ status: 'failed', error: 'lost', costUsd: 0 }) }))).not.toContain('Cost')
  })

  const list = (over: Partial<LostProgram> = {}) => render(createElement(WantedPanel, { program: program(over), busy: false, onDo: noop, onAside: noop, onWish: noop, onNote: noop, onBack: noop }))
  test('what is still to be looked at: wishes first, 15 entries, and what was set aside with who and why', () => {
    expect(textOf(list())).toContain('Nothing is open.')
    const many = Array.from({ length: 20 }, (_, n) => want({ key: `k${n}`, name: `Field ${n}` }))
    const html = list({ wanted: many, wantedInAll: 20, screens: [screen()], notes: [note({ kind: 'wish', text: 'The year-end run' }), note({ id: id(701), kind: 'aside', key: 'x', text: 'Nobody uses it', byAgent: false }), note({ id: id(702), kind: 'wish', text: 'The menu', doneAt: T0, doneBy: EDDIE })] })
    expect(html.match(/data-lost-want="/g)!.length).toBe(15)
    expect(html.indexOf('The year-end run')).toBeLessThan(html.indexOf('Field 0'))
    const text = textOf(html)
    for (const part of ['21 things are open.', 'Show 5 more', '2 done or set aside', 'Set aside: Nobody uses it', 'Done: The menu', 'Eddie Editor,']) expect(text).toContain(part)
    expect(html).toContain('aria-label="Set aside: The limit of “Field 0” on “New invoice”: a value it takes"')
    // the first screen cannot be set aside
    expect(list({ wanted: [want({ kind: 'start', screenId: null, name: null, missing: null })], wantedInAll: 1 })).not.toContain('data-lost-aside')
    expect(list({ mayEdit: false, wanted: many, wantedInAll: 20, notes: [note({ kind: 'wish' })] }).match(/<button/g)!.length).toBe(1)
  })
  test('questions: who asked, the answer, and what each person may do', () => {
    const of = (notes: ReturnType<typeof note>[], mayEdit = true, mayWrite = mayEdit) => render(createElement(QuestionsPanel, { notes, mayEdit, mayWrite, busy: false, onAsk: noop, onAnswer: noop, onReopen: noop, onDelete: noop }))
    expect(textOf(of([]))).toContain('No question yet.')
    // wishes are not questions
    expect(of([note({ kind: 'wish' })])).toContain('data-lost-questions="0"')
    const answered = note({ answer: 'Only the accounts department.\nSince 2003.', doneAt: T0, doneBy: EDDIE })
    expect(textOf(of([answered]))).toContain('Answer by Eddie Editor: Only the accounts department.')
    expect(textOf(of([note({ byAgent: true, by: null })]))).toContain('The agent,')
    expect(of([answered], false)).not.toContain('<button')
    expect(of([answered], true, false).match(/<button/g)!.length).toBe(1)
  })
  test('the document: nothing to write, to be written, new rules, up to date', () => {
    const doc = (over: Partial<LostProgram> = {}) => render(createElement(DocumentPanel, { program: program(over), href: '/o/acme/specs/PAY/features/invoices-98', busy: false, onWrite: noop }))
    expect(textOf(doc())).toContain('There is nothing to write yet')
    expect(doc()).not.toContain('<button')
    expect(textOf(doc({ rules: 1 }))).toContain('1 rule can be written from the accepted screens.')
    expect(textOf(doc({ rules: 9 }))).toContain('Write the document')
    const written = { id: id(800), name: 'invoices-98', title: 'Invoices 98', waiting: 2 }
    expect(textOf(doc({ rules: 9, document: written }))).toContain('2 new rules are not in the document yet. Open “Invoices 98”')
    expect(textOf(doc({ rules: 9, document: written }))).toContain('Suggest what is new')
    expect(textOf(doc({ rules: 9, document: { ...written, waiting: 0 } }))).toContain('Everything that was accepted is in the document')
    for (const over of [{ mayEdit: false }, { enabled: false }]) expect(doc({ rules: 9, ...over })).not.toContain('<button')
  })
  test('about: the source is lost, who called it a test system, and a warning when it is the real one', () => {
    const about = (over: Partial<LostProgram> = {}) => render(createElement(AboutPanel, { program: program(over), onChange: noop, onDelete: noop }))
    const text = textOf(about())
    for (const part of ['The source of this program is lost.', 'https://invoices.test/', 'Eddie Editor said on', 'Real system, never opened: https://invoices.example.com/']) expect(text).toContain(part)
    expect(about()).not.toContain('data-lost-on-production')
    expect(textOf(about({ onProduction: true }))).toContain('This address belongs to the real system. The agent does not open it')
    expect(about({ mayEdit: false })).not.toContain('<button')
    expect(about({ enabled: false }).match(/<button/g)!.length).toBe(1)
  })
  test('the list says what waits, how it is known, and that the agent works', () => {
    const row = (over = {}) => textOf(render(createElement(ProgramRow, { program: head(over), href: '/x' })))
    expect(row()).toContain('6 screens, 2 wait to be accepted, and 1 open question')
    expect(row({ waiting: 0, questions: 0, screens: 0 })).toContain('0 screens It has web pages.')
    expect(row({ running: true, kind: 'pictures' })).toMatch(/The agent looks at it now.*It is known from pictures/)
    expect(row({ createdBy: null })).toMatch(/Added on /)
  })
})

describe('as the source of a rule', () => {
  const PATH = '/o/acme/specs/PAY/features/invoices-98'
  const seen = (over = {}) => source({ kind: 'observation', name: 'Invoices 98: New invoice', quote: 'The value “1000000” was refused.', fileId: null, fileVersion: null, fileState: null, observation: { program: { id: id(10), name: 'Invoices 98' }, screen: { id: id(100), number: 1, name: 'New invoice' }, pictureId: null }, ...over })
  const item = (s: ReturnType<typeof seen>) => render(createElement(SourceItem, { orgId: id(9), source: s, pathname: PATH, onRemove: null }))
  test('opens at the screen; once that is gone, it says so and keeps the words', () => {
    expect(observationHref(seen(), PATH)).toBe(`/o/acme/specs/PAY/lost-programs/${id(10)}#screen-${id(100)}`)
    expect(observationHref(seen(), '/o/acme/shared/documents/x')).toBeNull()
    expect(item(seen())).toContain(`href="/o/acme/specs/PAY/lost-programs/${id(10)}#screen-${id(100)}"`)
    expect(textOf(item(seen()))).toContain('Seen on a screen of a program whose source is lost')
    const gone = item(seen({ observation: { program: null, screen: null, pictureId: null } }))
    expect(gone).not.toContain('<a ')
    expect(textOf(gone)).toContain('This screen was deleted. What was seen on it stays here.')
    expect(textOf(gone)).toContain('The value “1000000” was refused.')
  })
})
