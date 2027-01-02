/**
 * An amount that goes to several. `round(100 / 3, 2)` three times is 99.99, and the cent that is left goes nowhere: a system for the accounts refuses the
 * booking, or somebody looks for it at the end of the month. Here the parts are together always as much as the whole.
 *
 * Each part is at first as large as the smallest coin allows from below. The coins that are left go one by one to those that lost the most by it, and of two
 * that lost the same to the one that comes first. So the same list and the same amount give the same parts everywhere.
 */
import { placesOfCoin } from '../meanings/kept.ts'
import type { CheckedArg, Complain, ExprFunction, Tools } from './functions.ts'
import { ANY_LIST, MOST_ITEMS, cellOf, fieldAt, itemsOf, leastOf, listOf, mostOf, namedField, noValue, quoted, textIn } from './list-functions.ts'
import { compare, wholeNumber } from './number.ts'
import type { Exact } from './number.ts'
import { DECIMAL, WHOLE, isNumber, sayType } from './types.ts'
import type { ExprType } from './types.ts'
import { writeValue } from './values.ts'
import type { Json, Value } from './values.ts'

const TWO = 2
const MOST_DIGITS = 6
/** What one part is. An amount whose currency only the run knows is a number there: its currency stands where it stood. */
const partType = (amount: ExprType | null | undefined, digits: number | null): ExprType =>
  amount?.kind === 'money' ? (amount.currency === null ? DECIMAL : { kind: 'money', currency: amount.currency }) : digits === 0 ? WHOLE : DECIMAL
const typeOfPart = (amount: Value | undefined, digits: number | null): ExprType => partType(amount?.kind === 'money' ? { kind: 'money', currency: amount.currency } : DECIMAL, digits)

/** The number of digits that stands at the end, when it does. It is written out, so that the check knows what a part is. */
const digitsIn = (arg: CheckedArg | undefined): number | null => (arg?.expr.kind === 'literal' && arg.expr.type === 'whole' ? Number(arg.expr.value) : null)
function wantDigits(arg: CheckedArg | undefined, complain: Complain): number | null {
  const digits = digitsIn(arg)
  if (arg && (digits === null || digits < 0 || digits > MOST_DIGITS)) complain('wrong_arguments', `How many digits a part has after the point is a whole number from 0 to ${MOST_DIGITS}. 0 is for what cannot be cut, such as pieces.`, arg)
  return digits
}

function wantAmount(arg: CheckedArg | undefined, complain: Complain): void {
  if (!arg?.type || isNumber(arg.type) || arg.type.kind === 'money') return
  complain('wrong_type', `An amount or a number is shared out, and this is ${sayType(arg.type)}.${arg.type.kind === 'text' ? ' Write decimal(…) around a text that holds a number.' : ''}`, arg)
}

/** The amount in its smallest coins: those of its currency, and cents when it has none. */
function coinsOf(value: Value | undefined, wanted: number | null, tools: Tools): { coins: bigint; digits: number } {
  if (value?.kind !== 'number' && value?.kind !== 'money') return tools.fail('wrong_type', 'An amount or a number is expected here.')
  const digits = wanted ?? (value.kind === 'money' ? placesOfCoin(value.currency) : TWO)
  const { num, den } = value.number
  const above = num * 10n ** BigInt(digits)
  if (above % den !== 0n) return tools.fail('wrong_value', `The amount has more digits after the point than a part can have, which is ${digits}. So something would be left that nobody gets. Round it first: round(…, ${digits}).`)
  return { coins: above / den, digits }
}

/** The parts in the smallest coin. `weights`: not below zero, and not all of them zero. */
export function partsOf(coins: bigint, weights: readonly bigint[]): bigint[] {
  const all = weights.reduce((sum, weight) => sum + weight, 0n)
  const [sign, whole] = coins < 0n ? [-1n, -coins] : [1n, coins]
  const parts = weights.map((weight) => (whole * weight) / all)
  const left = Number(whole - parts.reduce((sum, part) => sum + part, 0n))
  const lost = weights.map((weight, place) => ({ place, rest: (whole * weight) % all }))
  lost.sort((a, b) => (a.rest === b.rest ? a.place - b.place : a.rest > b.rest ? -1 : 1))
  for (const { place } of lost.slice(0, left)) parts[place]! += 1n
  return parts.map((part) => part * sign)
}

const written = (coins: bigint, digits: number, type: ExprType, tools: Tools): Json => {
  const json = writeValue({ kind: 'number', number: { num: coins, den: 10n ** BigInt(digits), digits } }, type)
  return json.ok ? json.json : tools.fail(json.code, json.message)
}

/** All weights as whole numbers that stand to each other as these do. */
function whole(weights: readonly Exact[]): bigint[] {
  const most = weights.reduce((den, one) => (one.den > den ? one.den : den), 1n)
  return weights.map(({ num, den }) => num * (most / den))
}

/** The name of a field and the number of digits can both be left out: the digits are a number. */
const lastTwo = (args: readonly CheckedArg[]): [by: CheckedArg | undefined, digits: CheckedArg | undefined] => (args.length === 1 && args[0]!.expr.kind === 'literal' && args[0]!.expr.type !== 'text' ? [undefined, args[0]] : [args[0], args[1]])
const digitsOf = (value: Value | undefined): number | null => (value?.kind === 'number' ? Number(value.number.num / value.number.den) : null)

/** What stands in a package is a name like those of a schema. */
const NAME = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/

export const SHARE_FUNCTIONS: Readonly<Record<string, ExprFunction>> = {
  share_out: {
    usage: 'share_out(list, amount, "part"), share_out(list, amount, "part", "share") or share_out(list, amount, "part", "share", 0)',
    help: 'The items of a list, each with its part of an amount in a new field: share_out(${input.centres}, ${input.total}, "amount"). With the name of a field at the end, each part is as large as that field says, such as a percentage, an area or a price. All parts together are exactly the amount, to the last cent. A number at the end says how many digits a part has after the point, 0 for pieces. Without it, they are those of the currency, or 2.',
    min: 3,
    max: 5,
    check: ([from, amount, name, ...more], complain) => {
      const [by, places] = lastTwo(more)
      const list = listOf('share_out', from, complain)
      wantAmount(amount, complain)
      const field = quoted(name)
      if (field === null || !NAME.test(field)) complain('wrong_arguments', 'The new field has a name in quotes, of letters, digits, "-" and "_": share_out(${input.centres}, ${input.total}, "amount").', name)
      const digits = wantDigits(places, complain)
      if (!list) return ANY_LIST
      if (list.of.kind !== 'object') {
        complain('wrong_type', `The items of this list have no fields, so none can get a new one: each is ${sayType(list.of)}.${list.of.kind === 'unknown' ? ' Describe them in the schema.' : ''}`, from)
        return ANY_LIST
      }
      if (field !== null && Object.hasOwn(list.of.fields, field)) complain('wrong_arguments', `The items have a field "${field}" already. Take another name for the part, so that nothing is lost.`, name)
      const share = by && namedField('share_out', list, by, complain)
      if (share && !isNumber(share.type) && share.type.kind !== 'money') complain('wrong_type', `A share is a number or an amount, and "${quoted(by)}" is ${sayType(share.type)}.`, by)
      return { kind: 'list', of: { kind: 'object', fields: { ...list.of.fields, ...(field !== null && { [field]: { type: partType(amount?.type, digits) } }) } }, ...mostOf(list), ...leastOf(list) }
    },
    mayStop: ([from, , , ...more], mayBeEmpty) => {
      const [list, [by]] = [from!.type, lastTwo(more)]
      const share = by && list?.kind === 'list' ? fieldAt(list.of, quoted(by) ?? '') : null
      const why = share && noValue('share_out', share, quoted(by))
      // the words of the others end with how to take only some items, and here the amount stands between the two
      if (why) return share.optional ? `"${quoted(by)}" may be missing in an item, and then this stops the run. Take only the items that have it: where(…, "${quoted(by)}").` : why
      return mayBeEmpty ? 'This list may be empty. Then nobody gets the amount, and this stops the run. Ask with len(…) > 0 first, or write "minItems: 1" in the schema where the list comes from.' : null
    },
    run: ([from, amount, name, ...more], tools) => {
      const list = itemsOf(from, tools)
      const [field, share, wanted] = [textIn(name) ?? '', textIn(more[0]), digitsOf(more.at(-1))]
      if (list.of.kind !== 'object' || !NAME.test(field) || Object.hasOwn(list.of.fields, field)) return tools.fail('wrong_arguments', 'The items cannot get a new field with this name.')
      if (list.items.length === 0) return tools.fail('wrong_value', 'The list is empty, so nobody gets the amount. Ask with len(…) > 0 first.')
      tools.spend(list.items.length * 8)
      const type = typeOfPart(amount, wanted)
      const { coins, digits } = coinsOf(amount, wanted, tools)
      let currency: string | null = null
      const weights = share === null ? list.items.map(() => wholeNumber(1)) : list.items.map((item): Exact => {
        const cell = cellOf(item, list.of, share, tools) ?? tools.fail('missing', `An item of the list has no "${share}". Take only those that have one: where(…, "${share}").`)
        if (cell.kind !== 'number' && cell.kind !== 'money') return tools.fail('wrong_type', 'A share is a number or an amount.')
        if (cell.kind === 'money' && cell.currency !== (currency ??= cell.currency)) return tools.fail('wrong_currency', 'The shares are amounts in two currencies, so none says how large it is beside the others.')
        return compare(cell.number, wholeNumber(0)) < 0 ? tools.fail('wrong_value', `"${share}" of an item is below zero, and nobody can have less than nothing of an amount.`) : cell.number
      })
      if (weights.every(({ num }) => num === 0n)) return tools.fail('wrong_value', `"${share}" is 0 in every item, so nobody gets the amount.`)
      const parts = partsOf(coins, whole(weights))
      const items = list.items.map((item, place) => ({ ...(item as Record<string, Json>), [field]: written(parts[place]!, digits, type, tools) }))
      return { kind: 'list', items, of: { kind: 'object', fields: { ...list.of.fields, [field]: { type } } } }
    },
  },
  in_parts: {
    usage: 'in_parts(amount, count) or in_parts(amount, count, 0)',
    help: 'An amount in so many equal parts, as a list: in_parts(100, 3) is 33.34, 33.33 and 33.33. All parts together are exactly the amount, and the first ones get the cents that are left. A number at the end says how many digits a part has after the point, 0 for pieces: in_parts(100, 3, 0) is 34, 33 and 33.',
    min: 2,
    max: 3,
    check: ([amount, count, places], complain) => {
      wantAmount(amount, complain)
      const digits = wantDigits(places, complain)
      if (count?.type && count.type.kind !== 'whole') complain('wrong_type', `The count is a whole number, and this is ${sayType(count.type)}.`, count)
      const fixed = count?.expr.kind === 'literal' && count.expr.type === 'whole' ? Number(count.expr.value) : null
      if (fixed !== null && fixed < 1) complain('wrong_arguments', 'The count is at least 1.', count)
      return { kind: 'list', of: partType(amount?.type, digits), ...(fixed !== null && { least: fixed, most: fixed }) }
    },
    run: ([amount, count, places], tools) => {
      if (count?.kind !== 'number' || compare(count.number, wholeNumber(1)) < 0) return tools.fail('wrong_value', 'The count is a whole number, and at least 1.')
      if (compare(count.number, wholeNumber(MOST_ITEMS)) > 0) return tools.fail('too_large', `This list becomes longer than ${MOST_ITEMS} items.`)
      const many = Number(count.number.num / count.number.den)
      tools.spend(many * 4)
      const wanted = digitsOf(places)
      const type = typeOfPart(amount, wanted)
      const { coins, digits } = coinsOf(amount, wanted, tools)
      return { kind: 'list', items: partsOf(coins, Array.from({ length: many }, () => 1n)).map((part) => written(part, digits, type, tools)), of: type }
    },
  },
}
