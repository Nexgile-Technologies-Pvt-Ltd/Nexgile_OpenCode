/** One thing of the map becomes two (GRF-2): some of its parts go into a new one, and each link, number and word stays with one of the two. */
import { groupOf, keyOf, type MapText, type MapTexts, partsOf, textOf, withField } from './types.ts'
import { type Choice, type Choices, Draft, type Plan } from './plan.ts'
import { compareNumber, hasFields, withoutParts } from './parts.ts'
import { fieldsOfNumber, fieldsOfSides, followCurrencies, followNumbers, followReads, linksOf, linkTo, numberOver, sidesOf, usesOf } from './uses.ts'

export type NoSplit = 'no_thing' | 'one_part' | 'none_goes' | 'all_go'
export interface SplitThing { thing: string; /** The names of the parts that go into the new one. */ parts: readonly string[] }

/** What the two say: the one that stays, and the new one without an id and a title of its own. */
export function halves(map: MapTexts, { thing, parts }: SplitThing): { stays: Record<string, unknown>; goes: Record<string, unknown> } | NoSplit {
  const text = map.get(thing)
  if (text?.kind !== 'thing') return 'no_thing'
  const all = partsOf(text.content).map(([name]) => name)
  const going = all.filter((name) => parts.includes(name))
  if (all.length < 2) return 'one_part'
  if (going.length === 0) return 'none_goes'
  if (going.length === all.length) return 'all_go'
  const { id: _id, title: _title, description: _description, ...rest } = text.content
  return { stays: led(withoutParts(text.content, going)), goes: led(withoutParts(rest, all.filter((name) => !going.includes(name)))) }
}

/** With several parts one leads, and with one there is nothing to decide. */
function led(content: Record<string, unknown>): Record<string, unknown> {
  const names = partsOf(content).map(([name]) => name)
  if (names.length > 1) return textOf(content.leading) === '' ? { ...content, leading: names[0] } : content
  return { ...withField(withField(content, 'leading', undefined), 'leads', undefined) }
}

export interface Split {
  /** The thing that is split, as a key. */
  thing: string
  /** The two as the person wants them: `halves`, with what they changed. `stays` has the id of the thing that was there. */
  stays: MapText
  goes: MapText
  choices?: Choices
}

export function split(map: MapTexts, { thing, stays, goes, choices = {} }: Split): Plan {
  const draft = new Draft(map, choices)
  const before = map.get(thing)!.content
  const same = (field: string): string => field
  draft.put(stays)
  draft.put(goes)
  /** Where it can be: with the one of the two that has its fields. With none of them it goes. */
  const ways = (fields: readonly string[]): readonly [Choice, ...Choice[]] => {
    const fitting = ([['stays', stays], ['follows', goes]] as const).flatMap(([choice, { content }]) => (hasFields(map, content, fields) ? [choice] : []))
    return [...fitting, 'out'] as unknown as [Choice, ...Choice[]]
  }

  for (const text of linksOf(map)) {
    const sides = sidesOf(text, thing)
    if (sides.length === 0) continue
    const choose = ways(fieldsOfSides(text, sides))
    const choice = draft.choose(text, choose)
    if (choice === 'out') draft.out(keyOf(text))
    // a link of the thing to itself goes with both of its ends
    if (choice === 'follows') draft.put({ ...text, content: sides.reduce((content, side) => linkTo(content, side, goes.id, same), text.content) })
    draft.say(text, { becomes: choice === 'out' ? 'out' : choice === 'follows' ? 'follows' : 'same', choice, choices: choose, ...(choose.length === 1 && { why: 'no_field' as const }) })
  }

  for (const { text } of usesOf(map, new Set([thing])).filter(({ text }) => text.kind === 'number')) {
    const fields = fieldsOfNumber(text, thing)
    const is = { stays: compareNumber({ map, thing: before }, { map, thing: stays.content }, fields), follows: compareNumber({ map, thing: before }, { map, thing: goes.content }, fields) }
    const some = ways(fields ?? [])
    // where it gives what it gave comes first
    const choose = (is.stays !== 'same' && is.follows === 'same' && some.includes('stays') ? ['follows', 'stays', 'out'] : some) as readonly [Choice, ...Choice[]]
    const choice = draft.choose(text, choose)
    if (choice === 'out') { draft.out(keyOf(text)); draft.say(text, { becomes: 'out', choice, choices: choose, ...(choose.length === 1 && { why: 'no_field' as const }) }); continue }
    if (choice === 'follows') draft.put({ ...text, content: numberOver(text.content, thing, { thing: goes.id }, same) })
    const now = choice === 'follows' ? is.follows : is.stays
    draft.say(text, { becomes: now !== 'same' ? 'changes' : choice === 'follows' ? 'follows' : 'same', choice, choices: choose, ...(now !== 'same' && { why: now }) })
  }

  for (const { text } of usesOf(map, new Set([thing])).filter(({ text }) => text.kind === 'word')) {
    const isNew = [goes.content.title].some((title) => textOf(title) !== '' && textOf(title).toLowerCase() === textOf(text.content.title).toLowerCase())
    const choose: readonly [Choice, ...Choice[]] = isNew ? ['follows', 'stays'] : ['stays', 'follows']
    const choice = draft.choose(text, choose)
    if (choice === 'follows') draft.put({ ...text, content: { ...text.content, stands_for: { thing: goes.id } } })
    draft.say(text, { becomes: choice === 'follows' ? 'follows' : 'same', choice, choices: choose })
  }
  followCurrencies(map, draft, (was, field) => (was === thing ? [[keyOf(goes), field]] : []))
  followNumbers(map, draft)
  followReads(map, draft)
  return draft.plan()
}
