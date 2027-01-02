/**
 * In what a quantity is counted, where its source says it: in a column beside it (`uom`, `MEINS`, `Mengeneinheit`), in its comment ("weight in kg") or in its name (`weight_kg`). 200 boxes and 65
 * kilograms are no 265 of anything, and a sum over such a table adds them up without a word (docs/agents/questions.md, "Several units"). What nobody says stays unsaid.
 */
import { looksLikeUnits, namesAmount, nameWords, unitColumnOf, unitInName } from '@nexgile/agent-spec/names'
import { PACKAGE_LIMITS, textProblem } from '@nexgile/agent-spec/schema'

/** A field as a draft has it, whatever it came from. */
interface Drafted { type?: unknown; format?: unknown; title?: unknown; description?: unknown; enum?: unknown; currency?: unknown; currency_field?: unknown; unit?: string; unit_field?: string }
/** One of the two: the unit of all rows, or the field with the one of each row. */
export interface UnitSaid { unit?: string; unit_field?: string }
export interface UnitGuess { value: Record<string, string>; text: string; reason: string }

// What people write for the units that everybody knows, and how the map writes them. One letter alone is none: "in m" is, and the article of "l'heure" is not
const WORDS: ReadonlyArray<readonly [unit: string, words: string]> = [
  ['kg', 'kgs?|kilos?|kilogram(?:m?e?s?|mi?)|quilogramas?|quilos?|chilogrammi|chili|公斤|千克|キログラム|킬로그램'], ['g', 'g|grams?|gramm(?:es|i)?|gramos?|gramas?|グラム|그램'], ['mg', 'mg|milligram(?:m?e?s?)'],
  ['t', 't|tonn?e?s?|tonnen|metric tons|toneladas?|tonnellate|吨|トン|톤'], ['l', 'l|lit(?:er|re)s?|litros?|litri|リットル|리터'], ['ml', 'ml|millilit(?:er|re)s?'], ['hl', 'hl|hectolit(?:er|re)s?|hektoliter'],
  ['m³', 'm³|m3|cbm|cubic met(?:er|re)s?|kubikmeter|mètres? cubes?|metros? cúbicos?'], ['m²', 'm²|m2|qm|sqm|square met(?:er|re)s?|quadratmeter|mètres? carrés?|metros? cuadrados?'],
  ['km', 'km|kilomet(?:er|re)s?|kilómetros?|quilômetros?|chilometri'], ['m', 'm|met(?:er|re)s?|mètres?|metros?|metri'], ['cm', 'cm|centimet(?:er|re)s?|zentimeter'], ['mm', 'mm|millimet(?:er|re)s?|millimeter'],
  ['MWh', 'MWh'], ['kWh', 'kWh|kilowatt[ -]?hours?|kilowattstunden'],
]
const AFTER = '(?![\\p{L}\\p{N}²³]|\\s*(?:/|per\\b|pro\\b|je\\b|par\\b|por\\b))'
const IN_TEXT = WORDS.map(([unit, words]) => [unit, new RegExp(`(?:(?<![\\p{L}\\p{N}])(?:in|en|em)\\s+(?:${words})|[([]\\s*(?:in\\s+)?(?:${words})\\s*[)\\]])${AFTER}`, 'u')] as const)
/** "Net weight in kilograms", "Gewicht (kg)". Null: these words say nothing of it, or more than one. */
export function unitSaid(text: string): string | null {
  const words = text.replace(/\s+/g, ' ')
  const plain = words.replace(/\p{Lu}(?=\p{Ll})/gu, (letter) => letter.toLowerCase())
  const found = IN_TEXT.filter(([, pattern]) => pattern.test(words) || pattern.test(plain)).map(([unit]) => unit)
  return found.length === 1 ? found[0]! : null
}

const isNumber = ({ type, format, currency, currency_field: holder }: Drafted): boolean => type === 'integer' || (type === 'string' && format === 'decimal' && currency === undefined && holder === undefined)
const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const quoted = (names: readonly string[]): string => new Intl.ListFormat('en').format(names.map((name) => `"${name}"`))

/**
 * The units of the numbers of a table. `columnOf`: what a field is called in its source. `valuesOf`: what a column holds, where somebody has looked at it. When the column with the units holds the
 * same one in every row, that is the unit of the number, and because tomorrow's rows can have another one, `guess` asks a person.
 */
export function unitsIn(fields: Readonly<Record<string, Drafted>>, columnOf: (field: string) => string = (field) => field, valuesOf: (field: string) => readonly string[] | undefined = () => undefined): { units: Record<string, UnitSaid>; guess: UnitGuess | null } {
  const units: Record<string, UnitSaid> = {}
  const seen = (name: string): readonly string[] => { const { enum: all } = fields[name]!; return (Array.isArray(all) ? all.filter((one) => typeof one === 'string') : valuesOf(name) ?? []).filter((one) => one.trim() !== '') }
  const nameOf = new Map(Object.entries(fields).flatMap(([name, { type, format }]) => (type === 'string' && format === undefined && (seen(name).length === 0 || looksLikeUnits(seen(name))) ? [[columnOf(name), name] as const] : [])))
  const alike: Array<{ name: string; holder: string; unit: string }> = []
  for (const [name, field] of Object.entries(fields)) {
    if (!isNumber(field) || field.unit !== undefined || field.unit_field !== undefined) continue
    const column = columnOf(name)
    const beside = unitColumnOf(column, [...nameOf.keys()])
    const holder = beside === null ? undefined : nameOf.get(beside)
    if (holder !== undefined) {
      const [only, ...others] = seen(holder)
      if (only !== undefined && others.length === 0 && only.length <= PACKAGE_LIMITS.unit && textProblem(only, 'one') === null) alike.push({ name, holder, unit: only })
      else units[name] = { unit_field: holder }
      continue
    }
    // what somebody has written about the column counts more than its name. A price in euros per kilogram is counted in euros
    const unit = namesAmount(nameWords(column)) ? null : (unitSaid(text(field.description)) ?? unitSaid(text(field.title)) ?? unitInName(column))
    if (unit !== null) units[name] = { unit }
  }
  if (alike.length === 0) return { units, guess: null }
  const guess = {
    value: Object.fromEntries(alike.map(({ name, unit }) => [name, unit])),
    text: [...Map.groupBy(alike, ({ unit }) => unit)].map(([unit, those]) => `${those.length === 1 ? 'Is' : 'Are'} ${quoted(those.map(({ name }) => name))} always counted in ${unit}?`).join(' '),
    reason: `${quoted([...new Set(alike.map(({ holder }) => holder))])} ${new Set(alike.map(({ holder }) => holder)).size === 1 ? 'holds' : 'hold'} nothing else today. If that can change, name the field with the unit of each row instead: then nobody adds up several units.`,
  }
  return { units: { ...units, ...Object.fromEntries(alike.map(({ name, unit }) => [name, { unit }])) }, guess }
}
/** The same fields with their units. */
export const withUnits = <Of extends Drafted>(fields: Readonly<Record<string, Of>>, units: Readonly<Record<string, UnitSaid>>): Record<string, Of & UnitSaid> =>
  Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, units[name] === undefined ? field : { ...field, ...units[name] }]))
