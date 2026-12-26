/**
 * The tables that Liquibase makes. Many Java systems have no script that creates their tables: what stands in the
 * repository is a changelog in YAML or XML (`createTable`), and the engine reads neither. So no table of such a system was
 * known, and SQL that names one led nowhere.
 *
 * `declareTables` reads the changelogs at the end of each build and writes each table with its columns into the graph, as
 * the engine writes those of a `CREATE TABLE`: from then on everything that knows a table of a script knows these too. A
 * column that a later change adds (`addColumn`) is one of its table. A view (`createView`, `renameView`, and `CREATE VIEW` in
 * the SQL of a change) is written as a view: code reads it, and nobody writes it. The nodes keep their ids from build to
 * build, and those whose change is gone are taken out.
 *
 * Left out: a name that a property of the changelog holds (`${prefix}orders`), changelogs in JSON, which tables a view reads,
 * and that a table or a column was renamed or dropped by a later change: a script that drops one says as little in the graph.
 */
'use strict'

const { createHash } = require('node:crypto')
const { MAX_FILES, readFile } = require('./mappers.cjs')

const ID = 'liquibase:'
const PROVENANCE = 'liquibase'
const MAX_BYTES = 4 * 1024 * 1024
const NAME = String.raw`[\p{L}_][\p{L}\d_$#-]*`

/** By which name a change says what the view that it makes is called. */
const NAMED_BY = { createView: 'viewName', renameView: 'newViewName' }
/** `CREATE OR REPLACE ALGORITHM = MERGE VIEW "shop"."open_order"`. */
const VIEW = new RegExp('\\bcreate\\s+(?:or\\s+(?:replace|alter)\\s+)?(?:[^\\s;(]+\\s+){0,6}?view\\s+(?:if\\s+not\\s+exists\\s+)?(["`[]?' + NAME + '["`\\]]?(?:\\.["`[]?' + NAME + ')?)', 'giu')

/** The views that SQL within a changelog makes, as the changes are; a line that is a comment makes none. */
function viewsInSql(text) {
  if (!/\bview\b/i.test(text)) return []
  const code = text.split('\n').map(line => (/^\s*(?:#|--)/.test(line) ? '' : line)).join('\n')
  return [...code.matchAll(VIEW)].map(found => {
    const [table, schema = null] = found[1].replace(/["`[\]]/g, '').split('.').reverse()
    const line = code.slice(0, found.index).split('\n').length
    return { makes: true, view: true, table, schema, line, end: line, columns: [] }
  })
}

const indentOf = line => line.search(/\S/)
/** `key: value` of YAML, also as the first of a list's entry and in quotes; null for another key or a value of its own lines. */
const valueOf = (line, key) => new RegExp(`^\\s*(?:-\\s+)*${key}\\s*:\\s*(["']?)([^"'#{}\\[\\],]+?)\\1\\s*(?:#.*)?$`).exec(line)?.[2] ?? null

/** The changes of a changelog in YAML: `{ makes, view, table, schema, line, end, columns }`, the lines counted from 1. */
function changesInYaml(text) {
  const lines = text.split('\n').map(line => line.replace(/\r$/, ''))
  if (!lines.some(line => /^\s*databaseChangeLog\s*:/.test(line))) return []
  const changes = []
  lines.forEach((line, start) => {
    const change = /^(\s*(?:-\s+)*)(createTable|addColumn|createView|renameView)\s*:\s*(?:#.*)?$/.exec(line)
    if (!change) return
    let end = start + 1
    // What is deeper than the change's own name is in it. A comment may stand anywhere
    while (end < lines.length && (/^\s*(?:#.*)?$/.test(lines[end]) || indentOf(lines[end]) > change[1].length)) end++
    while (/^\s*(?:#.*)?$/.test(lines[end - 1])) end--
    const own = Math.min(...lines.slice(start + 1, end).filter(one => !/^\s*(?:#.*)?$/.test(one)).map(indentOf))
    const said = key => lines.slice(start + 1, end).filter(one => indentOf(one) === own).map(one => valueOf(one, key)).find(Boolean) ?? null
    const columns = []
    for (let at = start + 1; at < end; at++) {
      const column = /^(\s*(?:-\s+)*)column\s*:\s*(?:\{(.*)\}\s*)?(?:#.*)?$/.exec(lines[at])
      if (!column) continue
      if (column[2] !== undefined) {
        const inline = key => new RegExp(`(?:^|,)\\s*${key}\\s*:\\s*(["']?)([^"',]+(?:\\([^)]*\\))?)\\1`).exec(column[2])?.[2].trim() ?? null
        columns.push({ name: inline('name'), type: inline('type'), line: at + 1 })
        continue
      }
      let last = at + 1
      while (last < end && (/^\s*(?:#.*)?$/.test(lines[last]) || indentOf(lines[last]) > column[1].length)) last++
      const first = lines.slice(at + 1, last).find(one => !/^\s*(?:#.*)?$/.test(one))
      const parts = lines.slice(at + 1, last).map((one, index) => ({ one, line: at + 2 + index })).filter(({ one }) => first && indentOf(one) === indentOf(first))
      const part = key => parts.map(({ one, line }) => ({ value: valueOf(one, key), line })).find(({ value }) => value !== null)
      columns.push({ name: part('name')?.value ?? null, type: part('type')?.value ?? null, line: part('name')?.line ?? at + 1 })
    }
    const view = NAMED_BY[change[2]]
    changes.push({ makes: change[2] !== 'addColumn', ...(view && { view: true }), table: said(view ?? 'tableName'), schema: said('schemaName'), line: start + 1, end, columns: view ? [] : columns })
  })
  return [...changes, ...viewsInSql(text)]
}

/** The same of a changelog in XML, without its comments. */
function changesInXml(text) {
  if (!/<(?:\w+:)?databaseChangeLog\b/.test(text)) return []
  const tag = String.raw`((?:"[^"]*"|'[^']*'|[^"'>])*)`
  const said = (attributes, name) => new RegExp(String.raw`(?:^|\s)${name}\s*=\s*(?:"([^"]*)"|'([^']*)')`).exec(attributes)?.slice(1).find(Boolean) ?? null
  const starts = [0]
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) starts.push(at + 1)
  const lineOf = index => {
    let [low, high] = [0, starts.length]
    while (low + 1 < high) {
      const middle = (low + high) >> 1
      if (starts[middle] <= index) low = middle
      else high = middle
    }
    return low + 1
  }
  // `<renameView …/>` holds nothing, and so ends in itself
  const views = [...text.matchAll(new RegExp(String.raw`<(?:\w+:)?(createView|renameView)\b${tag}>`, 'g'))].map(change => ({
    makes: true,
    view: true,
    table: said(change[2], NAMED_BY[change[1]]),
    schema: said(change[2], 'schemaName'),
    line: lineOf(change.index),
    end: lineOf(change.index + change[0].length),
    columns: [],
  }))
  const tables = [...text.matchAll(new RegExp(String.raw`<(?:\w+:)?(createTable|addColumn)\b${tag}>([\s\S]*?)</(?:\w+:)?\1\s*>`, 'g'))].map(change => {
    const body = change.index + change[0].indexOf('>', 0)
    const inside = text.slice(body, change.index + change[0].length)
    return {
      makes: change[1] === 'createTable',
      table: said(change[2], 'tableName'),
      schema: said(change[2], 'schemaName'),
      line: lineOf(change.index),
      end: lineOf(change.index + change[0].length),
      columns: [...inside.matchAll(new RegExp(String.raw`<(?:\w+:)?column\b${tag}>`, 'g'))].map(column => ({ name: said(column[1], 'name'), type: said(column[1], 'type'), line: lineOf(body + column.index) })),
    }
  })
  return [...tables, ...views, ...viewsInSql(text)]
}

/** Writes the tables of the changelogs into `db`, the graph of the project at `root`; `engine` is `linkMappers`'. */
function declareTables(db, root, engine) {
  const files = db.prepare("SELECT path FROM files WHERE language IN ('yaml', 'xml') ORDER BY path LIMIT ?").all(MAX_FILES).map(row => row.path)
  const isName = new RegExp(`^${NAME}$`, 'u')
  const tables = new Map()
  const added = []
  for (const file of files) {
    const text = readFile(root, file, MAX_BYTES)
    if (text === null || !text.includes('databaseChangeLog')) continue
    for (const change of /\.xml$/i.test(file) ? changesInXml(engine.stripXmlComments(text)) : changesInYaml(text)) {
      if (!change.table || !isName.test(change.table)) continue
      const schema = change.schema && isName.test(change.schema) ? change.schema : null
      const name = schema ? `${schema}.${change.table}` : change.table
      const columns = change.columns.filter(column => column.name && isName.test(column.name))
      if (!change.makes) added.push({ file, name, columns })
      // The same table for another database, by a change of the same file, is that table again
      else if (!tables.has(`${file}\0${name.toLowerCase()}`)) tables.set(`${file}\0${name.toLowerCase()}`, { ...change, file, name, columns: columns.map(column => ({ ...column, file })) })
    }
  }
  // A column that was added later belongs to the table of the changelogs beside it
  for (const { file, name, columns } of added) {
    const folder = file.slice(0, file.lastIndexOf('/') + 1)
    const table = [...tables.values()].find(one => one.name.toLowerCase() === name.toLowerCase() && (one.file === file || one.file.startsWith(folder) || file.startsWith(one.file.slice(0, one.file.lastIndexOf('/') + 1))))
    for (const column of table ? columns : []) if (!table.columns.some(one => one.name.toLowerCase() === column.name.toLowerCase())) table.columns.push({ ...column, file })
  }

  const idOf = (...parts) => `${ID}${createHash('sha256').update(parts.join('\0')).digest('hex').slice(0, 32)}`
  const kept = new Set()
  const put = db.prepare(`INSERT INTO nodes (id, kind, name, qualified_name, file_path, language, start_line, end_line, start_column, end_column, signature, updated_at) VALUES (?, ?, ?, ?, ?, 'sql', ?, ?, 0, 0, ?, ?)
    ON CONFLICT (id) DO UPDATE SET start_line = excluded.start_line, end_line = excluded.end_line, signature = excluded.signature`)
  const hold = db.prepare(`INSERT OR IGNORE INTO edges (source, target, kind, provenance) VALUES (?, ?, 'contains', '${PROVENANCE}')`)
  db.exec('BEGIN')
  try {
    db.exec(`DELETE FROM edges WHERE provenance = '${PROVENANCE}'`)
    const now = Date.now()
    for (const table of tables.values()) {
      const id = idOf(table.file, table.name.toLowerCase())
      kept.add(id)
      put.run(id, 'struct', table.name.split('.').at(-1), table.name, table.file, table.line, table.end, `CREATE ${table.view ? 'VIEW' : 'TABLE'} ${table.name}`, now)
      const seen = new Set()
      for (const column of table.columns) {
        const field = idOf(table.file, table.name.toLowerCase(), column.name.toLowerCase())
        if (seen.has(field)) continue
        seen.add(field)
        kept.add(field)
        put.run(field, 'field', column.name, `${table.name}::${column.name}`, column.file, column.line, column.line, [column.name, column.type].filter(Boolean).join(' ').slice(0, 200), now)
        hold.run(id, field)
      }
    }
    const forget = db.prepare('DELETE FROM nodes WHERE id = ?')
    for (const { id } of db.prepare(`SELECT id FROM nodes WHERE id >= '${ID}' AND id < '${ID.slice(0, -1)};'`).all()) if (!kept.has(id)) forget.run(id)
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

module.exports = { changesInXml, changesInYaml, declareTables }
