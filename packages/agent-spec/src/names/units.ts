/**
 * What the name of a column says about the unit of a number: that the unit of each row stands there (`uom`, `MEINS`, `Mengeneinheit`), to which of the numbers beside it that belongs, and the unit itself
 * where the name of the number ends with it (`weight_kg`). Who drafts a map reads it in the names of a source, and who checks a question reads it in those of the map.
 */
import { CURRENCIES, isMoney, nameWords } from './index.ts'

const words = (text: string): ReadonlySet<string> => new Set(text.split(' '))
/** What is measured: a weight has a unit of its own beside that of a quantity. */
type Of = 'quantity' | 'weight' | 'volume' | 'length'
const WEIGHT = words('weight weights gewicht gewichte brgew ntgew gewei brutgew netgew poids peso massa mass')
const VOLUME = words('volume volumes volumen volum voleh vol')
const LENGTH = words('length width height depth laenge lange breite hoehe hohe tiefe laeng breit hoehe meabm longueur largeur hauteur largo ancho alto lunghezza larghezza altezza')
const QUANTITY = words('qty quantity quantities quantite qte menge mengen menga bestellmenge liefermenge anzahl bestand bestande lagerbestand stock inventory ordered delivered shipped received reserved returned produced consumed klmeng kwmeng lfimg fkimg erfmg bdmng labst lgmng cantidad cant quantita qta quantidade qtd aantal demand forecast usage consumption verbrauch bedarf')
/** Beside these words the number counts something that its unit does not name. */
const NO_QUANTITY = words('price cost rate percent percentage pct id no nr number nummer code key count year version factor faktor per pro rank days hours minutes lines')
/** A column that holds the unit of each row, whatever stands beside it. */
const UNIT_COLUMN = words('uom meins vrkme bprme bstme gmein erfme gewei voleh meabm lagme mengeneinheit masseinheit verkaufseinheit bestelleinheit basismengeneinheit lagereinheit gewichtseinheit volumeneinheit measureunit quantityunit unitofmeasure')
const UNIT = words('unit units einheit unite unidad unita unidade eenheid udm')
/** Beside "unit" they say that it is one of a number, and no department, no flat and no price of one piece. */
const BESIDE_UNIT = words('of measure measurement meas code qty quantity quantities menge mengen order ordered sales base basic stock weight volume length size packaging pack purchase purchasing delivery storage gewicht volumen mesure medida misura item line article material product name short iso de di do da mass uom alt alternative')

const kindOf = (all: readonly string[]): Of => (all.some((word) => WEIGHT.has(word)) ? 'weight' : all.some((word) => VOLUME.has(word)) ? 'volume' : all.some((word) => LENGTH.has(word)) ? 'length' : 'quantity')
/** A net weight is no net price. */
const WEIGHED_TOO = words('net netto nett neto gross brutto bruto brut lordo')
export const namesAmount = (all: readonly string[]): boolean => all.some((word) => CURRENCIES.has(word) || isMoney(word) && !(WEIGHED_TOO.has(word) && kindOf(all) !== 'quantity'))
/** A column with the unit of each row. */
export function isUnitColumn(name: string): boolean {
  const all = nameWords(name)
  return all.some((word) => UNIT_COLUMN.has(word)) || (all.some((word) => UNIT.has(word)) && all.every((word) => UNIT.has(word) || BESIDE_UNIT.has(word)))
}
/** What this number measures, or null: it is money, a share, an id, or nobody can tell. */
export function measuredIn(name: string): Of | null {
  const all = nameWords(name)
  if (isUnitColumn(name) || namesAmount(all) || all.some((word) => NO_QUANTITY.has(word))) return null
  const kind = kindOf(all)
  return kind !== 'quantity' || all.some((word) => QUANTITY.has(word)) ? kind : null
}
/** In which column the unit of this number stands, among those of its table. Null: in none of them, or in one of two, and nobody can tell in which. */
export function unitColumnOf(name: string, columns: readonly string[]): string | null {
  const kind = measuredIn(name)
  if (kind === null) return null
  const units = columns.filter((one) => one !== name && isUnitColumn(one) && kindOf(nameWords(one)) === kind)
  if (units.length < 2) return units[0] ?? null
  // order_qty and order_uom beside base_qty and base_uom
  const own = nameWords(name)
  const shared = units.map((one) => ({ one, many: nameWords(one).filter((word) => own.includes(word) && !QUANTITY.has(word)).length })).sort((a, b) => b.many - a.many)
  if (shared[0]!.many > shared[1]!.many) return shared[0]!.one
  // SAP: what is sold is counted in VRKME, and what lies in the store in MEINS
  const sap = { kwmeng: 'vrkme', fkimg: 'vrkme', lfimg: 'vrkme', klmeng: 'meins', lgmng: 'meins', fklmg: 'meins', menge: 'meins', erfmg: 'erfme' }[own.join('')]
  return units.find((one) => one.toLowerCase() === sap) ?? null
}

/** The last word of a name that says in what the number is counted. One letter is a unit only beside the word for what it measures: `weight_g`, and not `plan_g`. */
const ENDS: Readonly<Record<string, string>> = {
  kg: 'kg', kgs: 'kg', kilos: 'kg', kilograms: 'kg', gram: 'g', grams: 'g', mg: 'mg', lb: 'lb', lbs: 'lb', tonnes: 't', tonnen: 't', liter: 'l', litre: 'l', liters: 'l', litres: 'l', ltr: 'l', ml: 'ml', hl: 'hl', cbm: 'm³', sqm: 'm²', km: 'km', cm: 'cm', mm: 'mm', meters: 'm', metres: 'm',
  kwh: 'kWh', mwh: 'MWh', pcs: 'pcs', pieces: 'pcs', stueck: 'Stück', stuck: 'Stück', hours: 'hours', stunden: 'Stunden', minutes: 'minutes', minuten: 'Minuten', seconds: 'seconds', days: 'days', tage: 'Tage',
}
const ONE_LETTER: Readonly<Record<string, { unit: string; of: ReadonlySet<Of> }>> = { g: { unit: 'g', of: new Set(['weight']) }, t: { unit: 't', of: new Set(['weight']) }, l: { unit: 'l', of: new Set(['volume']) }, m: { unit: 'm', of: new Set(['length']) } }
/** `weight_kg` and `Gewicht (kg)`. Null: the name does not say it, or it says what something is worth: `price_per_kg`. */
export function unitInName(name: string): string | null {
  const all = nameWords(name)
  const last = all.at(-1)
  if (last === undefined || all.length < 2 || namesAmount(all.slice(0, -1)) || all.slice(0, -1).some((word) => word === 'per' || word === 'pro' || word === 'je' || word === 'par' || word === 'por' || word === 'in' && all.length === 2)) return null
  // m3 and m2 are two words here
  const two = all.slice(-2).join('')
  if (two === 'm3' || two === 'm2') return all.length > 2 ? (two === 'm3' ? 'm³' : 'm²') : null
  if (Object.hasOwn(ENDS, last)) return ENDS[last]!
  return Object.hasOwn(ONE_LETTER, last) && ONE_LETTER[last]!.of.has(kindOf(all.slice(0, -1))) ? ONE_LETTER[last]!.unit : null
}
/** Words that a column of units has among its values. One that has none of them holds something else, such as the departments of a company. */
const VALUES = words('kg kgm kgs g gr grm t to tne mg lb lbs oz l lt ltr ml hl m mtr cm cmt mm mmt km m2 m3 mtk mtq qm cbm sqm kwh mwh h hr hrs std hur min d day days pc pcs pce piece pieces st stk stck stück stuck ea each c62 h87 un und unit box boxes bx ct ctn carton kar karton pal pallet palette pack pak pk set roll rolle bag sack dz dozen pair paar can bottle fl ream case cs')
export const looksLikeUnits = (values: readonly string[]): boolean => values.some((one) => VALUES.has(one.trim().replace(/\.$/, '').toLowerCase()))
