/**
 * The tables that the SQL of MyBatis reads and writes (#1117). A Java system that uses it keeps its SQL in XML files, one
 * `<select>` or `<insert>` for each method of a Java interface, or in annotations at those methods (`@Select("select …")`).
 * The engine has the statements and knows which Java method runs which, but looks into none of them: nothing seemed to use
 * the tables of such a system.
 *
 * `linkMappers` reads that SQL at the end of each build, with the engine's own scanner of SQL, and writes into the graph
 * what the engine writes for other SQL: a link `reads` or `writes` from the statement to the table, or an open reference
 * where no file here declares the table. So everything that asks the graph has them. All of them are made anew each time,
 * because a changed script or fragment changes what the statements of other files are linked to.
 *
 * A statement is put together as MyBatis does it: fragments where they are included, `where` and `set` for the elements of
 * that name, the brackets of `<trim>` and `<foreach>`. Every branch of an `<if>` counts. A name that is only known when the
 * program runs (`oms_order_${year}`) is left out.
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')

const MAX_FILES = 20_000
const MAX_BYTES = 4 * 1024 * 1024
/** How deep fragments may include others, and how long a statement may get by it. */
const MAX_INCLUDES = 8
const MAX_SQL = 1024 * 1024
/** How many lines an annotation may go over. */
const ANNOTATION_LINES = 200

const ANNOTATIONS = ['Select', 'Insert', 'Update', 'Delete']
const ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }

const attribute = (tag, name) => {
  const found = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag)
  return found ? found[1] ?? found[2] : ''
}

/** The SQL of an element's `body`, which starts on `line`, as pieces of text with the line each starts on. */
function sqlOf(body, line, fragment, depth = 0) {
  const pieces = []
  const ends = []
  let size = 0
  const add = (text, at) => {
    if (size > MAX_SQL) return
    pieces.push({ text, line: at })
    size += text.length
  }
  // A CDATA section, a comment, a tag (whose attributes may hold a `>`), or text
  const parts = /<!\[CDATA\[([\s\S]*?)(?:\]\]>|$)|<!--[\s\S]*?(?:-->|$)|<\/?[A-Za-z](?:"[^"]*"|'[^']*'|[^"'>])*>|[^<]+|</g
  let at = line
  for (const found of body.matchAll(parts)) {
    const [part, section] = found
    if (section !== undefined) add(section, at)
    else if (!/^<[/!A-Za-z]/.test(part)) add(part.replace(/&(lt|gt|amp|quot|apos);/g, (_, name) => ENTITIES[name]), at)
    else {
      const [, close, tag = ''] = /^<(\/?)([A-Za-z]*)/.exec(part)
      if (tag === 'include' && !close) {
        for (const piece of depth < MAX_INCLUDES ? fragment(attribute(part, 'refid'), depth + 1) : []) add(piece.text.replaceAll('\n', ' '), at)
      } else if (tag === 'selectKey') add(' ; ', at)
      else if ((tag === 'where' || tag === 'set') && !close) add(` ${tag} `, at)
      else if (tag === 'trim' || tag === 'foreach') {
        const [start, end] = tag === 'trim' ? ['prefix', 'suffix'] : ['open', 'close']
        if (!close) add(` ${attribute(part, start)} `, at)
        if (!close && !part.endsWith('/>')) ends.push(attribute(part, end))
        else add(` ${close ? ends.pop() ?? '' : attribute(part, end)} `, at)
      } else add(' ', at)
    }
    at += part.split('\n').length - 1
  }
  return pieces
}

/** `sql` with a question mark for what is only known when the program runs; everything else stays in its place. */
function withoutValues(sql, isIbatis) {
  const blank = text => text.replace(/[^\n]/g, ' ')
  const value = text => ` ?${blank(text).slice(2)}`
  const simple = isIbatis ? sql.replace(/#[\w.[\]:]+#|\$[\w.[\]]+\$\.?/g, text => (text.endsWith('.') ? blank(text) : value(text))) : sql
  // The schema of a table may be a setting and the table still known. A part of its name may not
  return simple.replace(/#\{[^}]*\}/g, value).replace(/\$\{[^}]*\}\./g, blank).replace(/[\w$#@.`"]*(?:\$\{[^}]*\}[\w$#@.`"]*)+/g, value)
}

/** What the SQL of `pieces` reads and writes: each table once for each way, with the line it first stands on. */
function tablesOf(pieces, engine, { isIbatis = false, isFragment = false } = {}) {
  let sql = ''
  const starts = []
  for (const { text, line } of pieces) {
    text.split('\n').forEach((part, index) => {
      if (index > 0) sql += '\n'
      starts.push({ from: sql.length, line: line + index })
      sql += part
    })
  }
  const text = engine.maskSql(withoutValues(sql, isIbatis), { backslashEscapes: true })
  const tables = []
  for (const { kind, name, offset } of engine.scanSqlBatchStatement(text, { extended: true, assumeQuery: isFragment })) {
    // The scanner says a name in capitals. As it is written there, unless the scanner found it by an alias
    const written = /^(?:[`"[]?[^\s`"[\](),;.]+[`"\]]?\s*\.\s*)*[`"[]?[^\s`"[\](),;.]+[`"\]]?/.exec(text.slice(offset, offset + 400))?.[0] ?? ''
    if (/^\s*\(/.test(text.slice(offset + written.length)) && kind === 'reads') continue // a function that gives a table
    const plain = written.replace(/[`"[\]\s]/g, '').split('.').slice(-2).join('.')
    const table = plain.toLowerCase() === name.toLowerCase() ? plain : name.toLowerCase()
    if (!/^[\p{L}\p{N}_$#@.-]+$/u.test(table) || /^(?:dual|\d+)$/i.test(table)) continue
    tables.push({ kind, name: table, line: starts.findLast(start => start.from <= offset)?.line ?? pieces[0].line })
  }
  return tables
}

/** The statements and fragments of a mapper file; the engine's own reading of it, but with their bodies. */
function readMapper(text) {
  const root = /<(mapper|sqlMap)\b((?:"[^"]*"|'[^']*'|[^"'>])*)>/.exec(text)
  if (!root) return null
  const isIbatis = root[1] === 'sqlMap'
  const elements = []
  const starts = /<(select|insert|update|delete|sql|statement|procedure)\b((?:"[^"]*"|'[^']*'|[^"'>])*)(?<!\/)>([\s\S]*?)<\/\1\s*>/g
  let line = 1
  let counted = 0
  for (const found of text.matchAll(starts)) {
    const lineTo = to => {
      for (; counted < to; counted++) if (text.charCodeAt(counted) === 10) line++
      return line
    }
    const id = attribute(found[2], 'id')
    if (!id) continue
    const startLine = lineTo(found.index)
    elements.push({ id, isFragment: found[1] === 'sql', startLine, bodyLine: lineTo(found.index + found[1].length + found[2].length + 2), body: found[3] })
  }
  return { namespace: attribute(root[2], 'namespace'), isIbatis, elements }
}

/** The text of the annotation at the start of `text`: what stands between its quotes, one after the other. */
function sqlOfAnnotation(text, line) {
  const start = /^\s*@\s*(?:\w+\s*\.\s*)*(?:Select|Insert|Update|Delete)\s*\(/.exec(text)
  if (!start) return []
  const pieces = []
  const add = (part, from) => pieces.push({ text: part, line: line + text.slice(0, from).split('\n').length - 1 })
  const parts = /"""([\s\S]*?)"""|"((?:\\.|[^"\\\n])*)"|\/\/[^\n]*|\/\*[\s\S]*?\*\/|[()]/g
  parts.lastIndex = start[0].length
  let depth = 1
  for (let found; depth > 0 && (found = parts.exec(text)) !== null;) {
    if (found[0] === '(') depth++
    else if (found[0] === ')') depth--
    else if (found[1] !== undefined) add(found[1], found.index)
    // On one line, whatever line breaks the text has
    else if (found[2] !== undefined) add(`${found[2].replace(/\\[nrt]/g, ' ').replace(/\\(.)/g, '$1')} `, found.index)
  }
  return pieces
}

/** The text of a file of the project at `root`; null for one that is gone or larger than `max`. */
function readFile(root, file, max) {
  try {
    const at = path.join(root, file)
    return fs.statSync(at).size > max ? null : fs.readFileSync(at, 'utf8')
  } catch {
    return null
  }
}

/** How many folders two files have in common: of two scripts that make a table, a module's own is the nearer one. */
function near(a, b) {
  const [one, other] = [a.split('/'), b.split('/')]
  let same = 0
  while (same < one.length - 1 && one[same] === other[same]) same++
  return same
}

/** Finds the table (or view) that SQL in a file names, among those that scripts of the project make. */
function tableFinder(db) {
  const declared = new Map()
  for (const node of db.prepare("SELECT id, name, qualified_name AS qualified, file_path AS file FROM nodes WHERE language IN ('sql', 'plsql', 'tsql') AND kind NOT IN ('file', 'field', 'method', 'function', 'import', 'parameter', 'variable') ORDER BY file_path, start_line").all()) {
    declared.set(node.name.toLowerCase(), [...(declared.get(node.name.toLowerCase()) ?? []), node])
  }
  return (name, file) => {
    const [table, schema] = name.toLowerCase().split('.').reverse()
    const all = declared.get(table) ?? []
    const inSchema = schema ? all.filter(node => node.qualified.toLowerCase().replaceAll('::', '.').endsWith(`${schema}.${table}`)) : []
    return (inSchema.length > 0 ? inSchema : all).toSorted((a, b) => near(b.file, file) - near(a.file, file))[0]
  }
}

/**
 * Writes the links of the SQL of MyBatis into `db`, the graph of the project at `root`. `engine` has the engine's
 * `maskSql`, `scanSqlBatchStatement` and `stripXmlComments`.
 */
function linkMappers(db, root, engine) {
  const read = file => readFile(root, file, MAX_BYTES)

  const statements = db.prepare("SELECT id, qualified_name AS name, file_path AS file, start_line AS line FROM nodes WHERE kind = 'method' AND language = 'xml' ORDER BY file_path, start_line").all()
  const annotated = db.prepare(`SELECT r.from_node_id AS id, r.line, r.file_path AS file FROM unresolved_refs r JOIN nodes n ON n.id = r.from_node_id
    WHERE r.reference_kind = 'decorates' AND r.language IN ('java', 'kotlin') AND n.kind IN ('method', 'function') AND r.name_tail IN (${ANNOTATIONS.map(() => '?').join(',')}) ORDER BY r.file_path, r.line`).all(...ANNOTATIONS)
  if (statements.length === 0 && annotated.length === 0) return

  const mappers = new Map()
  const fragments = new Map()
  for (const file of [...new Set(statements.map(row => row.file))].slice(0, MAX_FILES)) {
    const text = read(file)
    const mapper = text === null ? null : readMapper(engine.stripXmlComments(text))
    if (!mapper) continue
    mappers.set(file, mapper)
    for (const element of mapper.elements) if (element.isFragment) fragments.set(mapper.namespace ? `${mapper.namespace}.${element.id}` : element.id, { element, mapper })
  }
  /** The SQL of the fragment that an element of `mapper` calls `id`: one of its own, or `namespace.id` of another file. */
  const included = mapper => (id, depth) => {
    const found = fragments.get(`${mapper.namespace}.${id}`) ?? fragments.get(id)
    return found ? sqlOf(found.element.body, found.element.bodyLine, included(found.mapper), depth) : []
  }

  /** `{ source, file, language, tables }` of each statement whose SQL names a table. */
  const found = []
  const places = new Map(statements.map(row => [`${row.file}\0${row.name.split('::').at(-1)}\0${row.line}`, row.id]))
  for (const [file, mapper] of mappers) {
    for (const element of mapper.elements) {
      const source = places.get(`${file}\0${element.id.split('.').at(-1)}\0${element.startLine}`) ?? places.get(`${file}\0${element.id}\0${element.startLine}`)
      if (source) found.push({ source, file, language: 'xml', tables: tablesOf(sqlOf(element.body, element.bodyLine, included(mapper)), engine, { isIbatis: mapper.isIbatis, isFragment: element.isFragment }) })
    }
  }
  const sources = new Map()
  for (const { id, line, file } of annotated) {
    if (!sources.has(file)) {
      const text = sources.size < MAX_FILES ? read(file) : null
      sources.set(file, text?.includes('org.apache.ibatis.annotations') ? text.split('\n') : null)
    }
    const pieces = sqlOfAnnotation(sources.get(file)?.slice(line - 1, line - 1 + ANNOTATION_LINES).join('\n') ?? '', line)
    // With <script> around it, an annotation may have the elements of the XML too
    const isScript = /^\s*<script\b/.test(pieces[0]?.text ?? '')
    if (pieces.length > 0) found.push({ source: id, file, language: 'java', tables: tablesOf(isScript ? pieces.flatMap(piece => sqlOf(piece.text, piece.line, () => [])) : pieces, engine) })
  }

  const tableOf = tableFinder(db)

  // No link of this kind is anybody else's: a statement in XML and a method of an interface have no other SQL
  const ofKind = "IN ('reads', 'writes')"
  const forget = [db.prepare(`DELETE FROM edges WHERE source = ? AND kind ${ofKind}`), db.prepare(`DELETE FROM unresolved_refs WHERE from_node_id = ? AND reference_kind ${ofKind}`)]
  const link = db.prepare('INSERT OR IGNORE INTO edges (source, target, kind, line, col) VALUES (?, ?, ?, ?, 0)')
  const leaveOpen = db.prepare("INSERT INTO unresolved_refs (from_node_id, reference_name, reference_kind, line, col, file_path, language, status, name_tail) VALUES (?, ?, ?, ?, 0, ?, ?, 'failed', ?)")
  db.exec('BEGIN')
  try {
    for (const id of new Set([...statements.map(row => row.id), ...found.map(one => one.source)])) for (const old of forget) old.run(id)
    for (const { source, file, language, tables } of found) {
      for (const { kind, name, line } of tables) {
        const table = tableOf(name, file)
        if (table) link.run(source, table.id, kind, line)
        else leaveOpen.run(source, name, kind, line, file, language, name.split('.').at(-1))
      }
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

module.exports = { MAX_FILES, linkMappers, near, readFile, tableFinder, tablesOf }
