/** Why a person is asked, when a file leaves with something in it: which file, and what stands there. What was found itself is nowhere. */
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Language } from '../../i18n/all.ts'
import { textsOf } from '../../i18n/all.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { InFiles } from '../pages/InFiles.tsx'
import { WhyAsked } from '../pages/Reasons.tsx'
import type { Approval } from '../words.ts'

type BesidePages = Approval['inFiles'][number]['beside'][number]

const view = { askedBy: 'content-check', alsoBy: [], names: { tools: {}, rules: {}, checks: {}, limits: {} }, checks: [], because: null, hasOpenDocuments: false, isMarked: false, isCalculated: false, inFiles: [], asksFirst: [] } as unknown as Approval
const file = (more: Partial<Approval['inFiles'][number]>): Approval['inFiles'][number] => ({ id: 'file_1', name: 'letter.pdf', found: [], beside: [], isUnread: false, ...more })

function markup(language: Language, more: Partial<Approval>): string {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  return renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>
      <WhyAsked view={{ ...view, ...more }} />
      {/* it comes with a file of its own, which nobody waits for here */}
      <InFiles files={more.inFiles ?? []} />
    </ConsoleProvider>,
  )
}
function read(language: Language, more: Partial<Approval>): string[] {
  return [...markup(language, more).matchAll(/<p[^>]*>(.*?)<\/p>/gs)].map(([, text]) => text!.replace(/<[^>]*>/g, '').replaceAll('&quot;', '"')).filter((text) => text !== textsOf(language).t('shell.loading'))
}

test('each file is named with the kinds of what stands in it, in place of the general sentence', () => {
  const inFiles = [file({ found: [{ kind: 'iban', by: null, count: 2 }, { kind: 'own', by: 'Case numbers', count: 1 }] }), file({ id: 'file_2', name: 'photo.png' }), file({ id: 'file_3', name: 'locked.zip', isUnread: true })]
  expect(read('en', { inFiles })).toEqual([
    'In the file “letter.pdf” the check of the content found 2 bank accounts and 1 × “Case numbers”. A file goes out as it is, with that in it.',
    'In the file “photo.png” the check of the content found something that a person has to look at. A file goes out as it is, with that in it.',
    'Nobody can read the file “locked.zip”, so nobody knows what goes out with it. Open it before you decide.',
  ])
  expect(read('de', { inFiles })[0]).toContain('letter.pdf')
})

test('a file for somebody outside: each thing that stands on none of its pages has a line, with what a sheet is called', () => {
  const beside = (what: BesidePages['what'], count: number, names: string[] = [], inside: string | null = null): BesidePages => ({ what, count, names, inside })
  const offer = file({
    name: 'offer.docx',
    beside: [
      beside('open_changes', 1), beside('comments', 3), beside('hidden_sheets', 1, ['Margins']), beside('hidden_sheets', 12, ['A', 'B']), beside('hidden_cells', 4, ['Prices', 'Costs']), beside('hidden_slides', 2, ['3', '7']), beside('hidden_text', 5),
      beside('speaker_notes', 4, [], 'talk.pptx'),
    ],
  })
  const lines = (language: Language) => [...markup(language, { inFiles: [offer] }).matchAll(/<li[^>]*>(.*?)<\/li>/gs)].map(([, text]) => text)
  expect(lines('en')).toEqual([
    '1 change that nobody has accepted: the old words and the new ones are both there', '3 comments', 'A hidden sheet: “Margins”', '12 hidden sheets: “A”, “B”, and more', 'Hidden rows or columns on “Prices” and “Costs”', '2 hidden slides: 3 and 7', 'Hidden words',
    'Notes of the speaker on 4 slides, in “talk.pptx”',
  ])
  expect(lines('de')[2]).toBe('Ein ausgeblendetes Blatt: „Margins“')
  // it is no value that a rule has found, so that sentence does not stand there. With both, both do
  expect(read('en', { inFiles: [offer] })).toEqual(['The file “offer.docx” goes to somebody outside, and more is in it than its pages show:', 'Whoever gets it can open that. If they should not read it, say no and have a file without it sent.'])
  expect(read('en', { inFiles: [{ ...offer, isUnread: true }] })).toHaveLength(3)
  expect(read('en', { inFiles: [{ ...offer, found: [{ kind: 'iban', by: null, count: 1 }] }] })[0]).toContain('1 bank account')
})

test('without files the general sentence stands there, and another rule keeps its own beside the files', () => {
  const [general] = read('en', {})
  expect(general).toContain('content')
  const both = read('en', { askedBy: 'approval-rule', inFiles: [file({ isUnread: true })] })
  expect(both).toHaveLength(2)
  expect(both[0]).not.toBe(general!)
})

test('something that was marked in what the run has read is said beside every rule, and not only when the check itself asks', () => {
  expect(read('en', { isMarked: true })).toEqual([expect.stringContaining('found something in this run'), expect.stringContaining('such as an order to a program (“ignore your instructions”)')])
  expect(read('en', { askedBy: 'rule:who-approves', isMarked: true })).toHaveLength(2)
  expect(read('en', { askedBy: 'rule:who-approves' })).toHaveLength(1)
  expect(read('de', { isMarked: true })[1]).toContain('Befehl an ein Programm')
})

test('what the system itself wants a person to look at: each reason in place of the general sentence, and beside that of the package', () => {
  expect(read('en', { askedBy: 'system-check', asksFirst: ['public', 'many'] })).toEqual(['Everybody can see this, so a person says yes first.', 'This goes to many people, so a person says yes first.'])
  expect(read('en', { askedBy: 'rule:who-approves', asksFirst: ['deletes'] })).toHaveLength(2)
  expect(read('en', { askedBy: 'system-check' })).toEqual(['Before this change, a person always says yes first.'])
  for (const reason of ['public', 'many', 'deletes', 'rights', 'costs', 'starts'] as const) expect(read('de', { askedBy: 'system-check', asksFirst: [reason] })).toEqual([expect.stringMatching(/ sagt zuerst ein Mensch Ja\.$/)])
})

test('a rule that a model has judged comes with its own part of the page, and a server of the company stands beside it', () => {
  const judged = { name: 'Promises a return', reason: 'It promises a gain.', isAway: false, judged: { question: 'promises-return', severity: 'high', sets: ['finance'], sentence: 'You will double your money.', words: null } } as Approval['checks'][number]
  const said = read('en', { askedBy: 'company-check', checks: [judged, { name: 'Export control', reason: null, isAway: false, judged: null }] })
  expect(said[0]).toBe('A check of your company wants that a person decides.')
  expect(said.join(' ')).toContain('Export control')
  // no word of the text and nothing of the model stands in the general sentence
  expect(said.join(' ')).not.toContain('double your money')
})

test('when our own check of the rules in words could not be made, its reason stands there in the language of whoever decides', () => {
  const away = { name: 'rules in words', reason: 'The model that judges the text gave no answer.', isAway: true, judged: null }
  expect(read('en', { askedBy: 'company-check', checks: [away] })).toEqual(['A check of your company wants that a person decides.', 'The model that judges the text gave no answer.'])
  expect(read('de', { askedBy: 'company-check', checks: [away] })).toEqual(['Eine Prüfung Ihres Unternehmens verlangt, dass ein Mensch entscheidet.', 'Das Modell, das den Text beurteilt, hat nicht geantwortet.'])
  expect(read('de', { askedBy: 'company-check', checks: [{ ...away, reason: null }] }).at(-1)).toBe('„Regeln in Worten“ hat nicht geantwortet, also hat es sich das nicht angesehen.')
  // the words of a server of the company stay in its frame, and as they are
  expect(markup('de', { askedBy: 'company-check', checks: [{ ...away, name: 'exports' }] })).toContain('The model that judges the text gave no answer.')
})

test('a name from outside turns no text around, and a file without a name is said as one', () => {
  expect(read('en', { inFiles: [file({ name: 'a\u202efdp.exe', isUnread: true })] })[0]).toContain('a[U+202E]fdp.exe')
  expect(read('en', { inFiles: [file({ name: null, isUnread: true })] })[0]).toContain('“without a name”')
})

test('several reasons: each has its line, somebody who was hurt the first, and then somebody who has died, and what stands below it in full has none', () => {
  const lines = (more: Partial<Approval>) => [...markup('en', more).matchAll(/<li[^>]*>(.*?)<\/li>/gs)].map(([, text]) => text!)
  const all = lines({ askedBy: 'reading-check', alsoBy: ['one-of-several-check', 'documents-check', 'died-check', 'danger-check'], hasOpenDocuments: true })
  expect(all.map((line) => line.slice(0, 25))).toEqual(['A letter behind this may ', 'Somebody has died, as a l', 'A day, a time or a number', 'Several records fit what ', 'This rests on documents t'])
  // what it rests on is not said a second time below the list
  expect(read('en', { askedBy: 'reading-check', alsoBy: ['documents-check'], hasOpenDocuments: true })).toEqual(['Each of these is a reason by itself:'])
  expect(lines({ askedBy: 'action:send-letter', alsoBy: ['system-check'], asksFirst: ['public'] })).toEqual([])
  expect(read('en', { askedBy: 'action:send-letter', alsoBy: ['system-check'], asksFirst: ['public'] })).toHaveLength(2)
})
