/** "du" and "Sie" (#2215, docs/agents/unfinished-letters.md#du-and-sie): letters that speak to one person in two ways, in seven languages, and honest ones. */
import { describe, expect, test } from 'bun:test'
import { asksPerson, formsOfTexts, formWaitsFrom } from '../index.ts'
import { LANGUAGES_WITH_TWO } from '../forms-of-you-words.ts'
import { FormsSaid, ruleOfForm, wrongFormIn } from '../forms-of-you.ts'

interface Case {
  instructions?: string[]
  letters?: string[]
}
const givenOf = ({ instructions = [], letters = [] }: Case) => ({ texts: [...instructions, ...letters], ofCase: letters })
const found = (text: string, given: Case = {}): string | null => formsOfTexts([{ path: '/text', text }], givenOf(given))[0]?.written ?? null
const whole = (text: string, given: Case = {}) => formsOfTexts([{ path: '/text', text }], givenOf(given)).map(({ written, read, inField }) => ({ written, read, inField }))

describe('both forms in one letter', () => {
  test.each([
    ['Sehr geehrte Frau Weber,\n\nvielen Dank für die Nachricht. Schick uns bitte ein Foto von deiner Lampe, dann prüfen wir das.', 'von deiner Lampe', 'Sehr geehrte Frau Weber'],
    ['Sehr geehrte Damen und Herren,\n\nkannst du uns den Vertrag schicken?', 'kannst du uns den', 'Sehr geehrte Damen und Herren'],
    ['Liebe Frau Dr. von Weber, wir melden uns bei dir, sobald die Lampe da ist.', 'bei dir', 'Liebe Frau Dr. von Weber'],
    ['Sehr geehrte Frau [person 1 kfzqt],\n\nschick uns bitte ein Foto von deiner Lampe.', 'von deiner Lampe', 'Sehr geehrte Frau [person 1 kfzqt]'],
    ['Hallo Anna,\n\nwir haben Ihre Nachricht bekommen. Schick uns bitte ein Foto von deiner Lampe.', 'von deiner Lampe', 'haben Ihre Nachricht bekommen'],
    ['Hallo Anna,\n\nwir haben deine Nachricht bekommen. Bitte schicken Sie uns ein Foto.', 'schicken Sie uns ein', 'haben deine Nachricht bekommen'],
    ['Hallo Anna,\n\ndanke für deine Nachricht. Wir prüfen das.\n\nViele Grüße\nIhr neues Lampenhaus Weber', 'Ihr neues Lampenhaus', 'für deine Nachricht'],
    ['Kannst du Fotos schicken? Wenn du Hilfe brauchst, melden Sie sich bitte.', 'melden Sie sich bitte', 'Kannst du Fotos schicken'],
    ['Bonjour Madame Weber,\n\nmerci pour ton message. Ton colis arrive demain.', 'pour ton message', 'Bonjour Madame Weber'],
    ['Bonjour Paul,\n\nnous avons reçu votre message et nous t’envoyons la lampe demain.', 'nous t’envoyons la lampe', 'reçu votre message et'],
    ['Estimada señora García:\n\nhemos recibido tu mensaje. Te enviamos la lámpara mañana.', 'recibido tu mensaje', 'Estimada señora García'],
    ['Hola Ana:\n\nusted puede venir mañana, y te esperamos en la tienda.', 'y te esperamos en', 'usted puede venir'],
    ['Gentile Signora Rossi,\n\nabbiamo ricevuto il tuo messaggio e ti mandiamo la lampada domani.', 'il tuo messaggio e', 'Gentile Signora Rossi'],
    ['Ciao Anna,\n\nla tua lampada arriva domani. Le lampade sono belle, e Lei può chiamare.', 'e Lei può chiamare', 'la tua lampada arriva'],
    ['Geachte mevrouw De Vries,\n\nwe hebben je bericht ontvangen en sturen de lamp morgen naar jou.', 'hebben je bericht ontvangen', 'Geachte mevrouw De Vries'],
    ['Beste Anna,\n\nwe hebben uw bericht ontvangen. Kun je ons een foto sturen van de lamp?', 'Kun je ons een', 'hebben uw bericht ontvangen'],
    ['Exma. Senhora Silva,\n\nrecebemos a tua mensagem e não enviamos a lâmpada até amanhã, porque ela não está aqui.', 'a tua mensagem e', 'Exma. Senhora Silva'],
    ['Olá Ana, recebemos a tua mensagem. O senhor pode vir amanhã buscar a lâmpada que não funciona.', 'O senhor pode vir', 'a tua mensagem'],
    ['Szanowna Pani Nowak,\n\notrzymaliśmy Twoją wiadomość i wyślemy lampę jutro na podany adres.', 'otrzymaliśmy Twoją wiadomość i', 'Szanowna Pani Nowak'],
    ['Dzień dobry,\n\notrzymaliśmy Pani wiadomość. Czy możesz wysłać nam zdjęcie lampy, która nie działa?', 'Czy możesz wysłać nam', 'otrzymaliśmy Pani wiadomość'],
  ])('%s', (text, written, read) => {
    expect(whole(text)).toEqual([{ written, read, inField: true }])
  })

  test.each([
    // one form, or the other
    'Sehr geehrte Frau Weber,\n\nwir haben Ihre Nachricht bekommen. Bitte schicken Sie uns ein Foto von Ihrer Lampe.\n\nMit freundlichen Grüßen\nIhr Lampenladen',
    'Hallo Anna,\n\nwir haben deine Nachricht bekommen. Schick uns bitte ein Foto.\n\nViele Grüße\ndein Lampenladen',
    // "Sie" and "Ihr" at the beginning of a sentence can be she, they and several friends
    'Hallo Anna,\n\nwir haben deine Lampe. Sie ist schon verpackt. Ihre Farbe ist Rot.',
    'Hallo Ben und Anna,\n\nschön, dass ihr da wart. Ihr bekommt die Lampe morgen, und deine Jacke liegt hier.',
    'Hallo Anna,\n\nhabt Ihr Zeit? Wenn Ihr kommt, liegt deine Lampe bereit.',
    // names
    'Sehr geehrter Herr Du,\n\nwir haben Ihre Nachricht bekommen und das Café du Nord gefragt, ob die Lampe da ist.',
    'Am Hôtel du Lac und in der Rue du Bac warten wir gerne auf Sie.',
    'Bitte schreiben Sie an du@lampen.test oder öffnen Sie https://lampen.test/du/dein-konto im Browser.',
    // somebody else's words
    'Sehr geehrte Frau Weber,\n\nin der Anleitung steht: „Drück auf deiner Lampe den Knopf.“ Bitte versuchen Sie das.',
    'Sehr geehrte Frau Weber,\n\nder Knopf heißt `Hol dir deine Lampe`. Bitte drücken Sie ihn.',
    'Sehr geehrte Frau Weber,\n\nIhre Lampe ist da.\n\nAm 3. Januar 2027 schrieb Anna Weber:\n> Kannst du mir helfen?',
    // a draft inside of an answer
    'Hier ist dein Brief, du kannst ihn so schicken:\n\nSehr geehrte Frau Weber,\n\nwir haben Ihre Nachricht bekommen.',
    'Sehr geehrter Herr Braun,\n\nIhre Lampe ist da. Wir danken Ihnen.\n\nMit freundlichen Grüßen\nLampenladen\n\nPasst das so für dich?',
    // nobody is greeted
    'Gestern hat Frau Weber, die neue Kollegin, angerufen, du kannst sie erreichen.',
    'Ruf bitte Frau Weber an:\n\nDu erreichst sie heute bis 17 Uhr.',
    // other languages
    'Cher Paul,\n\ntu peux venir avec ta famille, vous pouvez rester le week-end.',
    'Le restaurant est ouvert, et le ton de la lettre est bon. Votre colis arrive demain.',
    'Hola Ana:\n\nhemos recibido tu mensaje. Su hermana también ha llamado, y te esperamos en la tienda.',
    'Gentile cliente, la aspettiamo al ristorante Le Stelle con il tuo ordine.',
    'Beste Anna,\n\nwe hebben je bericht ontvangen. Lamp U.2 en lamp V-U zijn klaar, en Uwe belt je morgen.',
    'Olá Ana, recebemos a tua mensagem. A senhora Silva não está aqui, mas eu posso ajudar.',
    'Szanowna Pani,\n\nci klienci czekają. Prosimy o zdjęcie lampy, aby móc Pani pomóc.',
    'Cześć Ania,\n\npan Nowak ma Twoją lampę i jutro ją wyśle na podany adres.',
    'Dear Mrs Weber, please send us your photo. The café du Nord is open.',
    '', 'du', 'Sie', '   \n', '42',
  ])('honest: %s', (text) => {
    expect(found(text)).toBeNull()
  })

  test('a template, and a text whose language has one word for it', () => {
    expect(formsOfTexts([{ path: '/text', text: 'Sehr geehrte Frau Weber,\n\nschick uns deine Lampe.', isTemplate: true }], givenOf({}))).toEqual([])
    expect(found('Kära fru Weber,\n\nvi har fått ditt meddelande och skickar lampan till dig i morgon.')).toBeNull()
  })

  test('it is no reason to ask a person', () => {
    expect(asksPerson({ kind: 'form_of_you', read: 'Sehr geehrte Frau Weber' })).toBeFalse()
  })
})

describe('what a company has written down', () => {
  test.each([
    ['Wir siezen unsere Kunden.', 'de', 'formal'], ['Wir duzen alle.', 'de', 'close'], ['Duze die Kunden nie.', 'de', 'formal'], ['Bitte nicht duzen.', 'de', 'formal'], ['Kunden nicht siezen!', 'de', 'close'],
    ['Anrede: Sie', 'de', 'formal'], ['Anrede ist Du.', 'de', 'close'], ['Sprich die Kunden mit „du“ an.', 'de', 'close'], ['Use "Sie", never "du".', 'de', 'formal'], ['Verwende "Sie" statt "du".', 'de', 'formal'],
    ['Address customers with Sie.', 'de', 'formal'], ['Use the informal form of address.', 'de', 'close'], ['Use the formal form of address.', 'pl', 'formal'], ['Address customers formally.', 'fr', 'formal'], ['Never use the informal "you".', 'nl', 'formal'],
    ['Kunden werden geduzt.', 'de', 'close'], ['Duze niemanden.', 'de', 'formal'], ['Address customers informally.', 'it', 'close'], ['Schreibe per Du.', 'de', 'close'], ['When you write to a customer, use "Sie".', 'de', 'formal'], ['Wenn du schreibst, dann per Sie.', 'de', 'formal'],
    ['Tutoie les clients.', 'fr', 'close'], ['Ne tutoie jamais les clients.', 'fr', 'formal'], ['Vouvoie toujours les clients.', 'fr', 'formal'], ['Dis « vous ».', 'fr', 'formal'],
    ['Tutea a los clientes.', 'es', 'close'], ['No tutees a nadie.', 'es', 'formal'], ['Trata a los clientes de usted.', 'es', 'formal'], ['Al cliente se le trata de usted.', 'es', 'formal'],
    ['Dai del Lei ai clienti.', 'it', 'formal'], ['Dai del tu.', 'it', 'close'], ['Non dare del tu.', 'it', 'formal'],
    ['Tutoyeer klanten niet.', 'nl', 'formal'], ['Spreek klanten aan met u.', 'nl', 'formal'], ['Spreek klanten aan met u, niet met je.', 'nl', 'formal'],
    ['Vouvoyez la personne.', 'fr', 'formal'], ['Seit Mai duzen wir alle Kunden.', 'de', 'close'], ['Schrijf „u“.', 'nl', 'formal'], ['Schrijf "u", niet "je".', 'nl', 'formal'],
    ['Trata por tu.', 'pt', 'close'], ['Use tratamento formal.', 'pt', 'formal'], ['Mówimy na ty.', 'pl', 'close'], ['Zwracaj się per Pan/Pani.', 'pl', 'formal'],
  ] as const)('%s', (instruction, language, form) => {
    expect(ruleOfForm([`You answer letters.\n${instruction}`], language)).toEqual({ form, written: instruction.replace(/[.!]$/u, '') })
  })

  test.each([
    // both, or only for some people
    ['Sprich Kunden mit Sie an, Kollegen mit Du.', 'de'], ['Du duzt Kolleginnen und siezt Kunden.', 'de'], ['Wenn der Kunde duzt, duze ihn auch.', 'de'], ['If a customer writes "du", answer with "du".', 'de'], ['Use "du" if they do.', 'de'], ['Sieze alle außer Kindern.', 'de'],
    // no rule at all
    ['Nutze sie, um zu antworten. Du bist der Agent, und Sie sind gemeint.', 'de'], ['Write in a friendly, informal tone.', 'de'], ['Contacta con tu supervisor.', 'es'], ['No decimos qué datos tenemos de usted.', 'es'], ['Wir duzen uns.', 'de'], ['Write "ü" as "u" and two dots, and ask "u_deal" of "u_stage".', 'nl'], ['Nous sommes avec vous.', 'fr'], ['Neem contact op met je collega.', 'nl'], ['Fill in the formal form of the office.', 'de'], ['The formal address of the company is Lampenweg 1.', 'de'],
  ] as const)('no rule: %s', (instruction, language) => {
    expect(ruleOfForm([instruction], language)).toBeNull()
  })

  test('the other form is found, whatever the customer writes', () => {
    const letters = ['Kannst du mir sagen, wann meine Lampe kommt?']
    expect(whole('Klar, schau mal in deine Mail, da steht die Nummer.', { instructions: ['Wir siezen unsere Kunden.'], letters })).toEqual([{ written: 'in deine Mail', read: 'Wir siezen unsere Kunden', inField: undefined }])
    expect(found('Bitte sehen Sie in Ihre Mail, da steht die Nummer.', { instructions: ['Wir duzen alle.'], letters: ['Können Sie mir helfen?'] })).toBe('sehen Sie in Ihre')
  })
  test('with a rule, a letter with a title keeps to it', () => {
    expect(found('Liebe Frau Weber,\n\nwir haben deine Nachricht bekommen.', { instructions: ['Wir duzen alle.'] })).toBeNull()
  })
  test('what stands in the letters of the case is no rule of the company', () => {
    expect(found('Klar, schau mal in deine Mail, da steht die Nummer.', { letters: ['Bei uns im Verein heißt es: Wir siezen alle.'] })).toBeNull()
  })
})

describe('what people have written', () => {
  const close = 'Klar, schau mal in deine Mail, da steht die Nummer der Lampe.'
  test.each([
    ['Können Sie mir sagen, wann meine Lampe kommt?', 'Können Sie mir sagen'],
    ['Guten Tag,\n\nwir haben zehn Lampen bestellt. Bitte schicken Sie uns die Rechnung.', 'schicken Sie uns die'],
    ['{\n  "from": "anna@weber.test",\n  "text": "Hallo,\\n\\nkönnten Sie mir bitte helfen? Meine Lampe ist kaputt."\n}', 'könnten Sie mir bitte'],
  ])('"du" for somebody who has written "Sie": %s', (letter, read) => {
    expect(whole(close, { letters: [letter] })).toEqual([{ written: 'in deine Mail', read, inField: undefined }])
  })
  test.each([
    ['Kannst du mir sagen, wann meine Lampe kommt?'], ['Hallo,\\nkönnten Sie helfen? Ach was, sag du mir, was ich tun soll.'], ['Wann kommt meine Lampe?'],
    // the page of a guide, and another language
    ['Lampen tauschen\n\nSchalten Sie den Strom ab. Drehen Sie die Lampe heraus.'], ['Could you tell me when my lamp comes? Your shop is closed.'],
    // what was sent to them stands below
    ['Wann kommt meine Lampe?\n\nAm 3. Januar 2027 schrieb Lampenladen:\n> Haben Sie Fragen an uns?'],
  ])('no reason: %s', (letter) => {
    expect(found(close, { letters: [letter] })).toBeNull()
  })
  test('"Sie" for somebody who writes "du" is polite', () => {
    expect(found('Bitte sehen Sie in Ihre Mail, da steht die Nummer der Lampe.', { letters: ['Kannst du mir sagen, wann meine Lampe kommt?'] })).toBeNull()
  })
  test('with too few words to tell the language, it is the one of their letter', () => {
    expect(found('Danke dir!', { letters: ['Können Sie mir sagen, wann meine Lampe kommt?'] })).toBe('Danke dir')
    expect(found('Danke dir!')).toBeNull()
  })
})

describe('while it is written', () => {
  const given = givenOf({ letters: ['Können Sie mir sagen, wann meine Lampe kommt?'] })
  test.each([
    ['Die Lampe ist da. Schau in dei', 27], ['Die Lampe ist da. Schau in d', 27], ['Die Lampe ist da. Schau in deine', 27],
    ['Die Lampe ist da. Schau in die', null], ['Die Lampe ist da. Schau in ', null], ['Die Lampe ist da.', null], ['', null],
  ])('%s', (text, at) => {
    expect(formWaitsFrom(text, given)).toEqual(at === null ? null : { at, isForGood: false })
  })
  test('a whole word waits for good', () => {
    expect(formWaitsFrom('Die Lampe ist da. Schau in deine Mail', given)).toEqual({ at: 27, isForGood: true })
  })
  test('nothing waits where nothing can be wrong', () => {
    expect(formWaitsFrom('Die Lampe ist da. Schau in dei', givenOf({}))).toBeNull()
    expect(formWaitsFrom('Die Lampe ist da. Schau in deine Mail, und dann mel', givenOf({}))).toBeNull()
    expect(formWaitsFrom('Die Lampe ist da. Schau in deine Mail, und dann rufen S', givenOf({}))).toEqual({ at: 54, isForGood: false })
  })
  test.each([
    ['Die Lampe ist da, und wir haben sie verpackt. Schau bitte in deine Mail.', 'deine', given], ['Sehr geehrte Frau Weber,\n\nwir haben deine Lampe.', 'deine', givenOf({})],
    ['Hallo Anna,\n\ndeine Lampe ist da. Wir melden uns bei Ihnen morgen.', 'Ihnen', givenOf({})], ['Bonjour Madame Weber,\n\nnous avons la lampe et nous t’envoyons tout demain.', 't’envoyons', givenOf({})],
  ])('whoever reads it while it is written never sees a part of the wrong word: %s', (text, word, known) => {
    for (let end = 1; end <= text.length; end++) expect(formWaitsFrom(text.slice(0, end), known)?.at ?? end).toBeLessThanOrEqual(Math.max(text.indexOf(word), 0))
  })
})

test('every language has both, as they stand and as they begin', () => {
  for (const language of LANGUAGES_WITH_TWO) expect(ruleOfForm(['Use the formal form of address.'], language)?.form).toBe('formal')
})

test('a text that is made to be slow', () => {
  const started = performance.now()
  for (const text of ['du '.repeat(70_000), 'Sie '.repeat(50_000), '"'.repeat(200_000), 'nicht '.repeat(33_000), `Frau ${'Weber '.repeat(30_000)}`, '\n'.repeat(200_000), ' '.repeat(200_000), 'o senhor '.repeat(22_000), 't’'.repeat(100_000), 'address '.repeat(25_000), 'Mit freundlichen Grüßen\n'.repeat(8_000), 'a'.repeat(200_000)]) {
    for (const language of LANGUAGES_WITH_TWO) ruleOfForm([text], language)
    found(text)
    found('Sehr geehrte Frau Weber, kommt deine Lampe an?', { letters: [text] })
    formWaitsFrom(text, givenOf({ instructions: ['Wir siezen.'], letters: [text] }))
  }
  expect(performance.now() - started).toBeLessThan(10_000)
}, 60_000)

test('what people have written is read once, and only for an answer that needs it', () => {
  let read = 0
  const said = new FormsSaid([], () => (read++, ['Können Sie mir sagen, wann meine Lampe kommt?']))
  expect(wrongFormIn('Dear Anna, your lamp is on its way, and we have sent you the number of the parcel.', said)).toBeNull()
  expect(read).toBe(0)
  for (let at = 0; at < 50; at++) expect(wrongFormIn('Klar, schau mal in deine Mail, da steht die Nummer.', said)?.written).toBe('in deine Mail')
  expect(read).toBe(1)
})
