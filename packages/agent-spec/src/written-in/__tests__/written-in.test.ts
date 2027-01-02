import { describe, expect, test } from 'bun:test'
import { WRITTEN_LANGUAGES } from '../../schema/index.ts'
import { asksForLanguage, beginsLike, instructionsName, languagesAskedFor, languagesFor, languagesOf, languagesOfTalk, nameOfLanguage, otherLanguageOf, strayLettersIn, theirsIn, writtenIn, customersIn } from '../index.ts'

const PL = 'Dzień dobry,\n\nzamówiłam lampę dwa tygodnie temu i do dziś nie mam paczki. Proszę o informację, kiedy ją dostanę.\n\nPozdrawiam\nAnna Nowak'
const DE = 'Guten Tag Frau Nowak,\n\nIhre Lampe ist am Montag aus dem Lager gegangen und kommt morgen bei Ihnen an. Bitte entschuldigen Sie die Verzögerung.\n\nMit freundlichen Grüßen\nIhr Kundendienst'
const PL_ANSWER = 'Dzień dobry Pani Anno,\n\npaczka z lampą opuściła magazyn w poniedziałek i będzie u Pani jutro. Przepraszamy za opóźnienie.\n\nZ poważaniem\nObsługa klienta'
const EN = 'Hello Ms Nowak,\n\nyour lamp has left our store on Monday and will be with you tomorrow. We are sorry for the delay.\n\nKind regards\nCustomer service'

describe('the language of a text', () => {
  test.each([
    ['pl', PL], ['de', DE], ['pl', PL_ANSWER], ['en', EN],
    ['fr', 'Bonjour, je n’ai pas encore reçu mon colis. Pouvez-vous me dire où il est ?'],
    ['es', '¿Dónde está mi pedido? Lo compré hace dos semanas y todavía no ha llegado.'],
    ['it', 'Buongiorno, non ho ancora ricevuto il mio pacco. Potete dirmi dove si trova?'],
    ['nl', 'Goedendag, ik heb mijn pakket nog niet ontvangen. Kunt u mij zeggen waar het is?'],
    ['tr', 'Merhaba, paketim hala gelmedi. Siparişim nerede ve ne zaman gelecek?'],
    ['uk', 'Добрий день, я ще не отримав свою посилку. Де вона зараз і коли прийде?'],
    ['ru', 'Здравствуйте, я ещё не получил свою посылку. Где она сейчас и когда придёт?'],
    ['bg', 'Здравейте, все още не съм получил пратката си. Къде е тя и кога ще дойде?'],
    ['ja', '注文した商品がまだ届いていません。いつ届きますか。'], ['zh', '我的包裹还没有到，请问什么时候能收到？'], ['ko', '주문한 상품이 아직 도착하지 않았습니다.'],
    ['ar', 'لم يصلني الطرد حتى الآن، متى سيصل؟'], ['fa', 'بسته من هنوز نرسیده است. چه زمانی می‌رسد؟'], ['he', 'החבילה שלי עדיין לא הגיעה, מתי היא תגיע?'], ['el', 'Δεν έχω λάβει ακόμα το δέμα μου.'],
    ['vi', 'Xin chào, tôi vẫn chưa nhận được hàng. Khi nào hàng đến?'],
    // short, as people write to a shop
    ['pl', 'Gdzie jest moja paczka?'], ['en', 'Where is my parcel?'], ['de', 'Wo ist mein Paket?'], ['fr', 'Où est mon colis ?'],
  ])('%s: %s', (language, text) => void expect(writtenIn(text)).toBe(language))

  test.each(['', 'ok', '4711', 'Anna Nowak', 'LAMP-4711, 2 x E27', 'https://lamps.test/orders?id=4711', 'anna@lamps.test', '王伟', '```\nselect the and of from with\n```', '> Wo ist mein Paket und wann kommt es?', 'Hotel Mercure Berlin City'])('too little to tell: %s', (text) => void expect(writtenIn(text)).toBeNull())

  test('a language that nobody here knows is not taken for another one with many words', () => {
    // Basque, Maltese, Swahili
    for (const text of ['Kaixo, nire paketea ez da oraindik iritsi. Noiz jasoko dudan esan diezadakezue mesedez?', 'Habari, sijapokea kifurushi changu bado. Tafadhali niambieni kitafika lini nyumbani kwangu.'])
      expect([text, otherLanguageOf(text, ['de'])]).toEqual([text, null])
  })
})

describe('whether an answer is in the language of whoever reads it', () => {
  test('a letter in German to somebody who wrote in Polish', () => {
    expect(otherLanguageOf(DE, ['pl'])).toBe('de')
    expect(otherLanguageOf(PL_ANSWER, ['pl'])).toBeNull()
    expect(otherLanguageOf(EN, ['pl', 'en'])).toBeNull()
    // nobody knows how they write
    expect(otherLanguageOf(DE, [])).toBeNull()
  })

  test('a letter in both languages is right, and so is one above the old mail in the other language', () => {
    expect(otherLanguageOf(`${DE}\n\n---\n\n${PL_ANSWER}`, ['pl'])).toBeNull()
    expect(otherLanguageOf(`${PL_ANSWER}\n\nAm 03.12.2026 um 10:12 schrieb Kundendienst:\n> ${DE.replaceAll('\n', '\n> ')}`, ['pl'])).toBeNull()
  })

  test('a contract may be quoted in its own language, and the answer about it is in that of the person', () => {
    const clause = 'Rechnungen sind innerhalb von 30 Tagen nach ihrem Datum und ohne Abzug zu zahlen. Der Kunde kommt danach ohne eine Mahnung in Verzug.'
    for (const quoted of [`"${clause}"`, `„${clause}“`, `“${clause}”`, `«${clause}»`, `»${clause}«`, `”${clause}”`]) {
      expect(otherLanguageOf(`The contract says: ${quoted}`, ['en'])).toBeNull()
      expect(otherLanguageOf(`${quoted} This is what their contract says about it.`, ['en'])).toBeNull()
    }
    // while the quote is still being written
    expect(otherLanguageOf(`The contract says: "${clause}`, ['en'])).toBeNull()
    // its own words are in another language than the person's, whatever it quotes
    expect(otherLanguageOf(`In dem Vertrag steht das so, und es gilt auch für die Lampe: "${EN}"`, ['en'])).toBe('de')
    // a letter that is nothing but a quote, and the inches of a screen open none
    expect(otherLanguageOf(`"${DE}" [1]`, ['pl'])).toBe('de')
    expect(otherLanguageOf('Der Monitor mit 24" ist da, und der mit 27" kommt am Montag mit der Post.', ['en'])).toBe('de')
    // what somebody asks about a sentence in another language is asked in their own
    expect(languagesOfTalk(['Wo ist mein Paket, und wann kommt es?', 'Und was heißt "We are sorry for the delay, and you will have it tomorrow"?'])).toEqual(['de'])
  })

  test('a word, a number and a name say nothing', () => {
    for (const text of ['Danke!', 'Rechnung 4711', 'OK, bis morgen', '4711']) expect(otherLanguageOf(text, ['pl'])).toBeNull()
  })

  test('languages that read each other count as one', () => {
    expect(otherLanguageOf('Dobrý den, vaše zásilka byla odeslána v pondělí a zítra ji dostanete. Děkujeme za trpělivost.', ['sk'])).toBeNull()
    expect(otherLanguageOf('Hej Mette, din pakke er sendt i mandags, og du får den i morgen. Vi beklager forsinkelsen.', ['no'])).toBeNull()
    expect(otherLanguageOf('Здравствуйте, ваша посылка отправлена в понедельник, и вы получите её завтра.', ['uk'])).toBe('ru')
  })

  test('what a company does not write, it answers in the one that it has for everybody else', () => {
    const languages = { only: ['de' as const, 'en' as const], others: 'en' as const }
    expect(languagesFor(['de'], languages)).toEqual(['de'])
    expect(languagesFor(['pl'], languages)).toEqual(['en'])
    expect(languagesFor(['pl'], { only: ['de', 'en'] })).toEqual(['de'])
    expect(languagesFor(['pl', 'de'], languages)).toEqual(['de'])
    expect(languagesFor(['pl'], undefined)).toEqual(['pl'])
    expect(languagesFor([], languages)).toEqual([])
  })
})

describe('in a conversation', () => {
  test('the newest message that says enough counts', () => {
    expect(languagesOfTalk(['Wo ist mein Paket?', 'Sorry, in English please: where is my parcel, and when does it come?'])).toEqual(['en'])
    expect(languagesOfTalk(['Gdzie jest moja paczka?', 'ok', '4711'])).toEqual(['pl'])
    expect(languagesOfTalk(['ok'])).toEqual([])
  })

  test('with a few words of their own above a text in another language, what they wrote before counts too', () => {
    const pasted = 'bitte kürzer:\n\nYour lamp has left our store on Monday and will be with you tomorrow. We are sorry for the delay.'
    expect(languagesOfTalk(['Kannst du mir bei einer Mail an einen Kunden helfen?', pasted]).toSorted()).toEqual(['de', 'en'])
  })

  test('whoever asks for another language gets it', () => {
    expect(asksForLanguage(['Übersetze mir das bitte ins Französische.'], 'fr')).toBe(true)
    expect(asksForLanguage(['Proszę odpowiedzieć po niemiecku.'], 'de')).toBe(true)
    expect(asksForLanguage(['Please translate it into Polish'], 'pl')).toBe(true)
    expect(asksForLanguage(['Wo ist mein Paket?'], 'en')).toBe(false)
  })

  test('instructions that say in which language the agent answers', () => {
    expect(instructionsName('You help customers. Always answer in German, in two sentences.', 'de')).toBe(true)
    expect(instructionsName('Antworte immer auf Deutsch.', 'de')).toBe(true)
    expect(instructionsName('Our guide is in German. Answer in the language of the customer.', 'de')).toBe(false)
  })
})

describe('what they have written themselves', () => {
  const around = { who: new Set(['anna@nowak.test']), isOurs: (way: string) => way.endsWith('@lamps.test') }

  test('a mail of theirs, and not our answer to it', () => {
    const mails = [
      { mail: 'm-1', from: 'Anna Nowak <anna@nowak.test>', to: ['help@lamps.test'], subject: 'Lampa', text: PL },
      { mail: 'm-2', from: 'help@lamps.test', to: ['anna@nowak.test'], subject: 'Ihre Lampe', text: DE },
    ]
    expect(theirsIn(mails, around).texts).toEqual([PL])
    expect(languagesOf(theirsIn(mails, around))).toEqual(['pl'])
  })
  test('the line above a mail that says what its invitation is about is ours', () => {
    const line = '[This mail answers an invitation: Anna Nowak (anna@nowak.test) does not come. It is about “Lamp repair”, Thursday 2027-01-14, 10:00 to 11:30 (Europe/Berlin).]'
    const mail = (text: string) => theirsIn({ from: 'anna@nowak.test', text }, around)
    expect(mail(`${line}\n\nNiestety nie mogę w czwartek, proszę o inny termin.`).texts).toEqual(['Niestety nie mogę w czwartek, proszę o inny termin.'])
    expect(languagesOf(mail(`${line}\n\nNiestety nie mogę w czwartek, proszę o inny termin.`))).toEqual(['pl'])
    expect(languagesOf(mail(line))).toEqual([])
  })

  test('the input of a run from a form, and not what we have to do with it', () => {
    expect(languagesOf(theirsIn({ email: 'anna@nowak.test', message: PL, task: 'Antworte der Kundin und sage ihr, wann die Lampe kommt.' }, around))).toEqual(['pl'])
    expect(theirsIn({ to: 'anna@nowak.test', text: 'Schreib ihr, dass die Lampe morgen kommt und dass es uns leid tut.' }, around).texts).toEqual([])
  })

  test('a note of a colleague about them is not theirs, and the language in their record is', () => {
    const record = { customer: 'C-1', name: 'Anna Nowak', email: 'anna@nowak.test', language: 'pl-PL', note: 'Die Kundin ruft oft an und möchte immer mit derselben Kollegin sprechen.' }
    expect(theirsIn(record, around)).toEqual({ texts: [], named: ['pl'] })
    expect(theirsIn([record, { ...record, email: 'tom@hill.test', language: 'en' }], around).named).toEqual(['pl'])
  })

  test('a telephone number, as one system writes it and as the next one does', () => {
    const who = new Set([`+${'600700800'.slice(-8)}`])
    expect(theirsIn({ from: '+48 600 700 800', text: PL }, { who, isOurs: () => false }).texts).toEqual([PL])
    expect(theirsIn({ from: '0049 30 123 45 67', text: DE }, { who, isOurs: () => false }).texts).toEqual([])
  })

  test('an answer names the mail or the ticket, and no address', () => {
    const talk = { ticket: 'T-4711', customer: '381', messages: [{ message: '1', from: '381', isFromCustomer: true, isPublic: true, text: PL }, { message: '2', from: '12', isFromCustomer: false, isPublic: true, text: DE }, { message: '3', from: '12', isFromCustomer: false, isPublic: false, text: EN }] }
    const around = { who: null, numbers: ['T-4711'], isOurs: (way: string) => way.endsWith('@lamps.test') }
    expect(theirsIn(talk, around).texts).toEqual([PL])
    // a system that gives only the number of each writer
    const plain = [{ message: '1', from: '381', isPublic: true, text: PL }, { message: '2', from: '12', isPublic: true, text: DE }]
    expect(customersIn({ ticket: 'T-4711', requester: 381 })).toEqual(['381'])
    expect(theirsIn(plain, { ...around, numbers: ['1'], customers: new Set(['381']) }).texts).toEqual([PL])
    // of two customers in one list the one counts who is answered
    const mails = [{ mail: 'm-1', from: 'anna@nowak.test', text: PL }, { mail: 'm-2', from: 'tom@hill.test', text: EN }]
    expect(theirsIn(mails, { ...around, numbers: ['m-2'] }).texts).toEqual([EN])
    expect(theirsIn(mails, { ...around, numbers: ['m-9'] }).texts).toEqual([])
  })

  test('the older mail below theirs does not count', () => {
    expect(theirsIn({ from: 'anna@nowak.test', text: `${PL}\n\nAm 03.12.2026 um 10:12 schrieb Kundendienst <help@lamps.test>:\n> ${DE.replaceAll('\n', '\n> ')}` }, around).texts).toEqual([PL])
  })
})

describe('a word in other letters', () => {
  const of = (text: string, given: string[] = []) => strayLettersIn(text, given).map(({ written, letters }) => `${letters} ${written}`)

  test('found in the middle of a sentence', () => {
    expect(of('Bitte senden Sie uns die 订单号, dann sehen wir nach.')).toEqual(['zh 订单号'])
    expect(of('Your refund will be обработан within five days.')).toEqual(['ru обработан'])
    expect(of('Ваша посылка придёт 明天 утром.')).toEqual(['zh 明天'])
  })

  test('a name that it has read, a word in quotes and a text in two languages are meant', () => {
    expect(of('Sehr geehrte Frau 王伟, Ihre Lampe ist unterwegs.', ['{"name":"王伟"}'])).toEqual([])
    expect(of('“Thank you” is “谢谢” in Chinese, and you can also say 谢谢你 (xièxie nǐ).', ['谢谢你'])).toEqual([])
    expect(of('In Japanese: ありがとう')).toEqual([])
    expect(of('Your order is on its way.\n\n您的订单已经发货，预计明天送达，请您耐心等待。感谢您的支持！')).toEqual([])
    expect(of('A resistor of 5 kΩ, with α = 0.2')).toEqual([])
    expect(of('ご注文の LED ランプは明日届きます。')).toEqual([])
  })
})

test('every language that a package can name has a name, and a program can tell it', () => {
  expect([...WRITTEN_LANGUAGES]).toEqual([...WRITTEN_LANGUAGES].toSorted())
  for (const one of WRITTEN_LANGUAGES) expect(nameOfLanguage(one).length).toBeGreaterThan(2)
})

test('the first words speak for a language long before anybody can say for sure', () => {
  const begins = (text: string, ...languages: string[]) => beginsLike(text, languages)
  expect([begins('It was', 'en'), begins('Ihre Lampe ist', 'de'), begins('Dzień dobry', 'pl'), begins('Здравствуйте', 'ru'), begins('お客様', 'ja')]).toEqual([true, true, true, true, true])
  expect([begins('Ihre Lampe ist', 'pl', 'en'), begins('Dzień dobry', 'de'), begins('Здравствуйте', 'de')]).toEqual([false, false, false])
  // these words are in two of them, or in none
  expect([begins('In', 'en'), begins('R-7:', 'en'), begins('', 'en')]).toEqual([false, false, false])
})

describe('the language that instructions name for every answer', () => {
  test('is found as people write it', () => {
    const cases: [string, string[]][] = [
      ['Always answer in German.', ['de']],
      ['Look at the order first. Answer in German, in at most five sentences.', ['de']],
      ['You write short letters in clear and friendly English.', ['en']],
      ['Write in German or English only, never in another language.', ['de', 'en']],
      ['Antworte immer auf Deutsch.', ['de']],
      ['Schreibe nur auf Deutsch oder auf Englisch.', ['de', 'en']],
      ['Reply in Ukrainian.\nKeep it short.', ['uk']],
    ]
    for (const [text, languages] of cases) expect<[string, string[]]>([text, languagesAskedFor(text)]).toEqual([text, languages])
  })

  test('and a sentence with a rule of its own, or about something else, names none', () => {
    for (const text of [
      'Answer in the language in which the visitor writes.', 'Answer in German when the letter is in German.', 'Whoever writes in Polish gets an answer in Polish.', 'Antworte auf Deutsch, wenn der Kunde Deutsch schreibt.',
      'The handbook is in German. Answer with what it says.', 'Translate the letter and answer in English.', 'Answer in five sentences.', 'The orders come from Germany. Write to the customer.', 'Write the amount in euros.', 'Write in the Polishing plan what was done.',
    ]) expect([text, languagesAskedFor(text)]).toEqual([text, []])
  })
})
