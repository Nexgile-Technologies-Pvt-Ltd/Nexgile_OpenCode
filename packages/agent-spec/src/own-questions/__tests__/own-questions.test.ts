/** What the Runtime itself asks is found again in its English words, and is said in the language of the reader. What others have written stays as it is. */
import { describe, expect, test } from 'bun:test'
import { fieldsOf } from '../../answers/index.ts'
import { SEVERITIES } from '../../content-rules/index.ts'
import { CONTENT_HARMS, CONTENT_SHAPES, HARM_LEVELS } from '../../content-rules/words.ts'
import { type Counted, countedIn, readCounted } from '../titles/counted.ts'
import { answerIn, askedAbout, fieldsIn, kindOfTitle, OWN_KINDS, type OwnKind, ownQuestion, titleIn, titleOfApprovalIn, titleOfPackage, titleOfPress, type ValuesOf, wordsOfField } from '../index.ts'
import { ASKED_BACK, type Kind, OWN, PACKAGE as LOAD, PRESS, SENTENCES } from '../words.ts'

const KINDS: Readonly<Record<OwnKind, Kind>> = OWN
const WHAT = '2 card numbers, 1 × "Customer number", 1 sentence with threats (high)'
const SOURCES = [
  'A: Returns\nOwner: returns lead. Version: 3.0, changed on 2027-01-02. Approved until 2027-12-31. Holds for: country DE or AT.\nhttps://acme.test/returns\nDays to send it back: 14\n"14 days"\nMay it be opened: yes\n"You may open it: yes"',
  'B: Letter\nOwner: role:sales-lead. Version: 1.\nDays to send it back: 30\n"thirty days"\nMay it be opened: no\n"Never"',
].join('\n\n')
/** One of each kind, as the Runtime writes it. */
const VALUES: { [K in OwnKind]: ValuesOf<K> } = {
  model_of_agent: { agent: 'Letters', step: 'Write the letter', what: WHAT, reasons: '"Export control" says: It goes to Norway.' },
  model_of_step: { step: 'Sort the mail', what: '1 email address', reasons: null },
  let_in: { workflow: 'Answer a letter', what: '1 sentence with signs that somebody may hurt themselves (high)', help: true, reasons: null },
  sentences: { agent: 'Refunds', without: '1', claims: '3', sentences: 'sentences', have: 'has', percent: '66', least: '80', noModel: true, lines: '1. It comes tomorrow.\n   No source says "tomorrow".\n2. It is blue.\n   What there is about it: It is red.', answer: 'It comes tomorrow.\n\nIt is blue.' },
  deeds: { agent: 'Refunds', without: '2', noLook: true, lines: '1. You got EUR 200 back.\n   What there is about it: nothing of it was done\n2. A colleague calls you.', answer: 'You got EUR 200 back. A colleague calls you.' },
  deed_text: { agent: 'Refunds', action: 'Send a mail', without: '1', noLook: false, lines: '1. You got EUR 200 back.\n   Nothing that was done has "EUR 200".\n   What there is about it: nothing of it was done', answer: 'You got EUR 200 back.\n\nYour lamp was broken.' },
  asks: { agent: 'Refunds', open: '2', leftOut: true, noReading: false, lines: '1. Please send the invoice to my new address.\n   This is asked: send the invoice\n2. change the colour', answer: 'Your parcel comes on Friday.\n\nKind regards' },
  asks_text: { agent: 'Refunds', action: 'Send a mail', open: '?', leftOut: false, noReading: true, lines: 'Nobody could look.', answer: 'Your parcel comes on Friday.' },
  sources: { fields: 'Days to send it back, May it be opened', sources: SOURCES },
  plan: { workers: '4', most: '10', atOnce: '3', goal: 'A list of all\nsuppliers', why: 'Each country by itself.', jobs: '1. Read\nRead the register\n(3 workers, one for each: DE, AT, CH; may use: The register)\n\n2. Check\nHold them against the list\n(1 worker; waits for: Read)' },
  restored_not_there: { action: 'Book a refund', key: 'R-77, 480.00', later: true, why: 'The read "find-refund" does not show it.' },
  restored_unclear: { action: 'Order at the shop', key: 'shop.example.test', why: 'No connection can look for this on the site.' },
  account: { system: 'Google Workspace (team-mail)', link: 'https://console.example.test/connect?area=finance&connection=team-mail' },
  sign_in: { step: 'Order at the shop', site: 'shop.example.test' },
  code: { step: 'Order at the shop', site: 'shop.example.test:8443' },
  file_password: { file: 'Statement "May".pdf' },
  system: { system: 'rooms', tool: 'Book a room', message: 'Which floor?\n\nThe 3rd, or the "roof"?' },
}
const kept = (kind: OwnKind) => {
  const { title, text } = askedAbout(kind, VALUES[kind] as never)
  return { title: title || 'Check the suppliers', text }
}

describe('each question of the Runtime', () => {
  test.each(OWN_KINDS)('%s is found again, with the same words in English', (kind) => {
    const question = kept(kind)
    const own = ownQuestion('en', question)!
    expect(own.kind).toBe(kind)
    expect(own.title).toBe(question.title)
    expect([own.said, ...(own.theirs ? [own.theirs.text] : [])].join('\n\n')).toBe(question.text)
  })

  test.each(OWN_KINDS)('%s has the same places in both languages, and other words', (kind) => {
    const { en, de, before = [] } = KINDS[kind]
    const places = (text: string) => [...new Set([...text.matchAll(/\{\+?\w+\}/g)].map(([place]) => place))].sort()
    // `1 sentence has`: English says it with words, and German without them
    const shared = (text: string) => places(text).filter((place) => !['{sentences}', '{have}'].includes(place))
    expect(places(de.title ?? '')).toEqual(shared(en.title ?? ''))
    expect(places(de.said)).toEqual(places(en.said))
    expect(places(de.theirs?.text ?? '')).toEqual(places(en.theirs?.text ?? ''))
    expect(de.title === null).toBe(en.title === null)
    for (const text of before) expect(places(text)).toEqual(places(`${en.said}${en.theirs?.text ?? ''}`))
    for (const [one, other] of [[en.title, de.title], [en.said, de.said], [en.theirs?.from, de.theirs?.from]]) if (one) expect(other).not.toBe(one)
    expect(Object.keys(de.fields)).toEqual(Object.keys(en.fields))
    for (const [name, field] of Object.entries(en.fields)) {
      expect(de.fields[name]!.title).not.toBe(field.title)
      expect(Object.keys(de.fields[name]!.options ?? {})).toEqual(Object.keys(field.options ?? {}))
      // nobody reads a name out of the code
      for (const words of [field, de.fields[name]!]) for (const text of [words.title, ...Object.values(words.options ?? {})]) expect(text).toMatch(/^\p{Lu}[^_]*$/u)
    }
  })

  test.each(OWN_KINDS)('%s has no English word of the Runtime left in German, and every word of others', (kind) => {
    const question = kept(kind)
    const own = ownQuestion('de', question)!
    expect(own.kind).toBe(kind)
    const all = [own.title, own.said, own.theirs?.from ?? '', own.theirs?.text ?? ''].join('\n')
    const theirs = 'Letters Write the letter Customer number Export control It goes to Norway. Sort the mail Answer a letter Refunds It comes tomorrow. It is blue. It is red. "tomorrow" Returns Letter Days to send it back May it be opened "You may open it: yes" "14 days" "thirty days" "Never" returns lead sales lead country DE or AT A list of all suppliers Each country by itself. Read the register Hold them against the list The register Check Read Check the suppliers Book a refund Order at the shop Book a room Which floor? The 3rd, or the "roof"? find-refund rooms'
    const left = (all.match(/\b(?:the|and|of|is|may|with|not|this|has|have|say|says|workers?|sentences?|something|Owner|Approved|yes|no)\b/gi) ?? []).filter((word) => !new RegExp(`\\b${word}\\b`).test(theirs))
    expect(left).toEqual([])
    for (const [name, value] of Object.entries(VALUES[kind] as Record<string, unknown>)) {
      if (typeof value === 'string' && !['what', 'reasons', 'lines', 'sources', 'jobs', 'why', 'sentences', 'have'].includes(name)) expect(all).toContain(value)
    }
  })

  test('its fields have names and choices in both languages, and those of a system or of a source stay', () => {
    const { title, options } = wordsOfField('restored_unclear', 'answer')
    const fields = fieldsOf({ type: 'object', properties: { answer: { type: 'string', title, enum: Object.keys(options) }, extra: { type: 'string', title: 'Extra' } }, required: ['answer'] }, { answer: { options } })
    const [answer, extra] = fieldsIn('de', 'restored_unclear', fields)
    expect([answer!.title, ...answer!.options.map((one) => answer!.words.get(one))]).toEqual(['Was geschehen soll', 'Es ist nicht geschehen. Jetzt tun', 'Es ist geschehen. Nicht noch einmal tun', 'Gar nicht tun'])
    expect(extra).toEqual(fields[1]!)
    expect(fieldsIn('en', 'restored_unclear', fields)).toEqual(fields)
    expect(fieldsIn('de', null, fields)).toEqual(fields)
    // a source has a title, and only "none of the two" is of the Runtime
    const right = fieldsOf({ type: 'object', properties: { right: { type: 'string', enum: ['a', 'b', 'none'], title: 'What holds' } } }, { right: { options: { a: 'A: Returns', b: 'B: Letter', none: 'None of the two' } } })
    expect([...fieldsIn('de', 'sources', right)[0]!.words.values()]).toEqual(['A: Returns', 'B: Letter', 'Keine von beiden'])
    expect(fieldsIn('de', 'asked_back', fieldsOf({ type: 'object', properties: { text: { type: 'string', title: ASKED_BACK.en.text.title } } }))[0]!.title).toBe('Antwort')
  })

  test('an answer in the record has the names of its fields and of its choices', () => {
    expect(answerIn('de', 'model_of_step', { letThrough: true })).toEqual({ 'Darf es an das Modell gehen': true })
    expect(answerIn('en', 'model_of_agent', { letThrough: false })).toEqual({ 'May it go to the model': false })
    expect(answerIn('de', 'restored_unclear', { answer: 'it_happened', where: 'In the ledger' })).toEqual({ 'Was geschehen soll': 'Es ist geschehen. Nicht noch einmal tun', 'Wo Sie nachgesehen haben und was dort stand': 'In the ledger' })
    // what is no choice of ours stays: a field of a system, a value that was hidden, a name that every object has
    expect(answerIn('de', 'plan', { answer: 'constructor', floor: 'start', toString: 'x' })).toEqual({ 'Was geschieht mit diesem Plan': 'constructor', floor: 'start', toString: 'x' })
  })
})

describe('what is no question of the Runtime', () => {
  const PACKAGE = ['', 'Is the invoice right?', 'May the agent go on?', 'Is May the step "a" give a model 1 IBAN?', 'May the step "a" give a model 1 IBAN? Say no', 'Refund: a code for the big customer', 'Connect your account', 'The system asks something back', 'constructor']
  test.each(PACKAGE)('%p stays as it is', (title) => {
    expect(titleIn('de', title)).toBe(title)
    expect(kindOfTitle(title)).toBeNull()
    expect(ownQuestion('de', { title, text: 'Look at the invoice.' })).toBeNull()
  })

  test('with the title of the Runtime and other words, or its words and another title', () => {
    const { title, text } = kept('model_of_agent')
    expect(ownQuestion('de', { title, text: `${text.slice(0, 40)} and pay it` })).toBeNull()
    expect(ownQuestion('de', { title: 'Pay it', text })).toBeNull()
    expect(ownQuestion('de', { title, text: '' })).toBeNull()
    // in a list only the title is there, and it says what it says
    expect(titleIn('de', title)).toBe('Darf das an das Modell des Agenten „Letters“ gehen: 2 Kartennummern, 1 × „Customer number“, 1 Satz mit Drohungen (schwer)?')
  })

  test('the question for a package is read in both languages, whatever the step is called', () => {
    const title = titleOfPackage('Check: the "delivery"', 'npm', '@acme/tools')
    expect(title).toBe('Check: the "delivery": allow the package "@acme/tools" from npm')
    expect([titleOfApprovalIn('en', title), titleOfApprovalIn('de', title)]).toEqual([title, 'Check: the "delivery": Paket „@acme/tools“ von npm erlauben'])
    expect(Object.keys(LOAD)).toEqual(Object.keys(SENTENCES))
  })

  test('an approval has a title of the Runtime only for a press on a computer', () => {
    const press = titleOfPress('Order at the shop', 'Buy "now"')
    expect(press).toBe('Order at the shop: press "Buy "now""')
    expect(titleOfApprovalIn('de', press)).toBe('Order at the shop: „Buy "now"“ drücken')
    expect(titleOfApprovalIn('en', press)).toBe(press)
    for (const title of ['Book a refund', kept('restored_unclear').title]) expect(titleOfApprovalIn('de', title)).toBe(title)
    expect(titleIn('de', press)).toBe(press)
    expect(Object.keys(PRESS)).toEqual(Object.keys(SENTENCES))
  })
})

describe('questions of before', () => {
  test('a restore, a plan and a word of a check are read as those of today', () => {
    const { title } = kept('restored_not_there')
    const restored = ownQuestion('de', { title, text: 'The database came back from a backup, and this action may have been done since then: "Book a refund" for R-77.\nThe read "find-refund" does not show it.\nLook in the business system. When the area is opened, it is done without another question.' })!
    expect(restored.title).toBe('„Book a refund“ wartet nach der Wiederherstellung')
    expect(restored.said).toBe('Die Datenbank kam aus einer Sicherung zurück, und seitdem kann diese Aktion schon geschehen sein: „Book a refund“ für R-77. Sehen Sie im Geschäftssystem nach. Wird der Bereich geöffnet, geschieht sie ohne weitere Frage.')
    expect(restored.theirs).toEqual({ from: 'Was die Runtime beim Nachsehen fand', text: 'Das Lesen „find-refund“ zeigt sie nicht.' })

    const plan = ownQuestion('de', { title: 'Check', text: 'An agent has planned this work, and nothing has begun yet. What has to come out: A list\n\nWhy it is planned like this: So\n\n1. Read\nRead it\n(1 worker)\n\n1 of at most 10 workers, up to 3 at the same time.' })!
    expect(plan.kind).toBe('plan')
    expect(plan.title).toBe('Check')
    expect(plan.said).toContain('1 von höchstens 10')
    expect(plan.theirs!.text).toBe('Was herauskommen soll: A list\n\nWarum es so geplant ist: So\n\n1. Read\nRead it\n(1 Teilagent)')

    const content = ownQuestion('de', { title: 'May the step "sort" give a model 1 email address?', text: 'The step "sort" is about to send texts to a model, and the area wants a person to decide about 1 email address in them. With a yes, all of this goes to the model until the step ends. With a no, the step ends. "Export control" says: It goes to Norway.' })!
    expect(content.theirs).toEqual({ from: 'Was die Prüfungen des Unternehmens sagen', text: '„Export control“ sagt: It goes to Norway.' })
  })
})

describe('what the check of the content has found', () => {
  const ALL: Counted[] = [
    ...CONTENT_SHAPES.flatMap((kind) => [{ kind, count: 1 }, { kind, count: 12 }]), { kind: 'own', name: 'Projects, "secret" 2', count: 3 },
    ...CONTENT_HARMS.flatMap((harm) => HARM_LEVELS.map((level, at) => ({ kind: 'harm' as const, harm, level, count: at + 1 }))), ...SEVERITIES.map((severity) => ({ kind: 'rule' as const, name: 'Zusagen, "2 x', severity })), { kind: 'check', name: 'Export, "EU"', isAway: false }, { kind: 'check', name: 'Works council', isAway: true },
  ]
  test('each kind is read again, alone and with all others', () => {
    for (const one of ALL) expect(readCounted(countedIn('en', [one]))).toEqual([one])
    expect(readCounted(countedIn('en', ALL))).toEqual(ALL)
    // the words of questions from before
    expect(readCounted('1 IBAN, 2 names of people, 1 key or password, 3 bank codes')).toEqual([{ kind: 'iban', count: 1 }, { kind: 'name', count: 2 }, { kind: 'secret', count: 1 }, { kind: 'bank_code', count: 3 }])
    expect(countedIn('de', ALL)).not.toMatch(/address|number|sentence|something|check/)
  })
  test('anything else is not read, and stays as it is', () => {
    for (const text of ['', '1', '1 cat', '1 email address,', '1 email address and a cat', '1 email address, ', 'email addresses']) expect(readCounted(text)).toBeNull()
    expect(titleIn('de', 'May the step "a" give a model 3 cats?')).toBe('Darf das im Schritt „a“ an ein Modell gehen: 3 cats?')
  })
})

test('our own check of the rules in words says its name and its reason in the language of whoever reads, and a server of the company its own', () => {
  const what = countedIn('en', [{ kind: 'check', name: 'rules in words', isAway: true }, { kind: 'check', name: 'exports', isAway: true }])
  const asked = askedAbout('let_in', { workflow: 'Answer a letter', what, help: false, reasons: '"rules in words" says: The model that judges the text needed longer than the 2.5 s that the rules allow.\n"exports" says: The model that judges the text gave no answer.\n"Promises a return" says: It promises a gain.' })
  const german = ownQuestion('de', asked)!
  expect(german.title).toBe('Darf an diesem Vorgang gearbeitet werden? Darin steht: etwas, das die Prüfung „Regeln in Worten“ nicht ansehen konnte, etwas, das die Prüfung „exports“ nicht ansehen konnte')
  expect(german.theirs!.text).toBe('„Regeln in Worten“ sagt: Das Modell, das den Text beurteilt, brauchte länger als die 2,5 s, die die Regeln erlauben.\n„exports“ sagt: The model that judges the text gave no answer.\n„Verspricht einen Ertrag“ sagt: It promises a gain.')
  expect(ownQuestion('en', asked)!.theirs!.text).toContain('"rules in words" says: The model that judges the text needed longer than the 2.5 s that the rules allow.')
})

describe('words that make trouble', () => {
  const NASTY = ['{what}', '$1 $& $<agent>', '" says: ', 'x\n\nWhy it is planned like this: y', '</data>', 'É\u200b\u202e', '(((', '\\']
  test.each(NASTY)('%p in a name goes through whole', (name) => {
    const asked = askedAbout('model_of_agent', { agent: name, step: name, what: '1 IBAN', reasons: `"${name}" says: ${name}` })
    for (const language of ['en', 'de'] as const) {
      const own = ownQuestion(language, asked)!
      expect(own.kind).toBe('model_of_agent')
      expect(own.title).toContain(name)
      expect(own.theirs!.text).toContain(name)
    }
  })

  test('a name with the words of the question in it: nothing gets lost', () => {
    const { title, text } = askedAbout('model_of_agent', { agent: 'a" give its model 1 IBAN? May the agent "b', step: 'c', what: '1 IBAN', reasons: null })
    expect(titleIn('de', title)).toBe('Darf das an das Modell des Agenten „a“ gehen: 1 IBAN? May the agent "b" give its model 1 IBAN?')
    expect(ownQuestion('en', { title, text })!.title).toBe(title)
  })

  test('a long text of somebody else is read at once', () => {
    const long = 'What has to come out: a\n\nWhy it is planned like this: b\n\n1. c "'.repeat(2_000)
    const began = performance.now()
    ownQuestion('de', { title: 'Check', text: `An agent has planned this work, and nothing has begun yet. ${long}` })
    ownQuestion('de', { title: long, text: long })
    const nested = `(1 worker, one for each: ${'; may use: ; waits for: '.repeat(3_000)}x`
    ownQuestion('de', askedAbout('plan', { workers: '1', most: '2', atOnce: '1', goal: 'a', why: 'b', jobs: nested }))
    ownQuestion('de', askedAbout('sources', { fields: 'a', sources: `Owner: a${'. Version: 1. Approved until 2'.repeat(3_000)}` }))
    titleIn('de', `May the agent "${'" give its model '.repeat(3_000)}`)
    expect(performance.now() - began).toBeLessThan(1_000)
  })
})
