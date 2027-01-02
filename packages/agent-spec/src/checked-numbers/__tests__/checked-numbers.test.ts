/** Numbers with check digits. Each one here is made up. That the sums are right for 27 countries was also held once against 35,000 numbers of another program. */
import { describe, expect, test } from 'bun:test'
import { CHECKED_NUMBERS, type CheckedNumber, hiddenNumberProblem, IBAN_LENGTHS, isCheckedNumber, isRightNumber, NUMBER_EXAMPLES, numberNote, numberProblem, plainNumber } from '../index.ts'
import { ibanPlaces } from '../iban.ts'
import { mod97 } from '../sums.ts'

const RIGHT_VAT = [
  'ATU39099603', 'ATU08246281', 'BE1691223999', 'BE1883483840', 'BG228766260', 'BG900388750', 'CHE391899230', 'CHE391899230TVA', 'CHE935447866MWST', 'CY11946320X', 'CY29961019Y', 'CZ33288097', 'CZ24800643', 'DE543614287',
  'DE775997476', 'DK74637094', 'DK49842511', 'EE408730260', 'EE723137027', 'EL302500595', 'EL042473573', 'ESS94982725', 'ESF0364494E', 'ES12345678Z', 'ESX1234567L', 'ESN8394108H', 'FI59986580', 'FI65036098', 'FR2N000208218',
  'FRBP000230884', 'FR0K000485922', 'GBGD080', 'GB687768888', 'GB198064627876', 'GB581178525', 'HR60403919698', 'HR86262754439', 'HU31164733', 'HU47748943', 'IE7095541LC', 'IE3C76777N', 'IE8807029R', 'IE8732574RI',
  'IT51429640116', 'IT90092410944', 'LT741719106518', 'LT167795281611', 'LT991739718', 'LT886399519', 'LU34398904', 'LU44755563', 'LV66504448705', 'LV73512610044', 'MT56981739', 'MT77339682', 'NL041708775B39', 'NL617369033B92',
  'NO880575686MVA', 'NO241645495', 'PL9806949941', 'PL6890540488', 'PT598927239', 'PT595799817', 'RO9225929', 'RO537299457', 'RO170706', 'SE512681645201', 'SE629194396401', 'SI98315650', 'SI91402069', 'SK5829851434', 'SK8395572680', 'XI687768888',
]
/** An IBAN of this country with an account made up of its letters and digits. */
function ibanOf(country: string): string {
  const account = [...ibanPlaces(country).slice(4)].map((kind, at) => (kind === 'a' ? 'BANK'[at % 4]! : String((at * 7 + 3) % 10))).join('')
  return `${country}${String(98 - mod97(`${account}${country}00`)).padStart(2, '0')}${account}`
}
/** The number with one digit that is another one, for each place and each digit. */
const withOneWrong = (number: string): string[] => [...number].flatMap((sign, at) => (/\d/.test(sign) ? [...'0123456789'].filter((other) => other !== sign).map((other) => number.slice(0, at) + other + number.slice(at + 1)) : []))

describe('an account number', () => {
  test('of each of the 89 countries: right as it is, and wrong with any digit that is another one, and with two beside each other that changed their places', () => {
    expect(Object.keys(IBAN_LENGTHS)).toHaveLength(89)
    for (const country of Object.keys(IBAN_LENGTHS)) {
      const iban = ibanOf(country)
      expect([iban, iban.length, numberProblem('iban', iban)]).toEqual([iban, IBAN_LENGTHS[country]!, null])
      expect(withOneWrong(iban).filter((wrong) => isRightNumber('iban', wrong))).toEqual([])
      for (let at = 4; at < iban.length - 1; at++) {
        if (iban[at] !== iban[at + 1]) expect(isRightNumber('iban', iban.slice(0, at) + iban[at + 1] + iban[at] + iban.slice(at + 2))).toBe(false)
      }
    }
  })
  test('says what is wrong, and never what would be right', () => {
    expect(numberProblem('iban', 'DE89370400440532013001')).toBe('The check digits of this IBAN do not fit, so at least one digit or letter in it is wrong. Look at it again where it comes from, or ask for it again. Nobody can work out which one it is.')
    expect(numberProblem('iban', 'DE89 37O4 0044 0532 0130 00')).toStartWith('This IBAN is wrong. There is the letter "O" at place 7, where a digit has to be.')
    expect(numberProblem('iban', 'GB82 1EST 1234 5698 7654 32')).toStartWith('This IBAN is wrong. There is the digit "1" at place 5, where a letter has to be.')
    expect(numberProblem('iban', 'DE8937040044053201300')).toStartWith('An IBAN that begins with "DE" has 22 letters and digits, and this one has 21.')
    expect(numberProblem('iban', 'XX89370400440532013000')).toBe('No country has an IBAN that begins with "XX".')
    for (const none of ['', ' ', 'hello', 'DE', '370400440532013000', 'the same as last time', '\u0000', 'x'.repeat(5000), 'constructor', '__proto__']) expect(numberProblem('iban', none)).toBe('This is not an IBAN, such as "DE89370400440532013000".')
  })
  test('as people write it: in groups, with dashes, small, with its word in front, with signs nobody sees, and with the digits of another keyboard', () => {
    const plain = 'DE89370400440532013000'
    for (const written of [
      'DE89 3704 0044 0532 0130 00', ' de89370400440532013000\n', 'IBAN DE89 3704 0044 0532 0130 00', 'IBAN: DE89-3704-0044-0532-0130-00', 'iban:DE89.3704.0044.0532.0130.00', 'DE89\u00a03704\u202f0044\u20090532 0130 00',
      'DE89\u200b3704\u00ad0044\ufeff0532013000', '\uff24\uff25\uff18\uff19 3704 0044 0532 0130 00', 'DE89\u20133704\u20130044\u20130532\u20130130\u201300', 'DE89\t3704\r\n0044 0532 0130 00',
    ]) {
      expect([written, plainNumber('iban', written)]).toEqual([written, plain])
      expect(numberProblem('iban', written)).toBe(`Write this IBAN without spaces and other signs: "${plain}".`)
    }
    expect(plainNumber('iban', plain)).toBe(plain)
  })
})

describe('the other numbers', () => {
  test('a VAT number of every country: right as it is, and nearly every other digit is found', () => {
    expect(RIGHT_VAT.filter((number) => !isRightNumber('vat-id', number))).toEqual([])
    const missed: string[] = []
    let all = 0
    // the two kinds of a Dutch one, and what has no check digits that hold for everybody, are left out
    for (const number of RIGHT_VAT.filter((one) => !/^(?:NL|GB|XI|LT\d{12})/.test(one))) for (const wrong of withOneWrong(number)) if (++all && isRightNumber('vat-id', wrong)) missed.push(`${number} ${wrong}`)
    expect(all).toBeGreaterThan(4000)
    expect(missed.length / all).toBeLessThan(0.03)
  })
  test('a VAT number says which country it does not know, and how Greece writes it', () => {
    expect(numberProblem('vat-id', 'DE123456789')).toStartWith('The check digits of this VAT number do not fit, so at least one digit or letter in it is wrong.')
    expect(numberProblem('vat-id', 'GR302500595')).toBe('A VAT number of Greece begins with "EL".')
    expect(numberProblem('vat-id', 'US123456789')).toStartWith('No VAT number that is known here begins with "US".')
    expect(numberProblem('vat-id', '123456788')).toStartWith('This is not a VAT number with the letters of its country in front')
    expect(numberProblem('vat-id', 'DE12345678')).toStartWith('A VAT number that begins with "DE" has another form than this one.')
    for (const written of ['DE 123 456 788', 'USt-IdNr.: DE 123456788', 'VAT no. DE123456788', 'de-123456788']) expect([written, plainNumber('vat-id', written)]).toEqual([written, 'DE123456788'])
    expect(plainNumber('vat-id', 'CHE-391.899.230 TVA')).toBe('CHE391899230TVA')
  })
  test('an article number with 8, 12, 13 and 14 digits', () => {
    for (const right of ['4012345678901', '40123455', '012345678905', '14012345678908', '0012345678905']) expect([right, numberProblem('gtin', right)]).toEqual([right, null])
    expect(withOneWrong('4012345678901').filter((wrong) => isRightNumber('gtin', wrong))).toEqual([])
    expect(numberProblem('gtin', '0000000000000')).toStartWith('The check digit of this article number does not fit')
    expect(numberProblem('gtin', '12345')).toStartWith('This is not an article number.')
    for (const written of ['4 012345 678901', 'EAN 4012345678901', 'EAN-13: 4012345678901', 'GTIN: 4012345678901', 'ean13 4012345678901']) expect([written, plainNumber('gtin', written)]).toEqual([written, '4012345678901'])
  })
  test('a routing number of a bank in the US, and a BIC', () => {
    expect(numberProblem('routing-number', '021000021')).toBeNull()
    expect(withOneWrong('021000021').filter((wrong) => isRightNumber('routing-number', wrong))).toEqual([])
    expect(numberProblem('routing-number', '000000000')).not.toBeNull()
    for (const written of ['ABA routing number: 021000021', 'Routing number: 0210-0002-1', 'RTN 021000021', 'routing no. 021 000 021']) expect([written, plainNumber('routing-number', written)]).toEqual([written, '021000021'])
    for (const right of ['BANKDEFF', 'BANKDEFFXXX', 'BANKGB2L', '1ANKFRPPABC']) expect([right, numberProblem('bic', right)]).toEqual([right, null])
    for (const wrong of ['BANKDEF', 'BANKDEFFX', 'BANK1EFF', 'hello you']) expect(numberProblem('bic', wrong)).toStartWith('This is not a BIC.')
    expect(plainNumber('bic', 'SWIFT/BIC: bank de ff')).toBe('BANKDEFF')
  })
})

test('each kind has an example that is right, a note for a model, and words for one that nobody may see', () => {
  for (const kind of CHECKED_NUMBERS) {
    expect([kind, numberProblem(kind, NUMBER_EXAMPLES[kind])]).toEqual([kind, null])
    expect(numberNote(kind)).toEndWith('so copy it sign by sign and never fill in one that you cannot read.')
    expect(hiddenNumberProblem(kind)).toEndWith('Ask for it again, and never guess it.')
    expect(isCheckedNumber(kind)).toBe(true)
  }
  for (const other of [undefined, 'email', 'decimal', 'constructor']) expect(isCheckedNumber(other)).toBe(false)
})

test('a text that is no such number comes back as it was, and nothing takes long', () => {
  const began = performance.now()
  for (const kind of CHECKED_NUMBERS) {
    for (const text of ['as last time', ' ', '\ud800', '1 '.repeat(20_000), 'IBAN '.repeat(5000), 'A'.repeat(100_000), '- '.repeat(50_000)]) expect(plainNumber(kind as CheckedNumber, text)).toBe(text)
  }
  expect(performance.now() - began).toBeLessThan(2000)
})
