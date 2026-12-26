/**
 * Tables that look like settings (DBR-2), as data: the limits and rates that the code reads and that somebody keeps in
 * the database. `host.cjs serve` answers its tool `settings` from here, from the same graph as `uses.cjs`.
 *
 * A table is one when code reads it and none writes it, or when its name (`T_LIMITS`, `tax_rates`) or its columns (a key
 * and a value; a limit or a rate with the day from which it holds) say so. What a script of the database writes outside of
 * any routine is what the table was filled with, not code that writes it. A class of Java that Hibernate keeps a table for
 * is read with its repositories (`entities.cjs`), one of C# with the sets of Entity Framework (`entity-framework.cjs`). Tables of what the business does are left out:
 * those with a column for whose they are (`customer_id`), and logs, archives and the like. A view is no table: nobody ever
 * writes it, and that says nothing. What belongs to the database itself, such as Db2's `SYSIBM.SYSDUMMY1` and its
 * catalogue, is nobody's table.
 *
 * Names, files and lines only, never source. `hidden` are positions in the graph's list of files, as in `uses.cjs`.
 */
'use strict'

const { entities } = require('./entities.cjs')
const { OPEN_COLUMNS } = require('./sql-strings.cjs')
const { isTest, plain, reader, short, what } = require('./uses.cjs')

const SQL = new Set(['sql', 'plsql', 'tsql'])
/** Tables that are looked at, and candidates that are answered. */
const MAX_TABLES = 5_000
const MAX_COLUMNS = 200
const MAX_CANDIDATES = 50
const MAX_READERS = 3

/** `customerLimits` and `T-CUSTOMER-LIMITS` as `customer_limits` between underscores. */
const words = name => `_${name.split(/::|\./).pop().replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '_')}_`
const has = list => new RegExp(`_(?:${list})_`, 'u')

const SETTING_NAME = has('configs?|configurations?|cfg|conf|settings?|preferences|params?|parameters?|limits?|rates?|thresholds?|tariffs?|fees?|surcharges?|discounts?|quotas?|options?|rules?|flags?|toggles?|features?|constants?|properties|policies|policy|switches|control|customizing|einstellung(?:en)?|konfig(?:uration)?|parameter|grenz(?:en|werte?)|limite|s(?:ae|ä)tze|steuers(?:ae|ä)tze|tarife?|geb(?:ue|ü)hr(?:en)?|zuschl(?:ae|ä)ge|rabatte|regeln?|schalter')
const VALUE = has('value|val|wert|setting|config_value|param_value')
const KEY = has('key|name|code|param|parameter|setting|property|option|schluessel|schlüssel')
const AMOUNT = has('max|min|maximum|minimum|limit|threshold|rate|percent|pct|percentage|factor|fee|quota|satz|prozent|faktor|grenze|hoechst|höchst|mindest')
const FROM = has('valid_from|valid_to|valid_until|effective_from|effective_date|effective_to|start_date|end_date|gueltig_ab|gueltig_bis|gültig_ab|gültig_bis')
/** Whose the row is: a table of the business. */
const OWNER = has('(?:customer|client|user|account|employee|order|invoice|member|patient|payment|person|contract|session|kunden?|benutzer|konto|auftrags?|rechnungs?|mitarbeiter|vertrags?)_?(?:id|no|nr|num|number|nummer|key|uuid)')
const NOT_SETTINGS = has('logs?|audit|history|hist|archive[ds]?|archiv|journal|events?|queues?|staging|stg|tmp|temp|backup|bak|import|export|historie|protokoll')
/** The schemas and the views in which a database describes itself, and its table of one row without content (`plain` names). */
const OF_DATABASE = /^(?:sys|sysibm|sysibmadm|syscat|sysstat|sysproc|qsys2?|information_schema|pg_catalog|performance_schema|mysql|dbc|msdb)\./
const DATABASE_TABLE = /^(?:dual|sysdummy[0-9a-z]?|sys(?:objects|columns|indexes|tables|types|users|comments)|g?v_?\$\w+|pg_(?:class|attribute|namespace|type|proc|index|constraint|roles|settings|tables|views|stat\w*)|(?:all|user|dba|cdb)_(?:tables|tab_columns|tab_cols|tab_privs|col_privs|role_privs|sys_privs|tab_comments|col_comments|tab_statistics|tab_col_statistics|tab_modifications|object_tables|nested_tables|external_tables|xml_tables|xml_schemas|lobs|objects|constraints|cons_columns|indexes|ind_columns|ind_expressions|ind_statistics|ind_partitions|sequences|views|mviews|mview_logs|source|errors|triggers|synonyms|db_links|users|procedures|arguments|type_attrs|type_methods|coll_types|segments|extents|free_space|data_files|temp_files|ts_quotas|tablespaces|jobs|scheduler_jobs|dependencies|part_tables|tab_partitions)|(?:all|dba|cdb)_(?:directories|types|registry|registry_banners|registry_sqlpatch)|(?:dba|cdb)_(?:roles|profiles)|session_(?:privs|roles)|nls_(?:session|instance|database)_parameters|product_component_version)$/
const isOfDatabase = name => OF_DATABASE.test(name) || DATABASE_TABLE.test(name.split('.').pop())

function settingsOf(entry, view, args) {
  const { graph, db, seen, said, mappedClasses, ofFramework, readLines } = reader(entry, view, args.hidden)

  // Tables by the end of their name: one script may write `shop.t_limits`, and the code `T_LIMITS`
  const tables = new Map()
  const tableOf = name => {
    const key = plain(name).split('.').pop()
    let table = tables.get(key)
    if (!table && tables.size < MAX_TABLES) tables.set(key, (table = { name, declared: [], links: [], classes: [] }))
    return table
  }
  const declared = [...graph.getNodesByIds(db.prepare("SELECT id FROM nodes WHERE kind = 'struct' AND language IN ('sql', 'plsql', 'tsql') ORDER BY file_path, start_line LIMIT ?").all(MAX_TABLES).map(row => row.id)).values()]
  const byId = new Map()
  const endOf = name => plain(name).split('.').pop()
  const views = new Set(declared.filter(node => seen(node) && what(node) === 'view').map(node => endOf(node.qualifiedName)))
  for (const node of declared) {
    if (!seen(node) || what(node) !== 'table') continue
    const table = tableOf(node.qualifiedName)
    if (!table) continue
    if (table.declared.length === 0) table.name = node.qualifiedName.replaceAll('::', '.')
    table.declared.push(node)
    byId.set(node.id, table)
  }
  for (const link of byId.size > 0 ? graph.getIncomingEdgesTo([...byId.keys()], ['reads', 'writes']) : []) byId.get(link.target).links.push(link)
  // Tables of the database that no file here declares
  for (const ref of db.prepare("SELECT from_node_id AS source, reference_kind AS kind, reference_name AS name, line FROM unresolved_refs WHERE status = 'failed' AND reference_kind IN ('reads', 'writes') ORDER BY file_path, line LIMIT 50000").all()) {
    // one that a script here makes is the company's own, whatever its name is
    if ((isOfDatabase(plain(ref.name)) || views.has(endOf(ref.name))) && !tables.has(endOf(ref.name))) continue
    tableOf(ref.name)?.links.push(ref)
  }
  // A query builder's table that code hands on (`Table table() { return table("orders"); }`): what is done with it stands elsewhere
  const handedOn = new Set(db.prepare(`SELECT t.name AS name, n.file_path AS file FROM edges e JOIN nodes t ON t.id = e.target JOIN nodes n ON n.id = e.source WHERE e.kind = 'references' AND e.provenance = 'query-builder'
    UNION SELECT reference_name, file_path FROM unresolved_refs WHERE reference_kind = 'references' AND col = ${OPEN_COLUMNS.queryBuilder}`).all()
    .filter(one => !isTest(one.file)).map(one => plain(one.name).split('.').pop()))
  // Those that Hibernate, Entity Framework and the like keep for a class: its repositories or sets read and change them, and no SQL says so
  const ofClasses = entities({ graph, db, seen, readLines })
  for (const mapped of mappedClasses()) {
    const node = graph.getNode(mapped.source)
    if (node && seen(node) && !isTest(node.filePath)) tableOf(mapped.written ?? mapped.name)?.classes.push(node)
  }

  /** What reads the columns and users of a class's table, by its language. */
  const readerOf = entity => (['java', 'kotlin'].includes(entity.language) ? ofClasses : entity.language === 'csharp' ? ofFramework() : null)

  const sources = graph.getNodesByIds([...new Set([...tables.values()].flatMap(table => table.links.map(link => link.source)))])
  const columnsOf = new Map()
  const fields = graph.getOutgoingEdgesFrom([...byId.keys()], ['contains'])
  const fieldNodes = graph.getNodesByIds(fields.map(link => link.target))
  for (const { source, target } of fields) {
    const node = fieldNodes.get(target)
    if (node?.kind === 'field') columnsOf.set(source, [...(columnsOf.get(source) ?? []), node])
  }

  const found = []
  let total = 0
  for (const table of tables.values()) {
    const readers = new Map()
    let writes = 0
    // The files that a job reads and writes are no tables
    let isTable = table.declared.length > 0
    for (const link of table.links) {
      const node = sources.get(link.source)
      if (!node || !seen(node) || isTest(node.filePath) || node.language === 'jcl') continue
      isTable = true
      // A script's own insert is what the table was filled with
      const isScript = node.kind === 'file' && SQL.has(node.language)
      if (link.kind === 'writes' && !isScript) writes++
      if (link.kind !== 'reads' || isScript) continue
      const line = link.line || node.startLine
      const held = readers.get(node.id)
      if (!held || line < held.line) readers.set(node.id, { node, how: 'reads', line, step: 1, through: null })
    }
    // Whether code may change it that is not seen here: it is handed on, or kept for another language's class or for one whose repository was not found
    let isUnsure = handedOn.has(plain(table.name).split('.').pop())
    for (const entity of table.classes) {
      isTable = true
      const users = readerOf(entity)?.usersOf(entity) ?? null
      if (!users?.known) isUnsure = true
      const nodes = graph.getNodesByIds((users ? [...users.reads, ...users.changes] : []).map(use => use.source))
      const isCode = use => seen(nodes.get(use.source)) && !isTest(nodes.get(use.source).filePath)
      writes += users?.changes.filter(isCode).length ?? 0
      for (const { source, line } of users?.reads.filter(isCode) ?? []) {
        const node = nodes.get(source)
        const held = readers.get(source)
        if (!held || line < held.line) readers.set(source, { node, how: 'reads', line: line || node.startLine, step: 1, through: null })
      }
    }
    if (!isTable) continue
    total++
    const first = table.declared.find(node => !isTest(node.filePath)) ?? table.declared[0] ?? null
    const made = first ?? table.classes[0] ?? null

    const nodes = first ? (columnsOf.get(first.id) ?? []).sort((a, b) => a.startLine - b.startLine || a.startColumn - b.startColumn) : []
    const columns = [...new Set(first ? nodes.map(node => node.name) : made ? readerOf(made)?.columnsOf(made) ?? [] : [])].slice(0, MAX_COLUMNS)
    const all = columns.map(words)
    const some = test => all.some(name => test.test(name))
    const name = words(table.name)
    const isOwned = some(OWNER)
    const byName = SETTING_NAME.test(name)
    const byColumns = columns.length > 0 && ((some(VALUE) && some(KEY)) || (some(FROM) && some(AMOUNT)) || all.filter(column => AMOUNT.test(column)).length >= 2)
    const neverWritten = readers.size > 0 && writes === 0 && !isUnsure
    if (NOT_SETTINGS.test(name) || isOwned || !(neverWritten || (readers.size > 0 && (byName || byColumns)) || (byName && byColumns))) continue
    found.push({
      name: short(table.name),
      why: [...(neverWritten ? ['never_written'] : []), ...(byName ? ['name'] : []), ...(byColumns ? ['columns'] : [])],
      file: made?.filePath ?? null,
      line: made?.startLine ?? null,
      columns: columns.map(short),
      readers: readers.size,
      rows: [...readers.values()],
    })
  }
  // Never written says more than a name or columns do
  const weight = table => table.why.length + (table.why.includes('never_written') ? 1 : 0)
  found.sort((a, b) => weight(b) - weight(a) || b.readers - a.readers || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  return {
    tables: total,
    candidates: found.slice(0, MAX_CANDIDATES).map(({ rows, ...one }) => ({
      ...one,
      readBy: said(rows.sort((a, b) => a.node.filePath.localeCompare(b.node.filePath) || a.line - b.line).slice(0, MAX_READERS)).map(({ name, file, line }) => ({ name, file, line })),
    })),
    more: Math.max(0, found.length - MAX_CANDIDATES),
  }
}

module.exports = { settingsOf }
