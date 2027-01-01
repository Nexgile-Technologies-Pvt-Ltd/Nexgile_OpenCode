/**
 * GRD-7: the check digits of further countries. The numbers are made up, or are the examples that the office itself prints. Those of the first test were also held
 * against python-stdnum, 3,000 of each country, and both said the same of every one.
 */
import { describe, expect, test } from 'bun:test'
import * as c from '../check-digits-more.ts'

const DIGITS = Array.from('0123456789')
/** So many of the ten last digits are right. */
const lastDigits = (valid: (id: string) => boolean, id: string): number => DIGITS.filter((digit) => valid(id.slice(0, -1) + digit)).length

describe('numbers of further countries', () => {
  test.each<[string, (id: string) => boolean, string, string]>([
    ['Australia, tax', c.australianTaxFileNumberValid, '128316040', '965376707'],
    ['Israel', c.israeliIdValid, '262291925', '585278526'],
    ['Turkey', c.turkishIdValid, '28138126720', '66302210998'],
    ['Thailand', c.thaiIdValid, '5146877203143', '4159658789538'],
    ['South Africa', c.southAfricanIdValid, '9501052992136', '6712014615052'],
    ['Canada', c.canadianInsuranceNumberValid, '573500204', '425136348'],
    ['New Zealand', c.newZealandTaxNumberValid, '101622722', '38024086'],
    ['Mexico', c.mexicanCurpValid, 'FOEF461119HDFBCFA3', 'DIRX660714HDFDDG05'],
    ['Argentina', c.argentineTaxNumberValid, '37400620440', '33499096327'],
    ['Chile', c.chileanRutValid, '296869686', '365968802'],
    ['Norway', c.norwegianNumberValid, '16041759104', '10118148393'],
    ['Portugal', c.portugueseTaxNumberValid, '963701835', '911504745'],
    ['Greece, tax', c.greekTaxNumberValid, '216594580', '712348080'],
    ['Greece, insurance', c.greekInsuranceNumberValid, '01089542748', '11091949005'],
    ['Romania', c.romanianNumberValid, '1510301867279', '1221124365426'],
    ['Bulgaria', c.bulgarianNumberValid, '0612094965', '3503182242'],
    ['Croatia', c.croatianNumberValid, '29047558325', '56729318355'],
    ['Slovenia and its neighbours', c.balkanNumberValid, '1607926506426', '2103960506813'],
    ['Estonia', c.balticNumberValid, '47710093282', '34608062627'],
    ['Lithuania', c.balticNumberValid, '33705099341', '34906040629'],
    ['Ukraine', c.ukrainianTaxNumberValid, '3087744495', '3914537626'],
    ['Japan', c.japaneseMyNumberValid, '123456789018', '123456789018'],
    ['Taiwan', c.taiwaneseIdValid, 'A123456789', 'A123456789'],
    ['the number of a telephone', c.imeiValid, '488366555166111', '565766287707908'],
  ])('%s: the last digit is right, and no other one', (_, valid, one, other) => {
    expect([valid(one), valid(other), lastDigits(valid, one), lastDigits(valid, other)]).toEqual([true, true, 1, 1])
    for (const wrong of ['', one.slice(1), `${one}1`, '0'.repeat(one.length)]) expect([wrong, valid(wrong)]).toEqual([wrong, false])
  })

  test('those whose check digit is no last digit, or a letter', () => {
    for (const [valid, right, wrong] of [
      // eight digits are checked in two ways
      [c.australianTaxFileNumberValid, ['57890635', '31327687'], ['57890636', '5789063']],
      [c.australianMedicareValid, ['2123456701', '21234567011'], ['2123456711', '1123456701', '7123456701']],
      [c.australianBusinessNumberValid, ['66539610085', '23860863047'], ['66539610086', '06539610085']],
      [c.australianHealthIdentifierValid, ['8003608166690503'], ['8003608166690504', '8003628166690503']],
      [c.singaporeIdValid, ['S1234567D', 'T1234567J', 'F1234567N', 'G1234567X'], ['S1234567E', 'T1234567D', 'A1234567D']],
      [c.hongKongIdValid, ['A1234563', 'AB9876543'], ['A1234564', 'AB9876542', '1234563']],
      [c.finnishNumberValid, ['180345A560P', '160282A504B'], ['180345A560R', '320345A560P']],
      [c.icelandicNumberValid, ['1504108510', '1607231659'], ['1504108520', '3204108510']],
      [c.czechBirthNumberValid, ['7108246233', '3809093673'], ['7108246234', '7132246233']],
      [c.russianInsuranceNumberValid, ['11223344595'], ['11223344596', '11223344695']],
      [c.ontarioHealthCardValid, ['9876543217', '9876543217AB'], ['9876543218', '0876543217']],
    ] as Array<[(id: string) => boolean, string[], string[]]>) {
      expect([right.map(valid), wrong.map(valid)]).toEqual([right.map(() => true), wrong.map(() => false)])
    }
  })

  test('a number with a day in it holds one that is there, and a place that exists', () => {
    for (const [valid, right, wrong] of [
      [c.malaysianIdValid, ['650209510811', '990221163514'], ['651309510811', '650232510811', '650209000811', '650209690811']],
      [c.koreanIdValid, ['0505188293227', '7606017530335'], ['0513188293227', '0505189293227', '0505180293227']],
      [c.danishNumberValid, ['0709614126'], ['3209614126', '0713614126']],
      [c.indonesianIdValid, ['3171234509870001', '3171236309870001'], ['3171233209870001', '3171237209870001']],
      [c.emiratesIdValid, ['784198012345678'], ['784198012345679', '785198012345678', '784218012345678']],
    ] as Array<[(id: string) => boolean, string[], string[]]>) {
      expect([valid.name, ...right.map(valid), ...wrong.map(valid)]).toEqual([valid.name, ...right.map(() => true), ...wrong.map(() => false)])
    }
  })
})
