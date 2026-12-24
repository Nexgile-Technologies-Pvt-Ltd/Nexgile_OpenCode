/**
 * RUN-14 step 6 (E4): page dialogs, file choosers, print requests and field pickers as Browser panel
 * cards, on fakes of Playwright's dialog and file chooser and of the manager.
 *
 * - Each dialog kind is a card the page waits on; the panel's answer and the agent's
 *   (`browser_handle_dialog`) close it with that answer, in the desktop's words (A4a, C26).
 * - A prompt answered by the agent without text gets the page's default; texts are clipped.
 * - Print saves the page as a PDF through the host, on the step rail (C25).
 * - A file card takes only files the host lets through (session folder, workspace); a folder field
 *   and Browse… are refused in the cloud; a refused file leaves the card open (C27).
 * - A field card sets only an option of the list or a value in the field's format (C28).
 * - An answer to a card that was answered or replaced goes nowhere; a navigation drops every card
 *   but a dialog, which holds the page until it is destroyed.
 */

import { describe, expect, test } from 'bun:test'
import {
  BROWSER_FIELD_PICKER_MAX_OPTIONS,
  BROWSER_PAGE_MESSAGE_CHARS,
  BROWSER_PAGE_PROMPT_CHARS,
  type BrowserFieldPickerCard,
  type BrowserStepArtifact,
} from '@nexgile/shared/protocol'
import { pageCardsClosedScript, pageCardsSetFieldScript } from '@nexgile/server-core/browser/page-picker'
import {
  BROWSE_NOT_IN_CLOUD,
  FOLDER_FIELD_NOT_IN_CLOUD,
  PageCards,
  checkFieldValue,
  readOrigin,
  type FileChooserLike,
  type PageCardBrowser,
  type PageDialogLike,
} from '../page-cards'

interface FakeDialog extends PageDialogLike {
  answered: Array<{ accept: boolean; text?: string }>
}

function dialog(type: string, message = '', defaultValue = ''): FakeDialog {
  const answered: FakeDialog['answered'] = []
  return {
    answered,
    type: () => type,
    message: () => message,
    defaultValue: () => defaultValue,
    accept: async (text?: string) => { answered.push({ accept: true, ...(text !== undefined ? { text } : {}) }) },
    dismiss: async () => { answered.push({ accept: false }) },
  }
}

interface FakeChooser extends FileChooserLike {
  set: string[][]
  events: string[]
}

function chooser(field: Partial<{ label: string; accept: string[]; multiple: boolean; directory: boolean; current: string[] }> | Error = {}, multiple = false): FakeChooser {
  const set: string[][] = []
  const events: string[] = []
  return {
    set,
    events,
    isMultiple: () => multiple,
    setFiles: async (files: string[]) => { set.push(files) },
    element: () => ({
      evaluate: async <R>(): Promise<R> => {
        if (field instanceof Error) throw field
        return { accept: [], multiple: false, directory: false, current: [], ...field } as R
      },
      dispatchEvent: async (type: string) => { events.push(type) },
    }),
  }
}

function setup(options: { allowed?: (paths: string[]) => string[] } = {}) {
  const browser: PageCardBrowser = { id: 'b1', url: 'https://shop.example/checkout?token=x', title: 'Checkout' }
  const changed: string[] = []
  const steps: Array<{ label: string; artifact?: BrowserStepArtifact }> = []
  const scripts: string[] = []
  const lines: string[] = []
  let pdfs = 0
  const cards = new PageCards<PageCardBrowser>({
    log: { info: (line: string) => { lines.push(line) }, warn: () => {}, error: () => {} },
    now: () => 1_700_000_000_000,
    changed: b => { changed.push(b.id) },
    noteStep: (_b, label, artifact) => { steps.push({ label, ...(artifact ? { artifact } : {}) }) },
    savePdf: async () => `/session/downloads/Checkout${++pdfs > 1 ? ` (${pdfs})` : ''}.pdf`,
    chooserFiles: async (_b, paths) => {
      if (options.allowed) return options.allowed(paths)
      for (const path of paths) if (!path.startsWith('/session/') && !path.startsWith('/workspace/')) throw new Error(`Access denied: ${path} is outside the session folder and the workspace.`)
      return paths
    },
    evaluate: async (_b, script) => { scripts.push(script); return true },
  })
  return { cards, browser, changed, steps, scripts, lines }
}

const MEMBER = 'Member A'

describe('dialogs (A4a, C26)', () => {
  test('a confirm is a card the page waits on; the panel\'s OK accepts it, by the member', async () => {
    const { cards, browser, changed, lines } = setup()
    const confirm = dialog('confirm', 'Delete everything?')
    cards.onDialog(browser, confirm)
    const card = cards.cardOf(browser)!
    expect(card).toMatchObject({ type: 'dialog', kind: 'confirm', message: 'Delete everything?', origin: 'https://shop.example', since: 1_700_000_000_000 })
    expect(card.id).toMatch(/^dialog-/)
    expect(changed).toEqual(['b1'])
    expect(lines).toContain('[browser-host] page card id=b1 type=dialog kind=confirm')
    // Nothing is answered until someone answers
    expect(confirm.answered).toEqual([])
    expect(await cards.answer(browser, { type: 'dialog', id: card.id, accept: true }, MEMBER)).toEqual({ ok: true, result: 'Member A accepted the confirm dialog (OK).' })
    expect(confirm.answered).toEqual([{ accept: true }])
    expect(cards.cardOf(browser)).toBeNull()
    expect(changed).toEqual(['b1', 'b1'])
    // The agent's next answer says what the person did
    await expect(cards.forAgent(browser, { op: 'dialog', accept: true })).rejects.toThrow('No dialog is open on this page; nothing was answered now. The last one: Member A accepted the confirm dialog (OK).')
  })

  test('the agent answers: confirm, alert, prompt with text and with the page\'s default, beforeunload', async () => {
    const { cards, browser } = setup()
    const cases: Array<[FakeDialog, { accept: boolean; promptText?: string }, string, { accept: boolean; text?: string }]> = [
      [dialog('confirm', 'Sure?'), { accept: false }, 'Dismissed the confirm dialog (Cancel).', { accept: false }],
      [dialog('alert', 'Saved'), { accept: true }, 'Closed the alert.', { accept: true }],
      [dialog('prompt', 'Colour?', 'red'), { accept: true, promptText: 'blue' }, 'Answered the prompt with "blue".', { accept: true, text: 'blue' }],
      [dialog('prompt', 'Colour?', 'red'), { accept: true }, 'Answered the prompt with "red".', { accept: true, text: 'red' }],
      [dialog('prompt', 'Colour?', ''), { accept: true }, 'Answered the prompt with an empty answer.', { accept: true, text: '' }],
      [dialog('prompt', 'Colour?', 'red'), { accept: false }, 'Cancelled the prompt.', { accept: false }],
      [dialog('beforeunload', 'ignored'), { accept: true }, 'Left the page.', { accept: true }],
      [dialog('beforeunload'), { accept: false }, 'Stayed on the page.', { accept: false }],
    ]
    for (const [page, answer, result, given] of cases) {
      cards.onDialog(browser, page)
      expect(await cards.forAgent(browser, { op: 'status' })).toMatchObject({ exists: true, card: { type: 'dialog', kind: page.type() } })
      expect(await cards.forAgent(browser, { op: 'dialog', ...answer })).toEqual({ exists: true, card: null, result })
      expect(page.answered).toEqual([given])
    }
  })

  test('the panel\'s prompt answer is its text, or empty; beforeunload has no message; a prompt default is offered', async () => {
    const { cards, browser } = setup()
    const prompt = dialog('prompt', 'Name?', 'Ravi')
    cards.onDialog(browser, prompt)
    const card = cards.cardOf(browser)!
    expect(card).toMatchObject({ kind: 'prompt', defaultValue: 'Ravi' })
    expect(await cards.answer(browser, { type: 'dialog', id: card.id, accept: true }, MEMBER)).toEqual({ ok: true, result: 'Member A answered the prompt with an empty answer.' })
    expect(prompt.answered).toEqual([{ accept: true, text: '' }])
    const leave = dialog('beforeunload', 'Changes you made may not be saved.')
    cards.onDialog(browser, leave)
    const leaving = cards.cardOf(browser)!
    expect(leaving).toMatchObject({ kind: 'beforeunload', message: '' })
    expect(leaving.id).toMatch(/^leave-/)
    expect(await cards.answer(browser, { type: 'dialog', id: leaving.id, accept: false }, MEMBER)).toEqual({ ok: true, result: 'Member A stayed on the page.' })
  })

  test('long texts are clipped; a dialog type Playwright may add is dismissed without a card', async () => {
    const { cards, browser, changed } = setup()
    cards.onDialog(browser, dialog('prompt', 'm'.repeat(BROWSER_PAGE_MESSAGE_CHARS + 50), 'd'.repeat(BROWSER_PAGE_PROMPT_CHARS + 50)))
    const card = cards.cardOf(browser)!
    expect(card.type === 'dialog' && card.message.length).toBe(BROWSER_PAGE_MESSAGE_CHARS)
    expect(card.type === 'dialog' && card.defaultValue!.length).toBe(BROWSER_PAGE_PROMPT_CHARS)
    const long = dialog('prompt', 'x')
    cards.onDialog(browser, long)
    await cards.forAgent(browser, { op: 'dialog', accept: true, promptText: 'y'.repeat(BROWSER_PAGE_PROMPT_CHARS * 2) })
    expect(long.answered[0]!.text!.length).toBe(BROWSER_PAGE_PROMPT_CHARS)
    const before = changed.length
    const odd = dialog('notification', 'hi')
    cards.onDialog(browser, odd)
    expect(odd.answered).toEqual([{ accept: false }])
    expect(cards.cardOf(browser)).toBeNull()
    expect(changed.length).toBe(before)
  })

  test('the origin is the page\'s, http(s) only, never its path or query', () => {
    expect(readOrigin('https://shop.example/checkout?token=x')).toBe('https://shop.example')
    expect(readOrigin('http://127.0.0.1:8080/a')).toBe('http://127.0.0.1:8080')
    for (const url of ['about:blank', 'file:///etc/passwd', 'data:text/html,x', 'not a url', 42, undefined]) expect(readOrigin(url)).toBeUndefined()
  })
})

describe('stale answers, replaced cards and navigation', () => {
  test('an answer naming another card, or the wrong type, goes nowhere', async () => {
    const { cards, browser } = setup()
    const confirm = dialog('confirm', 'Sure?')
    cards.onDialog(browser, confirm)
    const card = cards.cardOf(browser)!
    expect(await cards.answer(browser, { type: 'dialog', id: 'dialog-old', accept: true }, MEMBER)).toEqual({ ok: false })
    expect(await cards.answer(browser, { type: 'print', id: card.id, action: 'save-pdf' }, MEMBER)).toEqual({ ok: false })
    expect(confirm.answered).toEqual([])
    expect(cards.cardOf(browser)!.id).toBe(card.id)
    // Answered twice from two panels: the second goes nowhere
    expect((await cards.answer(browser, { type: 'dialog', id: card.id, accept: false }, MEMBER)).ok).toBe(true)
    expect(await cards.answer(browser, { type: 'dialog', id: card.id, accept: true }, 'Member B')).toEqual({ ok: false })
    expect(confirm.answered).toEqual([{ accept: false }])
  })

  test('a new card replaces one still open: a dialog left open is dismissed', async () => {
    const { cards, browser, scripts } = setup()
    cards.onFieldPicker(browser, { id: 'f1', kind: 'date', value: '' })
    const first = dialog('confirm', 'first')
    cards.onDialog(browser, first)
    // The field's page side is told its card closed
    expect(scripts).toEqual([pageCardsClosedScript('f1')])
    cards.onDialog(browser, dialog('alert', 'second'))
    expect(first.answered).toEqual([{ accept: false }])
    expect(cards.cardOf(browser)).toMatchObject({ kind: 'alert', message: 'second' })
  })

  test('a picker goes when the person goes on elsewhere in the page; an old one does not take the new one along', async () => {
    const { cards, browser } = setup()
    cards.onFieldPicker(browser, { id: 'f1', kind: 'date', value: '' })
    cards.onFieldPicker(browser, { id: 'f2', kind: 'time', value: '' })
    cards.onFieldPicker(browser, { id: 'f1', left: true })
    expect(cards.cardOf(browser)).toMatchObject({ id: 'f2' })
    cards.onFieldPicker(browser, { id: 'f2', left: true })
    expect(cards.cardOf(browser)).toBeNull()
    // Never a card that is not a picker
    cards.onDialog(browser, dialog('confirm', 'Leave?'))
    cards.onFieldPicker(browser, { id: cards.cardOf(browser)!.id, left: true })
    expect(cards.cardOf(browser)).toMatchObject({ kind: 'confirm' })
  })

  test('a navigation drops a print, file or field card but not a dialog; the page going away drops all, quietly', async () => {
    const { cards, browser, changed } = setup()
    cards.onPrint(browser, { title: 'Invoice' })
    cards.drop(browser, 'navigated')
    expect(cards.cardOf(browser)).toBeNull()
    const pick = chooser()
    await cards.onFileChooser(browser, pick)
    cards.drop(browser, 'navigated')
    expect(pick.events).toEqual(['cancel'])
    const confirm = dialog('confirm', 'Leave?')
    cards.onDialog(browser, confirm)
    cards.drop(browser, 'navigated')
    expect(cards.cardOf(browser)).not.toBeNull()
    const before = changed.length
    cards.drop(browser, 'destroyed')
    expect(cards.cardOf(browser)).toBeNull()
    expect(confirm.answered).toEqual([{ accept: false }])
    expect(changed.length).toBe(before)
    // Nothing open: nothing to drop
    expect(() => cards.drop(browser, 'destroyed')).not.toThrow()
  })

  test('the agent\'s status, and a browser that does not exist', async () => {
    const { cards, browser } = setup()
    expect(await cards.forAgent(undefined, { op: 'status' })).toEqual({ exists: false, card: null })
    expect(await cards.forAgent(undefined, { op: 'dialog', accept: true })).toEqual({ exists: false, card: null })
    expect(await cards.forAgent(browser, { op: 'status' })).toEqual({ exists: true, card: null })
    await expect(cards.forAgent(browser, { op: 'dialog', accept: true })).rejects.toThrow('No dialog is open on this page. A dialog shows in your browser results')
    // The card the agent reads is a copy
    cards.onDialog(browser, dialog('alert', 'hi'))
    const read = (await cards.forAgent(browser, { op: 'status' })).card!
    ;(read as { message: string }).message = 'changed'
    expect(cards.cardOf(browser)).toMatchObject({ message: 'hi' })
  })
})

describe('print (C25)', () => {
  test('a print card: Save as PDF from the panel writes it through the host, on the step rail', async () => {
    const { cards, browser, steps, lines } = setup()
    cards.onPrint(browser, { title: 'Invoice 42', origin: 'https://shop.example/x' })
    const card = cards.cardOf(browser)!
    expect(card).toMatchObject({ type: 'print', title: 'Invoice 42', origin: 'https://shop.example' })
    expect(lines).toContain('[browser-host] page card id=b1 type=print')
    expect(await cards.answer(browser, { type: 'print', id: card.id, action: 'save-pdf' }, MEMBER)).toEqual({ ok: true, result: '/session/downloads/Checkout.pdf' })
    expect(steps).toEqual([{ label: 'Member A saved the page as a PDF', artifact: { kind: 'pdf', path: '/session/downloads/Checkout.pdf' } }])
    expect(cards.cardOf(browser)).toBeNull()
  })

  test('the agent saves or closes it; Close from the panel; an unknown action does nothing', async () => {
    const { cards, browser, steps } = setup()
    cards.onPrint(browser, {})
    expect(await cards.forAgent(browser, { op: 'dialog', accept: true })).toEqual({ exists: true, card: null, result: 'Saved the page as a PDF, laid out as it would print: /session/downloads/Checkout.pdf' })
    expect(steps.at(-1)).toEqual({ label: 'The agent saved the page as a PDF', artifact: { kind: 'pdf', path: '/session/downloads/Checkout.pdf' } })
    cards.onPrint(browser, {})
    expect(await cards.forAgent(browser, { op: 'dialog', accept: false })).toEqual({ exists: true, card: null, result: 'Closed the print request without saving.' })
    cards.onPrint(browser, null)
    const card = cards.cardOf(browser)!
    expect(card).toMatchObject({ type: 'print', origin: 'https://shop.example' })
    expect(await cards.answer(browser, { type: 'print', id: card.id, action: 'nope' as 'close' }, MEMBER)).toEqual({ ok: false })
    expect(await cards.answer(browser, { type: 'print', id: card.id, action: 'close' }, MEMBER)).toEqual({ ok: true })
    await expect(cards.forAgent(browser, { op: 'dialog', accept: true })).rejects.toThrow('The last one: Member A closed the print request.')
  })
})

describe('file choosers (A4b, C27)', () => {
  test('the card describes the field; files the host allows are set and the card closes', async () => {
    const { cards, browser } = setup()
    const pick = chooser({ label: 'Your CV', accept: ['.pdf', 'image/*'], current: ['old.pdf'] })
    await cards.onFileChooser(browser, pick)
    const card = cards.cardOf(browser)!
    expect(card).toMatchObject({ type: 'file', label: 'Your CV', accept: ['.pdf', 'image/*'], multiple: false, directory: false, current: ['old.pdf'], origin: 'https://shop.example' })
    expect(await cards.answer(browser, { type: 'file', id: card.id, action: 'files', paths: ['/session/cv.pdf'] }, MEMBER)).toEqual({ ok: true, result: 'Member A set cv.pdf on the page\'s file field.' })
    expect(pick.set).toEqual([['/session/cv.pdf']])
    expect(cards.cardOf(browser)).toBeNull()
  })

  test('a file outside the session folder and workspace is refused: nothing set, the card stays (C27)', async () => {
    const { cards, browser } = setup()
    const pick = chooser()
    await cards.onFileChooser(browser, pick)
    const card = cards.cardOf(browser)!
    await expect(cards.answer(browser, { type: 'file', id: card.id, action: 'files', paths: ['/etc/passwd'] }, MEMBER)).rejects.toThrow('Access denied: /etc/passwd is outside the session folder and the workspace.')
    await expect(cards.forAgent(browser, { op: 'upload', paths: ['/workspace/a.txt', '/root/.ssh/id_rsa'] })).rejects.toThrow('This field takes one file: give one path.')
    await expect(cards.forAgent(browser, { op: 'upload', paths: ['/root/.ssh/id_rsa'] })).rejects.toThrow('Access denied')
    expect(pick.set).toEqual([])
    expect(cards.cardOf(browser)!.id).toBe(card.id)
  })

  test('several files on a multiple field; the agent\'s upload; cancel tells the page', async () => {
    const { cards, browser } = setup()
    const many = chooser({ multiple: true })
    await cards.onFileChooser(browser, many)
    const files = ['a', 'b', 'c', 'd', 'e', 'f'].map(n => `/workspace/${n}.png`)
    expect(await cards.forAgent(browser, { op: 'upload', paths: files })).toEqual({ exists: true, card: null, result: 'Set 6 files (a.png, b.png, c.png, d.png, e.png, …) on the page\'s file field.' })
    expect(many.set).toEqual([files])
    // Playwright's own word on several files counts too
    await cards.onFileChooser(browser, chooser({}, true))
    expect(cards.cardOf(browser)).toMatchObject({ multiple: true })
    expect(await cards.forAgent(browser, { op: 'upload', paths: [] })).toEqual({ exists: true, card: null, result: 'Cancelled the file chooser.' })
    const pick = chooser()
    await cards.onFileChooser(browser, pick)
    const card = cards.cardOf(browser)!
    expect(await cards.answer(browser, { type: 'file', id: card.id, action: 'cancel' }, MEMBER)).toEqual({ ok: true })
    expect(pick.events).toEqual(['cancel'])
    await expect(cards.forAgent(browser, { op: 'upload', paths: ['/session/x'] })).rejects.toThrow('No file chooser is open. Use `upload <ref> <path>` to set files on a file field directly.')
  })

  test('Browse… has no dialog in the cloud; a folder field is refused; a field the page will not describe still gets a card', async () => {
    const { cards, browser } = setup()
    await cards.onFileChooser(browser, chooser())
    const card = cards.cardOf(browser)!
    expect(await cards.answer(browser, { type: 'file', id: card.id, action: 'browse', defaultPath: '/' }, MEMBER)).toEqual({ ok: false, result: BROWSE_NOT_IN_CLOUD })
    expect(await cards.answer(browser, { type: 'file', id: card.id, action: 'files', paths: 'x' as never }, MEMBER)).toEqual({ ok: false })
    expect(cards.cardOf(browser)).not.toBeNull()
    const folder = chooser({ directory: true })
    await cards.onFileChooser(browser, folder)
    const folderCard = cards.cardOf(browser)!
    expect(folderCard).toMatchObject({ directory: true })
    await expect(cards.answer(browser, { type: 'file', id: folderCard.id, action: 'files', paths: ['/session/dir'] }, MEMBER)).rejects.toThrow(FOLDER_FIELD_NOT_IN_CLOUD)
    expect(folder.set).toEqual([])
    await cards.onFileChooser(browser, chooser(new Error('Execution context was destroyed'), true))
    expect(cards.cardOf(browser)).toMatchObject({ type: 'file', multiple: true, directory: false, accept: [], current: [] })
    // What the page says of its field is clipped and counted
    await cards.onFileChooser(browser, chooser({ label: 'L'.repeat(300), accept: Array.from({ length: 80 }, (_, i) => `.x${i}`), current: [7 as never, 'a.txt'] }))
    const clipped = cards.cardOf(browser)!
    expect(clipped.type === 'file' && clipped.label!.length).toBe(200)
    expect(clipped.type === 'file' && clipped.accept.length).toBe(50)
    expect(clipped.type === 'file' && clipped.current).toEqual(['a.txt'])
  })

  test('the card closes while the files are checked: nothing is set', async () => {
    let release: (() => void) | undefined
    const { cards, browser } = setup()
    const slow = new PageCards<PageCardBrowser>({
      log: { info: () => {}, warn: () => {}, error: () => {} },
      now: () => 1,
      changed: () => {},
      noteStep: () => {},
      savePdf: async () => '',
      chooserFiles: async (_b, paths) => { await new Promise<void>(resolve => { release = resolve }); return paths },
      evaluate: async () => true,
    })
    void cards
    const pick = chooser()
    await slow.onFileChooser(browser, pick)
    const card = slow.cardOf(browser)!
    const answering = slow.answer(browser, { type: 'file', id: card.id, action: 'files', paths: ['/session/a'] }, MEMBER)
    await Bun.sleep(5)
    slow.drop(browser, 'navigated')
    release!()
    await expect(answering).rejects.toThrow('No file chooser is open.')
    expect(pick.set).toEqual([])
  })
})

describe('field pickers (C28)', () => {
  const select = (extra: Record<string, unknown> = {}) => ({
    id: 'f-1', kind: 'select', label: 'Colour', value: 'red', origin: 'https://shop.example/x',
    options: [{ value: 'red', label: 'Red', selected: true }, { value: 'blue', label: 'Blue' }, { value: 'gold', label: 'Gold', disabled: true, group: 'Premium' }],
    ...extra,
  })

  test('a select card lists its options; the panel\'s answer sets one through the page', async () => {
    const { cards, browser, scripts } = setup()
    cards.onFieldPicker(browser, select())
    const card = cards.cardOf(browser) as BrowserFieldPickerCard
    expect(card).toMatchObject({ type: 'field', id: 'f-1', kind: 'select', label: 'Colour', value: 'red', origin: 'https://shop.example' })
    expect(card.options).toEqual([{ value: 'red', label: 'Red', selected: true }, { value: 'blue', label: 'Blue' }, { value: 'gold', label: 'Gold', disabled: true, group: 'Premium' }])
    expect(await cards.answer(browser, { type: 'field', id: 'f-1', value: 'blue' }, MEMBER)).toEqual({ ok: true })
    expect(scripts).toEqual([pageCardsSetFieldScript('f-1', 'blue'), pageCardsClosedScript('f-1')])
    await expect(cards.forAgent(browser, { op: 'pick', value: 'red' })).rejects.toThrow('No field picker is open.')
  })

  test('only an option of the list, never a disabled one; a multiple select keeps the known ones', () => {
    const card = (extra: Partial<BrowserFieldPickerCard> = {}): BrowserFieldPickerCard => ({
      type: 'field', id: 'f', kind: 'select', value: '', since: 0,
      options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }, { value: 'x', label: 'X', disabled: true }],
      ...extra,
    })
    expect(checkFieldValue(card(), 'a')).toBe('a')
    expect(checkFieldValue(card(), ['b', 'a'])).toBe('b')
    expect(() => checkFieldValue(card(), 'x')).toThrow('The list has no such option.')
    expect(() => checkFieldValue(card(), 'zzz')).toThrow('The list has no such option.')
    expect(() => checkFieldValue(card(), [])).toThrow('The list has no such option.')
    expect(checkFieldValue(card({ multiple: true }), ['a', 'zzz', 'b', 'x'])).toEqual(['a', 'b'])
  })

  test('a date, time or colour takes a value in its format; empty only when the field may be cleared', () => {
    const field = (kind: BrowserFieldPickerCard['kind'], clearable = false): BrowserFieldPickerCard => ({ type: 'field', id: 'f', kind, value: '', since: 0, ...(clearable ? { clearable } : {}) })
    expect(checkFieldValue(field('date'), '2026-11-30')).toBe('2026-11-30')
    expect(() => checkFieldValue(field('date'), '30/11/2026')).toThrow('"30/11/2026" is not a date value.')
    expect(() => checkFieldValue(field('date'), '2026-13-01')).toThrow('is not a date value')
    expect(checkFieldValue(field('time'), '09:30')).toBe('09:30')
    expect(checkFieldValue(field('color'), '#00ff88')).toBe('#00ff88')
    expect(() => checkFieldValue(field('color'), 'green')).toThrow('is not a color value')
    expect(() => checkFieldValue(field('date'), '')).toThrow('is not a date value')
    expect(checkFieldValue(field('date', true), '')).toBe('')
    expect(checkFieldValue(field('month'), ['2026-11'])).toBe('2026-11')
  })

  test('the agent picks; a value the field cannot take changes nothing; closing without a value', async () => {
    const { cards, browser, scripts } = setup()
    cards.onFieldPicker(browser, { id: 'd-1', kind: 'date', label: 'Arrival', value: '', min: '2026-01-01', max: '2026-12-31' })
    expect(cards.cardOf(browser)).toMatchObject({ kind: 'date', min: '2026-01-01', max: '2026-12-31' })
    await expect(cards.forAgent(browser, { op: 'pick', value: 'tomorrow' })).rejects.toThrow('"tomorrow" is not a date value.')
    expect(scripts).toEqual([])
    expect(await cards.forAgent(browser, { op: 'pick', value: '2026-12-24' })).toEqual({ exists: true, card: null, result: 'Set "Arrival" to 2026-12-24.' })
    cards.onFieldPicker(browser, { id: 'd-2', kind: 'time', value: '' })
    expect(await cards.forAgent(browser, { op: 'pick', value: null })).toEqual({ exists: true, card: null, result: 'Closed the picker without a value.' })
    cards.onFieldPicker(browser, { id: 'd-3', kind: 'color', value: '#000000' })
    expect(await cards.answer(browser, { type: 'field', id: 'd-3', value: null }, MEMBER)).toEqual({ ok: true })
    expect(scripts).toEqual([pageCardsSetFieldScript('d-1', '2026-12-24'), pageCardsClosedScript('d-1'), pageCardsClosedScript('d-2'), pageCardsClosedScript('d-3')])
  })

  test('what the page reports is checked: an unknown kind or a long id makes no card; options are capped and counted', () => {
    const { cards, browser } = setup()
    for (const bad of [{ id: 'f', kind: 'range' }, { id: 'x'.repeat(65), kind: 'date' }, { id: 7, kind: 'date' }, null, 'select']) {
      cards.onFieldPicker(browser, bad)
      expect(cards.cardOf(browser)).toBeNull()
    }
    const options = Array.from({ length: BROWSER_FIELD_PICKER_MAX_OPTIONS + 20 }, (_, i) => ({ value: `v${i}`, label: `Option ${i}` }))
    cards.onFieldPicker(browser, select({ options, optionCount: options.length, multiple: true }))
    const card = cards.cardOf(browser) as BrowserFieldPickerCard
    expect(card.options!.length).toBe(BROWSER_FIELD_PICKER_MAX_OPTIONS)
    expect(card.optionCount).toBe(BROWSER_FIELD_PICKER_MAX_OPTIONS + 20)
    expect(card.multiple).toBe(true)
    // A page that sends a non-string value or label gets them as text
    cards.onFieldPicker(browser, select({ options: [{ value: 5, label: 7 }] }))
    expect((cards.cardOf(browser) as BrowserFieldPickerCard).options).toEqual([{ value: '5', label: '' }])
  })
})
