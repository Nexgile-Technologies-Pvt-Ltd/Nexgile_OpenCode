/**
 * The tables that a program of Java, Kotlin or Groovy reads and writes with jOOQ, or with the `SimpleJdbcInsert` of
 * Spring. Their queries are calls, not SQL: `jooq.insertInto(table("orders"))`. The engine knows the calls and not what
 * they do, so nothing seemed to use the tables of such a system.
 *
 * `linkQueryBuilders` reads those calls at the end of each build and writes the links into the graph, from the routine that
 * holds the call. A table is said there
 * - by its name, `table("orders")` or `table(name("shop", "orders"))`, also through a constant of the same file;
 * - by a value that holds one, `val orders = table("orders")`: of the same file, or one that a Kotlin file has outside of
 *   its classes, in the same folder or imported from there;
 * - by the class that jOOQ makes of the database, `Tables.ORDERS`, or `ORDERS` where the file imports it from there.
 * Code that names a table and does nothing with it itself (a property that gives the table of a type) names it in another
 * way. A table whose name is put together when the program runs is left out.
 *
 * The links have `provenance` `query-builder`, and the open references column -2, so all of them are made anew each time.
 */
'use strict'

const { MAX_FILES, readFile, tableFinder } = require('./mappers.cjs')
const { constantsOf, holderFinder, OPEN_COLUMNS, stringsOf } = require('./sql-strings.cjs')

const PROVENANCE = 'query-builder'
const MAX_BYTES = 1024 * 1024

const WRITES = ['insertInto', 'mergeInto', 'update', 'delete', 'deleteFrom', 'truncate', 'truncateTable', 'createTable', 'createTableIfNotExists', 'alterTable', 'alterTableIfExists', 'dropTable', 'dropTableIfExists']
const READS = ['from', 'selectFrom', 'using', 'join', 'innerJoin', 'crossJoin', 'naturalJoin', 'straightJoin', 'leftJoin', 'leftOuterJoin', 'rightJoin', 'rightOuterJoin', 'fullJoin', 'fullOuterJoin', 'leftSemiJoin', 'leftAntiJoin', 'fetch', 'fetchCount', 'fetchExists', 'fetchOne', 'fetchAny', 'fetchSingle', 'fetchOptional', 'fetchStream']
/** Those that take several tables: `from(orders, customers)`. */
const SEVERAL = new Set(['from', 'using', 'truncate'])
const CALL = new RegExp(`(?<![\\w$])(${[...WRITES, ...READS].join('|')})\\s*\\(`, 'g')

const VALUE = String.raw`"([\w.$-]+)"|([\p{L}_$][\p{L}\d_$]*)`
/** `table("orders")`, `DSL.table(DSL.name("shop", "orders"))` */
const NAMED = new RegExp(String.raw`(?:DSL\s*\.\s*)?table\s*\(\s*(?:(?:DSL\s*\.\s*)?name\s*\(\s*(?:${VALUE})\s*(?:,\s*(?:${VALUE})\s*)?\)|(?:${VALUE}))\s*\)`, 'uy')
const WORD = /(?:this\s*\.\s*)?(?:([A-Z][\w$]*)\s*\.\s*)?([\p{L}_$][\p{L}\d_$]*)(?![\p{L}\d_$]|\s*\()/uy
/** What may follow a table in its place: another name for it, a hint for the database. */
const AFTER = /\s*\.\s*(?:`as`|as|forceIndex|useIndex|ignoreIndex|with|withNoCheck)\s*\(\s*(?:"[^"\n]*"\s*,?\s*)*\)/y

/** `text` with its comments blank and its strings as they are. */
function withoutComments(text, language) {
  let plain = ''
  let end = 0
  for (const one of stringsOf(text, language)) {
    if (!one.isComment) continue
    plain += text.slice(end, one.from) + text.slice(one.from, one.to).replace(/[^\n]/g, ' ')
    end = one.to
  }
  return plain + text.slice(end)
}

/**
 * The tables a file reads, writes and names: `{ kind, name, line }`, each once for its line. `known` are the values of
 * other files that hold a table; `shared` those that this file has for others.
 */
function tablesInCalls(source, language, known = new Map()) {
  const text = withoutComments(source, language)
  const constants = constantsOf(text, stringsOf(text, language))
  /** The names a file has from the class of all tables that jOOQ makes, and whether it has them all. */
  const generated = new Set([...text.matchAll(/^\s*import\s+(?:static\s+)?[\w.]+\.Tables\.([A-Z][A-Z\d_]*)\s*;?\s*$/gm)].map(found => found[1]))
  const hasAll = /^\s*import\s+(?:static\s+)?[\w.]+\.Tables\.\*\s*;?\s*$/m.test(text)
  const values = new Map(known)

  const at = (pattern, index) => {
    pattern.lastIndex = index
    return pattern.exec(text)
  }
  /** The table that stands at `index`, with where it ends; null for something else, `name` null for one nobody knows. */
  const tableAt = index => {
    const start = index + /^\s*/.exec(text.slice(index, index + 500))[0].length
    const named = at(NAMED, start)
    if (named) {
      const [, first, firstName, second, secondName, only, onlyName] = named
      const said = (text, constant) => text ?? (constant === undefined ? undefined : constants.get(constant) ?? null)
      const parts = [said(first, firstName), said(second, secondName), said(only, onlyName)].filter(part => part !== undefined)
      const isKnown = parts.every(part => part !== null && /^[\w.$-]+$/.test(part))
      return { name: isKnown ? parts.join('.') : null, start, end: named.index + named[0].length }
    }
    const word = at(WORD, start)
    if (!word) return null
    const [whole, holder, name] = word
    const end = word.index + whole.length
    if (!holder && values.has(name)) return { name: values.get(name), start, end }
    if (holder ? holder === 'Tables' && /^[A-Z]/.test(name) : generated.has(name) || (hasAll && /^[A-Z][A-Z\d_]*$/.test(name))) return { name: name.toLowerCase(), start, end }
    return null
  }

  const found = []
  const starts = [0]
  for (let next = text.indexOf('\n'); next >= 0; next = text.indexOf('\n', next + 1)) starts.push(next + 1)
  const add = (kind, { name, start }) => {
    if (name === null) return
    let [low, high] = [0, starts.length]
    while (low + 1 < high) {
      const middle = (low + high) >> 1
      if (starts[middle] <= start) low = middle
      else high = middle
    }
    if (!found.some(one => one.kind === kind && one.name === name && one.line === low + 1)) found.push({ kind, name, line: low + 1 })
  }

  // `val orders = table("orders")`, `Orders o = ORDERS.as("o")`. A name that two routines give to two tables stands for neither
  const held = new Set()
  const own = new Set()
  const shared = new Map()
  const given = [...text.matchAll(/([\p{L}_$][\p{L}\d_$]*)\s*(?::\s*[\w.<>?*, ]+?)?\s*=(?!=)/gu)]
  for (const one of given) {
    const table = tableAt(one.index + one[0].length)
    if (!table) continue
    held.add(table.start)
    values.set(one[1], own.has(one[1]) && values.get(one[1]) !== table.name ? null : table.name)
    own.add(one[1])
    if (language === 'kotlin' && /(?:^|\n)(?:(?:internal|public)\s+)?val\s+$/.test(text.slice(Math.max(0, one.index - 40), one.index)) && table.name) shared.set(one[1], table.name)
  }
  const used = new Set()
  for (const call of text.matchAll(CALL)) {
    let table = tableAt(call.index + call[0].length)
    while (table) {
      used.add(table.start)
      if (table.name !== null) used.add(table.name)
      add(WRITES.includes(call[1]) ? 'writes' : 'reads', table)
      if (!SEVERAL.has(call[1])) break
      let end = table.end
      for (let after = at(AFTER, end); after; after = at(AFTER, end)) end = after.index + after[0].length
      const comma = /^\s*,/.exec(text.slice(end, end + 200))
      table = comma ? tableAt(end + comma[0].length) : null
    }
  }
  for (const insert of text.matchAll(/\bwithTableName\s*\(\s*(?:"([\w.$-]+)"|([\p{L}_$][\p{L}\d_$]*))\s*\)/gu)) {
    const name = insert[1] ?? constants.get(insert[2])
    if (name && /^[\w.$-]+$/.test(name)) add('writes', { name, start: insert.index })
  }
  // Named, and nothing done with it on the spot: a value counts where it is used, unless nothing of the file uses it
  for (const named of text.matchAll(/(?<![\w$])(?<!\.\s{0,40})(?:DSL\s*\.\s*)?table\s*\(/g)) {
    const table = tableAt(named.index)
    if (table?.name && !used.has(table.start) && !(held.has(table.start) && used.has(table.name))) add('references', table)
  }
  return { tables: found, shared }
}

const folderOf = file => file.slice(0, file.lastIndexOf('/') + 1)

/** Writes the links of the tables in such calls into `db`, the graph of the project at `root`. */
function linkQueryBuilders(db, root) {
  const files = db.prepare("SELECT DISTINCT file_path AS file, language FROM nodes WHERE kind = 'file' AND language IN ('java', 'kotlin', 'groovy') ORDER BY file_path LIMIT ?").all(MAX_FILES)
  const holderOf = holderFinder(db)
  const tableOf = tableFinder(db)
  const isLinked = db.prepare('SELECT 1 FROM edges WHERE source = ? AND target = ? AND kind = ? AND provenance IS NOT ? LIMIT 1')
  const link = db.prepare(`INSERT OR IGNORE INTO edges (source, target, kind, line, col, provenance) VALUES (?, ?, ?, ?, 0, '${PROVENANCE}')`)
  const leaveOpen = db.prepare(`INSERT INTO unresolved_refs (from_node_id, reference_name, reference_kind, line, col, file_path, language, status, name_tail) VALUES (?, ?, ?, ?, ${OPEN_COLUMNS.queryBuilder}, ?, ?, 'failed', ?)`)
  db.exec('BEGIN')
  try {
    db.exec(`DELETE FROM edges WHERE provenance = '${PROVENANCE}'`)
    db.exec(`DELETE FROM unresolved_refs WHERE col = ${OPEN_COLUMNS.queryBuilder}`)
    // Which files have such calls, and the values that some of them have for the others
    const reading = []
    const values = new Map()
    for (const one of files) {
      const text = readFile(root, one.file, MAX_BYTES)
      if (text === null || !/\borg\.jooq\b|\bSimpleJdbcInsert\b/.test(text)) continue
      reading.push(one)
      if (one.language !== 'kotlin') continue
      for (const [name, table] of tablesInCalls(text, one.language).shared) values.set(name, [...(values.get(name) ?? []), { folder: folderOf(one.file), table }])
    }
    for (const { file, language } of reading) {
      const text = readFile(root, file, MAX_BYTES) ?? ''
      const known = new Map([...values].flatMap(([name, all]) => {
        const near = all.filter(one => one.folder === folderOf(file))
        const imported = near.length === 0 && new RegExp(`^\\s*import\\s+[\\w.]+\\.${name}\\s*$`, 'm').test(text) ? all : near
        return new Set(imported.map(one => one.table)).size === 1 ? [[name, imported[0].table]] : []
      }))
      const said = new Set()
      for (const { kind, name, line } of tablesInCalls(text, language, known).tables) {
        const source = holderOf(file, line)
        const once = `${source}\0${kind}\0${name.toLowerCase()}`
        if (!source || said.has(once)) continue
        said.add(once)
        const table = tableOf(name, file)
        if (!table) leaveOpen.run(source, name, kind, line, file, language, name.split('.').at(-1))
        else if (!isLinked.get(source, table.id, kind, PROVENANCE)) link.run(source, table.id, kind, line)
      }
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

module.exports = { linkQueryBuilders, tablesInCalls }
