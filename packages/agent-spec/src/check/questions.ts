/** What the tables that agents are asked about say together: numbers without a table, words with two meanings, links by which nothing can be joined, examples that nobody can ask any more. */
import { askableOf, checkQuestion, type Askable } from '../asked/index.ts'
import { startOf } from '../cut/index.ts'
import { rightsOf } from '../meanings/index.ts'
import { connectionsOfRead, PACKAGE_PARTS, filePath, isObjectLink, leadingPart, objectsAsked, overMapOf, sameWord, sourceOfPart, type BusinessObject, type ObjectField, type PackageNumber, type ProblemPath, type Read } from '../schema/index.ts'
import { HERE, type Add } from './finding.ts'
import type { Known } from './known.ts'

/** A thing that a question can mean, with a word for it. */
interface Said {
  /** `the column "net_amount"`. Two words of one thing are no contradiction. */
  thing: string
  word: string
  file: string
  path: ProblemPath
  isTitle: boolean
}

export function checkQuestions(known: Known, add: Add): void {
  const { pkg } = known
  const asked = Object.values(pkg.objects).filter(({ questions }) => questions !== undefined)
  const numbers = Object.values(pkg.numbers)

  for (const { id, fields, questions } of asked) {
    const file = filePath('objects', id)
    if (questions!.rows.length === 0) {
      add({
        code: 'TABLE_ANSWERS_NOTHING', file, path: ['questions', 'rows'],
        message: `Agents may be asked about "${id}", and no role sees a row of it. Every answer would be empty.`,
        fix: `Write ${HERE} which rows a role sees: { who: role:sales, where: region == "DE" }, or { who: role:finance, all: true } for every row.`,
      })
    }
    if (!Object.values(fields).some((field) => rightsOf(field).length > 0)) {
      add({
        code: 'TABLE_ANSWERS_NOTHING', file, path: ['fields'],
        message: `Agents may be asked about "${id}", and nothing says what they may do with one of its fields. Every question would be refused.`,
        fix: `Write "agents_may" for the fields that a question may use, such as agents_may: [show, group] ${HERE}.`,
      })
    }
    // the number keeps the word: it is the one that says how to work it out
    sameWords([...numbers.filter(({ object }) => object === id).flatMap(ofNumber), ...columnsOf(file, fields)], add, isSaidElsewhere)
    sameWords(Object.entries(fields).flatMap(([name, { value_words }]) => (value_words ?? []).map(({ word }, index): Said => ({ thing: `values of "${name}"`, word, file, path: ['fields', name, 'value_words', index, 'word'], isTitle: false }))), add)
  }
  for (const connection of new Set(asked.map(({ questions }) => questions!.connection))) {
    sameWords(asked.filter(({ questions }) => questions!.connection === connection).flatMap(ofTable), add)
  }
  sameWords(numbers.flatMap(ofNumber), add)
  // "sales" as the rows of a table, and as an amount
  const isNumber = ({ file }: Said): boolean => file.startsWith(PACKAGE_PARTS.numbers.before)
  sameWords([...numbers.flatMap(ofNumber), ...asked.flatMap(ofTable)], add, (first, second) => isNumber(first) === isNumber(second))

  for (const { id, object, known: answer } of numbers) {
    const file = filePath('numbers', id)
    if (object !== undefined && known.is('objects', object) === 'there' && pkg.objects[object]!.questions === undefined) {
      add({
        code: 'TABLE_NOT_ASKED', file, path: ['object'],
        message: `The number "${id}" is worked out over "${object}", and agents are not asked about this object.`,
        fix: `Add "questions" to ${filePath('objects', object)}: the connection in which its table lies, and which rows each role sees.`,
      })
    }
    if (answer === undefined) {
      add({
        code: 'NUMBER_WITHOUT_ANSWER', file, path: [],
        message: `Nobody has said one right answer of the number "${id}", so nothing shows when it is worked out in a wrong way.`,
        fix: `Add "known" to ${file}: the days of a time that is over ("from" and "to"), and the answer that finance or its owner has for them ("is").`,
      })
    }
  }

  checkNumbersOfThings(known, add)
  for (const read of Object.values(pkg.reads)) {
    if ('search' in read.call) checkThingsOfSearch(known, read, add)
    if (!('question' in read.call)) continue
    const file = filePath('reads', read.id)
    const sources = connectionsOfRead(read)
    const kind = pkg.connections?.connections[read.connection]?.kind
    if (read.call.given_tables && kind !== undefined && kind !== 'tables') {
      add({
        code: 'WRONG_CONNECTION', file, path: ['call', 'given_tables'],
        message: `The read "${read.id}" asks the connection "${read.connection}", and the files that somebody adds to a conversation do not lie there.`,
        fix: `Write a read of its own for them, whose connection is of the kind "tables", or take "given_tables" out ${HERE}.`,
      })
    }
    for (const [index, id] of read.call.question.entries()) {
      // an object that is not there is said elsewhere
      if (known.is('objects', id) !== 'there') continue
      const { questions } = pkg.objects[id]!
      if (questions === undefined) {
        add({
          code: 'TABLE_NOT_ASKED', file, path: ['call', 'question', index],
          message: `Questions of the read "${read.id}" can be about "${id}", and agents are not asked about this object.`,
          fix: `Add "questions" to ${filePath('objects', id)}: the connection in which its table lies, and which rows each role sees. Or take "${id}" out ${HERE}.`,
        })
      } else if (overMapOf(read)) {
        if (!sources.includes(questions.connection)) {
          add({
            code: 'WRONG_CONNECTION', file, path: ['call', 'question', index],
            message: `The read "${read.id}" asks ${sources.map((name) => `"${name}"`).join(', ')}, and the table of "${id}" lies in "${questions.connection}".`,
            fix: `Add "${questions.connection}" to "across" ${HERE}, or take "${id}" out.`,
          })
        }
      } else if (questions.connection !== read.connection) {
        add({
          code: 'WRONG_CONNECTION', file, path: ['call', 'question', index],
          message: `The read "${read.id}" asks the connection "${read.connection}", and the table of "${id}" lies in "${questions.connection}". One question goes to one database.`,
          fix: `Take "${id}" out ${HERE}, and write a read of its own for the tables in "${questions.connection}". For one question over both, add "${questions.connection}" to "across".`,
        })
      }
    }
    if (overMapOf(read)) checkSources(known, read, sources, add)
  }

  const trees = new Map<string, string>()
  for (const link of Object.values(pkg.links).filter(({ inside }) => inside === true).filter(isObjectLink)) {
    const first = trees.get(link.from.object)
    if (first === undefined) { trees.set(link.from.object, link.id); continue }
    add({
      code: 'INSIDE_TWICE', file: filePath('links', link.id), path: ['inside'],
      message: `The rows of "${link.from.object}" already lie in each other by the link "${first}", and this one says it too. A question that asks for a group with everything below it does not know which of them is meant.`,
      fix: `Leave "inside: true" in the one by which people add up, and take it out of the other. Both stay links.`,
    })
  }

  for (const link of Object.values(pkg.links).filter(isObjectLink)) {
    const sides = (['from', 'to'] as const).map((side) => ({ side, ...link[side], entry: Object.hasOwn(pkg.objects, link[side].object) ? pkg.objects[link[side].object] : undefined }))
    const [from, to] = sides.map(({ entry }) => entry?.questions?.connection)
    // one query goes to one database
    if (from === undefined || from !== to) continue
    for (const { side, object, fields, entry } of sides) {
      const at = fields.findIndex((name) => { const field = entry!.fields[name]; return field !== undefined && field.agents_may !== 'never' && !rightsOf(field).includes('join') })
      if (at === -1) continue
      add({
        code: 'LINK_NOT_JOINED', file: filePath('links', link.id), path: [side, 'fields', at],
        message: `Agents are asked about "${link.from.object}" and "${link.to.object}", and may not join them by this link: "${fields[at]}" of "${object}" does not say "join".`,
        fix: `Add "join" to "agents_may" of "${fields[at]}" in ${filePath('objects', object)}, or write agents_may: never there when nobody may ask about both at once.`,
      })
      break
    }
  }
}

/** A number over a thing is there for the questions of a read that names this thing, and for no others. */
function checkNumbersOfThings({ pkg }: Known, add: Add): void {
  const asking = Object.values(pkg.reads).flatMap((read) => ('question' in read.call && !read.call.given_tables ? [{ id: read.id, things: read.call.things ?? [], sources: connectionsOfRead(read), objects: new Set(objectsAsked(read, pkg).map((one) => one.id)) }] : []))
  const named = new Set(asking.flatMap(({ things }) => things))
  // a name that is written in a wrong way is said where it stands, and may be the one that is missing here
  if ([...named].some((thing) => !Object.hasOwn(pkg.things, thing))) return
  for (const { id, thing } of Object.values(pkg.numbers)) {
    if (thing === undefined || named.has(thing) || !Object.hasOwn(pkg.things, thing)) continue
    const parts = Object.entries(pkg.things[thing]!.in)
    // a read that has nothing of its rows, or not all of its sources, is meant for something else
    const read = asking.find(({ sources, objects }) => parts.every(([part, one]) => sources.includes(sourceOfPart(part, one))) && parts.some(([, { object }]) => objects.has(object)))
    if (!read) continue
    add({
      code: 'NUMBER_NOT_ASKED', file: filePath('numbers', id), path: ['thing'],
      message: `The number "${id}" is worked out over the thing "${thing}", and no read names this thing. So no agent has the number, also not with the read "${read.id}", which can ask its table.`,
      fix: `Add "${thing}" to "things" in ${filePath('reads', read.id)}, or delete the number when nobody asks for it.`,
    })
  }
}

/** Whether the map says of each thing of a search who knows it: the table of its leading part, which has to lie in a connection of this read. */
function checkThingsOfSearch(known: Known, read: Read, add: Add): void {
  if (!('search' in read.call) || read.call.things === undefined) return
  const { pkg } = known
  const file = filePath('reads', read.id)
  const isNeeded = new Set<string>()
  let isMissing = false
  for (const [index, id] of read.call.things.entries()) {
    // what is not there, or cannot be read, is said elsewhere
    const thing = known.is('things', id) === 'there' ? pkg.things[id]! : null
    const leading = thing && leadingPart(thing)
    const part = thing && Object.hasOwn(thing.in, leading!) ? thing.in[leading!]! : null
    if (!part) return
    const source = sourceOfPart(leading!, part)
    isNeeded.add(source)
    if (!(read.call.across ?? []).includes(source)) {
      isMissing = true
      add({
        code: 'LEADING_PART_NOT_ASKED', file, path: ['call', 'things', index],
        message: `The read "${read.id}" says of a document about which "${id}" it is, and the leading part of this thing lies in "${source}", which this read does not ask.`,
        fix: `Add "${source}" to "across" ${HERE}, or take "${id}" out.`,
      })
    }
    if (typeof part.key !== 'string') {
      add({
        code: 'THING_NOT_IN_DOCUMENTS', file, path: ['call', 'things', index],
        message: `A document names a thing by one number, and "${id}" has a key of ${part.key.length} fields in "${leading}".`,
        fix: `Take "${id}" out ${HERE}, or name another thing, such as the order in place of its lines.`,
      })
    }
    if (known.is('objects', part.object) === 'there' && pkg.objects[part.object]!.questions === undefined) {
      add({
        code: 'TABLE_NOT_ASKED', file, path: ['call', 'things', index],
        message: `The read "${read.id}" says of a document about which "${id}" it is, and agents are not asked about "${part.object}", which is its leading part.`,
        fix: `Add "questions" to ${filePath('objects', part.object)}: the connection in which its table lies, and which rows each role sees. Or take "${id}" out ${HERE}.`,
      })
    }
  }
  for (const [index, name] of (read.call.across ?? []).entries()) {
    // one mistake is said once: another source stands there in the place of the right one
    if (isNeeded.has(name) || isMissing) continue
    add({
      code: 'SOURCE_NOT_NEEDED', file, path: ['call', 'across', index],
      message: `The read "${read.id}" names "${name}" in "across", and no leading part of its things lies there. Nobody would ever ask it, and the agent would need the right to it.`,
      fix: `Take "${name}" out ${HERE}.`,
    })
  }
}

/** Whether the map has something in each source that a question over several of them may ask, and something that puts them together. */
function checkSources(known: Known, { id, call, connection }: Read, sources: readonly string[], add: Add): void {
  if (!('question' in call)) return
  const { pkg } = known
  const file = filePath('reads', id)
  const own = <T>(all: Readonly<Record<string, T>>, name: string): T[] => (Object.hasOwn(all, name) ? [all[name]!] : [])
  // what is not there, or cannot be read, is said elsewhere
  if (call.question.some((object) => known.is('objects', object) !== 'there') || call.things?.some((thing) => known.is('things', thing) !== 'there')) return
  /** What of the map lies in each source. Sources with the same number can be put together. */
  const has = new Map(sources.map((name, at) => [name, { things: 0, group: at }]))
  const together = (names: readonly string[]): void => {
    const [first, ...others] = names.flatMap((name) => has.get(name) ?? [])
    for (const other of others) for (const one of [...has.values()].filter(({ group }) => group === other.group)) one.group = first!.group
  }
  const sourceOf = (object: string): string[] => own(pkg.objects, object).flatMap(({ questions }) => questions?.connection ?? [])
  for (const source of call.question.flatMap(sourceOf)) { const one = has.get(source); if (one) one.things++ }
  const named = (call.things ?? []).flatMap((thing) => own(pkg.things, thing))
  /** The sources of this read in which a thing lies. */
  const lies = new Map(named.map((thing) => [thing.id, Object.entries(thing.in).map(([part, one]) => sourceOfPart(part, one)).filter((source) => has.has(source))]))
  for (const [index, thing] of named.entries()) {
    const leading = leadingPart(thing)
    const source = Object.hasOwn(thing.in, leading) ? sourceOfPart(leading, thing.in[leading]!) : null
    if (source !== null && !has.has(source)) {
      add({
        code: 'LEADING_PART_NOT_ASKED', file, path: ['call', 'things', index],
        message: `Questions of the read "${id}" can be about "${thing.id}", and its leading part lies in "${source}", which this read does not ask.`,
        fix: `Add "${source}" to "across" ${HERE}, or take "${thing.id}" out.`,
      })
    }
    for (const one of lies.get(thing.id)!) has.get(one)!.things++
    together(lies.get(thing.id)!)
    for (const [part, one] of Object.entries(thing.in)) {
      if (!has.has(sourceOfPart(part, one)) || known.is('objects', one.object) !== 'there' || pkg.objects[one.object]!.questions !== undefined) continue
      add({
        code: 'TABLE_NOT_ASKED', file, path: ['call', 'things', index],
        message: `Questions of the read "${id}" can be about "${thing.id}", and agents are not asked about "${one.object}", which is its part in "${sourceOfPart(part, one)}".`,
        fix: `Add "questions" to ${filePath('objects', one.object)}: the connection in which its table lies, and which rows each role sees. Or take "${thing.id}" out ${HERE}.`,
      })
    }
  }
  const objects = new Set([...call.question, ...named.flatMap((thing) => Object.values(thing.in).map(({ object }) => object))])
  for (const link of Object.values(pkg.links)) {
    const ends = [link.from, link.to].map(({ object, thing }) => (thing !== undefined ? lies.get(thing) ?? [] : objects.has(object!) ? sourceOf(object!) : []))
    if (ends.every((end) => end.length > 0)) together(ends.flat())
  }
  const first = has.get(connection)!
  for (const [at, name] of sources.entries()) {
    const path = at === 0 ? ['connection'] : ['call', 'across', at - 1]
    // a name that is not in connections.yaml is said elsewhere
    if (known.connection(name) === undefined) continue
    const { things, group } = has.get(name)!
    if (things === 0) {
      add({
        code: 'SOURCE_NOT_NEEDED', file, path,
        message: `The read "${id}" may ask "${name}", and nothing that its questions can be about lies there.`,
        fix: at === 0 ? `Name another connection ${HERE}, or add an object of "${name}" to "question".` : `Take "${name}" out of "across" ${HERE}, or add an object that lies there to "question".`,
      })
    } else if (first.things > 0 && group !== first.group) {
      add({
        code: 'SOURCE_NOT_LINKED', file, path,
        message: `The read "${id}" may ask "${connection}" and "${name}" in one question, and nothing in the map says how what lies in the one belongs to what lies in the other.`,
        fix: `Add the thing that lies in both to "things" ${HERE}, such as the customer, or a link between them to the map. Or write a read of its own for "${name}".`,
      })
    }
  }
}

/** An example is only used while its query can be asked. Whoever closes a column sees here which ones fall silent with that. */
export function checkExamples({ pkg }: Known, add: Add): void {
  const examples = Object.values(pkg.examples)
  if (examples.length === 0) return
  // the state of an entry is no mistake of the package
  const askable = (ids: readonly string[], across?: { things: readonly string[]; connections: readonly string[] }): Askable => askableOf(pkg, ids, () => true, undefined, across)
  const reads = Object.values(pkg.reads).flatMap((read) => ('question' in read.call ? [askable(read.call.question, overMapOf(read))] : []))
  const maps = reads.length > 0 ? reads : [askable(Object.keys(pkg.objects), { things: Object.keys(pkg.things), connections: [...new Set(Object.values(pkg.objects).flatMap(({ questions }) => (questions ? [questions.connection] : [])))] })]
  const seen = new Map<string, string>()
  for (const { id, question, query } of examples) {
    const file = filePath('examples', id)
    const all = maps.map((askable) => checkQuestion(query, askable, { today: ANY_DAY, limit: 1, overLines: 1 }))
    if (!all.some(({ ok }) => ok)) {
      // the one with the fewest mistakes has the tables that were meant
      const [best] = all.flatMap((one) => (one.ok ? [] : [one.problems])).sort((a, b) => a.length - b.length)
      add({
        code: 'EXAMPLE_NOT_USED', file, path: ['query'],
        message: `The query of the example "${id}" cannot be asked, so no agent is told about it. ${best![0]!.message}`,
        fix: `Write a query ${HERE} that the tables and numbers of the map can answer now, or delete the file when nobody asks this any more.`,
      })
    }
    const same = seen.get(sameWord(question))
    if (same === undefined) seen.set(sameWord(question), id)
    else {
      add({
        code: 'SAME_EXAMPLE', file, path: ['question'],
        message: `The examples "${same}" and "${id}" have the same question. An agent gets both queries and can take the wrong one.`,
        fix: `Keep the one with the right query, and delete the other: ${filePath('examples', same)} or ${file}.`,
      })
    }
  }
}
/** Whether a query can be asked does not hang on the day. */
const ANY_DAY = '2000-01-01'

const said = (thing: string, file: string, title: { word: string; path: ProblemPath }, also: readonly string[] | undefined, at: ProblemPath): Said[] => [
  { thing, file, ...title, isTitle: true },
  ...(also ?? []).map((word, index) => ({ thing, file, word, path: [...at, index], isTitle: false })),
]
const ofNumber = ({ id, title, also }: PackageNumber): Said[] => said(`the number "${id}"`, filePath('numbers', id), { word: title, path: ['title'] }, also, ['also'])
const ofTable = ({ id, title, questions }: BusinessObject): Said[] => said(`the table "${id}"`, filePath('objects', id), { word: title, path: ['title'] }, questions?.also, ['questions', 'also'])
const columnsOf = (file: string, fields: Readonly<Record<string, ObjectField>>): Said[] =>
  Object.entries(fields).flatMap(([name, field]) => (rightsOf(field).length === 0 ? [] : said(`the column "${name}"`, file, { word: field.title ?? name, path: ['fields', name, ...(field.title === undefined ? [] : ['title'])] }, field.also, ['fields', name, 'also'])))

/** Two titles of columns are `SAME_TITLE`, and two numbers are compared among all numbers. */
const isSaidElsewhere = (first: Said, second: Said): boolean => (first.file === second.file ? first.isTitle && second.isTitle : second.file.startsWith(PACKAGE_PARTS.numbers.before))

/** One finding for each word that means two things, at the later one. */
function sameWords(all: readonly Said[], add: Add, isKnown: (first: Said, second: Said) => boolean = () => false): void {
  const seen = new Map<string, Said>()
  for (const one of all) {
    const key = sameWord(one.word)
    const first = seen.get(key)
    if (!first) seen.set(key, one)
    if (!first || first.thing === one.thing || isKnown(first, one)) continue
    const word = startOf(one.word, 80)
    add({
      code: 'SAME_WORD', file: one.file, path: one.path,
      message: `"${word}" means ${first.thing} and ${one.thing}. Whoever asks for "${word}" can get the wrong one.`,
      fix: `Take "${word}" away from one of the two, or write a longer word: ${HERE}${first.file === one.file ? '' : `, or in ${first.file}`}.`,
    })
  }
}
