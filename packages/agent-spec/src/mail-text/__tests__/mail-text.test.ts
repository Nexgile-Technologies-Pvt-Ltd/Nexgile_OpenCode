/** An answer carries the old mail with it. What the sender has written now is told from it, whatever program wrote the mail, and in which language. */
import { describe, expect, test } from 'bun:test'
import { kindOf, splitMail } from '../index.ts'

const NOW = 'Now 7 pieces, please.\n\nBen'
const OLD = 'Please send 5 pieces.\n\nAnna'
const quoted = (text: string, sign = '> '): string => text.split('\n').map((line) => `${sign}${line}`.trimEnd()).join('\n')
const both = (head: string | null, text = NOW) => ({ text, older: [{ head, text: OLD }], passesOn: false })

/** What the mail programs of these languages write above the old mail. */
const ABOVE = [
  'On Sun, 3 Jan 2027 at 10:12, Anna Meier <anna@acme.test> wrote:', 'On Sunday, January 3, 2027 at 10:12:00 AM GMT+1, Anna Meier <anna@acme.test> wrote:', 'On Jan 3, 2027, at 10:12 AM, Anna Meier <anna@acme.test> wrote:',
  'Am So., 3. Jan. 2027 um 10:12 Uhr schrieb Anna Meier <anna@acme.test>:', 'Am 03.01.27 um 10:12 schrieb Anna Meier:', 'Am 03.01.2027 um 10:12 schrieb Anna Meier', 'Le dim. 3 janv. 2027 à 10:12, Anna Meier <anna@acme.test> a écrit :',
  'El dom, 3 ene 2027 a las 10:12, Anna Meier (<anna@acme.test>) escribió:', 'Il giorno dom 3 gen 2027 alle ore 10:12 Anna Meier <anna@acme.test> ha scritto:', 'Em dom., 3 de jan. de 2027 às 10:12, Anna Meier <anna@acme.test> escreveu:',
  'Op zo 3 jan 2027 om 10:12 schreef Anna Meier <anna@acme.test>:', 'niedz., 3 sty 2027 o 10:12 Anna Meier <anna@acme.test> napisał(a):', 'ne 3. 1. 2027 v 10:12 odesílatel Anna Meier <anna@acme.test> napsal:',
  'Den søn. 3. jan. 2027 kl. 10.12 skrev Anna Meier <anna@acme.test>:', 'Den sön 3 jan. 2027 kl 10:12 skrev Anna Meier <anna@acme.test>:', 'su 3. tammik. 2027 klo 10.12 Anna Meier (anna@acme.test) kirjoitti:', 'Anna Meier <anna@acme.test> ezt írta (időpont: 2027. jan. 3., V, 10:12):',
  'Anna Meier <anna@acme.test>, 3 Oca 2027 Paz, 10:12 tarihinde şunu yazdı:', 'Στις Κυρ 3 Ιαν 2027 στις 10:12 π.μ., ο χρήστης Anna Meier <anna@acme.test> έγραψε:', 'вс, 3 янв. 2027 г. в 10:12, Anna Meier <anna@acme.test>:', 'нд, 3 січ. 2027 р. о 10:12 Anna Meier <anna@acme.test> пише:',
  '2027年1月3日(日) 10:12 Anna Meier <anna@acme.test>:', 'Anna Meier <anna@acme.test> 于2027年1月3日周日 10:12写道：', '2027년 1월 3일 (일) 오전 10:12, Anna Meier <anna@acme.test>님이 작성:', 'Vào CN, 3 thg 1, 2027 vào lúc 10:12 Anna Meier <anna@acme.test> đã viết:',
  'Dne 3. 1. 2027 v 10:12 Anna Meier napsal(a):', 'W dniu 3.01.2027 o 10:12, Anna Meier pisze:', 'Anna Meier/ACME wrote on 03.01.2027 10:12:33:', 'Anna Meier schrieb:', 'Anna Meier wrote:',
]
/** From, Sent, To, Subject. */
const BLOCKS = [
  'From|Sent|To|Subject', 'Von|Gesendet|An|Betreff', 'De|Envoyé|À|Objet', 'De|Enviado el|Para|Asunto', 'Da|Inviato|A|Oggetto', 'De|Enviada em|Para|Assunto', 'Van|Verzonden|Aan|Onderwerp', 'Od|Wysłane|Do|Temat', 'Od|Odesláno|Komu|Předmět', 'Fra|Sendt|Til|Emne', 'Från|Skickat|Till|Ämne',
  'Lähettäjä|Lähetetty|Vastaanottaja|Aihe', 'Feladó|Elküldve|Címzett|Tárgy', 'Kimden|Gönderildi|Kime|Konu', 'От|Отправлено|Кому|Тема', 'Від|Надіслано|Кому|Тема', 'Από|Στάλθηκε|Προς|Θέμα', '差出人|送信日時|宛先|件名', '发件人|发送时间|收件人|主题', '寄件者|寄件日期|收件者|主旨', '보낸 사람|보낸 날짜|받는 사람|제목', 'מאת|נשלח|אל|נושא', 'من|تم الإرسال|إلى|الموضوع',
].map((line) => line.split('|') as [string, string, string, string])
const blockOf = ([from, at, to, subject]: readonly string[], sign = ''): string => [`${sign}${from}:${sign} Anna Meier <anna@acme.test>`, `${sign}${at}:${sign} 03.01.2027 10:12`, `${sign}${to}:${sign} Ben <ben@shop.test>`, `${sign}${subject}:${sign} Order`].join('\n')

describe('the old mail stands below', () => {
  test.each(ABOVE)('%s', (head) => {
    for (const between of ['\n\n', '\n']) expect(splitMail(`${NOW}\n\n${head}${between}${quoted(OLD)}\n`, 'Re: Order')).toEqual(both(head))
    // without a room above it, with signs of Windows at the ends, and with another sign for the quote
    expect(splitMail(`${NOW}\r\n${head}\r\n${quoted(OLD, '>').replaceAll('\n', '\r\n')}`)).toEqual(both(head))
  })

  test('a name so long that the line is broken', () => {
    for (const head of ['On Sun, 3 Jan 2027 at 10:12, Anna Meier, Head of Purchasing of the North\n<anna@acme.test> wrote:', 'On Jan 3, 2027, at 10:12 AM, Anna Meier\n<anna.meier@international-holding.test>\nwrote:', 'Am 03.01.2027 um 10:12 schrieb Anna Meier\n(Einkauf):'])
      expect(splitMail(`${NOW}\n\n${head}\n\n${quoted(OLD)}`)).toEqual(both(head.replaceAll('\n', ' ')))
  })

  test('signs for the direction of a text that nobody sees', () =>
    expect(splitMail(`${NOW}\n\n\u202bבתאריך יום א׳, 3 בינו׳ 2027 ב-10:12 מאת \u202aAnna\u202c\u200f <\u202aanna@acme.test\u202c\u200f>:\u202c\n\n${quoted(OLD)}`).text).toBe(NOW))

  test.each(BLOCKS.map((words) => [words.join(', '), words] as const))('%s', (_, words) => {
    const head = blockOf(words)
    for (const text of [`${NOW}\n\n${head}\n\n${OLD}`, `${NOW}\n\n${'_'.repeat(32)}\n${head}\n\n${OLD}`, `${NOW}\n\n-----Original Message-----\n${head}\n\n${OLD}`, `${NOW}\n\n${blockOf(words, '*')}\n\n${OLD}`, `${NOW}\n\n${head.replaceAll('\n', '\n\n')}\n\n${OLD}`]) expect(splitMail(text, 'AW: Order')).toEqual(both(head))
  })

  test('a first line that ends with a colon is what somebody has written, and no line of the head', () => {
    const head = 'From: Anna <anna@acme.test>\nSent: Sunday, January 3, 2027 10:12 AM\nTo: Ben\nSubject: Order'
    expect(splitMail(`7, please.\n\n${head}\nLike this one:\n5 pieces`, 'Re: Order').older).toEqual([expect.objectContaining({ head, text: 'Like this one:\n5 pieces' })])
    expect(splitMail(`7, please.\n\n${head}\nImportance: High\n5 pieces`, 'Re: Order').older).toEqual([expect.objectContaining({ head: `${head}\nImportance: High`, text: '5 pieces' })])
  })
  test('the lines of this head in another order, and with many people in it', () => {
    const head = 'Gesendet: Sonntag, 3. Januar 2027 um 10:12 Uhr\nVon: "Anna Meier" <anna@acme.test>\nAn: Ben <ben@shop.test>; Carla\n<carla@shop.test>; Dan\n<dan@shop.test>\nCc: Eva\nBetreff: Order\nWichtigkeit: Hoch'
    expect(splitMail(`${NOW}\n\n${head}\n\n${OLD}`)).toEqual(both(head))
  })

  test.each(['-----Original Message-----', '-------- Ursprüngliche Nachricht --------', '-----Message d’origine-----', '-----Mensaje original-----', '-----Oorspronkelijk bericht-----', '-----Исходное сообщение-----', '-----原始邮件-----', '________ Original Message ________'])('%s alone', (line) =>
    expect(splitMail(`${NOW}\n\n${line}\n${OLD}`)).toEqual(both(null)))

  test('a phone writes no ">" before the old lines, and its own line below the new ones', () => {
    expect(splitMail(`Yes.\n\nSent from my iPhone\n\nOn Sun, Jan 3, 2027 at 10:12 AM +0100, "Anna Meier" <anna@acme.test> wrote:\n\n${OLD}`)).toEqual(both('On Sun, Jan 3, 2027 at 10:12 AM +0100, "Anna Meier" <anna@acme.test> wrote:', 'Yes.\n\nSent from my iPhone'))
    expect(splitMail(`Yes.\n\n${quoted(`Anna Meier <anna@acme.test> wrote:\n\n${OLD}`)}\n\nSent from my iPhone`)).toEqual(both('Anna Meier <anna@acme.test> wrote:', 'Yes.\n\nSent from my iPhone'))
  })

  test('a whole conversation, the newest first, in all ways at once', () => {
    const text = `D\n\nOn 4 Jan 2027 10:12, C <c@x.test> wrote:\n> C\n>\n> -----Original Message-----\n> ${blockOf(BLOCKS[0]!).replaceAll('\n', '\n> ')}\n>\n> B\n>\n>> A\n>>> the first one`
    expect(splitMail(text).older).toEqual([{ head: 'On 4 Jan 2027 10:12, C <c@x.test> wrote:', text: 'C' }, { head: blockOf(BLOCKS[0]!), text: 'B' }, { head: null, text: 'A' }, { head: null, text: 'the first one' }])
  })
})

describe('answers between the lines, and below them', () => {
  const head = 'On 03.01.27 10:12, Anna Meier wrote:'
  test('each answer keeps what it answers, and the rest of the old mail is older', () =>
    expect(splitMail(`Hi Anna,\n\n${head}\n> Hello Ben,\n>\n> how many?\n\n7\n\n> And where to?\n\nHamburg\n\n> Best\n> Anna\n\n-- \nBen`)).toEqual({
      text: 'Hi Anna,\n\n> Hello Ben,\n>\n> how many?\n\n7\n\n> And where to?\n\nHamburg\n\n--\nBen', older: [{ head, text: 'Hello Ben,\n\nhow many?\n\nAnd where to?\n\nBest\nAnna' }], passesOn: false,
    }))
  test('one answer below a short mail keeps it, below a long one it does not', () => {
    expect(splitMail(`${head}\n> 5 or 7?\n\n7`).text).toBe('> 5 or 7?\n\n7')
    const long = Array.from({ length: 20 }, (_, n) => `line ${n}`).join('\n')
    expect(splitMail(`${head}\n${quoted(long)}\n\n${NOW}`)).toEqual({ text: NOW, older: [{ head, text: long }], passesOn: false })
  })
  test('two long parts with an answer each keep the paragraph above the answer', () => {
    const long = Array.from({ length: 20 }, (_, n) => `line ${n}`).join('\n')
    expect(splitMail(`${head}\n${quoted(`${long}\n\nhow many?`)}\n7\n${quoted(`${long}\nwhere to?`)}\nHamburg`).text).toBe('> how many?\n7\n\n> line 15\n> line 16\n> line 17\n> line 18\n> line 19\n> where to?\nHamburg')
  })
})

describe('a mail that is passed on is there to be read', () => {
  const inside = `${blockOf(BLOCKS[0]!)}\n\n${OLD}`
  test.each(['Fwd: Order', 'FW: Order', 'WG: Order', 'TR: Order', 'RV: Order', 'ENC: Order', 'Doorst: Order', 'PD: Order', '转发: Order', 'Fwd[2]: Order'])('%s', (subject) => {
    expect(kindOf(subject)).toBe('passed_on')
    expect(splitMail(`Please book it.\n\n${inside}`, subject)).toEqual({ text: `Please book it.\n\n${inside}`, older: [], passesOn: true })
  })
  test.each(['---------- Forwarded message ---------', '---------- Weitergeleitete Nachricht ---------', 'Begin forwarded message:', 'Anfang der weitergeleiteten Nachricht:', '----- Forwarded by Anna Meier/ACME on 03.01.2027 10:12 -----', '---------- 转发的邮件 ----------'])('%s', (line) =>
    expect(splitMail(`Please book it.\n\n${line}\n${inside}`, 'Re: Order')).toEqual({ text: `Please book it.\n\n${line}\n${inside}`, older: [], passesOn: true }))
  test('an answer to one is an answer', () => {
    for (const subject of ['Re: Fwd: Order', 'AW: WG: Order', 'RE[3]: FW: Order', 'Antw: Order', 'Odp: Order', 'SV: Order', 'Ynt: Order', '回复：Order']) {
      expect(kindOf(subject)).toBe('answer')
      expect(splitMail(`${NOW}\n\n${inside}`, subject).text).toBe(NOW)
    }
    for (const subject of ['Order', 'Regarding: x', 'Invoice 5: paid', 'VS: Order', '']) expect(kindOf(subject)).toBeNull()
  })
  test('with nothing above it, its subject says what it is', () => {
    expect(splitMail(inside, 'Order')).toEqual({ text: inside, older: [], passesOn: true })
    // such as an answer that only brings a file
    expect(splitMail(inside, 'Re: Order')).toEqual(both(blockOf(BLOCKS[0]!), ''))
    expect(splitMail(quoted(OLD), 'Re: Order')).toEqual(both(null, ''))
  })
})

describe('what is no older mail stays where it is', () => {
  test.each([
    ['a letter', 'Dear Ben,\n\nas you wrote: we need it by 10:12.\n\nDelivery:\n- 5 pieces\n- to Hamburg\n\nAnna'],
    ['what somebody wants to have moved', 'Please move this.\n\nFrom: Hamburg\nTo: Rotterdam\nDate: 3 January 2027\nWeight: 5 t\n\nAnna'],
    ['a form of a web page', 'A message from your page\n\nName: Anna Meier\nE-Mail: anna@acme.test\nDatum: 03.01.2027 10:12\nBetreff: Order\nNachricht: 5 pieces'],
    ['what somebody says that somebody wrote', 'On Monday Carla wrote:\nshe wants 7.\n\nAt 10:12 Dan wrote:\nhe wants none.'],
    ['a number that is larger', 'We need\n> 5 pieces\nby Monday.\n\n>= 7 would be better.'],
    ['signs around a word', 'Hello\n>>> Important <<<\nBye'],
    ['"From" at the beginning of a line in an old mailbox', 'Hello\n>From here on it is ours.\nBye'],
    ['lines between two parts', 'One\n\n-----\n\nTwo\n\n______________________\nlist@acme.test'],
    ['a table', 'Price: 5\nFrom: 3 January 2027\nUntil: 5 January 2027'],
    ['nothing', ''],
  ])('%s', (_, text) => expect(splitMail(text, 'Order')).toEqual({ text, older: [], passesOn: false }))

  test('one line that begins with a number, below who wrote it, is the old mail', () => {
    const head = 'On Sun, 3 Jan 2027 at 10:12, Ben <ben@shop.test> wrote:'
    for (const between of ['\n', '\n\n']) expect(splitMail(`7, please.\n\n${head}${between}> 5 pieces?`)).toMatchObject({ text: '7, please.', older: [{ head, text: '5 pieces?' }] })
    expect(splitMail('We need\n\n> 5 pieces\n\nby Monday.')).toMatchObject({ text: 'We need\n\n> 5 pieces\n\nby Monday.', older: [] })
  })
  test('a question before a quote is the question of the sender', () => expect(splitMail(`Is this still right?\n\n${quoted('5 pieces')}\n\nI think it is 7.`).text).toBe('Is this still right?\n\n> 5 pieces\n\nI think it is 7.'))
})

test('no word is lost, whatever stands around it, and what is new stays as it is', () => {
  let seed = 7
  const any = (most: number): number => (seed = (seed * 48_271) % 2_147_483_647) % most
  const of = <One>(all: readonly One[]): One => all[any(all.length)]!
  const words = (text: string): string[] => (text.match(/[\p{L}\p{N}@.]+/gu) ?? []).sort()
  let count = 0
  const some = (): string => Array.from({ length: 1 + any(4) }, () => `word${count++} ${of(['is here', 'costs 5 EUR', '“quoted”', 'at home.', 'und mehr', '客户'])}${of(['', '\n', '.', ':'])}`).join('\n').trim()
  for (let round = 0; round < 2_000; round++) {
    const now = some()
    let text = some()
    for (let many = 1 + any(4); many > 0; many--) {
      const own = many === 1 ? now : some()
      const how = any(4)
      text = how === 0 ? `${own}\n\n${of(ABOVE)}\n${quoted(text)}` : how === 1 ? `${own}\n\n${blockOf(of(BLOCKS))}\n\n${text}` : how === 2 ? `${own}\n\n-----Original Message-----\n${blockOf(of(BLOCKS))}\n\n${text}` : `${own}\n\n${of(ABOVE)}\n\n${quoted(text, '>')}`
    }
    const { text: found, older } = splitMail(text, 'Re: x')
    expect(found).toBe(now.replace(/\n{3,}/g, '\n\n'))
    const all = words([found, ...older.flatMap(({ head, text: one }) => [head ?? '', one])].join('\n'))
    expect(all).toEqual(words(text.replaceAll('-----Original Message-----', '')))
  }
})

test('a text that is made to take long takes no longer than another one', () => {
  const many = 200_000
  const texts = [
    '>'.repeat(many), '> '.repeat(many), `${'> '.repeat(60)}a\n`.repeat(2_000), 'From: a@b.test\n'.repeat(many / 10), 'On 3 Jan 2027 10:12 a@b.test\n'.repeat(many / 20), 'wrote:\n'.repeat(many / 10), `a${' '.repeat(many)}b`, `${' '.repeat(many)}:`, '-'.repeat(many), `-${'- '.repeat(many)}x`, '*'.repeat(many),
    `${'-'.repeat(40)}\n`.repeat(5_000), `${blockOf(BLOCKS[0]!)}\n\nx\n\n`.repeat(3_000), '@'.repeat(many), 'a@'.repeat(many), `${'a'.repeat(many)}@`, '\n'.repeat(many), ':'.repeat(many), 'x\n> y\n'.repeat(many / 10), '\u200b'.repeat(many), `${'a '.repeat(190)}wrote:\n`.repeat(2_000),
  ]
  for (const text of texts) {
    const begin = performance.now()
    const { older } = splitMail(text, 'Re: x')
    expect([text.slice(0, 20), performance.now() - begin < 1_500, older.length <= 50]).toEqual([text.slice(0, 20), true, true])
  }
})
