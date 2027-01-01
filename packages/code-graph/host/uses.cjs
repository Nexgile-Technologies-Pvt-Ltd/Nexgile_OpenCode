/**
 * What uses a piece of code or data, as data for a page that people read (DBR-4). The engine's own tools answer the agent
 * in Markdown and are not touched by this: `host.cjs serve` answers its tool `uses` from here, from the same graph.
 *
 * One answer is about one thing. A name that several things have is answered with those (`matches`), and the asker sends
 * one's `match` back. What a database holds once and files write several times (a package's specification and its body, a
 * table that two scripts create) is one thing. A name nothing has is answered with names like it (`similar`).
 *
 * A row is one piece of code and how it uses the thing. `steps` is 1 for code that names the thing itself, 2 for what uses
 * that code, and so on; `through` is what it uses on the way. Code runs with the program it is a part of: what runs or
 * calls a program uses what the program's paragraphs read, so a table is answered with the job steps too.
 *
 * A data file is one thing however many jobs and programs name it, since that is what it is there for. The programs of a
 * job know it by the name of a DD card, which finds it too, and what they do with it they say themselves (`data-files.cjs`).
 *
 * The engine knows a table's columns but not who uses one. For a column the answer is the table's, narrowed to the code
 * whose own lines hold the column's name (`column`, with `without` for how many hold it not): found by name, not by link.
 *
 * A class that stands for a table (`[Table("orders")]`, `@Table(name = "orders")`, `@TableName("orders")`,
 * `@Entity('orders')`, `__tablename__ = "orders"`) uses it, and what uses the class does through it. The engine keeps
 * that a class has such a mark and on which line, not what it says: the line is read. The classes of Entity Framework seldom
 * have one: `entity-framework.cjs` says which table is whose, and who reads and changes it.
 *
 * A topic or a queue that messages go through is a thing too. It is in no file, so it is answered without one.
 *
 * What a Protobuf file declares is used through the code that is made of it, in each language another (`messages.cjs`).
 *
 * A call on something whose type the code does not say (`self.store.load()`) has no link, so it is no row: those that may be
 * of the thing are apart (`maybe`, `open-calls.cjs`).
 *
 * Names, files and lines only, never source or a signature. `hidden` are positions in the graph's list of files (the
 * answer to `files`): what is in them is neither answered nor followed.
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { SYSTEM_CARD, dataFiles } = require('./data-files.cjs')
const { tableNameOf } = require('./entities.cjs')
const { entityFramework } = require('./entity-framework.cjs')
const { messages } = require('./messages.cjs')
const { openCalls } = require('./open-calls.cjs')
const { OPEN_COLUMNS } = require('./sql-strings.cjs')

/** How a use is said. Any other link is `uses`: it names the thing, extends it, returns it, imports it. */
const HOW = { writes: 'writes', publishes_to: 'writes', reads: 'reads', consumes_from: 'reads', calls: 'calls', instantiates: 'calls', executes: 'runs' }
const NOT_A_USE = new Set(['contains', 'depends_on', 'exports'])
/** Links whose owner uses the thing, but whose own users do not use it by that: a type's name, an import. */
const ENDS_HERE = new Set(['imports', 'type_of', 'returns', 'decorates', 'extends'])
/** A proxy's route for everything below an address (`/api/v1/**`, or `/api/v1/users**`): who calls it may want any of what is behind it. */
const isProxyRoute = node => node.kind === 'route' && node.name.endsWith('*')
/** The links of code that names something this repository does not have. */
const UNDECLARED = ['reads', 'writes', 'executes', 'calls', 'instantiates']
const NOT_A_THING = new Set(['import', 'export', 'parameter', 'section', 'package'])

const SQL = new Set(['sql', 'plsql', 'tsql'])
/** What has a constructor of its own name. */
const MADE_BY_NAME = new Set(['class', 'struct', 'enum'])
/** Languages in which NAME and name are one name. */
const CASELESS = new Set([...SQL, 'cobol', 'jcl', 'rpg', 'cl', 'pascal', 'vbnet', 'abap'])

const MAX_ROWS = 5_000
const MAX_STEPS = 5
/** Things of one name that are listed, and names like a name nothing has. */
const MAX_MATCHES = 50
const MAX_SIMILAR = 10
/** Names that are looked at for them. */
const MAX_LIKE = 60
/** How many places of one name are looked at. */
const MAX_PLACES = 2_000
/** Parts of a program, package or class that are looked through, and those looked for by their written names. */
const MAX_PARTS = 5_000
const MAX_WRITTEN = 300
const MAX_NAME = 300
/** Reading files for a column's name. */
const MAX_READ_FILES = 2_000
const MAX_READ_BYTES = 4 * 1024 * 1024
const MAX_READ_MS = 2_000
/** Marks and names that say which table a class stands for, and how many of them are read. */
const TABLE_MARKS = ['TableAttribute', 'Table', 'TableName', 'Entity']
const TABLE_LIBRARIES = ['django', 'sqlalchemy', 'sqlmodel', 'flask_sqlalchemy']
const MAX_MARKS = 5_000
/** How many lines a mark may go over. */
const MARK_LINES = 8

const TEST_FOLDER = /(?:^|\/)(?:(?:tests?|__tests__|e2e|testing|testdata|cypress|__mocks__|mocks?|fakes?)|[^/]*[._-]tests?|[^/]*[a-z.](?:Unit|Integration)?Tests)\//
const TEST_FILE = /(?:^|\/)(?:test[_.][^/]*|TEST_[^/]*|[^/]*(?:[._-](?:tests?|unittest)|[._]specs?|\.(?:e2e|integration|stories)|[a-z0-9](?:Tests?|TestCase|Spec)))\.[A-Za-z0-9]+$|(?:^|\/)(?:Test[A-Z][^/]*|[^/]*[a-z0-9]IT)\.(?:java|kt|groovy|scala)$|(?:^|\/)ut_[^/]*\.(?:sql|pks|pkb|pkg)$/

/** Whether a file holds tests, by its name and folders. */
const isTest = file => TEST_FILE.test(file) || TEST_FOLDER.test(file)

const lower = text => text.toLowerCase()
/** `PAYROLL::READ-EMP` and `hr/pay.employees` as one way of writing it. */
const plain = name => lower(name).replaceAll('::', '.')
/** Where a value of an enumeration goes by what the enumeration is in: `Subscription.ACTIVE` of `Subscription.State.ACTIVE`. */
const VALUES_BESIDE = new Set(['protobuf', 'c', 'cpp', 'objc'])
const besideItsEnum = name => name.replace(/[^.]+\.([^.]+)$/, '$1')
const short = text => (text.length > MAX_NAME ? `${text.slice(0, MAX_NAME - 1)}…` : text)
/** The engine writes a routine's number of arguments behind its name. */
const withoutCount = name => name.replace(/\/\d+$/, '')
/** And that a job's step names a procedure and not a program. */
const withoutKind = name => name.replace(/^proc:/, '')

/** A topic or a queue: the engine gives it an address (`kafka://orders`) where others have their file. */
const isTopic = node => node.kind === 'destination'

/** What a symbol is, in words the page has names for. */
function what(node) {
  const { kind, language } = node
  if (isTopic(node)) return 'topic'
  if (SQL.has(language)) {
    const made = /^\s*(?:create\b.*?\s)?(table|materialized\s+view|view|trigger|procedure|proc|function|package|type|sequence|synonym)\b/i.exec(node.signature ?? '')?.[1]
    if (made) return { materialized: 'view', proc: 'procedure' }[lower(made).split(/\s/)[0]] ?? lower(made)
    if (kind === 'field') return 'column'
    if (kind === 'struct') return 'table'
    if (kind === 'interface' || kind === 'class') return 'package'
    if (kind === 'method' || kind === 'function') return 'routine'
  }
  if (language === 'cobol') return { module: 'program', function: 'paragraph', variable: 'field', struct: 'record', dataset: 'data_set' }[kind] ?? kind
  if (language === 'jcl') return { module: 'job', function: 'step', dataset: 'data_set' }[kind] ?? kind
  return { dataset: 'data_set', struct: 'type', union: 'type', type_alias: 'type', trait: 'interface', protocol: 'interface' }[kind] ?? kind
}

/** The arguments of a mark up to its closing bracket. In Java without what stands in brackets among them: an index has a name of its own. */
function ownArguments(text, isJava) {
  let own = ''
  let depth = 0
  for (const [part] of text.matchAll(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|\/\/[^\n]*|[^]/g)) {
    if (/^[)\]}]$/.test(part) && --depth < 0) return own
    if ((depth === 0 || !isJava) && !part.startsWith('//')) own += part
    if (/^[([{]$/.test(part)) depth++
  }
  return own
}

/** The table and its schema that the mark at the start of `text` names, or null: it may be left to the class's name. */
function tableOfMark(text, language) {
  const quoted = String.raw`["'\u0060]([^"'\u0060\n]{1,200})["'\u0060]`
  const said = (pattern, from = text) => new RegExp(pattern, 's').exec(from)?.[1] ?? null
  if (language === 'python') return named(said(String.raw`^\s*(?:__tablename__|db_table)\s*(?::[^=\n]*)?=\s*` + quoted))
  const start = /^[\s\[@\w.:]*?\b(?:Table|TableAttribute|TableName|Entity)\s*\(/.exec(text)
  if (!start) return null
  const inside = ownArguments(text.slice(start[0].length), ['java', 'kotlin'].includes(language))
  const name = said(String.raw`^\s*` + quoted, inside) ?? said(String.raw`\b(?:name|value)\s*[:=]\s*` + quoted, inside)
  return named(name, said(String.raw`\b[sS]chema\s*[:=]\s*` + quoted, inside))

  function named(name, schema = null) {
    if (!name) return null
    const parts = name.replace(/[[\]"\u0060]/g, '').split('.')
    return { name: lower(parts.pop()), schema: lower(parts.pop() ?? schema ?? '') || null }
  }
}

/** Whether two names differ by one letter: one more, one less, another, or two next to each other the wrong way round. */
function oneOff(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false
  let start = 0
  while (start < a.length && a[start] === b[start]) start++
  let end = 0
  while (end < Math.min(a.length, b.length) - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  const left = a.slice(start, a.length - end)
  const right = b.slice(start, b.length - end)
  return (left.length <= 1 && right.length <= 1) || (left.length === 2 && right.length === 2 && left[0] === right[1] && left[1] === right[0])
}

/** The engine gives the nodes it has at hand first; here they come as they were asked for, so that a question has one answer. */
function inOrder(graph) {
  const getNodesByIds = ids => {
    const found = graph.getNodesByIds(ids)
    return new Map(ids.flatMap(id => (found.has(id) ? [[id, found.get(id)]] : [])))
  }
  return Object.create(graph, { getNodesByIds: { value: getNodesByIds } })
}

/**
 * What an answer is made of: the things a name names, and what uses them. The files at `hiddenFiles` are not there for it. The project's files
 * are read in `view`, or where they are no files (portable.cjs) with `textOf(path)`, which gives a file's text or null.
 */
function reader({ graph: engine, db, textOf }, view, hiddenFiles) {
  const graph = inOrder(engine)
  const hiddenAt = new Set(Array.isArray(hiddenFiles) ? hiddenFiles : [])
  const hidden = new Set(hiddenAt.size === 0 ? [] : graph.getFiles().filter((_, index) => hiddenAt.has(index)).map(file => file.path))
  const seen = node => node && !hidden.has(node.filePath)
  const nodesOf = ids => [...graph.getNodesByIds([...ids]).values()]
  const files = dataFiles({ graph, db, seen, textOf }, view)
  /** The lines of a file of the project; null for one that is gone, undefined for one that is too large or outside of it. */
  const readLines = file => {
    if (textOf) {
      const text = textOf(file)
      return text === null ? null : Buffer.byteLength(text) > MAX_READ_BYTES ? undefined : text.split('\n')
    }
    try {
      const at = fs.realpathSync(path.join(view, file))
      if (path.relative(fs.realpathSync(view), at).startsWith('..') || fs.statSync(at).size > MAX_READ_BYTES) return undefined
      return fs.readFileSync(at, 'utf8').split('\n')
    } catch {
      return null // gone since: nothing is found in it
    }
  }
  const protobuf = messages({ graph, db, seen }, readLines)

  /** What holds each of `ids`: its program, package or class, and theirs, up to the file. */
  const holders = ids => {
    const over = new Map()
    let level = [...ids].map(id => [id, id])
    for (let depth = 0; level.length > 0 && depth < 8; depth++) {
      const from = new Map()
      for (const [id, at] of level) from.set(at, [...(from.get(at) ?? []), id])
      const next = []
      for (const link of graph.getIncomingEdgesTo([...from.keys()], ['contains'])) {
        for (const id of from.get(link.target) ?? []) {
          over.set(id, [...(over.get(id) ?? []), link.source])
          next.push([id, link.source])
        }
      }
      level = next
    }
    return over
  }

  /** The nodes with everything inside them. */
  const withParts = ids => {
    const all = new Set(ids)
    for (let level = [...all]; level.length > 0 && all.size < MAX_PARTS;) {
      level = graph.getOutgoingEdgesFrom(level, ['contains']).map(link => link.target).filter(id => !all.has(id))
      for (const id of level) all.add(id)
    }
    return all
  }

  const refsNamed = tail => db.prepare(`SELECT from_node_id AS source, reference_kind AS kind, reference_name AS name, line, language FROM unresolved_refs
    WHERE status = 'failed' AND name_tail IN (?, ?, ?) AND (reference_kind IN (${UNDECLARED.map(() => '?').join(',')}) OR (reference_kind = 'references' AND col = ${OPEN_COLUMNS.queryBuilder})) ORDER BY file_path, line LIMIT 20000`)
    .all(tail, lower(tail), tail.toUpperCase(), ...UNDECLARED).map(ref => ({ ...ref, name: withoutKind(withoutCount(ref.name)) }))

  // -------------------------------------------------------------------------------------------------------------
  // The things of a name

  /** Those that `text` names: by the whole name, by the end of a longer one (`hr.employees`), or by a file's path. */
  const named = text => {
    const wanted = plain(text)
    const tail = wanted.split('.').pop()
    const byName = name => db.prepare('SELECT id FROM nodes WHERE lower(name) = lower(?) LIMIT ?').all(name, MAX_PLACES).map(row => row.id)
    // The import of a file goes by the file's path, and is no thing (`#include "shop/order.hpp"`)
    const thingsOf = ids => nodesOf(ids).filter(node => seen(node) && !NOT_A_THING.has(node.kind))
    let found = thingsOf(byName(text))
    if (found.length === 0 && text.includes('/')) found = thingsOf(db.prepare("SELECT id FROM nodes WHERE kind = 'file' AND file_path = ?").all(text).map(row => row.id))
    if (found.length === 0 && tail && tail !== wanted) {
      const isSo = name => name === wanted || name.endsWith(`.${wanted}`)
      found = thingsOf(byName(tail)).filter(node => isSo(plain(node.qualifiedName)) || (VALUES_BESIDE.has(node.language) && node.kind === 'enum_member' && isSo(besideItsEnum(plain(node.qualifiedName)))))
    }
    // A program copies a member by its name (`COPY LGPOLICY`), and the member is the file `lgpolicy.cpy`
    if (found.length === 0 && /^[\w$#@-]+$/.test(text)) {
      const files = db.prepare("SELECT id, name FROM nodes WHERE kind = 'file' AND lower(name) >= ? AND lower(name) < ? LIMIT ?").all(`${wanted}.`, `${wanted}/`, MAX_PLACES)
      return thingsOf(files.filter(row => row.name.indexOf('.') === row.name.lastIndexOf('.')).map(row => row.id))
    }
    // `user` is not `User`, unless nothing is written like that
    const last = text.split(/::|\./).pop()
    const exact = found.filter(node => CASELESS.has(node.language) || node.name === text || node.name === last)
    return exact.length > 0 ? exact : found
  }

  /** The data files that jobs give to their programs by the card `text`. */
  const onCard = text => (/^[A-Z$#@][A-Z\d$#@]{0,7}$/i.test(text) && !SYSTEM_CARD.test(text)
    ? nodesOf(db.prepare("SELECT DISTINCT d.id FROM nodes d JOIN edges e ON e.target = d.id WHERE d.kind = 'dataset' AND d.language = 'jcl' AND lower(json_extract(e.metadata, '$.dd')) = ? LIMIT ?").all(lower(text), MAX_PLACES).map(row => row.id)).filter(seen)
    : [])
  /** A file that only one job has (`&&WORK`), or whose name is known only when the job runs (`&HLQ..PAY`), is that job's alone. */
  const isShared = node => node.kind === 'dataset' && !node.name.includes('&')
  /** One node for each place that names it, and no other place declares it. */
  const everyPlace = nodes => {
    const names = [...new Set(nodes.filter(isShared).map(node => lower(node.name)))]
    const known = new Set(nodes.map(node => node.id))
    const more = names.flatMap(name => db.prepare("SELECT id FROM nodes WHERE kind = 'dataset' AND lower(name) = ? LIMIT ?").all(name, MAX_PLACES).map(row => row.id))
    return [...nodes, ...nodesOf(more.filter(id => !known.has(id))).filter(seen)]
  }

  const thingOf = nodes => {
    // The Protobuf file says more than what is made of it, a body more than its specification, and a file that is no test more than one that is
    const first = [...nodes].sort((a, b) => Number(protobuf.isOne(b)) - Number(protobuf.isOne(a)) || Number(isTest(a.filePath)) - Number(isTest(b.filePath)) || Number(a.kind === 'interface') - Number(b.kind === 'interface') || a.filePath.localeCompare(b.filePath) || a.startLine - b.startLine)[0]
    return { name: first.name, first, nodes, refs: [] }
  }

  const things = text => {
    const groups = new Map()
    const found = named(text)
    const held = new Set(found.map(node => node.id))
    for (const node of [...found, ...everyPlace(onCard(text).filter(node => !held.has(node.id)))]) {
      const key = isShared(node) ? `file\0${lower(node.name)}` : SQL.has(node.language) && node.kind !== 'file'
        ? `${node.kind === 'struct' ? 'data' : node.kind === 'field' ? 'column' : 'code'}\0${plain(node.qualifiedName)}`
        : `${node.filePath}\0${node.qualifiedName}\0${node.kind}`
      groups.set(key, [...(groups.get(key) ?? []), node])
    }
    // What was made of a Protobuf file declares nothing of its own
    for (const [key, nodes] of [...groups]) {
      const made = nodes.flatMap(node => (protobuf.isOne(node) ? protobuf.madeOf(node) : []))
      if (made.length === 0) continue
      const ids = new Set(made.map(node => node.id))
      for (const [other, held] of [...groups]) if (other !== key && held.every(node => ids.has(node.id))) groups.delete(other)
      groups.set(key, [...nodes, ...made])
    }
    // The constructor of a class has its name too, and is a part of it: nobody has to say which of the two is meant, and
    // who makes one by it uses the class
    for (const [key, nodes] of [...groups]) {
      const { kind, name, qualifiedName, filePath } = nodes[0]
      const owner = kind === 'method' || kind === 'function' ? /^(.*?([^:.]+))(?:::|\.)([^:.]+)$/.exec(qualifiedName) : null
      if (owner?.[2] !== name || owner[3] !== name) continue
      const of = [...groups].find(([, held]) => held[0] !== nodes[0] && held[0].filePath === filePath && held[0].qualifiedName === owner[1] && MADE_BY_NAME.has(held[0].kind))
      if (!of) continue
      groups.set(of[0], [...of[1], ...nodes])
      groups.delete(key)
    }
    // A field or a client in it is the same again under another name (`Order.Customer`)
    if (found.some(node => node.language === 'protobuf')) {
      for (const [key, nodes] of [...groups]) if (nodes.every(node => node.language === 'go' && protobuf.isMadeOfAny(node.filePath))) groups.delete(key)
    }
    const declared = [...groups.values()].map(thingOf)
    // What the code names and no file here declares: a table of the database, a program of another repository
    const refs = new Map()
    const wanted = plain(text)
    const tail = text.split(/::|\./).pop()
    const open = tail ? refsNamed(tail) : []
    const sources = graph.getNodesByIds([...new Set(open.map(ref => ref.source))])
    for (const ref of open) {
      const name = plain(ref.name)
      if (name !== wanted && !(wanted === lower(tail) && name.endsWith(`.${wanted}`)) || !seen(sources.get(ref.source))) continue
      // Beside something declared, only another schema's table: a call the engine could not place may well be that thing's
      if (declared.length > 0 && !(name.includes('.') && name !== wanted && !['calls', 'instantiates'].includes(ref.kind) && !declared.some(thing => plain(thing.first.qualifiedName).endsWith(name)))) continue
      refs.set(name, [...(refs.get(name) ?? []), ref])
    }
    // A table that only the classes name which stand for it: Hibernate or Entity Framework makes it when the program starts
    for (const mapped of mappedClasses()) {
      const name = mapped.schema ? `${mapped.schema}.${mapped.name}` : mapped.name
      if (![mapped.name, name].includes(wanted) || !seen(graph.getNode(mapped.source))) continue
      // Who asks for the class `Limit` does not mean the table `limit`
      if (mapped.byName && text !== lower(text)) continue
      // `Orders` of a context is its table already
      if (mapped.byName && declared.some(thing => thing.nodes.some(node => mapped.sets?.includes(node.id)))) continue
      const isIt = other => other === name || other === mapped.name || (!mapped.schema && other.endsWith(`.${mapped.name}`))
      if (declared.some(thing => ['table', 'view'].includes(what(thing.first)) && isIt(plain(thing.first.qualifiedName))) || [...refs.keys()].some(isIt)) continue
      refs.set(name, [{ name: mapped.written ?? name }])
    }
    return [...declared, ...[...refs.values()].map(list => ({ name: list[0].name, first: null, nodes: [], refs: list.filter(ref => ref.source) }))]
  }

  let classesRead = null
  let framework = null
  /** The classes that stand for a table, each with the table it names. Read once, within bounds. */
  const mappedClasses = () => {
    if (classesRead) return classesRead
    const marks = db.prepare(`SELECT from_node_id AS source, line, file_path AS file, name_tail AS mark, language FROM unresolved_refs
      WHERE reference_kind = 'decorates' AND name_tail IN (${TABLE_MARKS.map(() => '?').join(',')}) ORDER BY file_path, line LIMIT ?`).all(...TABLE_MARKS, MAX_MARKS)
    // An entity of Java and Kotlin: `@Entity(name = "…")` names the class for queries, and not its table
    const persisted = new Set(db.prepare("SELECT DISTINCT file_path AS file FROM unresolved_refs WHERE reference_kind = 'imports' AND (reference_name LIKE 'javax.persistence%' OR reference_name LIKE 'jakarta.persistence%')").all().map(row => row.file))
    const ofJava = ref => ref.mark === 'Entity' && ['java', 'kotlin'].includes(ref.language)
    const texts = new Map()
    const until = Date.now() + MAX_READ_MS
    const linesOf = file => {
      if (!texts.has(file)) texts.set(file, hidden.has(file) || texts.size >= MAX_READ_FILES || Date.now() > until ? null : readLines(file))
      return texts.get(file) ?? []
    }
    // Python says it in the class, and the engine keeps no fields of its classes
    const classes = nodesOf(db.prepare(`SELECT id FROM nodes WHERE kind = 'class' AND language = 'python' AND file_path IN (
      SELECT file_path FROM unresolved_refs WHERE reference_kind = 'imports' AND language = 'python' AND (${TABLE_LIBRARIES.map(() => 'reference_name LIKE ?').join(' OR ')})) LIMIT ?`)
      .all(...TABLE_LIBRARIES.map(name => `${name}%`), MAX_MARKS).map(row => row.id))
    for (const node of classes) {
      const own = linesOf(node.filePath).slice(node.startLine, node.endLine)
      // Its own lines, and those of the class `Meta` in it, but not those of another class in it
      const deep = own.find(line => line.trim() !== '')?.search(/\S/) ?? 0
      let meta = false
      own.forEach((line, at) => {
        const indent = line.search(/\S/)
        if (indent === deep) meta = /^\s*class\s+Meta\b/.test(line)
        if (indent === deep ? /^\s*__tablename__\b/.test(line) : meta && /^\s*db_table\b/.test(line)) marks.push({ source: node.id, line: node.startLine + at + 1, file: node.filePath, language: 'python' })
      })
    }
    classesRead = []
    for (const mark of marks) {
      if (ofJava(mark)) continue
      const table = tableOfMark(linesOf(mark.file).slice(mark.line - 1, mark.line - 1 + MARK_LINES).join('\n'), mark.language)
      if (table) classesRead.push({ source: mark.source, line: mark.line, ...table })
    }
    // One whose mark names no table has the name that Hibernate makes of the class's: `PriceConfig` is `price_config`
    const named = new Set(classesRead.map(mapped => mapped.source))
    const left = new Map(marks.filter(mark => ofJava(mark) && persisted.has(mark.file) && !named.has(mark.source)).map(mark => [mark.source, mark.line]))
    for (const node of nodesOf(left.keys())) {
      if (node.kind === 'class') classesRead.push({ source: node.id, line: left.get(node.id), name: tableNameOf(node.name), schema: null, byName: true })
    }
    framework = entityFramework({ graph, db, seen, linesOf })
    classesRead.push(...framework.mappedClasses(named))
    return classesRead
  }
  /** What Entity Framework keeps, for the columns of a table and who changes it. */
  const ofFramework = () => (mappedClasses(), framework)
  /** `DbSet<Order> Orders` */
  const isSet = node => node.language === 'csharp' && /\bI?DbSet</.test(node.signature ?? '')
  /** What names `thing`, a table or a view, by a class that stands for it; and what reads and changes the table of a set (`DbSet<Order> Orders`). */
  const standFor = thing => {
    if (thing.first && isSet(thing.first)) return ofFramework().linksToSet(thing.first)
    if (thing.first && !['table', 'view'].includes(what(thing.first))) return []
    const [name, schema] = plain(thing.first?.qualifiedName ?? thing.name).split('.').reverse()
    return mappedClasses().filter(mapped => mapped.name === name && (!mapped.schema || !schema || mapped.schema === schema))
      .flatMap(mapped => [{ source: mapped.source, kind: 'stands_for', line: mapped.line }, ...(mapped.links?.() ?? [])])
  }

  /** The same for who asks by a name: links to the table that a class of the code stands for, or to that of the sets among `nodes`. */
  const tableLinks = (text, nodes) => {
    const wanted = plain(text)
    const tables = mappedClasses().filter(({ name, schema, byName }) => [name, `${schema}.${name}`].includes(wanted) && !(byName && text !== lower(text)))
    return [...tables.flatMap(({ name, schema }) => standFor({ name: schema ? `${schema}.${name}` : name, first: null })), ...nodes.filter(isSet).flatMap(node => ofFramework().linksToSet(node))]
  }

  /** Who sends to a topic and who receives from it: the engine leaves these links out of those it gives of code. */
  const messagesOf = thing => (thing.first && isTopic(thing.first)
    ? db.prepare("SELECT source, target, kind, line FROM edges WHERE target = ? AND kind IN ('publishes_to', 'consumes_from') ORDER BY kind, rowid").all(thing.first.id)
    : [])

  const matchOf = thing => (thing.first ? `${thing.first.filePath}:${thing.first.startLine}` : `=${thing.name}`)
  const holderNames = things => {
    // A data file is no part of the job or program that happens to name it first
    const ids = things.flatMap(thing => (thing.first && !isShared(thing.first) ? [thing.first.id] : []))
    const over = holders(ids)
    const nodes = graph.getNodesByIds([...new Set([...over.values()].map(list => list[0]))])
    return new Map(ids.map(id => [id, nodes.get(over.get(id)?.[0])]).filter(([, node]) => node && node.kind !== 'file').map(([id, node]) => [id, node.name]))
  }
  const listed = (things, count) => {
    const inside = holderNames(things)
    return things.map(thing => ({
      match: matchOf(thing),
      name: short(thing.name),
      what: thing.first ? what(thing.first) : 'undeclared',
      file: thing.first && !isTopic(thing.first) ? thing.first.filePath : null,
      line: thing.first && !isTopic(thing.first) ? thing.first.startLine : null,
      in: thing.first && inside.has(thing.first.id) ? short(inside.get(thing.first.id)) : null,
      places: Math.max(1, thing.nodes.length),
      ...(count ? { uses: count(thing) } : {}),
    }))
  }

  // -------------------------------------------------------------------------------------------------------------
  // Its uses

  /** Everything that uses `thing`, nearest first. `keep` narrows what names it directly. */
  const walk = (thing, depth, keep = () => true) => {
    const own = withParts(thing.nodes.map(node => node.id))
    const known = new Set(own)
    const rows = []
    let more = false
    /** What the next level may be linked to → what the row says it goes through. */
    let targets = new Map([...own].map(id => [id, null]))
    const written = thing.nodes.some(node => CASELESS.has(node.language)) ? writtenOut(own) : []
    for (let step = 1; step <= depth && (targets.size > 0 || step === 1); step++) {
      let links = graph.getIncomingEdgesTo([...targets.keys()]).filter(link => !NOT_A_USE.has(link.kind))
      // Behind the interface that led here are other classes too: neither they nor who asks for them use this one
      if (step > 1) links = links.filter(link => link.kind !== 'overrides')
      if (step === 1 && thing.first?.kind === 'dataset') links = opened(links)
      if (step === 1) links = links.filter(link => !protobuf.isAlike(link, thing.nodes))
      if (step === 1) links.push(...thing.refs, ...written, ...standFor(thing), ...messagesOf(thing), ...protobuf.linksTo(thing.nodes))
      // The program that a paragraph is in is what others call and run
      const parts = step === 1 ? [] : step === 2 ? [...own, ...targets.keys()] : [...targets.keys()]
      const over = holders(parts)
      const whole = new Map()
      for (const id of parts) for (const holder of over.get(id) ?? []) if (!targets.has(holder) && !own.has(holder)) whole.set(holder, id)
      for (const link of graph.getIncomingEdgesTo([...whole.keys()], ['executes', 'calls'])) links.push({ ...link, whole: true })
      const sources = graph.getNodesByIds([...new Set([...links.map(link => link.source), ...whole.keys(), ...targets.keys()])])
      const found = new Map()
      for (const link of links) {
        const node = sources.get(link.source)
        if (known.has(link.source) || !seen(node) || NOT_A_THING.has(node.kind)) continue
        const target = sources.get(link.target)
        // A class is not called by a call to one of its methods' names: only a program is, and only it is run as a whole
        if (link.whole && link.kind === 'calls' && target?.kind !== 'module') continue
        const how = HOW[link.kind] ?? 'uses'
        const key = `${link.source}\0${how}`
        const held = found.get(key)
        const line = link.line || node.startLine
        const through = step === 1 ? null : target?.name ?? null
        if (held) {
          // The first line of several, and one name whatever order the graph has them in
          if (line < held.line || (line === held.line && through !== null && through < held.through)) Object.assign(held, { line, through })
          held.ends = held.ends && (ENDS_HERE.has(link.kind) || isProxyRoute(node))
          held.imported = held.imported && link.kind === 'imports'
        } else if (step > 1 || keep(node)) {
          found.set(key, { node, how, line, step, through, ends: ENDS_HERE.has(link.kind) || isProxyRoute(node), imported: link.kind === 'imports' })
        }
      }
      // The same line said twice says it once, in the words that tell more
      const lines = new Set([...found.values()].filter(row => row.how !== 'uses').map(row => `${row.node.id}\0${row.line}`))
      const next = new Map()
      for (const row of found.values()) {
        if (row.how === 'uses' && lines.has(`${row.node.id}\0${row.line}`)) continue
        if (rows.length >= MAX_ROWS) { more = true; break }
        // The Go that was made of a Protobuf file is followed, and is nobody's use
        if (!protobuf.isMade(row.node.filePath, thing.nodes)) rows.push(row)
        known.add(row.node.id)
        if (!row.ends) next.set(row.node.id, row.node.name)
      }
      if (more) break
      targets = next
    }
    // A file that imports the thing and uses it further down says it once
    const nearest = new Map()
    for (const row of rows) if (!row.imported) nearest.set(row.node.filePath, Math.min(row.step, nearest.get(row.node.filePath) ?? Infinity))
    if (protobuf.cut) more = true
    return { rows: rows.filter(row => !row.imported || (nearest.get(row.node.filePath) ?? Infinity) > row.step), more }
  }

  /** `links` to a data file as the programs of the job steps open it, and those programs. */
  const opened = links => {
    const cards = links.filter(link => (link.kind === 'reads' || link.kind === 'writes') && link.metadata?.dd)
    if (cards.length === 0) return links
    const steps = graph.getNodesByIds([...new Set(cards.map(link => link.source))])
    const answer = links.filter(link => !cards.includes(link))
    for (const link of cards) {
      const { programs, how } = files.inStep(steps.get(link.source), link.metadata)
      const known = how(link.metadata.dd)
      answer.push(known ? { ...link, kind: known.writes ? 'writes' : 'reads' } : link)
      for (const one of programs) if (one.card === lower(link.metadata.dd)) answer.push({ source: one.node.id, target: link.target, kind: one.how.writes ? 'writes' : 'reads', line: one.line })
    }
    return answer
  }

  /** Uses the engine left open though they write the thing's whole name, as `exec payroll_api.yearly` in a script. */
  const writtenOut = own => {
    const full = new Set(nodesOf([...own].slice(0, MAX_WRITTEN)).filter(node => node.kind !== 'field' && node.kind !== 'variable').map(node => plain(node.qualifiedName)).filter(name => name.includes('.')))
    return [...full].flatMap(name => refsNamed(name.split('.').pop()).filter(ref => CASELESS.has(ref.language) && plain(ref.name) === name))
  }

  /** A test on a piece of code: whether its own lines hold `column` as a word. Files are read once, within bounds. */
  const naming = column => {
    const texts = new Map()
    const until = Date.now() + MAX_READ_MS
    let cut = false
    const linesOf = file => {
      if (!texts.has(file)) {
        let text = null
        if (texts.size >= MAX_READ_FILES || Date.now() > until) cut = true
        else {
          const read = readLines(file)
          if (read === undefined) cut = true
          else text = read
        }
        texts.set(file, text)
      }
      return texts.get(file)
    }
    const escaped = column.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const word = new RegExp(`(?<![\\w$#@])${escaped}(?![\\w$#@])`, 'i')
    // In COBOL a hyphen is a letter: WS-SALARY is not SALARY
    const cobolWord = new RegExp(`(?<![\\w$#@-])${escaped}(?![\\w$#@-])`, 'i')
    /** The fragments of SQL that a statement of MyBatis includes, over all steps: its text is theirs too. */
    const included = node => {
      const all = new Set()
      for (let level = [node.id]; level.length > 0 && all.size < MAX_WRITTEN;) {
        level = graph.getOutgoingEdgesFrom(level, ['references']).map(link => link.target).filter(id => !all.has(id))
        for (const id of level) all.add(id)
      }
      return nodesOf(all).filter(one => seen(one) && one.language === 'xml' && one.signature === '<sql>')
    }
    const ownLine = (node, near) => {
      const lines = linesOf(node.filePath)
      if (!lines) return null
      const from = node.kind === 'file' ? 0 : node.startLine - 1
      const to = Math.min(lines.length, node.kind === 'file' ? lines.length : Math.max(node.endLine, node.startLine))
      const test = node.language === 'cobol' ? cobolWord : word
      const first = (start, end) => { for (let at = start; at < end; at++) if (test.test(lines[at])) return at + 1; return null }
      return first(Math.max(from, near - 1), to) ?? first(from, Math.min(near - 1, to))
    }
    return {
      /** The line of `node` that names it: the first at or after `near`, else the first of all, else one it includes; null for none. */
      line(node, near) {
        const own = ownLine(node, near)
        if (own !== null || node.language !== 'xml' || node.kind !== 'method') return own
        for (const fragment of included(node)) {
          const line = ownLine(fragment, fragment.startLine)
          // The line of another file would be read as one of this file
          if (line !== null) return fragment.filePath === node.filePath ? line : node.startLine
        }
        return null
      },
      get cut() { return cut },
    }
  }

  // -------------------------------------------------------------------------------------------------------------
  // What a question is about

  const isColumn = thing => thing.first && thing.first.kind === 'field' && SQL.has(thing.first.language)
  /** The table that a column's thing is in. */
  const tableOf = thing => {
    const over = holders([thing.first.id]).get(thing.first.id)?.[0]
    const table = over ? graph.getNode(over) : null
    if (!table || table.kind === 'file') return null
    // Every script that creates it
    return things(plain(table.qualifiedName)).find(other => other.nodes.some(node => node.id === table.id)) ?? thingOf([table])
  }
  const usesNow = thing => new Set(walk(isColumn(thing) ? tableOf(thing) ?? thing : thing, 1).rows.map(row => row.node.id)).size

  /** The things that `symbol` names (`all`), and the one that is meant: the only one, or the one `match` says. */
  const pick = (symbol, column, match) => {
    let all = things(symbol)
    const dot = symbol.lastIndexOf('.')
    if (all.length === 0 && !column && dot > 0) {
      // `employees.salary`, of a table whose columns no file here declares
      const tables = things(symbol.slice(0, dot)).filter(thing => !thing.first || ['table', 'view', 'data_set'].includes(what(thing.first)))
      if (tables.length > 0) {
        all = tables
        column = symbol.slice(dot + 1)
      }
    }
    const chosen = all.length === 1 ? all[0]
      : match ? all.find(thing => matchOf(thing) === match) ?? all.find(thing => thing.nodes.some(node => `${node.filePath}:${node.startLine}` === match))
        // The file alone, or a line that moved since: enough where only one thing of it has the name
        ?? (found => (found.length === 1 ? found[0] : undefined))(all.filter(thing => thing.nodes.some(node => node.filePath === match.replace(/:\d+$/, ''))))
        : undefined
    if (!chosen || !isColumn(chosen)) return { all, thing: chosen, column }
    const table = tableOf(chosen)
    return table ? { all, thing: table, column: chosen.name } : { all, thing: chosen, column }
  }

  /** What uses `thing`, or its `column`: then only code whose own lines hold the column's name, with how many hold it not. */
  const usersOf = (thing, column, steps) => {
    if (!column) return { ...walk(thing, steps), column: null }
    const names = naming(column)
    const lines = new Map()
    let without = 0
    const found = walk(thing, steps, node => {
      if (!lines.has(node.id)) lines.set(node.id, names.line(node, node.startLine))
      return lines.get(node.id) !== null
    })
    for (const line of lines.values()) if (line === null) without++
    // The line that names the column, which is what the reader looks for
    for (const row of found.rows) if (row.step === 1) row.line = names.line(row.node, row.line) ?? row.line
    return { ...found, column: { name: short(column), without, cut: names.cut } }
  }

  /** Rows as an answer has them. */
  const said = rows => {
    const inside = holderNames(rows.map(row => ({ first: row.node })))
    return rows.map(({ node, how, line, step, through }) => ({
      name: short(node.kind === 'file' ? path.posix.basename(node.filePath) : node.name),
      what: what(node),
      file: node.filePath,
      line,
      how,
      steps: step,
      through: through === null ? null : short(through),
      in: inside.has(node.id) ? short(inside.get(node.id)) : null,
      test: isTest(node.filePath),
    }))
  }

  return { graph, db, hiddenFiles: hidden, files, seen, readLines, mappedClasses, ofFramework, tableLinks, things, thingOf, holders, withParts, matchOf, listed, usesNow, pick, usersOf, naming, said }
}

/** What has a name like `last` (in small letters): with it inside, more than half of it, or one letter off. The nearest in length come first. */
function nodesLike({ graph, db }, last) {
  if (last.length < 2) return []
  const alike = name => name.includes(last) || (name.length > 3 && name.length * 2 > last.length && last.includes(name)) || (last.length > 3 && oneOff(name, last))
  const all = db.prepare('SELECT DISTINCT lower(name) AS name FROM nodes').all().map(row => row.name).filter(alike)
  const far = name => Math.abs(name.length - last.length)
  const nearest = all.sort((a, b) => far(a) - far(b) || (a < b ? -1 : 1)).slice(0, MAX_LIKE)
  const named = db.prepare('SELECT id FROM nodes WHERE lower(name) = ? LIMIT 20')
  const ids = nearest.flatMap(name => named.all(name).map(row => row.id))
  const nodes = graph.getNodesByIds(ids)
  return ids.map(id => nodes.get(id)).filter(Boolean)
}

/** Code that calls something of the thing's name without a link, as rows: each once, and none that is a use already. */
function mayUse({ graph, db }, seen, thing, rows) {
  const known = new Set(rows.filter(row => row.step === 1).map(row => row.node.id))
  const calls = openCalls(db, isTest).to(thing.nodes).filter(ref => !known.has(ref.source) && known.add(ref.source))
  const sources = graph.getNodesByIds(calls.map(ref => ref.source))
  return calls.flatMap(ref => (seen(sources.get(ref.source)) ? [{ node: sources.get(ref.source), how: 'calls', line: ref.line, step: 1, through: null }] : []))
}

function usesOf(entry, view, args) {
  const { graph, seen, thingOf, matchOf, listed, usesNow, pick, usersOf, said } = reader(entry, view, args.hidden)
  const symbol = typeof args.symbol === 'string' ? args.symbol.trim().slice(0, 500) : ''
  const steps = Math.min(MAX_STEPS, Math.max(1, Math.round(Number(args.steps)) || 3))
  const answer = { name: short(symbol), target: null, column: null, matches: [], matchesTotal: 0, similar: [], rows: [], maybe: [], more: false }
  if (!symbol) return answer

  const wanted = typeof args.column === 'string' && args.column.trim() ? args.column.trim().slice(0, 200) : null
  const { all, thing, column } = pick(symbol, wanted, typeof args.match === 'string' ? args.match : null)
  answer.matchesTotal = all.length

  if (!thing) {
    const order = all.map(thing => ({ thing, test: thing.first ? isTest(thing.first.filePath) : false, uses: all.length <= MAX_MATCHES ? usesNow(thing) : 0 }))
      .sort((a, b) => Number(a.test) - Number(b.test) || b.uses - a.uses || matchOf(a.thing).localeCompare(matchOf(b.thing)))
    const counted = new Map(order.map(({ thing, uses }) => [thing, uses]))
    answer.matches = listed(order.slice(0, MAX_MATCHES).map(({ thing }) => thing), all.length <= MAX_MATCHES ? thing => counted.get(thing) : null)
    if (all.length === 0) {
      const names = new Set()
      const close = nodesLike(entry, plain(symbol).split('.').pop())
        .filter(node => seen(node) && !NOT_A_THING.has(node.kind) && node.kind !== 'file' && !names.has(plain(node.qualifiedName)) && names.add(plain(node.qualifiedName)))
      answer.similar = listed(close.slice(0, MAX_SIMILAR).map(node => thingOf([node])))
    }
    return answer
  }

  answer.target = listed([thing])[0]
  // As the code writes it, unless others go by the name that was typed and by no other: a DD card's
  if (all.every(other => lower(other.name) === lower(thing.name))) answer.name = answer.target.name
  // One of several: the page offers the choice again
  if (all.length > 1) answer.matches = listed(all.slice(0, MAX_MATCHES))

  const found = usersOf(thing, column, steps)
  answer.column = found.column
  answer.more = found.more
  answer.rows = said(found.rows)
  if (!column) answer.maybe = said(mayUse(entry, seen, thing, found.rows))
  return answer
}

module.exports = { usesOf, reader, isTest, what, plain, short, MAX_STEPS, MAX_ROWS, CASELESS }
