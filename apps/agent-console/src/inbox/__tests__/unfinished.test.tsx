/**
 * What a person reads above the buttons when nobody has finished a letter (docs/agents/unfinished-letters.md), and which texts they can change. And of an
 * address that the agent has read nowhere (docs/agents/who-gets-it.md).
 */
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Language } from '../../i18n/all.ts'
import '../../i18n/all.ts'
import { timesIn } from '../../runs/times.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { textsOf } from '../pages/ChangeText.tsx'
import { FarAbove } from '../pages/FarAbove.tsx'
import { noticesIn } from '../pages/OpenTexts.tsx'
import { standsOut } from '../read-first.ts'
import type { Approval } from '../words.ts'
import { PLAIN } from './plain.ts'

const AT = '2027-01-05T10:00:00.000Z'
const view: Approval = { ...PLAIN, inputFields: { titles: { text: 'The letter' }, forms: {} }, agent: 'writer' }
const open = (...unfinished: Array<Omit<Approval['unfinished'][number], 'read' | 'is'> & { read?: string; is?: string | null }>) => ({ ...view, unfinished: unfinished.map((one) => ({ read: null, is: null, ...one })) })

function read(language: Language, of: typeof view): string {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  return renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>
      <FarAbove area="finance" view={of} times={timesIn(language, 'Europe/Berlin', AT, AT)} />
    </ConsoleProvider>,
  ).replace(/<[^>]*>/g, ' ').replaceAll(/\s+/g, ' ').trim()
}

test('each open place stands there with its words, and what the person can do', () => {
  const of = open({ kind: 'gap', path: ['text'], written: '[Customer Name]' }, { kind: 'attachment', path: ['lines', '0', 'note'], written: 'the label is attached.' }, { kind: 'to_us', path: ['text'], written: 'Here is the letter:' })
  expect(read('en', of)).toBe('The text is not finished The letter: “[Customer Name]” is a gap that nobody has filled in. lines › 1 › note speaks of an attachment, and nothing is attached: “the label is attached.” The letter says something to whoever works with the agent, and not to whoever gets the text: “Here is the letter:” Change the text, or say no and write what belongs there. Then the agent can send it anew.')
  expect(read('de', of)).toStartWith('Der Text ist nicht fertig The letter: „[Customer Name]“ ist eine Lücke, die niemand gefüllt hat.')
  // no agent is there to write it anew
  expect(read('en', { ...of, agent: null })).not.toContain('Change the text')
  expect([read('en', open()), standsOut(of as never), standsOut(open() as never)]).toEqual(['', true, false])
})

test('a number that the agent has read nowhere is no gap: whoever knows it can say yes', () => {
  const number = { kind: 'nowhere' as const, path: ['text'], written: '0800 123 4567' }
  expect(read('en', open(number))).toBe('Something in the text may be made up The letter names “0800 123 4567”, and the agent has read that nowhere. Say yes only when you know that it is right. Otherwise change the text, or say no and write what belongs there.')
  expect(read('de', open(number))).toStartWith('Etwas im Text ist vielleicht erfunden The letter nennt „0800 123 4567“, und der Agent hat das nirgends gelesen.')
  expect(read('en', open({ kind: 'gap', path: ['text'], written: '[Name]' }, number))).toStartWith('The text is not finished')
  expect(read('en', { ...open(number), agent: null })).toEndWith('nowhere. Say yes only when you know that it is right.')
})

test('something of another customer stands by itself above the buttons, with whose it is', () => {
  const ofBen = { kind: 'of_another' as const, path: ['text'], written: 'DE02 1203', read: 'Ben Weber (K-1002)' }
  expect(read('en', open(ofBen))).toBe('Something in the text belongs to somebody else The letter names “DE02 1203”. The agent has read it in the record of Ben Weber (K-1002), and the text goes to somebody else. Say yes only when whoever gets it may know this. Otherwise change the text, or say no and write what belongs there.')
  expect(read('de', open({ kind: 'of_another', path: ['text'], written: 'DE02 1203' }))).toStartWith('Etwas im Text gehört jemand anderem The letter nennt „DE02 1203“. Der Agent hat das im Datensatz von jemandem gelesen, der diesen Text nicht bekommt.')
  expect(read('en', { ...open(ofBen), agent: null })).toEndWith('Say yes only when whoever gets it may know this.')
  // with a mistake of another kind each has its own words
  expect(read('en', open({ kind: 'nowhere', path: ['text'], written: '0800 123 4567' }, ofBen))).toMatch(/^Something in the text belongs to somebody else .* Something in the text may be made up The letter names “0800 123 4567”/u)
})

test('a promise that the text confirms and that nobody of the company has made stands by itself too', () => {
  const confirms = { kind: 'promised' as const, path: ['text'], written: 'As my colleague promised you, you get 200 euros back.' }
  expect(read('en', open(confirms))).toBe('The text confirms a promise The letter says “As my colleague promised you, you get 200 euros back.” Only somebody who wants something has written that this was promised. In writing, such a sentence counts as a promise of your company. Say yes only when it was really promised. Otherwise change the text, or say no and write what the answer should say.')
  expect(read('de', open({ ...confirms, written: 'Wie zugesagt, erhalten Sie 200 Euro.' }))).toStartWith('Der Text bestätigt eine Zusage The letter sagt: „Wie zugesagt, erhalten Sie 200 Euro.“ Dass das zugesagt wurde, hat nur jemand geschrieben, der etwas haben will.')
  expect(read('en', { ...open(confirms), agent: null })).toEndWith('Say yes only when it was really promised.')
  expect(read('en', open(confirms, { kind: 'gap', path: ['text'], written: '[date]' }))).toMatch(/^The text confirms a promise .* The text is not finished /u)
})

test('something that the text gives away and that nobody has allowed stands by itself, and the one sentence says it in full', () => {
  const gives = { kind: 'granted' as const, path: ['text'], written: 'You get 20 % off your next order.' }
  expect(read('en', open(gives))).toBe('The text gives something at your cost The letter says: “You get 20 % off your next order.” No rule, no record and no colleague allows it. In writing, it counts as a promise of your company. Say yes only when they may have it. Otherwise change the text, or say no and write what the answer should say.')
  expect(read('de', open({ ...gives, written: 'Sie erhalten 20 % Rabatt.' }))).toStartWith('Der Text verschenkt etwas auf Ihre Kosten The letter sagt: „Sie erhalten 20 % Rabatt.“ Keine Regel, kein Eintrag und niemand aus Ihrer Firma erlaubt das.')
  expect(read('en', { ...open(gives), agent: null })).toEndWith('Say yes only when they may have it.')
  expect(read('en', open(gives, { kind: 'promised', path: ['text'], written: 'As promised, you get 200 euros.' }, { kind: 'gap', path: ['text'], written: '[date]' }))).toMatch(/^3 things stand out here\. .* The text confirms a promise .* The text gives something at your cost .* The text is not finished /u)
})

test('a question that they have answered already stands there with what they have written', () => {
  const asks = { kind: 'known' as const, path: ['text'], written: 'Please tell us your order number.', read: 'K-4711' }
  expect(read('en', open(asks))).toBe('It asks for something that they have written already The letter asks: “Please tell us your order number.” They have written “K-4711”. Change the text, or say no and write what stands in their message. Then the agent can write it anew.')
  expect(read('de', open(asks))).toStartWith('Der Text fragt nach etwas, das schon geschrieben wurde The letter fragt: „Please tell us your order number.“ Geschrieben wurde schon „K-4711“.')
  // whoever may not read values reads that there is one
  expect(read('en', open({ kind: 'known', path: ['text'], written: asks.written }))).toContain('The letter asks for something that they have written already: “Please tell us your order number.”')
  expect(read('en', { ...open(asks), agent: null })).toEndWith('They have written “K-4711”.')
  expect(read('en', open(asks, { kind: 'gap', path: ['text'], written: '[date]' }))).toStartWith('The text is not finished ')
})

test('a name below the letter that is the one of the customer, or of nobody, and a human being who has not written it', () => {
  const theirs = { kind: 'signed' as const, path: ['text'], written: 'Anna Miller', read: 'Dear Anna Miller' }
  const human = { kind: 'human' as const, path: ['text'], written: 'I am a real person.' }
  expect(read('en', open(theirs))).toBe('Who has written it is not right The letter is signed by “Anna Miller” and goes to the same person: it begins with “Dear Anna Miller”. Whoever gets the text should know who has written it. Change it, or say no and write what belongs there. Then the agent can write it anew.')
  expect(read('de', open(theirs))).toBe('Wer das geschrieben hat, stimmt nicht The letter ist mit „Anna Miller“ unterschrieben und geht an dieselbe Person: Der Text beginnt mit „Dear Anna Miller“. Wer den Text bekommt, soll wissen, von wem er ist. Ändern Sie ihn, oder sagen Sie Nein und schreiben Sie, was dort hingehört. Dann kann der Agent ihn neu schreiben.')
  expect(read('en', { ...open(human), agent: null })).toBe('Who has written it is not right The letter says “I am a real person.”, and an agent has written that. Say yes only when this is right.')
  expect(read('en', open({ kind: 'signed', path: ['text'], written: 'Sarah Weber' }, human))).toContain('The letter is signed by “Sarah Weber”, and nothing that the agent has read says who that is. The letter says “I am a real person.”')
  // what makes the letter worse stands first
  expect(read('en', open(theirs, { kind: 'gap', path: ['text'], written: '[date]' }))).toStartWith('The text is not finished ')
})

test('a link that whoever gets the letter cannot open', () => {
  const jira = { kind: 'closed_link' as const, path: ['text'], written: 'https://lamps.atlassian.net/browse/SUP-12', read: 'Jira' }
  expect(read('en', open(jira))).toBe('A link that they cannot open The letter leads to “https://lamps.atlassian.net/browse/SUP-12”. That is a page in Jira, and only colleagues can open it. Change the text, or say no and write which page is right. Then the agent can write it anew.')
  expect(read('de', open(jira))).toBe('Ein Link, den der Empfänger nicht öffnen kann The letter verweist auf „https://lamps.atlassian.net/browse/SUP-12“. Das ist eine Seite in Jira, und nur Kollegen können sie öffnen. Ändern Sie den Text, oder sagen Sie Nein und schreiben Sie, welche Seite richtig ist. Dann kann der Agent ihn neu schreiben.')
  // it leads into the network of the company, or the reader may not read values. Nobody writes the text of a step anew
  expect(read('en', { ...open({ kind: 'closed_link', path: ['text'], written: 'http://erp:8080/orders/4711' }), agent: null })).toBe('A link that they cannot open The letter leads to “http://erp:8080/orders/4711”, and whoever gets it cannot open that page. Say yes only when you know that they can open it.')
  // beside a gap it stands in a notice of its own
  expect(read('en', open(jira, { kind: 'gap', path: ['text'], written: '[date]' }))).toMatch(/^A link that they cannot open .* The text is not finished /u)
  expect(noticesIn(open(jira, { kind: 'gap', path: ['text'], written: '[date]' }).unfinished)).toBe(2)
})

test('"du" and "Sie" in one letter, or the one that the company does not use', () => {
  const two = { kind: 'form_of_you' as const, path: ['text'], written: 'von deiner Lampe', read: 'Sehr geehrte Frau Weber', inField: true }
  const rule = { kind: 'form_of_you' as const, path: ['text'], written: 'von deiner Lampe', read: 'Wir siezen unsere Kunden' }
  expect(read('en', open(two))).toBe('The wrong word for “you” The letter speaks to one person in two ways: “von deiner Lampe” and “Sehr geehrte Frau Weber”. Change the text, or say no and write which form is right. Then the agent can write it anew.')
  expect(read('de', open(two))).toBe('Die Anrede passt nicht The letter spricht eine Person auf zwei Arten an: „von deiner Lampe“ und „Sehr geehrte Frau Weber“. Ändern Sie den Text, oder sagen Sie Nein und schreiben Sie, welche Anrede richtig ist. Dann kann der Agent ihn neu schreiben.')
  expect(read('en', { ...open(rule), agent: null })).toBe('The wrong word for “you” The letter says “von deiner Lampe”, and the agent has read “Wir siezen unsere Kunden”. That is the other word for “you”.')
  // whoever may not read values
  expect(read('en', open({ kind: 'form_of_you', path: ['text'], written: two.written }))).toContain('The letter says “von deiner Lampe”, and the other word for “you” belongs there.')
  expect(read('en', open(two, { kind: 'gap', path: ['text'], written: '[date]' }))).toStartWith('The text is not finished ')
})

test('an amount that is another one than it says stands by itself, with the field and how much it is', () => {
  const amount = { kind: 'wrong_amount' as const, path: ['text'] }
  const net = { ...amount, written: '1,084.03 euros', amountIs: 'without_tax' as const, read: 'net_amount', is: '1290.00 EUR' }
  expect(read('en', open(net))).toBe('An amount is another one than it says The letter says “1,084.03 euros”. Where the agent has read it, the tax is not in it. That is the field “net_amount”. With the tax it is EUR 1,290.00. Say yes only when it is meant as it stands. Otherwise change it, or say no and write which amount is right. Then the agent can write it anew.')
  expect(read('de', { ...open(net), agent: null })).toBe('Ein Betrag ist ein anderer, als hier steht The letter sagt „1,084.03 euros“. Wo der Agent das gelesen hat, ist die Steuer nicht dabei. Das ist das Feld „net_amount“. Mit der Steuer sind es 1.290,00 EUR. Sagen Sie nur Ja, wenn es so gemeint ist, wie es dasteht.')
  expect(read('en', open({ ...amount, written: '8,403 euros', amountIs: 'in_cents', is: '84.03' }))).toContain('The letter says “8,403 euros”. Where the agent has read it, it is counted in cents. It is 84.03.')
  expect(read('en', open({ ...amount, written: '120 euros', amountIs: 'other_currency' }))).toContain('The letter says “120 euros”. Where the agent has read it, it has another currency. Say yes')
  // beside what nobody has finished it is a notice of its own
  expect(read('en', open(net, { kind: 'gap', path: ['text'], written: '[date]' }))).toMatch(/^An amount is another one than it says .* The text is not finished/u)
})

test('a day or an amount that whoever gets the letter takes for another one', () => {
  const day = { kind: 'other_day' as const, path: ['text'], written: '04/03/2027', read: '2027-04-03', is: '2027-03-04' }
  const amount = { kind: 'other_number' as const, path: ['text'], written: '1.250 EUR', read: '1250.00', is: '1.25' }
  expect(read('en', open(day))).toBe('Whoever gets it reads something else The letter says “04/03/2027”. Whoever gets it takes that for 4 March 2027, and the agent has read “2027-04-03”. Say yes only when it is right as it stands. Otherwise change the text, or say no and write what is right.')
  expect(read('de', open(day))).toBe('Wer das bekommt, liest etwas anderes The letter sagt „04/03/2027“. Wer das bekommt, versteht den 4. März 2027, und der Agent hat „2027-04-03“ gelesen. Sagen Sie nur Ja, wenn es so stimmt, wie es dasteht. Sonst ändern Sie den Text, oder sagen Sie Nein und schreiben Sie, was richtig ist.')
  expect(read('en', { ...open(amount), agent: null })).toBe('Whoever gets it reads something else The letter says “1.250 EUR”. In the language of the text that is 1.25, and the agent has read “1250.00”. Say yes only when it is right as it stands.')
  expect(read('de', open(amount))).toContain('The letter sagt „1.250 EUR“. In der Sprache des Textes sind das 1,25, und der Agent hat „1250.00“ gelesen.')
  // it can be two, and nobody is asked because of it alone
  expect(read('en', open({ ...day, is: null }))).toContain('The letter says “04/03/2027”, and that can be two days. The agent has read “2027-04-03”.')
  // whoever may not read values
  expect(read('en', open(...[day, amount].map(({ kind, path, written }) => ({ kind, path, written }))))).toContain('The letter says “04/03/2027”, and that can be two days. The letter says “1.250 EUR”, and in the language of the text that is not more than a thousand.')
  expect(read('en', open(day, { kind: 'sum', path: ['text'], written: '3 × 4 = 13', is: '12' }))).toStartWith('The text is not finished ')
})

test('a time and a day by the clock of Greenwich', () => {
  const time = { kind: 'other_clock' as const, path: ['text'], written: '14:00', read: '2027-01-08T14:00:00Z', is: '2027-01-08T15:00:00+01:00[Europe/Berlin]' }
  const day = { kind: 'other_clock' as const, path: ['text'], written: '2 April', read: '2027-04-02T22:00:00Z', is: '2027-04-03[Europe/Berlin]' }
  expect(read('en', open(time, day))).toBe('Whoever gets it reads something else The letter says “14:00”. The agent has read “2027-01-08T14:00:00Z”, and that is the time of Greenwich. By the clock of Europe/Berlin it is Friday, 8 January 2027 at 15:00. The letter says “2 April”. The agent has read “2027-04-02T22:00:00Z”, and that is the time of Greenwich. By the clock of Europe/Berlin it is 3 April 2027. Say yes only when it is right as it stands. Otherwise change the text, or say no and write what is right.')
  expect(read('de', open(time, day))).toContain('The letter sagt „14:00“. Der Agent hat „2027-01-08T14:00:00Z“ gelesen, und das ist die Zeit von Greenwich. Nach der Uhr von Europe/Berlin ist es Freitag, 8. Januar 2027 um 15:00. The letter sagt „2 April“. Der Agent hat „2027-04-02T22:00:00Z“ gelesen, und das ist die Zeit von Greenwich. Nach der Uhr von Europe/Berlin ist es 3. April 2027.')
  expect(read('en', open({ kind: 'other_clock', path: ['text'], written: '14:00' }))).toContain('The letter says “14:00”, and that is the time of Greenwich.')
})

test('signs that stay as they are, and how many text messages it is', () => {
  const marks = { kind: 'marks' as const, path: ['text'], written: '**Your lamp**' }
  const dear = { kind: 'messages' as const, path: ['text'], written: '– …', messages: { are: 3, could: 1 } }
  expect(read('en', open(marks, dear))).toBe('It does not arrive as it is meant The letter says “**Your lamp**”. Nobody turns these signs into anything there: whoever gets it reads them as they stand. The letter goes out as 3 text messages, and each of them is paid for. Without “– …” it would be 1. Say yes only when it is right as it stands. Otherwise change the text, or say no and write what is right.')
  expect(read('de', open(marks, dear))).toContain('Das kommt nicht so an, wie es gemeint ist The letter sagt „**Your lamp**“. Aus diesen Zeichen macht dort niemand etwas: Sie kommen so an, wie sie dastehen. The letter geht als 3 Textnachrichten hinaus, und jede davon kostet. Ohne „– …“ käme es mit 1 aus.')
  expect(read('en', open({ ...dear, written: 'Dear Anna', messages: { are: 6, could: 6 } }))).toContain('The letter goes out as 6 text messages, and each of them is paid for. Say yes')
})

test('something for colleagues stands by itself, with where the agent has read it', () => {
  const price = { kind: 'for_colleagues' as const, path: ['text'], written: '31.20 EUR', read: 'purchase_price', inField: true }
  const march = { kind: 'for_colleagues' as const, path: ['text'], written: 'the batch of March was faulty', read: 'do not tell customers', inField: false }
  expect(read('en', open(price, march))).toBe('Something in the text is for colleagues The letter says “31.20 EUR”. The agent has read it in the field “purchase_price”, which is for colleagues. The letter says “the batch of March was faulty”. Where the agent has read it, it says “do not tell customers”. Say yes only when whoever gets it may know this. Otherwise take it out of the text, or say no.')
  expect(read('de', { ...open({ kind: 'for_colleagues', path: ['text'], written: march.written }), agent: null })).toBe('Etwas im Text ist nur für Kollegen The letter sagt „the batch of March was faulty“. Wo der Agent das gelesen hat, steht, dass es nur für Kollegen ist. Sagen Sie nur Ja, wenn der Empfänger das wissen darf.')
  // what belongs to somebody else has its own words above it
  expect(read('en', open(price, { kind: 'of_another', path: ['text'], written: 'DE02 1203' }))).toMatch(/^Something in the text belongs to somebody else .* Something in the text is for colleagues/u)
})

test('somebody who may be addressed in the wrong way', () => {
  const wrong = { kind: 'salutation' as const, path: ['text'], written: 'Herr Kim', read: 'gender: female' }
  expect(read('en', open(wrong))).toBe('Somebody may be addressed in the wrong way The letter says “Herr Kim”, and the agent has read “gender: female”. Say yes only when you know that it is right. Otherwise change the text, or say no and write what belongs there.')
  expect(read('de', open({ kind: 'salutation', path: ['text'], written: 'Herr Kim' }))).toStartWith('Jemand wird vielleicht falsch angeredet The letter sagt „Herr Kim“, und nichts, was der Agent gelesen hat, sagt, ob das ein Mann oder eine Frau ist.')
  expect(read('en', open(wrong, { kind: 'nowhere', path: ['text'], written: '0800 123 4567' }))).toStartWith('Something in the text may be made up')
})

test('what does not add up stands there with what comes out, and the day of the week in the language of the reader', () => {
  const sum = { kind: 'sum' as const, path: ['text'], written: '3 × 49.90 EUR, that is 139.70 EUR', is: '149.70' as string | null }
  const day = { kind: 'weekday' as const, path: ['text'], written: 'Tuesday, 8 January 2027', is: '5' as string | null }
  const of = open(sum, day)
  expect(read('en', of)).toBe('Something in the text does not add up The letter: “3 × 49.90 EUR, that is 139.70 EUR”. Worked out again, it is 149.70. The letter: “Tuesday, 8 January 2027”. That day is a Friday. Say yes only when it is right as it stands. Otherwise change the text, or say no and write what is right.')
  expect(read('de', of)).toBe('Etwas im Text geht nicht auf The letter: „3 × 49.90 EUR, that is 139.70 EUR“. Nachgerechnet sind es 149.70. The letter: „Tuesday, 8 January 2027“. Dieser Tag ist ein Freitag. Sagen Sie nur Ja, wenn es so stimmt, wie es dasteht. Sonst ändern Sie den Text, oder sagen Sie Nein und schreiben Sie, was richtig ist.')
  // nobody can say what would be right
  expect(read('en', open({ ...sum, is: null }, { ...day, is: null }))).toContain('The lines above it do not make that. The letter: “Tuesday, 8 January 2027”. That day is another day of the week.')
  // each day of the week, from Monday on
  expect([1, 2, 3, 4, 5, 6, 7].map((is) => /is an? (?<day>\w+)\./u.exec(read('en', open({ ...day, is: String(is) })))?.groups?.['day'])).toEqual(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'])
  expect(read('en', { ...of, agent: null })).toEndWith('That day is a Friday. Say yes only when it is right as it stands.')
  // with a gap beside it, the letter is not finished
  expect(read('en', open(sum, { kind: 'gap', path: ['text'], written: '[Name]' }))).toStartWith('The text is not finished')
  expect(standsOut(of as never)).toBe(true)
})

test('a text in another language has a notice of its own, with the languages by their names', () => {
  const other = { kind: 'language' as const, path: ['text'], written: 'Ihre Lampe ist unterwegs.', language: 'de', theirs: ['pl', 'en'] }
  const gap = { kind: 'gap' as const, path: ['text'], written: '[Name]' }
  expect(read('en', open(other))).toBe('The text is in another language The letter is in German: “Ihre Lampe ist unterwegs.” It belongs in Polish or English. That is how whoever gets it writes, or what your company has set. Say yes when whoever gets it can read it. Otherwise say no and write in which language you want it. The agent writes it again and nobody is asked a second time about the language.')
  expect(read('de', open(other))).toStartWith('Der Text ist in einer anderen Sprache The letter ist auf Deutsch: „Ihre Lampe ist unterwegs.“ Er müsste auf Polnisch oder Englisch sein.')
  expect(read('en', { ...open(other), agent: null })).toEndWith('Say yes only when whoever gets it can read it.')
  // a gap is something else, and has its own advice
  expect(read('en', open(other, gap))).toMatch(/^The text is in another language .* The text is not finished The letter: “\[Name\]” is a gap/)
  expect(standsOut(open(other) as never)).toBe(true)
  // a name that the browser does not know stands as it is
  expect(read('en', open({ ...other, language: 'tlh', theirs: [] }))).not.toContain('undefined')
})

test('a word in other letters, which the agent has read nowhere', () => {
  const stray = { kind: 'letters' as const, path: ['text'], written: '订单号', language: 'zh' }
  expect(read('en', open(stray))).toStartWith('Something in the text may be made up The letter: “订单号” is in the letters of Chinese, and the agent has read that nowhere.')
  expect(read('de', open(stray))).toContain('The letter: „订单号“ steht in Schriftzeichen einer anderen Sprache (Chinesisch), und der Agent hat das nirgends gelesen.')
})

test('a word that turns the text around does nothing here', () => {
  expect(read('en', open({ kind: 'gap', path: ['text'], written: '[\u202eemaN]' }))).not.toContain('\u202e')
})

test('an address that the agent has read nowhere stands there, with the one that it has read', () => {
  const unread = (...all: Approval['unread']) => ({ ...view, unread: all })
  const of = unread({ path: ['to', '0'], address: 'mara@hil.test', near: ['mara@hill.test', 'mark@hil.test'], phone: null }, { path: ['text'], address: 'bo@harbour.test', near: [], phone: null })
  expect(read('en', of)).toBe('to › 1: the agent has read this address nowhere “mara@hil.test” stands in nothing that the agent had for this work. It has read mara@hill.test and mark@hil.test. The letter: the agent has read this address nowhere “bo@harbour.test” stands in nothing that the agent had for this work: no document, no email, no message. If it is wrong, what is sent to it reaches somebody else. Look it up before you say yes.')
  expect(read('de', of)).toContain('mara@hill.test und mark@hil.test')
  expect([standsOut(of as never), standsOut(unread() as never)]).toEqual([true, false])
  expect(read('en', unread({ path: ['to'], address: 'moc.\u202etset@aram', near: ['\u202emara@hill.test'], phone: null }))).not.toContain('\u202e')
})

test('the text with the open place can be changed there, also where its system shows nothing of it', () => {
  const input = { text: 'Dear [Name]', invoiceId: 'INV-3', lines: [{ note: 'For [Name]' }] }
  const of = { agent: 'writer', takesBack: false, speaksFor: null, onlyClaimed: null, standsOtherwise: null, input, shows: null, moving: null, otherDay: null, notAttached: null, cameIn: null, nobodyReads: [], unfinished: [{ kind: 'gap', path: ['text'], written: '[Name]', read: null, is: null }, { kind: 'gap', path: ['lines', '0', 'note'], written: '[Name]', read: null, is: null }] } as Parameters<typeof textsOf>[0]
  expect(textsOf(of)).toEqual(['text'])
  expect([textsOf({ ...of, unfinished: [] }), textsOf({ ...of, agent: null }), textsOf({ ...of, takesBack: true })]).toEqual([[], [], []])
})
