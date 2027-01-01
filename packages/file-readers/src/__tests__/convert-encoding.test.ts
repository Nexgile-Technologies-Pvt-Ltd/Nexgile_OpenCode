/** The encoding of text files (DRD-10): what is read, and which encoding the file is said to have. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { decodeText } from '../encoding.ts'
import { encodeText, encodeUtf16 } from '../testing/encode-text.ts'

const utf8 = (text: string) => new TextEncoder().encode(text)
const joined = (...parts: Array<Uint8Array | number[]>) => new Uint8Array(parts.flatMap((part) => [...part]))

/** One text for each encoding, about returning an order. Greek and Hebrew letters are the same bytes in the Windows and the ISO encoding. */
const SAMPLES: ReadonlyArray<{ encoding: string; named?: string; text: string }> = [
  { encoding: 'windows-1252', text: 'Die Rückgabe ist bis 30 Tage möglich. Größere Stücke kosten 5 €, außer bei Fehlern.' },
  { encoding: 'windows-1252', text: 'Le remboursement est effectué après réception du colis ; les frais d’envoi restent à la charge du client.' },
  { encoding: 'windows-1252', text: 'A refund is paid within 30 days – it never costs more than £5. The café’s own terms apply.' },
  { encoding: 'windows-1250', text: 'Zákazník může zboží vrátit do čtrnácti dnů. Peníze dostane zpět, jakmile zboží přijde do skladu.' },
  { encoding: 'windows-1250', text: 'Klient może zwrócić towar w ciągu trzydziestu dni. Pieniądze są wypłacane po otrzymaniu przesyłki, także za większe części.' },
  { encoding: 'windows-1250', text: 'Kupac može vratiti robu u roku od trideset dana. Novac se vraća čim pošiljka stigne u skladište, a troškove plaća kupac.' },
  { encoding: 'iso-8859-2', named: 'ISO-8859-2', text: 'Klient może zwrócić towar w ciągu trzydziestu dni. Pieniądze są wypłacane po otrzymaniu przesyłki, także za większe części.' },
  { encoding: 'iso-8859-2', named: 'ISO-8859-2', text: 'Kupec lahko vrne blago v tridesetih dneh. Denar dobi, ko pošiljka pride v skladišče, stroške plača kupec, če želi žepni račun.' },
  { encoding: 'windows-1251', text: 'Покупатель может вернуть товар в течение тридцати дней. Деньги возвращаются после получения посылки.' },
  { encoding: 'koi8-r', named: 'KOI8-R', text: 'Покупатель может вернуть товар в течение тридцати дней. Деньги возвращаются после получения посылки.' },
  { encoding: 'windows-1253', named: 'ISO-8859-7', text: 'Ο πελάτης μπορεί να επιστρέψει το προϊόν μέσα σε τριάντα ημέρες. Τα χρήματα επιστρέφονται μετά την παραλαβή.' },
  { encoding: 'windows-1254', text: 'Müşteri ürünü otuz gün içinde iade edebilir. Para, ürün depoya ulaştıktan sonra ödenir ve kargo ücreti müşteriye aittir.' },
  { encoding: 'windows-1255', named: 'ISO-8859-8', text: 'הלקוח יכול להחזיר את המוצר בתוך שלושים יום. הכסף יוחזר לאחר קבלת החבילה במחסן של החברה.' },
  { encoding: 'windows-1256', text: 'يمكن للعميل إرجاع المنتج خلال ثلاثين يوما من تاريخ الاستلام. تتم إعادة المبلغ بعد وصول الطرد إلى المخزن.' },
  { encoding: 'shift_jis', named: 'Shift_JIS', text: 'ご注文の品は、お届けから30日以内であれば返品できます。' },
  { encoding: 'euc-jp', named: 'EUC-JP', text: 'ご注文の品は、お届けから30日以内であれば返品できます。' },
  { encoding: 'gb18030', named: 'GB18030', text: '客户可以在三十天内退货。收到包裹以后，我们会把钱退还给客户。' },
  { encoding: 'big5', named: 'Big5', text: '客戶可以在三十天內退貨。收到包裹以後，我們會把錢退還給客戶。' },
  { encoding: 'euc-kr', named: 'EUC-KR', text: '고객은 삼십 일 안에 상품을 반품할 수 있습니다. 물건을 받은 뒤에 돈을 돌려 드립니다.' },
]

describe('the encoding of a text file', () => {
  test.each(SAMPLES.map((s) => [s.named ?? s.encoding, s] as const))('%s: every letter is kept, and the guess is named', (_, { encoding, named, text }) => {
    expect(decodeText(encodeText(text, encoding))).toEqual({ text, guessed: named ?? encoding.replace('windows', 'Windows') })
  })

  test('valid UTF-8 is never read as something else', () => {
    for (const text of ['Plain words', 'Refunds 🎉👩‍👩‍👧 take 5 days', 'é', 'Rückgabe', '返品', 'ñ'.repeat(3), '', '\n', 'Â© and Ã¼ as they are']) expect(decodeText(utf8(text))).toEqual({ text, guessed: null })
  })

  test('UTF-8 cut in the middle of a character stays UTF-8', () => {
    const bytes = utf8('Die Rückgabe kostet 5 €')
    expect(decodeText(bytes.subarray(0, -1))).toEqual({ text: 'Die Rückgabe kostet 5 \uFFFD', guessed: null })
    expect(decodeText(bytes.subarray(0, -2))).toEqual({ text: 'Die Rückgabe kostet 5 \uFFFD', guessed: null })
  })

  test('UTF-8 with a broken byte among many letters keeps the letters, and says that it is a guess', () => {
    const line = utf8('Die Rückgabe größerer Stücke läuft über das Geschäft. Für Übersee gelten längere Fristen.\n')
    expect(decodeText(joined(line, line, [0xfc, 0x0a]))).toEqual({ text: `${new TextDecoder().decode(joined(line, line))}\uFFFD\n`, guessed: 'UTF-8' })
  })

  test('a byte order mark decides, and is not part of the text', () => {
    const text = 'Straße\tZürich\r\n東京\t😀'
    expect(decodeText(joined([0xef, 0xbb, 0xbf], utf8(text)))).toEqual({ text, guessed: null })
    expect(decodeText(joined([0xff, 0xfe], encodeUtf16(text, 'le')))).toEqual({ text, guessed: null })
    expect(decodeText(joined([0xfe, 0xff], encodeUtf16(text, 'be')))).toEqual({ text, guessed: null })
  })

  test('UTF-16 without a mark is told from the zeros of its plain letters', () => {
    const text = 'Rückgabe in 30 Tagen\r\n返品\r\n'
    expect(decodeText(encodeUtf16(text, 'le'))).toEqual({ text, guessed: 'UTF-16LE' })
    expect(decodeText(encodeUtf16(text, 'be'))).toEqual({ text, guessed: 'UTF-16BE' })
  })

  test('a short list of names is read in its own alphabet', () => {
    const lists = [
      ['shift_jis', 'Shift_JIS', '都市,金額\n東京,300\n大阪,200\n札幌,100\n'],
      ['euc-jp', 'EUC-JP', '都市,金額\n東京,300\n大阪,200\n札幌,100\n'],
      ['gb18030', 'GB18030', 'city,sum\n北京,300\n上海,200\n广州,100\n'],
      ['big5', 'Big5', 'city,sum\n臺北,300\n高雄,200\n臺中,100\n'],
      ['euc-kr', 'EUC-KR', 'city,sum\n서울,300\n부산,200\n대구,100\n'],
      ['windows-1252', 'Windows-1252', 'city,sum\nZürich,300\nMálaga,200\nÅrhus,100\n'],
      ['windows-1252', 'Windows-1252', 'room,limit\nA,20 °C\nB,18 °C\n'],
    ] as const
    for (const [encoding, guessed, text] of lists) expect(decodeText(encodeText(text, encoding))).toEqual({ text, guessed })
  })

  test('200 bytes with one accent, and one accent after a long plain text', () => {
    const short = 'The order may be sent back. '.repeat(7) + 'Café'
    expect(short.length).toBe(200)
    expect(decodeText(encodeText(short, 'windows-1252'))).toEqual({ text: short, guessed: 'Windows-1252' })
    const long = 'The order may be sent back.\n'.repeat(20_000) + 'Die Rückgabe größerer Stücke'
    expect(decodeText(encodeText(long, 'windows-1252'))).toEqual({ text: long, guessed: 'Windows-1252' })
  })

  test('a web page names its encoding, which counts when its bytes hold', () => {
    const page = (charset: string, text: string) => `<!-- <meta charset="big5"> --><html><head><meta http-equiv="Content-Type" content="text/html; charset=${charset}"></head><body>${text}</body></html>`
    // too little text for a guess
    const greek = page('iso-8859-7', 'ΣΟΦΟΣ 5')
    expect(decodeText(encodeText(greek, 'iso-8859-7'), { isPage: true })).toEqual({ text: greek, guessed: null })
    const wrong = page('utf-8', 'Die Rückgabe größerer Stücke läuft über das Geschäft.')
    expect(decodeText(encodeText(wrong, 'windows-1252'), { isPage: true })).toEqual({ text: wrong, guessed: 'Windows-1252' })
    const unknown = page('x-nothing', 'Die Rückgabe größerer Stücke läuft über das Geschäft.')
    expect(decodeText(encodeText(unknown, 'windows-1252'), { isPage: true })).toEqual({ text: unknown, guessed: 'Windows-1252' })
    // valid UTF-8 wins over a wrong name
    expect(decodeText(utf8(page('iso-8859-1', 'Rückgabe')), { isPage: true })).toEqual({ text: page('iso-8859-1', 'Rückgabe'), guessed: null })
    const storage = '<?xml version="1.0" encoding="windows-1251"?><p>Срок 5</p>'
    expect(decodeText(encodeText(storage, 'windows-1251'), { isPage: true })).toEqual({ text: storage, guessed: null })
  })

  test('ISO-2022-JP is all plain bytes, so only a page that names it is read as that', () => {
    const page = joined(utf8('<meta charset="iso-2022-jp"><p>'), [0x1b, 0x24, 0x42, 0x4a, 0x56, 0x49, 0x4a, 0x1b, 0x28, 0x42], utf8('</p>'))
    expect(decodeText(page, { isPage: true }).text).toBe('<meta charset="iso-2022-jp"><p>返品</p>')
  })

  test('a file that is no text is refused, whatever its name says', () => {
    const fixture = (name: string) => new Uint8Array(readFileSync(join(import.meta.dir, 'fixtures', name)))
    for (const name of ['checkout-screen.png', 'whiteboard.jpg', 'wireframe.webp', 'diagram.gif', 'word-table.docx', 'pricing.xlsx']) expect(() => decodeText(fixture(name))).toThrow('not text')
    expect(() => decodeText(new Uint8Array(4_000))).toThrow('not text')
    // a stray control character does no harm
    expect(decodeText(utf8('Page 1\fPage 2\u0000 and \u0007 more')).guessed).toBeNull()
  })

  test("an old Mac's line ends become line breaks", () => {
    expect(decodeText(utf8('One\rTwo\r\rThree')).text).toBe('One\nTwo\n\nThree')
    expect(decodeText(utf8('One\r\nTwo\r')).text).toBe('One\r\nTwo\r')
  })

  test('a line end of Windows that was written twice is one', () => {
    expect(decodeText(utf8('| a |\r\r\n| - |\r\r\n\r\r\nEnd\r\r\n')).text).toBe('| a |\r\n| - |\r\n\r\nEnd\r\n')
  })
})
