import { describe, expect, test } from 'bun:test'
import { isOfOther, isToSender, letterIn, writerOf } from '../index.ts'

const LETTER = `Kay Lamont
Elm Road 4
24103 Kiel

Lumen Ltd
Harbour Street 12
24105 Kiel

Kiel, 4 January 2027

Invoice 4711 of 12 December 2026

Dear Sir or Madam,

If we do not hear from you by 20 January, we hand the matter to our lawyer.

Yours faithfully
Kay Lamont`

describe('what is a letter', () => {
  test('one with a greeting and a goodbye, with the day in its head', () => {
    expect(letterIn(LETTER)).toEqual({ text: LETTER, day: '2027-01-04', from: null, to: null, signature: 'Kay Lamont' })
  })

  test.each([
    ['Sehr geehrte Damen und Herren,\n\nbitte antworten Sie bis zum 20. Januar.\n\nMit freundlichen Grüßen\nKay Lamont'],
    ['Madame, Monsieur,\n\nNous attendons votre réponse.'],
    ['Estimados señores:\n\nEsperamos su respuesta.\n\nAtentamente,\nKay Lamont'],
    ['Spett.le Lumen S.r.l.,\n\nattendiamo una risposta.\n\nDistinti saluti'],
    ['Geachte heer, mevrouw,\n\nWij wachten op uw antwoord.\n\nMet vriendelijke groet,\nKay Lamont'],
    ['Prezados senhores,\n\nAguardamos a sua resposta.\n\nAtenciosamente'],
    ['Szanowni Państwo,\n\nczekamy na odpowiedź.\n\nZ poważaniem'],
    ['To whom it may concern:\n\nWe wait for an answer.'],
    ['We have waited for weeks now.\n\nKind regards\nKay Lamont'],
    ['**Dear Lumen team,**\n\nWe have waited for weeks now.'],
  ])('%p', (text) => expect(letterIn(text)?.to ?? null).toBe(text.includes('Lumen') ? (text.includes('Spett') ? 'Lumen S.r.l' : 'Lumen team') : null))

  test.each([
    ['a contract', '§ 1 Term\n\nThis contract begins on 1 January 2027. The tenant pays until the 3rd of each month.\n\n§ 2 Notice\n\nKiel, 4 January 2027'],
    ['a price list', 'Article | Price\nDesk lamp | 49.00\nHello Kitty lamp | 29.00\n\nOur offer holds until 31 January 2027.'],
    ['a form of ours', 'Claim form\n\nPlease return this form by 31 January 2027.\n\nName: Kay Lamont\nSignature:'],
    ['nothing', '  \n'],
    ['a manual that begins with a greeting', `Dear customer,\n\n${'Do not touch the lamp while it is hot. You can burn your hand. '.repeat(200)}`],
    ['a book', `Dear reader,\n\n${'a '.repeat(25_000)}\n\nKind regards`],
  ])('%s is none', (_, text) => expect(letterIn(text)).toBeNull())
})

describe('the day in its head', () => {
  const head = (lines: string): string | null => letterIn(`${lines}\n\nDear Sir or Madam,\n\nWe wait.\n\nYours faithfully`)!.day
  test.each([
    ['Kiel, 4 January 2027', '2027-01-04'], ['Kiel, den 4. Januar 2027', '2027-01-04'], ['Date: 2027-01-04', '2027-01-04'], ['Datum: 04.01.2027', '2027-01-04'], ['Paris, le 4 janvier 2027', '2027-01-04'],
    ['4 January 2027', '2027-01-04'], ['Frankfurt am Main, 24.01.2027', '2027-01-24'], ['Lumen Ltd          Kiel, 4 January 2027', '2027-01-04'],
    ['Invoice of 12 December 2026\nKiel, 4 January 2027', '2027-01-04'], ['24 December 2026\nKiel, 4 January 2027', '2027-01-04'],
  ])('%p', (lines, day) => expect(head(lines)).toBe(day))
  test.each([['Date of purchase: 12 May 2026'], ['Invoice 4711 of 12 December 2026'], ['Your letter of 2 January 2027'], ['Kiel, 03/04/2027'], ['Kiel, in January']])('%p says none', (lines) => expect(head(lines)).toBeNull())
  test('what stands below the greeting is no head', () => expect(letterIn('Dear Sir or Madam,\n\n12 May 2026\n\nYours faithfully')!.day).toBeNull())
})

describe('a mail that was saved as a file', () => {
  const MAIL = '# The lamp\n\n- From: Kay Lamont (example.org)\n- To: Lumen Ltd (lumen.example)\n- Date: 2027-01-04 09:12 UTC\n- Attached: photo.jpg\n\nThe lamp has burnt my hand.'
  test('says from whom it is, to whom and when', () => {
    expect(letterIn(MAIL)).toEqual({ text: 'The lamp\n\nThe lamp has burnt my hand.', day: '2027-01-04', from: 'Kay Lamont (example.org)', to: 'Lumen Ltd (lumen.example)', signature: '' })
  })
  test('without a subject, a day and a reader', () => {
    expect(letterIn('- From: Kay Lamont\n\nIt burns.')).toEqual({ text: 'It burns.', day: null, from: 'Kay Lamont', to: null, signature: '' })
  })
})

describe('a letter to whoever sends it now', () => {
  const of = (to: string | null, signature = '', from: string | null = null) => ({ to, from, signature })
  test.each([
    [of('Ms Lamont', 'Lumen Ltd\nJan Ode'), ['Kay Lamont'], true],
    [of('Kay', 'Lumen Ltd'), ['kay.lamont@example.org'], true],
    [of('Kay Lamont (example.org)', '', 'Lumen Ltd (lumen.example)'), ['Kay Lamont', 'kay@example.org'], true],
    // somebody of our company with the same name
    [of('Ms Lamont', 'Kay Lamont'), ['Kay Lamont'], false],
    [of('Mr Ode', 'Kay Lamont'), ['Kay Lamont'], false],
    [of(null, 'Lumen Ltd'), ['Kay Lamont'], false],
    [of('Ms Lamont', 'Lumen Ltd'), [], false],
    [of('Ms Lamont', 'Lumen Ltd'), ['4711@example.org'], false],
  ])('%p', (letter, sender, is) => expect(isToSender(letter, sender)).toBe(is))
})

describe('who has written it', () => {
  test.each([
    [{ from: 'Kay Lamont (example.org)', signature: 'x' }, 'Kay Lamont'], [{ from: '(example.org)', signature: '' }, null],
    [{ from: null, signature: 'Kay Lamont' }, 'Kay Lamont'], [{ from: null, signature: '\n**Kay van der Berg**\nElm Road 4' }, 'Kay van der Berg'],
    [{ from: null, signature: '(signed)\nKay Lamont\n\nEnclosure: invoice' }, 'Kay Lamont'], [{ from: null, signature: 'Enclosed: 2 photos' }, null], [{ from: null, signature: '' }, null],
  ])('%p', (letter, writer) => expect(writerOf(letter)).toBe(writer))
  test.each([
    ['Kay Lamont', ['Kay Lamont'], false], ['Kay Lamont', ['k.lamont@example.org'], false], ['Kay Lamont', ['scanner@lumen.example', 'Scanner'], true], ['Kay Lamont', [], true], [null, ['scanner@lumen.example'], false],
  ] as const)('%p, sent by %p', (writer, sender, is) => expect(isOfOther(writer, sender)).toBe(is))
})

describe('on paper a line ends where the paper does', () => {
  const textOf = (text: string) => letterIn(`Dear Sir or Madam,\n\n${text}\n\nKind regards\nRosa Beispiel`)!.text.split('\n\n')[1]
  test('a sentence goes on in the next line, also in a narrow column and before a number', () => {
    expect(textOf('the lamp came on Monday. If we do not hear from you by\n12 January, we hand it to our lawyer.')).toBe('the lamp came on Monday. If we do not hear from you by 12 January, we hand it to our lawyer.')
    expect(textOf('The lamp has burnt the hand of my\ndaughter, and we were with the\nDoctor Muster on Monday.')).toBe('The lamp has burnt the hand of my daughter, and we were with the Doctor Muster on Monday.')
  })
  test('an address, a list and a table stay as they are, and so does a sentence that has ended', () => {
    for (const text of ['Rosa Beispiel\nMusterweg 3\n24103 Kiel', 'What we have bought from you since the year before last:\n- a lamp\n- a chair', '| Article | Price |\n| --- | --- |\n| A lamp with three very long arms | 20 |', 'The lamp is broken, and nobody has answered me.\nPlease send a new one.'])
      expect(textOf(text)).toBe(text)
  })
  test('the greeting and the goodbye stay by themselves', () => {
    expect(letterIn('Sehr geehrte Damen und Herren, liebe Frau Muster,\ndie Lampe ist kaputt.\nMit freundlichen Grüßen\nRosa Beispiel')!.text.split('\n')).toHaveLength(4)
  })
})
