import { expect, test } from 'bun:test'
import { LANGUAGES, textsOf } from '../../i18n/all.ts'
import { momentIn } from '../../ui/time.ts'
import { refusalWords } from '../refusal.ts'
import { problemWords, standingOf, toolTitle, usedInWords, whomInWords } from '../words.ts'
import { approval, question, source, tool } from './made-up.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
const DOCUMENT = { page: 'returns', address: 'https://docs.acme.test/returns', version: '1', changedAt: null }

test('one line says what an answer has used', () => {
  const used = (...parts: Parameters<typeof usedInWords>[1]['parts']) => [en, de].map((texts) => usedInWords(texts, { parts }))
  expect(used({ kind: 'text', text: 'Hello' })).toEqual([null, null])
  expect(used(tool({ id: 'o1' }), tool({ id: 'o2' }))).toEqual(['looked up 2 things', '2 Sachen nachgesehen'])
  // a read that has found documents is one of them, and the same page twice is one document
  expect(used(tool({ id: 'o1' }), tool({ id: 'o9' }), source(1, { document: DOCUMENT, receipt: 'o9' }), source(2, { document: DOCUMENT, receipt: 'o9' }))[0]).toBe('looked up 1 thing, read 1 document')
  expect(used(tool(), tool({ id: 'x', tool: { kind: 'action', id: 'book' }, state: 'done' }))[0]).toBe('looked up 1 thing, changed 1 thing')
  // a long file is opened several times, and is one file
  const file = (id: string, state: 'read' | 'works' = 'read') => tool({ id: null, tool: { kind: 'file', id }, title: 'letter.pdf', state })
  expect(used(tool({ id: 'o1' }), file('f1'), file('f1'))).toEqual(['looked up 1 thing, opened 1 file', '1 Sache nachgesehen, 1 Datei geöffnet'])
  expect(used(file('f1'), file('f2'), file('f3', 'works'))[0]).toBe('opened 2 files')
  // what did not happen, or was done before, is no change
  for (const state of ['not_done', 'before', 'failed', 'unknown', 'works'] as const) expect(used(tool({ id: null, tool: { kind: 'action', id: 'book' }, state }))[0]).toBe('took 1 step')
})

test('a file that the agent writes is counted, and its line says how it was written', () => {
  const writes = (id: string, state: 'read' | 'failed' = 'read') => tool({ id: null, tool: { kind: 'write', id }, title: 'Write a file', state })
  expect([en, de].map((texts) => usedInWords(texts, { parts: [writes('write-file'), writes('claim.docx'), tool({ id: 'o1' })] }))).toEqual(['looked up 1 thing, wrote 2 files', '1 Sache nachgesehen, 2 Dateien geschrieben'])
  expect(usedInWords(en, { parts: [writes('write-file', 'failed')] })).toBe('took 1 step')
  expect([en, de].map((texts) => usedInWords(texts, { parts: [writes('make-picture'), writes('write-file')] }))).toEqual(['wrote 1 file, had pictures made 1 time', '1 Datei geschrieben, 1-mal Bilder erstellen lassen'])
  expect([en, de].map((texts) => toolTitle(texts, writes('make-picture')))).toEqual(['Had a picture made by a model', 'Ein Bild von einem Modell erstellen lassen'])
  expect([en, de].map((texts) => ['write-file', 'cla\u202eim.docx'].map((id) => toolTitle(texts, writes(id))))).toEqual([
    ['Wrote a file', 'Filled the template “cla[U+202E]im.docx”'], ['Eine Datei geschrieben', 'Die Vorlage „cla[U+202E]im.docx“ ausgefüllt'],
  ])
  expect([en, de].map((texts) => ['turnover.json', 'stock.jsonl', 'product.html'].map((id) => toolTitle(texts, writes(id))))).toEqual([
    ['Wrote the JSON file “turnover”', 'Wrote the JSON file “stock”', 'Filled the template “product.html”'], ['Die JSON-Datei „turnover“ geschrieben', 'Die JSON-Datei „stock“ geschrieben', 'Die Vorlage „product.html“ ausgefüllt'],
  ])
  expect(toolTitle(en, tool({ tool: { kind: 'code', id: 'calculate' }, title: 'x' }))).toBe('Calculated with code')
})

test('who is asked: the role, people by name, and the stand-in as soon as it is asked', () => {
  expect(whomInWords(en, approval({ role: 'finance-lead' }))).toBe('“finance lead”')
  expect(whomInWords(en, approval({ role: 'finance-lead', standIn: 'operator' }))).toBe('“finance lead” or “Operator”')
  expect(whomInWords(de, question({ role: null, to: ['Lena', 'Tom'] }))).toBe('Lena oder Tom')
  expect(whomInWords(en, question({ role: null, to: ['Le\u202ena'] }))).toBe('Le[U+202E]na')
  expect(whomInWords(en, approval({ role: null }))).not.toBe('')
})

test('the sign of a card says for whom it waits, and what became of it', () => {
  const says = (...of: Parameters<typeof standingOf> extends [unknown, ...infer Rest] ? Rest : never) => standingOf(en, ...of)
  const no = (why: 'not_asked' | 'said_yes') => ({ may: false, why, sees: 'shown' as const })
  expect(says(approval())).toEqual({ words: 'Waits for your yes', tone: 'waiting' })
  expect(says(question())).toEqual({ words: 'Waits for your answer', tone: 'waiting' })
  expect(says(approval({ role: 'finance-lead', you: no('not_asked') })).words).toBe('Waits for “finance lead”')
  expect(says(approval({ peopleNeeded: 2, you: no('said_yes') })).words).toBe('Waits for a second person')
  // that somebody has said yes is not that it was done
  const given = approval({ state: 'given' })
  expect(says(given).words).toBe('Approved')
  expect((['claimed', 'sent', 'unknown', 'failed', 'not_done', 'done', 'before'] as const).map((state) => says(given, { state }).tone)).toEqual(['waiting', 'waiting', 'bad', 'bad', 'bad', 'good', 'good'])
  expect(says(approval({ state: 'refused' }), { state: 'not_done' }).words).toBe('Refused')
  for (const texts of [en, de]) for (const state of ['given', 'refused', 'over', 'withdrawn', 'used'] as const) expect(standingOf(texts, approval({ state })).words).not.toContain('chat.')
})

test('why there is no answer, and why a message was not taken, stands there in words for a person', () => {
  const refused = (reason: string | null, say: string | null = null) => ({ reason, say, budget: null })
  for (const language of LANGUAGES) {
    const texts = textsOf(language)
    expect(problemWords(texts, { code: 'something_new', message: 'The words of the Runtime.' } as never)).toBe('The words of the Runtime.')
    expect(refusalWords(texts, refused('ended'))).toBe(texts.t('chat.refused.ended'))
    for (const reason of [null, 'something_new']) expect(refusalWords(texts, refused(reason))).toBeNull()
    // the area can say it in its own words
    expect(refusalWords(texts, refused('something_new', 'Ask \u202ethe finance team.'))).toBe('Ask [U+202E]the finance team.')
  }
})

test('a budget that holds a message back is named, with when there is room again and what its maker wrote', () => {
  const at = '2026-12-31T18:26:07.000Z'
  const held = (more: object = {}) => ({ reason: 'budget_over', say: null, budget: { for: 'agent', package: 'helpdesk', agent: 'refunds', per: 'any_60_minutes', until: at, isHeld: false, says: 'Ask your lead.', ...more } }) as never
  expect(refusalWords(en, held())).toBe(`The budget of the agent “refunds” for any 60 minutes is used up. Send it again on ${momentIn('en', Date.parse(at))} or later, or ask an administrator to give more. Ask your lead.`)
  expect(refusalWords(de, held({ says: undefined }))).toBe(`Das Budget des Agenten „refunds“ für je 60 Minuten ist aufgebraucht. Senden Sie es am ${momentIn('de', Date.parse(at))} oder später noch einmal, oder bitten Sie einen Administrator, mehr zu geben.`)
  // a budget of zero says why nothing begins, and names no time
  expect(refusalWords(en, held({ for: 'person', per: 'month', isClosed: true, says: 'Closed until March.' }))).toBe('Your budget for this month is closed. Closed until March.')
  for (const texts of [en, de]) for (const more of [{ isHeld: true }, { isSlow: true }, { for: 'unit', unit: 'Europe' }, { for: 'unit', unit: 'Europe', share: 'grows' }]) expect(refusalWords(texts, held(more))).not.toMatch(/runs\.budget|Start it|Starten/)
})
