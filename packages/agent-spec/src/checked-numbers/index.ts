/**
 * Numbers that say by themselves whether a digit of them is wrong: the account number of a bank, the number for value added tax, the number on an article.
 *
 * An agent reads one from a scan, a customer types one in a chat, a model fills in a digit that it could not read. With `format: iban` a package says
 * what a text is, and such a number is held against its own check digits before it leaves (docs/agents/checked-numbers.md).
 *
 * `plainNumber` takes away what people write into a number to read it more easily. `numberProblem` says in words what is wrong, for a person and for a model,
 * and never what would be right: a number with a wrong digit has many right ones beside it, and a payment to one of them is a payment to somebody else.
 * A page in a browser loads `plain` with a form, and this file only where it checks a number itself.
 */
import { fitsPlaces, IBAN_LENGTHS, ibanPlaces } from './iban.ts'
import { type CheckedNumber, NUMBER_EXAMPLES, plainNumber } from './plain/index.ts'
import { luhn, mod97, weighted } from './sums.ts'
import { VAT_NUMBERS } from './vat.ts'

export { IBAN_LENGTHS } from './iban.ts'
export { CHECKED_NUMBERS, type CheckedNumber, isCheckedNumber, NUMBER_EXAMPLES, plainNumber } from './plain/index.ts'
export { luhn }

/** What it is, in the words of the messages. */
const NAMES: Readonly<Record<CheckedNumber, string>> = {
  iban: 'IBAN', bic: 'BIC', 'routing-number': 'routing number', 'vat-id': 'VAT number', gtin: 'article number (GTIN, EAN or UPC)',
}
/** The same in the middle of a sentence: "an IBAN". */
export const NUMBER_WORDS = Object.fromEntries(Object.entries(NAMES).map(([kind, name]) => [kind, `${/^[AI]/i.test(name) ? 'an' : 'a'} ${name}`])) as Readonly<Record<CheckedNumber, string>>
/** Two more of each, for a test that needs another one. */
export const OTHER_NUMBERS: Readonly<Record<CheckedNumber, readonly string[]>> = {
  iban: ['GB82WEST12345698765432', 'AT611904300234573201'], bic: ['BANKGB2L', 'BANKATWW'], 'routing-number': ['012345672', '011000015'], 'vat-id': ['ATU12345675', 'DE111111125'], gtin: ['4001234567891', '4098765432101'],
}

const WRONG_DIGIT = 'at least one digit or letter in it is wrong'
const LOOK_AGAIN = 'Look at it again where it comes from, or ask for it again. Nobody can work out which one it is.'
const digitsFit = (number: string): boolean => weighted(number.padStart(14, '0'), [3, 1, 3, 1, 3, 1, 3, 1, 3, 1, 3, 1, 3, 1]) % 10 === 0

/** `"O" at place 7`, for a letter where only digits stand, or the other way round. */
function strayIn(iban: string): string | null {
  const places = ibanPlaces(iban.slice(0, 2))
  const at = [...iban].findIndex((sign, index) => (places[index] === 'n' && !/\d/.test(sign)) || (places[index] === 'a' && !/[A-Z]/.test(sign)))
  return at < 0 ? null : `There is ${places[at] === 'n' ? `the letter "${iban[at]}"` : `the digit "${iban[at]}"`} at place ${at + 1}, where ${places[at] === 'n' ? 'a digit' : 'a letter'} has to be.`
}

interface Problem {
  /** `wrong_digit`: it is one, and something in it is wrong. `no_such_number`: it is something else. */
  code: 'wrong_digit' | 'no_such_number'
  message: string
}
const none = (message: string): Problem => ({ code: 'no_such_number', message })
const wrong = (message: string): Problem => ({ code: 'wrong_digit', message: `${message} ${LOOK_AGAIN}` })

const PROBLEMS: Readonly<Record<CheckedNumber, (number: string) => Problem | null>> = {
  iban(number) {
    if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(number)) return none(`This is not an IBAN, such as "${NUMBER_EXAMPLES.iban}".`)
    const country = number.slice(0, 2)
    const length = Object.hasOwn(IBAN_LENGTHS, country) ? IBAN_LENGTHS[country]! : null
    if (length === null) return none(`No country has an IBAN that begins with "${country}".`)
    if (number.length !== length) return wrong(`An IBAN that begins with "${country}" has ${length} letters and digits, and this one has ${number.length}.`)
    if (!fitsPlaces(number)) return wrong(`This IBAN is wrong. ${strayIn(number)}`)
    return mod97(number.slice(4) + number.slice(0, 4)) === 1 ? null : wrong(`The check digits of this IBAN do not fit, so ${WRONG_DIGIT}.`)
  },
  bic: (number) => (/^[A-Z0-9]{4}[A-Z]{2}[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/.test(number) ? null : none(`This is not a BIC. One has 8 or 11 letters and digits, such as "${NUMBER_EXAMPLES.bic}", and the country at place 5 and 6.`)),
  'routing-number'(number) {
    if (!/^\d{9}$/.test(number)) return none(`This is not a routing number. One has 9 digits, such as "${NUMBER_EXAMPLES['routing-number']}".`)
    const isGivenOut = /^(?!0{9})(?:0\d|1[0-2]|2[1-9]|3[0-2]|6[1-9]|7[0-2]|80)/.test(number)
    return isGivenOut && weighted(number, [3, 7, 1, 3, 7, 1, 3, 7, 1]) % 10 === 0 ? null : wrong(`The check digit of this routing number does not fit, so ${WRONG_DIGIT}.`)
  },
  'vat-id'(number) {
    const country = number.slice(0, 2)
    if (!/^[A-Z]{2}[A-Z0-9+*]+$/.test(number)) return none(`This is not a VAT number with the letters of its country in front, such as "${NUMBER_EXAMPLES['vat-id']}".`)
    if (country === 'GR') return none('A VAT number of Greece begins with "EL".')
    const known = Object.hasOwn(VAT_NUMBERS, country) ? VAT_NUMBERS[country]! : null
    if (known === null) return none(`No VAT number that is known here begins with "${country}". Known are those of the European Union, Great Britain, Switzerland and Norway.`)
    if (!known.form.test(number.slice(2))) return wrong(`A VAT number that begins with "${country}" has another form than this one.`)
    return known.fits?.(number.slice(2)) === false ? wrong(`The check digits of this VAT number do not fit, so ${WRONG_DIGIT}.`) : null
  },
  gtin(number) {
    if (!/^(?:\d{8}|\d{12,14})$/.test(number)) return none(`This is not an article number. One has 8, 12, 13 or 14 digits, such as "${NUMBER_EXAMPLES.gtin}".`)
    return digitsFit(number) && !/^0+$/.test(number) ? null : wrong(`The check digit of this article number does not fit, so ${WRONG_DIGIT}.`)
  },
}

/**
 * What an area hides stands in a run as a sign, such as `[iban 1 kfzqt]`. Account numbers are hidden when nobody says otherwise, so wherever the true value is not
 * known a field for a number takes the sign of one: it was looked at before it was hidden, and the gateway looks at the true one before it leaves.
 */
export const isSignOfHidden = (text: string): boolean => /^\[[a-z][a-z_ ]{0,60} \d{1,9}(?:\.\d{1,3})? [a-z]{5}\]$/.test(text)

/** Whether it is such a number, written as every system takes it. */
export const isRightNumber = (kind: CheckedNumber, number: string): boolean => PROBLEMS[kind](number) === null

/** What is wrong with it, in words, or null. One that is right and has spaces in it is told how to write it. */
export function numberProblem(kind: CheckedNumber, text: string): string | null {
  const plain = plainNumber(kind, text)
  const problem = PROBLEMS[kind](plain)
  return problem?.message ?? (plain === text ? null : `Write this ${NAMES[kind]} without spaces and other signs: "${plain}".`)
}

/** A right one in the spelling that every system takes. Everything else as it was. */
export function spelled(kind: CheckedNumber, text: string): string {
  const plain = plainNumber(kind, text)
  return PROBLEMS[kind](plain) === null ? plain : text
}

/** Whether it is something else than such a number, or one that is wrong. */
export const hasProblem = (kind: CheckedNumber, text: string): boolean => PROBLEMS[kind](plainNumber(kind, text)) !== null

/** Whether it is such a number in which something is wrong, for a page that has its own words. */
export const hasWrongDigit = (kind: CheckedNumber, text: string): boolean => PROBLEMS[kind](plainNumber(kind, text))?.code === 'wrong_digit'

/** The same for one that nobody here may see: not which, and not how long it is. */
export const hiddenNumberProblem = (kind: CheckedNumber): string => `the hidden value is not a right ${NAMES[kind]}: ${WRONG_DIGIT}. Ask for it again, and never guess it.`

/** For a model, beside the description of the field. */
export const numberNote = (kind: CheckedNumber): string =>
  ({
    iban: 'An IBAN without spaces. Its check digits are checked', bic: 'A BIC with 8 or 11 letters and digits', 'routing-number': 'A routing number of a bank in the US with 9 digits. Its check digit is checked',
    'vat-id': 'A VAT number with the two letters of its country in front and without spaces. Its check digits are checked', gtin: 'The GTIN, EAN or UPC of an article, digits only. Its check digit is checked',
  })[kind] + ', so copy it sign by sign and never fill in one that you cannot read.'
