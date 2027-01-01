/**
 * Two boxes of the map become one thing (GRF-2): two objects that are the same in two sources, an object that is one more part of a thing, or two things that are one.
 *
 * First `joined` proposes the thing with all its parts, which a person looks at and changes. Then `join` says what becomes of everything that hangs on the two.
 */
import type { Content, MapText, MapTexts } from './types.ts'
import { groupOf, hasField, keyOf, kindOf, leaderOf, nameInThing, partsOf, textOf, withField } from './types.ts'
import { type Choice, type Choices, Draft, type Plan } from './plan.ts'
import { compareNumber, hasFields, keyNamesOf, nameForPart, type NumberIs, ruleOf, withoutEmptyLeads, withPart } from './parts.ts'
import { endOf, fieldsOfNumber, fieldsOfSides, followCurrencies, followNumbers, followReads, isOfOneTable, isSameLink, linksOf, linkTo, namesInCall, numberOver, sidesOf, usesOf } from './uses.ts'

export type NoJoin = 'same_box' | 'not_these' | 'is_part'
export interface Joined {
  /** The thing that is there afterwards. Null: a new one. */
  into: string | null
  /** What is no thing of its own any more. Null: nothing goes. */
  gone: string | null
  content: Record<string, unknown>
}

const partText = (name: string, part: Content): string => `${textOf(part.source) || name}\n${textOf(part.object)}`

/** Without a name of its own for a field that the thing calls the same. */
const keyOfObject = (map: MapTexts, id: string): string[] => keyNamesOf({ key: map.get(`object/${id}`)?.content.key })

/** All names that the parts of a thing have for their fields, and which parts have each. Only parts whose object somebody has read. */
function namesOfFields(map: MapTexts, thing: Content): Map<string, string[]> {
  const all = new Map<string, string[]>()
  for (const [name, part] of partsOf(thing)) {
    const keys = keyNamesOf(part)
    for (const own of Object.keys(groupOf(map.get(`object/${textOf(part.object)}`)?.content.fields))) {
      const common = nameInThing(groupOf(part.fields), own)
      // the key is the same in all of them, whatever it looks like
      if (common !== null && !keys.includes(own)) all.set(common, [...(all.get(common) ?? []), name])
    }
  }
  return all
}

/** The thing with the parts of both. What counted before counts on: who leads, and which part says the value of a field that the other one has too. */
export function joined(map: MapTexts, { into, from }: { into: string; from: string }): Joined | NoJoin {
  if (into === from) return 'same_box'
  const [one, other] = [map.get(into), map.get(from)]
  if (!one || !other || ![into, from].every((key) => ['object', 'thing'].includes(kindOf(key)))) return 'not_these'
  const [thing, added] = one.kind === 'object' && other.kind === 'thing' ? [other, one] : [one, other]
  const start: Content = thing.kind === 'thing' ? thing.content : withPart({ title: thing.content.title }, thing, keyOfObject(map, thing.id))
  const had = partsOf(start)
  let content: Record<string, unknown> = { ...start }
  if (added.kind === 'object') {
    if (had.some(([, part]) => textOf(part.object) === added.id)) return 'is_part'
    content = withPart(content, added, keyOfObject(map, added.id))
  } else {
    const names = new Map<string, string>()
    for (const [name, part] of partsOf(added.content)) {
      // the same object of the same source is one part, and the one that stays says how it is read
      const twin = partsOf(content).find(([there, its]) => partText(there, its) === partText(name, part))
      if (twin) { names.set(name, twin[0]); continue }
      const parts = groupOf(content.in)
      const free = nameForPart(parts, name)
      const source = textOf(part.source) || (free.name === name ? '' : name)
      names.set(name, free.name)
      content = { ...content, in: { ...parts, [free.name]: { ...(source !== '' && { source }), ...withField(part, 'source', undefined) } } }
    }
    const leads = Object.fromEntries(Object.entries(groupOf(added.content.leads)).map(([field, part]) => [field, names.get(textOf(part)) ?? textOf(part)]))
    if (Object.keys(leads).length > 0) content = { ...content, leads: { ...leads, ...groupOf(content.leads) } }
  }
  const parts = partsOf(content).map(([name]) => name)
  if (parts.length > 1 && textOf(content.leading) === '') content = { ...content, leading: leaderOf(start) }
  // a field that only one of them had says what it said, until somebody decides otherwise
  const before = namesOfFields(map, start)
  const leads = { ...groupOf(content.leads) }
  for (const [field, having] of namesOfFields(map, content)) {
    const had = before.get(field) ?? []
    if (!Object.hasOwn(leads, field) && having.length > 1 && had.length === 1) leads[field] = had[0]
  }
  if (Object.keys(leads).length > 0) content = { ...content, leads }
  return { into: thing.kind === 'thing' ? keyOf(thing) : null, gone: added.kind === 'thing' ? keyOf(added) : null, content }
}

/** What the joined thing calls a field that the one that goes had under this name. Null: its parts have different names for it now, so it is no one field any more. */
function newNames(map: MapTexts, gone: Content, thing: Content): (field: string) => string | null {
  const now = new Map(partsOf(thing).map(([name, part]) => [partText(name, part), part]))
  return (field) => {
    const names = new Set<string>()
    for (const [name, part] of partsOf(gone)) {
      const there = now.get(partText(name, part))
      if (!there || hasField(map, part, field) === false) continue
      const fields = groupOf(part.fields)
      names.add(nameInThing(groupOf(there.fields), Object.hasOwn(fields, field) ? textOf(fields[field]) : field) ?? '')
    }
    const [name] = names
    return names.size === 0 ? field : names.size === 1 && name ? name : null
  }
}

const isNow = (is: NumberIs) => (is === 'same' ? { becomes: 'same' as const } : { becomes: 'changes' as const, why: is })

export interface Join {
  /** The boxes that somebody put together, as keys. */
  into: string
  from: string
  /** The thing as the person wants it: `joined`, with what they changed. */
  thing: MapText
  choices?: Choices
}

export function join(map: MapTexts, { into, from, thing: wanted, choices = {} }: Join): Plan {
  const thing = { ...wanted, content: withoutEmptyLeads(map, wanted.content) }
  const draft = new Draft(map, choices)
  const key = keyOf(thing)
  const before = map.get(key)
  const gone = [into, from].filter((one) => kindOf(one) === 'thing' && one !== key)
  const nameOf = new Map(gone.map((one) => [one, newNames(map, map.get(one)!.content, thing.content)]))
  draft.put(thing)
  for (const one of gone) draft.out(one)
  const after = { map, thing: thing.content }
  const objects = new Set(partsOf(thing.content).map(([, part]) => `object/${textOf(part.object)}`))
  const own = new Set([key, ...gone, ...objects])

  for (const text of links(map, new Set([...gone, ...objects]))) {
    const sides = gone.flatMap((one) => sidesOf(text, one).map((side) => ({ one, side })))
    if (sides.length > 0) {
      const next = { ...text, content: sides.reduce((content, { one, side }) => linkTo(content, side, thing.id, (field) => nameOf.get(one)!(field) ?? field), text.content) }
      const ends = (['from', 'to'] as const).map((side) => endOf(text.content, side))
      // it said how the two belong together, and they are one now
      const isBetween = ends[0] !== ends[1] && ends.every((end) => end !== null && own.has(end))
      const isTwice = linksOf(map).some((other) => other !== text && !draft.isOut(keyOf(other)) && isSameLink((draft.now(keyOf(other)) ?? other).content, next.content))
      const has = hasFields(map, thing.content, fieldsOfSides(next, sides.map(({ side }) => side)))
      const ways: readonly [Choice, ...Choice[]] = !has ? ['out'] : isBetween || isTwice ? ['out', 'follows'] : ['follows', 'out']
      const choice = draft.choose(text, ways)
      if (choice === 'out') draft.out(keyOf(text))
      else draft.put(next)
      draft.say(text, { becomes: choice === 'out' ? 'out' : 'follows', choice, choices: ways, ...(isBetween ? { why: 'between' as const } : isTwice ? { why: 'twice' as const } : !has ? { why: 'no_field' as const } : {}) })
      continue
    }
    const toThing = meansThing(text, thing)
    if (toThing === null) continue
    const choice = draft.choose(text, ['stays', 'follows'])
    if (choice === 'follows') draft.put({ ...text, content: toThing })
    draft.say(text, { becomes: choice === 'follows' ? 'follows' : 'same', choice, choices: ['stays', 'follows'] })
  }

  // somebody took a part away on the way, or gave a field of it another name
  for (const text of linksOf(map)) {
    const sides = sidesOf(text, key)
    if (sides.length === 0 || draft.isOut(keyOf(text)) || hasFields(map, thing.content, fieldsOfSides(draft.now(keyOf(text))!, sides))) continue
    draft.out(keyOf(text))
    draft.say(text, { becomes: 'out', choice: 'out', why: 'no_field' })
  }

  for (const { text, to } of usesOf(map, new Set([key, ...gone])).filter(({ text }) => text.kind === 'number')) {
    if (draft.isOut(keyOf(text))) continue
    const fields = fieldsOfNumber(text, to)
    // a number can be made of two of the things that become one
    const now = draft.now(keyOf(text)) ?? text
    if (to === key) {
      if (!hasFields(map, thing.content, fields ?? [])) { draft.out(keyOf(text)); draft.say(text, { becomes: 'out', choice: 'out', why: 'no_field' }); continue }
      draft.say(text, { ...isNow(before ? compareNumber({ map, thing: before.content }, after, fields) : 'not_known'), choice: 'stays' })
      continue
    }
    const old = map.get(to)!.content
    const parts = partsOf(old)
    const rename = nameOf.get(to)!
    const follows = (): MapText => ({ ...text, content: numberOver(now.content, to, { thing: thing.id }, (field) => rename(field) ?? field) })
    const [only] = parts
    const isSame = compareNumber({ map, thing: old }, after, fields, (field) => rename(field) ?? field)
    // with the same rows it can follow and give what it gave; else it keeps what it counted, where that is one object
    const canFollow = (fields ?? []).every((field) => rename(field) !== null) && hasFields(map, thing.content, (fields ?? []).map((field) => rename(field) ?? field))
    const ways = [...(isSame !== 'same' && parts.length === 1 && only && isOfOneTable(text, map) ? ['keeps'] : []), ...(canFollow ? ['follows'] : []), 'out'] as unknown as readonly [Choice, ...Choice[]]
    const choice = draft.choose(text, ways)
    if (choice === 'out') { draft.out(keyOf(text)); draft.say(text, { becomes: 'out', choice, choices: ways, ...(!canFollow && { why: 'no_field' as const }) }); continue }
    if (choice === 'keeps') {
      const names = groupOf(only![1].fields)
      draft.put({ ...text, content: numberOver(now.content, to, { object: textOf(only![1].object) }, (field) => (Object.hasOwn(names, field) ? textOf(names[field]) : field)) })
      draft.say(text, { becomes: 'same', choice, choices: ways })
      continue
    }
    draft.put(follows())
    draft.say(text, { ...isNow(isSame), ...(isSame === 'other_leader' ? { why: 'counts_all' as const } : {}), ...(isSame === 'same' ? { becomes: 'follows' as const } : {}), choice, choices: ways })
  }

  for (const { text } of usesOf(map, new Set(gone)).filter(({ text }) => text.kind === 'word')) {
    draft.put({ ...text, content: { ...text.content, stands_for: { thing: thing.id } } })
    draft.say(text, { becomes: 'follows', choice: 'follows' })
  }
  // a lookup that asks for one of them asks for both of them now
  for (const text of new Set(usesOf(map, new Set(gone)).flatMap(({ text }) => (text.kind === 'read' ? [text] : [])))) {
    const things = namesInCall(text.content, 'things').map((id) => (gone.includes(`thing/${id}`) ? thing.id : id))
    draft.put({ ...text, content: { ...text.content, call: { ...groupOf(text.content.call), things: [...new Set(things)] } } })
    draft.say(text, { becomes: 'follows', choice: 'follows' })
  }
  const nameHere = before && newNames(map, before.content, thing.content)
  followCurrencies(map, draft, (was, field) => { const name = (was === key ? nameHere : nameOf.get(was))?.(field); return name == null ? [] : [[key, name]] })
  followNumbers(map, draft)
  followReads(map, draft)
  return draft.plan()
}

const links = (map: MapTexts, keys: ReadonlySet<string>): MapText[] => linksOf(map).filter(({ content }) => (['from', 'to'] as const).some((side) => keys.has(endOf(content, side) ?? '')))

/**
 * A link to an object, as a link to the whole thing: the fields of the other side are read with the rule of the part whose key they are equal to. Null: it is a link by other
 * fields, or its other side is a thing already, so it cannot mean the whole thing.
 */
function meansThing({ content }: MapText, thing: MapText): Content | null {
  for (const side of ['to', 'from'] as const) {
    const other = side === 'to' ? 'from' : 'to'
    const [end, beside] = [groupOf(content[side]), groupOf(content[other])]
    const part = partsOf(thing.content).find(([, { object }]) => textOf(object) !== '' && object === end.object)?.[1]
    const key = part ? keyNamesOf(part) : []
    const [fields, others] = [end.fields, beside.fields].map((list) => (Array.isArray(list) ? list.map(textOf) : []))
    // a match finds its partners by other fields than the key, so no rule could say the same
    if (!part || part.match !== undefined || beside.object === undefined || key.length === 0 || fields!.length !== key.length || others!.length !== key.length || !key.every((name) => fields!.includes(name))) continue
    const names = key.map((name) => others![fields!.indexOf(name)]!)
    const { by_field: byField, ...rule } = ruleOf(part)
    const reading = { ...rule, ...(byField !== undefined && { by_field: Object.fromEntries(Object.entries(groupOf(byField)).map(([name, one]) => [names[key.indexOf(name)] ?? name, one])) }) }
    // the condition of a link is about the side "from", which has to stay an object for it
    if (side === 'from' && content.when !== undefined) continue
    return { ...content, [side]: { thing: thing.id }, [other]: { ...withField(beside, 'key_rule', undefined), fields: names, ...(Object.keys(reading).length > 0 && { key_rule: reading }) } }
  }
  return null
}
