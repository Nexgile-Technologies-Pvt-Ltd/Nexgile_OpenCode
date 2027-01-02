/**
 * What a thing of several sources, its links and the words of the company say together (CMP-2, #2434): a part that lies somewhere else, keys that
 * are not alike, a field that two sources have and nobody has decided, a word that two things claim.
 *
 * That a name is there is checked in names.ts. Nothing here looks at a row: what the keys really are is asked by the checks of the map
 * (`packages/agent-ontology/src/checks`).
 */
import { yearOf, yearsDiffer, yearsSaid } from '../asked/business-year.ts'
import { startOf } from '../cut/index.ts'
import { sayType, typeOfData, type ExprType } from '../expr/index.ts'
import { keyMaker, ruleOfField, type KeyReading, type KeyRule } from '../key-rules/index.ts'
import { differByTax, differByUnit, HAS, isNever, rightsOf } from '../meanings/index.ts'
import { commonNames, filePath, keyFields, leadingPart, ownField, sameWord, sourceOfPart, type BusinessObject, type LinkEnd, type MapThing, type Match, type ObjectField, type ProblemPath, type ThingPart } from '../schema/index.ts'
import { HERE, listed, type Add } from './finding.ts'
import type { Known } from './known.ts'
import { hint } from './names.ts'

export function checkThings(known: Known, add: Add): void {
  for (const thing of Object.values(known.pkg.things)) {
    checkPlaces(known, thing, add)
    checkKeys(known, thing, add)
    checkShared(known, thing, add)
  }
  for (const match of Object.values(known.pkg.matches)) checkMatch(known, match, add)
  checkThingLinks(known, add)
  checkWords(known, add)
  checkYears(known, add)
}

type Part = [name: string, part: ThingPart, object: BusinessObject]
/** The parts whose object is there. What is missing is said by names.ts. */
const partsOf = ({ pkg }: Known, thing: MapThing): Part[] => Object.entries(thing.in).flatMap(([name, part]) => (Object.hasOwn(pkg.objects, part.object) ? [[name, part, pkg.objects[part.object]!] as Part] : []))
const fieldIn = ({ fields }: BusinessObject, name: string): ObjectField | undefined => (Object.hasOwn(fields, name) ? fields[name] : undefined)

/** The object says in which database its table lies, and the thing says it too. */
function checkPlaces(known: Known, thing: MapThing, add: Add): void {
  const file = filePath('things', thing.id)
  for (const [name, part, object] of partsOf(known, thing)) {
    const match = part.match !== undefined && Object.hasOwn(known.pkg.matches, part.match) ? known.pkg.matches[part.match] : undefined
    const other = match && (match.from.object === part.object ? match.to.object : match.to.object === part.object ? match.from.object : undefined)
    if (match && !partsOf(known, thing).some(([partner, { object }]) => partner !== name && object === other)) {
      add({
        code: 'MATCH_ELSEWHERE', file, path: ['in', name, 'match'],
        message: `The match "${match.id}" goes from "${match.from.object}" to "${match.to.object}", and not from "${part.object}" to another part of "${thing.id}".`,
        fix: `Name a match ${HERE} that goes from "${part.object}" to the object of another part.`,
      })
    }
    const [source, lies] = [sourceOfPart(name, part), object.questions?.connection]
    if (lies === undefined || lies === source || !known.connection(source)) continue
    add({
      code: 'PART_ELSEWHERE', file, path: ['in', name, ...(part.source === undefined ? [] : ['source'])],
      message: `The part "${name}" lies in the connection "${source}", and the table of its object "${part.object}" lies in "${lies}".`,
      fix: part.source === undefined ? `Write "source: ${lies}" into this part ${HERE}, or name the object that it is in "${source}".` : `Write "${lies}" ${HERE}, or name the object that it is in "${source}".`,
    })
  }
}

/** The type of a field of a thing: of the part that counts for it, or of the first one that has it. */
function typeOfField(known: Known, thing: MapThing, field: string): ObjectField | undefined {
  const parts = partsOf(known, thing)
  const counts = thing.leads !== undefined && Object.hasOwn(thing.leads, field) ? thing.leads[field] : undefined
  return [...parts.filter(([name]) => name === counts), ...parts].map(([, part, object]) => fieldIn(object, ownField(part, field))).find((one) => one !== undefined)
}

/** What can be a part of a key. The same as `canBeKey` of the questions, which knows the column itself. */
const isNoKey = (type: ExprType): boolean => ['boolean', 'time', 'list', 'object'].includes(type.kind)

function checkKeys(known: Known, thing: MapThing, add: Add): void {
  const file = filePath('things', thing.id)
  const parts = partsOf(known, thing)
  for (const [name, part, object] of parts) {
    const ofKey = keyFields(part).map((field, index) => ({ field, path: ['in', name, 'key', ...(typeof part.key === 'string' ? [] : [index])] }))
    for (const { field, path } of [...ofKey, ...(part.moved_to === undefined ? [] : [{ field: part.moved_to, path: ['in', name, 'moved_to'] }])]) {
      const schema = fieldIn(object, field)
      if (schema === undefined) continue
      if (isNoKey(typeOfData(schema))) {
        add({
          code: 'NO_KEY', file, path,
          message: `"${field}" of "${part.object}" is ${sayType(typeOfData(schema))}, and that is no part of a key.`,
          fix: `Name a field ${HERE} that holds a number, a code or a day by which the other sources know it too.`,
        })
      } else if (object.questions !== undefined && !isNever(schema) && !rightsOf(schema).includes('join')) {
        add({
          code: 'KEY_NOT_JOINED', file, path,
          message: `By "${field}" of "${part.object}" this part finds the others, and the field does not say "join". A question that goes across the sources is refused.`,
          fix: `Add "join" to "agents_may" of "${field}" in ${filePath('objects', part.object)}.`,
        })
      }
    }
    checkRows(name, part, object, file, add)
  }
  const lead = parts.find(([name]) => name === leadingPart(thing))
  if (lead === undefined) return
  for (const [name, part, object] of parts) {
    // a match finds its partners without a common key
    if (name === lead[0] || part.match !== undefined) continue
    const why = notAlike(keyOf(lead[1], lead[2]), keyOf(part, object))
    if (why === null) continue
    add({
      code: 'KEYS_NOT_ALIKE', file, path: ['in', name, ...why.at],
      message: `The keys of "${lead[0]}" and "${name}" are not alike: ${why.first} in "${lead[0]}", and ${why.second} in "${name}".`,
      fix: `Write the same ${why.what} ${HERE} as in the part "${lead[0]}", or change it there.`,
    })
  }
}

/** Whether a question gets anything of a match. Its pairs join two tables, so both sides allow it, and a pair names a record by one field. */
function checkMatch(known: Known, match: Match, add: Add): void {
  const file = filePath('matches', match.id)
  for (const side of ['from', 'to'] as const) {
    const id = match[side].object
    const object = Object.hasOwn(known.pkg.objects, id) ? known.pkg.objects[id]! : undefined
    if (object?.questions === undefined) continue
    const mayJoin = (name: string): boolean => { const field = fieldIn(object, name); return field === undefined || (!isNever(field) && rightsOf(field).includes('join')) }
    match.compare.forEach((one, index) => one[side].forEach((name, at) => {
      if (mayJoin(name)) return
      add({
        code: 'MATCH_NOT_USED', file, path: ['compare', index, side, at],
        message: `"${name}" of "${id}" is compared here, and the field does not say "join". No question gets a pair of this match.`,
        fix: `Add "join" to "agents_may" of "${name}" in ${filePath('objects', id)}, or take "${name}" out ${HERE}.`,
      })
    }))
    const [key, ...more] = object.key
    if (more.length === 0 && key !== undefined && mayJoin(key)) continue
    add({
      code: 'MATCH_NOT_USED', file, path: [side, 'object'],
      message: more.length > 0 ? `The key of "${id}" has ${object.key.length} fields, and a pair names a record by one.` : `The key "${key}" of "${id}" does not say "join", so no question gets a pair of this match.`,
      fix: more.length > 0 ? `Name an object ${HERE} whose key is one field.` : `Add "join" to "agents_may" of "${key}" in ${filePath('objects', id)}.`,
    })
  }
}

const holdsDay = ({ kind }: ExprType): boolean => kind === 'date' || kind === 'time'
/** Of several rows that are one thing: the new number has to become a key as the old one does, and the first of them is known by a day. */
function checkRows(name: string, part: ThingPart, object: BusinessObject, file: string, add: Add): void {
  const { moved_to: moved, first_by: first } = part
  const [own, other] = [keyOf(part, object), moved === undefined ? null : keyOf({ ...part, key: moved }, object)]
  const [is, becomes] = [own?.pieces[0]?.type, other?.pieces[0]?.type]
  // a rule can make digits of a day, and it is no number of anybody all the same
  const why = is && becomes && holdsDay(becomes) && !holdsDay(is) ? { first: sayType(is), second: sayType(becomes) } : notAlike(own, other)
  if (why !== null) {
    add({
      code: 'KEYS_NOT_ALIKE', file, path: ['in', name, 'moved_to'],
      message: `The new number "${moved}" and the key of the part "${name}" are not alike: ${why.first} in the key, and ${why.second} in "${moved}".`,
      fix: `Name the field ${HERE} that holds the same number as "${keyFields(part).join(', ')}" does in the row that counts.`,
    })
  }
  const day = first === undefined ? undefined : fieldIn(object, first)
  if (day === undefined) return
  const kind = typeOfData(day).kind
  const isHidden = object.questions !== undefined && isNever(day)
  if ((kind === 'date' || kind === 'time') && !isHidden) return
  add({
    code: 'NO_FIRST_ROW', file, path: ['in', name, 'first_by'],
    message: isHidden ? `Agents may never use "${first}" of "${part.object}", so no question can find out which row is the first.` : `"${first}" of "${part.object}" is ${sayType(typeOfData(day))}, and by that no row is the first.`,
    fix: isHidden ? `Name another day or time ${HERE}, or let agents use this one in ${filePath('objects', part.object)}.` : `Name a field ${HERE} with "format: date" or "format: date-time".`,
  })
}

/** One field of a key: its type, its rule, and the place of this rule in the file. */
interface KeyPiece { type: ExprType; rule: KeyRule; at: ProblemPath }
interface ReadKey { pieces: KeyPiece[]; join: string; at: ProblemPath }
const withKey = (fields: readonly string[], types: readonly (ObjectField | undefined)[], reading: KeyReading, at: ProblemPath): ReadKey | null =>
  types.some((type) => type === undefined) ? null : {
    pieces: fields.map((field, index) => ({ type: typeOfData(types[index]!), rule: ruleOfField(reading, field), at: reading.by_field !== undefined && Object.hasOwn(reading.by_field, field) ? [...at, 'by_field', field] : at })),
    join: reading.join ?? '', at,
  }
const keyOf = (part: ThingPart, object: BusinessObject): ReadKey | null => {
  const { capitals, strip, strip_end, after, before, only, zeros, values, join, by_field } = part
  return withKey(keyFields(part), keyFields(part).map((field) => fieldIn(object, field)), { capitals, strip, strip_end, after, before, only, zeros, values, join, by_field }, [])
}

/** What is sure about a key without looking at one. With a table of values at the end, nothing is. */
function sureOf({ type, rule }: KeyPiece): { zeros?: 'none' | number; digits?: true; day?: true } {
  if (rule.values !== undefined) return {}
  const isNumber = type.kind === 'whole' || type.kind === 'decimal' || type.kind === 'money'
  // what a piece is taken off of can begin with a zero again
  const isWhole = isNumber && rule.strip === undefined && rule.after === undefined
  const zeros = rule.zeros ?? (isWhole ? 'none' : undefined)
  const digits = rule.only === 'digits' || type.kind === 'whole'
  const isDay = type.kind === 'date' && [rule.only, rule.before, rule.after, rule.strip, rule.strip_end].every((one) => one === undefined)
  return { ...(zeros !== undefined && { zeros }), ...(digits && { digits: true as const }), ...(isDay && { day: true as const }) }
}
const SAMPLE = '47'
const given = (zeros: 'none' | number): string => `"${keyMaker({ zeros })(SAMPLE)}"`

/** Why the two rules make two keys of what is one and the same. Null: nobody can say it without looking at the keys. */
function notAlike(first: ReadKey | null, second: ReadKey | null): { what: string; first: string; second: string; at: ProblemPath } | null {
  if (first === null || second === null) return null
  if (first.pieces.length !== second.pieces.length) {
    // a text can hold what the other one puts together, and a number cannot: no digit stands between two fields
    const [one, several] = first.pieces.length < second.pieces.length ? [first, second] : [second, first]
    if (one.pieces.length !== 1 || !sureOf(one.pieces[0]!).digits) return null
    const [single, joined] = ['only digits are left', `${several.pieces.length} fields are put together with "${several.join}"`]
    return { what: 'key', first: one === first ? single : joined, second: one === first ? joined : single, at: one === first ? [...second.at, 'join'] : [...one.at, 'key'] }
  }
  if (first.pieces.length > 1 && first.join !== second.join) return { what: '"join"', first: `"${first.join}" stands between the fields`, second: `"${second.join}" stands between them`, at: [...second.at, 'join'] }
  for (const [index, left] of first.pieces.entries()) {
    const right = second.pieces[index]!
    const [a, b] = [sureOf(left), sureOf(right)]
    const at = (name: keyof KeyRule): ProblemPath => (right.rule[name] === undefined ? (right.at.length === 0 ? ['key'] : right.at) : [...right.at, name])
    if (a.zeros !== undefined && b.zeros !== undefined && a.zeros !== b.zeros) return { what: '"zeros"', first: `the number ${SAMPLE} becomes ${given(a.zeros)}`, second: `it becomes ${given(b.zeros)}`, at: at('zeros') }
    if ((a.day && b.digits) || (a.digits && b.day)) return { what: 'kind of key', first: a.day ? 'it is a day such as "2027-03-31"' : 'it is a number such as "4711"', second: b.day ? 'a day such as "2027-03-31"' : 'a number such as "4711"', at: at('only') }
  }
  return null
}

/** Fields that several parts have under one name. */
function checkShared(known: Known, thing: MapThing, add: Add): void {
  const file = filePath('things', thing.id)
  const parts = partsOf(known, thing)
  const keys = new Set(parts.flatMap(([, part]) => keyFields(part).map(commonNames(part))))
  const shared = new Map<string, { name: string; part: ThingPart; field: ObjectField }[]>()
  for (const [name, part, object] of parts) {
    const nameOf = commonNames(part)
    for (const [own, field] of Object.entries(object.fields)) {
      const common = nameOf(own)
      // what nobody may see makes no two values in an answer, and neither does what only joins two lists
      if (common === undefined || field.agents_may === 'never' || (field.agents_may?.length === 1 && field.agents_may[0] === 'join')) continue
      shared.set(common, [...(shared.get(common) ?? []), { name, part, field }])
    }
  }
  for (const [common, name] of Object.entries(thing.leads ?? {})) {
    const lead = parts.find(([one]) => one === name)
    // a wrong name under "fields" of the part is said there
    if (lead === undefined || (lead[1].fields !== undefined && Object.hasOwn(lead[1].fields, common)) || fieldIn(lead[2], common) !== undefined) continue
    const others = (shared.get(common) ?? []).map((one) => one.name)
    add({
      code: 'UNKNOWN_OBJECT_FIELD', file, path: ['leads', common],
      message: `"${name}" counts for the field "${common}", and its object "${lead[1].object}" has no field "${ownField(lead[1], common)}".${others.length > 0 ? ` It is in ${listed(others)}.` : hint(ownField(lead[1], common), Object.keys(lead[2].fields))}`,
      fix: others.length > 0 ? `Write ${listed(others).replace(' and ', ' or ')} ${HERE}, or say under "fields" of the part "${name}" how the field is called there.` : `Write the name of a field that several parts have ${HERE}, or say under "fields" of the part "${name}" how it is called there.`,
    })
  }
  const undecided: string[] = []
  for (const [common, all] of shared) {
    if (all.length < 2 || keys.has(common)) continue
    const byTax = all.find(({ field }) => differByTax(all[0]!.field, field))
    const byUnit = all.find(({ field }) => differByUnit(all[0]!.field, field))
    const odd = all.find(({ field }) => ![kindOf(all[0]!.field), 'unknown'].includes(kindOf(field)) && kindOf(all[0]!.field) !== 'unknown') ?? byTax ?? byUnit
    if (odd !== undefined) {
      const { name, part, field } = odd
      const isNamed = part.fields !== undefined && Object.hasOwn(part.fields, common)
      add({
        code: 'FIELD_TWO_KINDS', file, path: ['in', name, ...(isNamed ? ['fields', common] : [])],
        message: odd === byTax
          ? `"${common}" ${taxIn(all[0]!.field)} in "${all[0]!.name}", and ${taxIn(field)} in "${name}". So these are two amounts, and nobody holds them against each other.`
          : odd === byUnit
            ? `"${common}" is counted ${unitIn(all[0]!.field)} in "${all[0]!.name}", and ${unitIn(field)} in "${name}". So these are two quantities, and nobody holds them against each other.`
          : `"${common}" is ${sayType(typeOfData(all[0]!.field))} in "${all[0]!.name}" and ${sayType(typeOfData(field))} in "${name}", so the two hardly say the same.`,
        fix: `Say under "fields" of the part "${name}" which of its fields means the same ${HERE}, or give this field another name in ${filePath('objects', part.object)}.`,
      })
    } else if (thing.leads === undefined || !Object.hasOwn(thing.leads, common)) undecided.push(common)
  }
  if (undecided.length === 0) return
  const [one] = undecided
  const names = shared.get(one!)!.map(({ name }) => name)
  add({
    code: 'FIELD_UNDECIDED', file, path: thing.leads === undefined ? [] : ['leads'],
    message: `${listed(undecided)} ${undecided.length === 1 ? 'is' : 'are'} in several parts, and nobody has said which one counts. Where they differ, an answer shows each value.`,
    fix: `Write under "leads" ${thing.leads === undefined ? `in ${file}` : HERE} which part counts, such as ${one}: ${names.includes(leadingPart(thing)) ? leadingPart(thing) : names[0]}.`,
  })
}
const taxIn = (field: ObjectField): string => (field.type === 'string' && field.tax !== undefined ? HAS[field.tax] : 'is an amount')
const unitIn = (field: ObjectField): string => { const { unit, unit_field: holder } = field as { unit?: string; unit_field?: string }; return unit !== undefined ? `in ${unit}` : `in the unit that "${holder}" names in each row` }
const kindOf = (field: ObjectField): string => {
  const { kind } = typeOfData(field)
  return kind === 'whole' || kind === 'decimal' || kind === 'money' ? 'number' : kind === 'time' ? 'date' : kind
}

const MOST_HINTS = 200

/** A link to a thing: the fields of the object have to become its common key. */
function checkThingLinks(known: Known, add: Add): void {
  const { pkg } = known
  // a thing can have some thousand fields, and a thousand links go to it
  const fieldsOf = new Map<string, Set<string>>()
  const namesIn = (thing: MapThing): Set<string> => {
    const before = fieldsOf.get(thing.id)
    if (before !== undefined) return before
    const names = new Set(partsOf(known, thing).flatMap(([, part, { fields }]) => { const nameOf = commonNames(part); return Object.keys(fields).flatMap((name) => nameOf(name) ?? []) }))
    fieldsOf.set(thing.id, names)
    return names
  }
  let hints = 0
  /** Looking for a name that is nearly the same takes time with thousands of them, and nobody reads the thousandth one. */
  const nearly = (name: string, names: ReadonlySet<string>): string => (++hints > MOST_HINTS ? '' : hint(name, [...names]))
  const thingOf = ({ thing }: LinkEnd): MapThing | undefined => (thing !== undefined && Object.hasOwn(pkg.things, thing) ? pkg.things[thing] : undefined)
  for (const link of Object.values(pkg.links)) {
    const file = filePath('links', link.id)
    for (const [side, other] of [['from', 'to'], ['to', 'from']] as const) {
      const [end, target] = [link[side], thingOf(link[other])]
      const own = thingOf(end)
      const object = end.object !== undefined && Object.hasOwn(pkg.objects, end.object) ? pkg.objects[end.object] : undefined
      if (own !== undefined && end.fields !== undefined) {
        const names = namesIn(own)
        end.fields.forEach((name, index) => {
          if (names.size === 0 || names.has(name)) return
          add({
            code: 'UNKNOWN_OBJECT_FIELD', file, path: [side, 'fields', index],
            message: `No part of the thing "${own.id}" has a field "${name}".${nearly(name, names)}`,
            fix: `Write a field of the thing ${HERE}, or say under "fields" of one of its parts in ${filePath('things', own.id)} how it is called there.`,
          })
        })
      }
      if (target === undefined || end.fields === undefined) continue
      const lead = partsOf(known, target).find(([name]) => name === leadingPart(target))
      if (lead === undefined) continue
      const types = end.fields.map((name) => (own !== undefined ? typeOfField(known, own, name) : object && fieldIn(object, name)))
      // a link that goes by other fields of the thing is compared with those, by their own rule
      const { fields: others, key_rule: rule = {} } = link[other]
      if (others !== undefined && side === 'to') continue
      const why = notAlike(others === undefined ? keyOf(lead[1], lead[2]) : withKey(others, others.map((name) => typeOfField(known, target, name)), rule, []), withKey(end.fields, types, end.key_rule ?? {}, []))
      if (why === null) continue
      add({
        code: 'KEYS_NOT_ALIKE', file, path: end.key_rule === undefined || why.at[0] === 'key' ? [side, 'fields'] : [side, 'key_rule', ...why.at],
        message: `The fields of the side "${side}" do not become a key as the thing "${target.id}" has it: ${why.first} in its part "${lead[0]}", and ${why.second} here.`,
        fix: `Write a "key_rule" beside the fields ${HERE} that gives the same ${why.what} as the part "${lead[0]}" in ${filePath('things', target.id)}.`,
      })
    }
  }
}

/** A company counts by one year. Each word that says it otherwise than the first one is named. */
function checkYears({ pkg }: Known, add: Add): void {
  const [first, ...others] = yearsSaid(pkg.words, () => true)
  for (const one of others) {
    if (yearOf([first!, one]) !== null) continue
    const field = one.begins === first!.begins ? 'called_after' : 'begins_in'
    add({
      code: 'TWO_BUSINESS_YEARS', file: filePath('words', one.id), path: ['business_year', field], message: yearsDiffer([first!, one]),
      fix: `Write the same month and the same "called_after" ${HERE} and in ${filePath('words', first!.id)}, or take "business_year" out of the one that means another year, such as that of the tax office.`,
    })
  }
}

/** Who says a word, and what they mean by it. */
interface Said { means: string; word: string; file: string; path: ProblemPath; language?: string | undefined; isOpen?: true }

/** A word means one thing. Words of two languages can look alike and mean two things. */
function checkWords({ pkg }: Known, add: Add): void {
  const both = (means: string, file: string, title: string, also: readonly string[] = [], more: Partial<Said> = {}): Said[] => [
    { means, file, word: title, path: ['title'], ...more }, ...also.map((word, index): Said => ({ means, file, word, path: ['also', index], ...more })),
  ]
  const words = Object.values(pkg.words)
  if (words.length === 0 && Object.keys(pkg.things).length < 2) return
  const all = [
    ...Object.values(pkg.things).flatMap(({ id, title }) => both(`the thing "${id}"`, filePath('things', id), title)),
    ...Object.values(pkg.numbers).flatMap(({ id, title, also }) => both(`the number "${id}"`, filePath('numbers', id), title, also)),
    ...words.flatMap(({ id, title, also, language, stands_for: { thing, number } = {} }) => {
      const means = thing !== undefined ? `the thing "${thing}"` : number !== undefined ? `the number "${number}"` : null
      return both(means ?? `the word "${id}"`, filePath('words', id), title, also, { language, ...(means === null && { isOpen: true as const }) })
    }),
  ]
  const seen = new Map<string, Said[]>()
  for (const one of all) {
    const key = sameWord(one.word)
    const before = seen.get(key) ?? []
    seen.set(key, [...before, one])
    const first = before.find((other) => other.means !== one.means && (other.language === undefined || one.language === undefined || other.language === one.language))
    // two numbers are compared with each other in questions.ts
    if (first === undefined || (first.means.startsWith('the number') && one.means.startsWith('the number') && !one.file.startsWith('ontology/words/'))) continue
    const word = startOf(one.word, 80)
    const [, what, id] = /^the (\w+) "(.*)"$/.exec(first.means)!
    add({
      code: 'SAME_WORD', file: one.file, path: one.path,
      message: `"${word}" means ${first.means} and ${one.means}. Whoever asks for "${word}" can get the wrong one.`,
      fix: one.isOpen && what !== 'word' && one.path[0] === 'title'
        ? `Write "stands_for: { ${what}: ${id} }" into ${one.file} when it is meant, or write a longer word ${HERE}.`
        : `Take "${word}" away from one of the two, or write a longer word: ${HERE}${first.file === one.file ? '' : `, or in ${first.file}`}.`,
    })
  }
}
