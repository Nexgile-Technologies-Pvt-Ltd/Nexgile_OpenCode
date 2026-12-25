/**
 * Tables that Entity Framework keeps for the classes of C# (EF Core and EF 6): no SQL names them, and most systems give
 * the class no mark. Which class stands for which table is said in one of these, the first that says it:
 *
 * - `ToTable("orders")`, in a configuration of the class (`IEntityTypeConfiguration<Order>`) or in the context
 *   (`modelBuilder.Entity<Order>(…)`), with a schema of its own or the context's (`HasDefaultSchema`);
 * - the snapshot of the model that the migrations keep (`…ModelSnapshot.cs`): what a naming rule makes of the names;
 * - the name of the set, `DbSet<Order> Orders`.
 *
 * The code that reads and changes the table works with the set: `context.Orders.Where(…)`, `context.Orders.Add(…)`. What
 * it changes on an object that it has read, the framework writes too: seen where one routine reads, changes and saves.
 *
 * Names, files and lines only, never source.
 */
'use strict'

const MAX_CALLS = 5_000
const MAX_SETS = 2_000
/** A context that a tool wrote has all its classes in one method: so far back a table's class is looked for. */
const MAX_LINES_BACK = 4_000
/** A call may go over some lines, and what is done with a set over some more. */
const CALL_LINES = 6
const CHAIN_CHARS = 2_000

/** What says which class the next lines are about. */
const CLASS_OF = /\b(?:Entity|EntityTypeBuilder|I?EntityTypeConfiguration)\s*<\s*([\w.]+)\s*>|\bEntity\s*\(\s*"([\w.+]+)"|\bOwns(?:One|Many)\s*(?:<\s*([\w.]+)\s*>)?\s*\(/g
const CHANGES = /^\s*[!?]*\s*\.\s*(?:Add|AddRange|AddOrUpdate|Update|UpdateRange|Remove|RemoveRange|Attach|AttachRange|BulkInsert|BulkUpdate|BulkDelete|BulkMerge)(?:Async)?\s*(?:<[^>\n]*>)?\s*\(/
const CHANGES_AT_ONCE = /\.\s*(?:ExecuteUpdate|ExecuteDelete|BatchUpdate|BatchDelete|UpdateFromQuery|DeleteFromQuery)(?:Async)?\s*\(/
/** The routine saves what it changed on the objects that it has read. */
const SAVES = /\bSave\w*(?:Changes|Entities)\w*\s*\(/
const COLLECTION = /^(?:[\w.]+\.)?(?:I?(?:List|Collection|Set|Dictionary)|IEnumerable|HashSet|SortedSet|ObservableCollection|IReadOnly\w+|ReadOnly\w+)</
const NO_COLUMN = /\[\s*(?:[^\]]*,\s*)?NotMapped(?:Attribute)?\b/

const tail = name => name.split(/[.+]/).pop()
const lower = text => text.toLowerCase()
const isSnapshot = file => file.endsWith('ModelSnapshot.cs')
/** What the migrations' tool writes: each is the model of its day. */
const isMigration = file => /(?:^|\/)Migrations\/|\.Designer\.cs$/i.test(file)
/** How far two paths are the same: `Ordering.Domain/Order.cs` is nearer to `Ordering.Infrastructure/…` than `ClientApp/Order.cs`. */
const near = (a, b) => {
  let same = 0
  while (same < a.length && a[same] === b[same]) same++
  return same
}

/**
 * `linesOf`: the lines of a file, none for one that is hidden, gone or too large.
 * @param {{ graph: object, db: object, seen: (node: object) => boolean, linesOf: (file: string) => string[] }} from
 */
function entityFramework({ graph, db, seen, linesOf }) {
  const nodesOf = ids => [...graph.getNodesByIds([...new Set(ids)]).values()].filter(seen)
  const isClass = node => ['class', 'struct'].includes(node.kind) && node.language === 'csharp'

  /** The class that `file` means by `name`: one of `known`, else one that `source` is linked to, else the nearest one. */
  const classOf = (name, file, source, known = []) => {
    const isIt = node => isClass(node) && node.name === name
    const linked = () => nodesOf(graph.getOutgoingEdgesFrom([source, ...graph.getIncomingEdgesTo([source], ['contains']).map(link => link.source)], ['references']).map(link => link.target)).filter(isIt)
    const all = [known.filter(isIt), linked()].find(list => list.length > 0) ?? nodesOf(db.prepare("SELECT id FROM nodes WHERE name = ? AND language = 'csharp' AND kind IN ('class', 'struct') LIMIT 200").all(name).map(row => row.id))
    return all.sort((a, b) => near(b.filePath, file) - near(a.filePath, file) || a.filePath.localeCompare(b.filePath) || a.startLine - b.startLine)[0] ?? null
  }

  /** The text that an argument of a call stands for: written there, `nameof(…)`, or a constant. */
  const textOf = (argument, file) => {
    const said = argument.trim().replace(/^\w+\s*:\s*(?!:)/, '').replace(/^\(\s*string\s*\??\s*\)\s*/, '')
    const quoted = /^@?"([^"\n]{1,200})"$/.exec(said)?.[1] ?? /^nameof\s*\(\s*([\w.]+)\s*\)$/.exec(said)?.[1]?.split('.').pop()
    if (quoted) return quoted
    if (!/^[A-Za-z_][\w.]*$/.test(said) || said === 'null') return null
    const name = tail(said)
    const inFile = lines => lines.map(line => new RegExp(`\\bconst\\s+string\\s+${name}\\s*=\\s*"([^"]{1,200})"`).exec(line)?.[1]).filter(Boolean)
    const own = inFile(linesOf(file))
    if (own.length > 0) return own[0]
    const places = nodesOf(db.prepare("SELECT id FROM nodes WHERE name = ? AND language = 'csharp' AND kind IN ('constant', 'field', 'variable', 'property') LIMIT 50").all(name).map(row => row.id))
    const values = new Set(places.flatMap(node => inFile(linesOf(node.filePath).slice(node.startLine - 1, node.endLine))))
    return values.size === 1 ? [...values][0] : null
  }

  /** The arguments of the call of `name` that is on or after `line`, and what stands before it on its line. */
  const callAt = (file, line, name) => {
    const text = linesOf(file).slice(line - 1, line - 1 + CALL_LINES).join('\n')
    const at = new RegExp(`\\b${name}\\s*\\(`).exec(text)
    if (!at) return null
    const args = ['']
    let depth = 0
    for (const [part] of text.slice(at.index + at[0].length).matchAll(/"(?:[^"\\\n]|\\.)*"|\/\/[^\n]*|[^]/g)) {
      if (/^[)\]}]$/.test(part) && --depth < 0) break
      if (part === ',' && depth === 0) args.push('')
      else if (!part.startsWith('//')) args[args.length - 1] += part
      if (/^[([{]$/.test(part)) depth++
    }
    return { args, before: text.slice(0, at.index) }
  }

  /** The class whose table the call at `line` names, and the text from where it is named to the call. */
  const ownerOf = (file, line, before) => {
    const lines = linesOf(file)
    for (let back = 40; ; back *= 4) {
      const from = Math.max(0, line - 1 - Math.min(back, MAX_LINES_BACK))
      const text = [...lines.slice(from, line - 1), before].join('\n')
      for (const found of [...text.matchAll(CLASS_OF)].reverse()) {
        const isOwned = /^Owns/.test(found[0])
        const between = text.slice(found.index + found[0].length)
        if (!isOwned) return { name: tail(found[1] ?? found[2]), line: from + text.slice(0, found.index).split('\n').length }
        // `OwnsOne(order => order.Address, address => address.ToTable("addresses"))`, and what comes after its closing bracket
        let depth = 1
        for (const [part] of between.matchAll(/"(?:[^"\\\n]|\\.)*"|[()]/g)) if (part === '(') depth++; else if (part === ')' && --depth === 0) break
        if (depth > 0) return found[3] ? { name: tail(found[3]), line: from + text.slice(0, found.index).split('\n').length } : null
      }
      if (from === 0 || back >= MAX_LINES_BACK) return null
    }
  }

  let read = null
  /** Everything about the tables, once: `{ tables, sets }`, the tables and the sets by the id of their class. */
  const model = () => {
    if (read) return read
    read = { tables: new Map(), sets: new Map() }
    const sets = nodesOf(db.prepare("SELECT id FROM nodes WHERE kind IN ('property', 'field') AND language = 'csharp' AND signature LIKE '%DbSet<%' ORDER BY file_path, start_line LIMIT ?").all(MAX_SETS).map(row => row.id))
      .flatMap(node => {
        const name = /\bI?DbSet<\s*([\w.]+)\s*>/.exec(node.signature ?? '')?.[1]
        const entity = name ? classOf(tail(name), node.filePath, node.id) : null
        return entity ? [{ node, entity }] : []
      })
    for (const { node, entity } of sets) read.sets.set(entity.id, [...(read.sets.get(entity.id) ?? []), node])

    const calls = db.prepare(`SELECT from_node_id AS source, name_tail AS name, file_path AS file, line FROM unresolved_refs
      WHERE reference_kind = 'calls' AND language = 'csharp' AND name_tail IN ('ToTable', 'ToView', 'HasDefaultSchema') ORDER BY file_path, line LIMIT ?`).all(MAX_CALLS)
    const contexts = []
    const said = []
    const snapshots = []
    for (const { source, name, file, line } of calls) {
      if (isMigration(file) && !isSnapshot(file)) continue
      const call = callAt(file, line, name)
      const table = call && textOf(call.args[0], file)
      if (!table) continue
      if (name === 'HasDefaultSchema') {
        if (!isSnapshot(file)) contexts.push({ file, schema: table, text: linesOf(file).join('\n') })
        continue
      }
      const owner = ownerOf(file, line, call.before)
      const entity = owner && classOf(owner.name, file, source, sets.map(set => set.entity))
      if (!entity) continue
      const own = { entity, source, file, line, from: owner.line, table, schema: call.args[1] ? textOf(call.args[1], file) : null }
      ;(isSnapshot(file) ? snapshots : said).push(own)
    }

    const add = ({ entity, table, schema = null, source = null, file = null, line = null, from = null, byName = false }) => {
      const held = read.tables.get(entity.id) ?? []
      if (!held.some(other => lower(other.table) === lower(table))) read.tables.set(entity.id, [...held, { entity, table, schema, source, file, line, from, byName }])
    }
    /** The schema of the context that has the class, or its configuration. */
    const schemaOf = ({ entity, file }) => {
      const configurations = [...linesOf(file).join('\n').matchAll(/\bclass\s+(\w+)/g)].map(found => found[1])
      const has = ({ file: context, text }) => context === file || new RegExp(`<\\s*(?:[\\w.]+\\.)?${entity.name}\\s*>|\\bnew\\s+(?:[\\w.]+\\.)?(?:${configurations.join('|') || '(?!)'})\\b`).test(text)
        || (text.includes('ApplyConfigurationsFromAssembly') && file.startsWith(context.slice(0, context.lastIndexOf('/') + 1)))
      const schemas = new Set(contexts.filter(has).map(context => context.schema))
      return schemas.size === 1 ? [...schemas][0] : null
    }
    for (const one of said) add({ ...one, schema: one.schema ?? schemaOf(one) ?? snapshots.find(other => other.entity.id === one.entity.id && lower(other.table) === lower(one.table))?.schema ?? null })
    const isSet = (entity, name) => read.sets.get(entity.id)?.some(set => set.name === name) === true
    for (const { entity, table, schema } of snapshots) if (!said.some(one => one.entity.id === entity.id)) add({ entity, table, schema, byName: isSet(entity, table) })
    for (const { node, entity } of sets) if (!read.tables.has(entity.id)) add({ entity, table: node.name, schema: schemaOf({ entity, file: node.filePath }), byName: true })
    return read
  }

  /**
   * Where the object that is read at `at` is changed: `var order = await context.Orders.FindAsync(id)`, and then
   * `order.Status = …` or `order.Cancel()` in a routine that saves, or `context.Remove(order)`.
   */
  const changedAfter = (text, at) => {
    const name = /\b([A-Za-z_]\w*)\s*(?:=\s*(?:await\s+)?\(?|\s+in\s+(?:await\s+)?)[\w.!?]*\.?\s*$/.exec(text.slice(Math.max(0, at - 300), at))?.[1]
    if (!name) return null
    const rest = text.slice(at)
    const ways = [
      `\\.\\s*(?:Update|UpdateRange|Remove|RemoveRange|DeleteObject)\\s*\\(\\s*${name}\\s*\\)`,
      // `Entry(order).Collection(…).Load()` only reads more
      `\\.\\s*Entry\\s*\\(\\s*${name}\\s*\\)(?!\\s*\\.\\s*(?:Collection|Reference|Navigation|Reload|GetDatabaseValues|OriginalValues))`,
      ...(SAVES.test(rest) ? [`(?<![\\w.])${name}(?:\\s*[!?]?\\.\\s*\\w+)+\\s*(?:(?:[-+*/|&]|\\?\\?)?=(?![=>])|\\+\\+|--)`, `(?<![\\w.])${name}\\s*[!?]?\\.\\s*(?!(?:To|Is|Has|Get|Equals|Select|Where|Any|All|Count|First|Single|Contains|Sum|Order|Group|Skip|Take)\\w*\\s*[<(])\\w+\\s*\\(`] : []),
    ]
    const found = ways.map(way => rest.search(new RegExp(way))).filter(where => where >= 0)
    return found.length > 0 ? at + Math.min(...found) : null
  }

  /** What `node` does with the set, by its own lines: the first that reads and the first that changes. */
  const doneWith = (set, node) => {
    const lines = linesOf(node.filePath)
    const from = node.kind === 'file' ? 0 : node.startLine - 1
    const text = lines.slice(from, node.kind === 'file' ? lines.length : node.endLine).join('\n')
    const done = { reads: null, writes: null }
    for (const found of text.matchAll(new RegExp(`(?<![\\w@])${set.name}\\b`, 'g'))) {
      const rest = text.slice(found.index + set.name.length, found.index + set.name.length + CHAIN_CHARS)
      const chain = rest.slice(0, rest.indexOf(';') + 1 || rest.length)
      // The parameter `orders:`, the property `Orders = …` of an object that is made, a string
      if (/^\s*(?::(?!:)|=(?![=>]))/.test(rest) || !/^\s*[!?]*\s*[.,;)\]}\n]|^\s+(?:in|on|join|where|select|as|is|and|or|orderby)\b|^\s*$/.test(rest)) continue
      const lineOf = at => from + text.slice(0, at).split('\n').length
      if (CHANGES.test(chain) || CHANGES_AT_ONCE.test(chain)) {
        done.writes ??= lineOf(found.index)
        continue
      }
      done.reads ??= lineOf(found.index)
      if (done.writes !== null || /\.\s*AsNoTracking\w*\s*\(/.test(chain)) continue
      const changed = changedAfter(text, found.index)
      if (changed !== null) done.writes = lineOf(changed)
    }
    return done
  }

  /** Links to a table from the code that uses `sets`, which are of it. */
  const linksOf = sets => {
    const links = []
    for (const set of sets) {
      for (const node of nodesOf(graph.getIncomingEdgesTo([set.id], ['references', 'calls', 'reads', 'writes']).map(link => link.source))) {
        if (node.filePath === set.filePath && isClass(node)) continue
        const { reads, writes } = doneWith(set, node)
        if (reads !== null) links.push({ source: node.id, kind: 'reads', line: reads })
        if (writes !== null) links.push({ source: node.id, kind: 'writes', line: writes })
      }
    }
    return links
  }

  return {
    /** The classes that stand for a table, but those of `marked`, whose own mark names it. */
    mappedClasses(marked) {
      return [...model().tables.values()].flat().filter(one => !marked.has(one.entity.id)).map(({ entity, table, schema, source, line, byName }) => ({
        source: entity.id, line: entity.startLine, name: lower(table), schema: schema ? lower(schema) : null, byName, written: schema ? `${schema}.${table}` : table,
        sets: (model().sets.get(entity.id) ?? []).map(set => set.id),
        links: () => [...(source ? [{ source, kind: 'references', line }] : []), ...linksOf(model().sets.get(entity.id) ?? [])],
      }))
    },

    /** Links to `node` where it is a set: who reads and who changes its table. */
    linksToSet: node => linksOf([...model().sets.values()].flat().filter(set => set.id === node.id)),

    /** The columns of the class's table: its properties that have a value of their own and can be set. */
    columnsOf(entity) {
      const { tables } = model()
      const entities = new Set([...tables.values()].flat().map(one => one.entity.name))
      const names = new Map()
      for (const { file, from, line } of tables.get(entity.id) ?? []) {
        if (!file) continue
        // Up to where the next class's part begins
        const lines = linesOf(file).slice(from - 1)
        const next = lines.findIndex((text, at) => at > line - from && new RegExp(CLASS_OF.source).test(text) && !/\bOwns(?:One|Many)\b/.test(text))
        const text = lines.slice(0, next < 0 ? MAX_LINES_BACK : next).join('\n')
        for (const found of text.matchAll(/\bProperty\s*(?:<[^>\n]*>)?\s*\(\s*(?:\w+\s*=>\s*\w+\s*\.\s*(\w+)|"(\w+)")\s*\)[^;]*?\.\s*HasColumnName\s*\(\s*"([^"\n]{1,200})"/g)) names.set(found[1] ?? found[2], found[3])
      }
      const lines = linesOf(entity.filePath)
      const properties = nodesOf(graph.getOutgoingEdgesFrom([entity.id], ['contains']).map(link => link.target)).filter(node => node.kind === 'property').sort((a, b) => a.startLine - b.startLine || a.startColumn - b.startColumn)
      const own = new Set(properties.map(node => node.name))
      return properties.flatMap(node => {
        const text = lines.slice(node.startLine - 1, node.endLine).join('\n')
        const type = (node.signature ?? '').slice(0, -node.name.length).trim().replace(/\?$/, '')
        const isSet = /\{[^}]*\b(?:set|init)\b/.test(text) || !/\{|=>/.test(text)
        if (NO_COLUMN.test(text) || /\bstatic\b/.test(text) || !isSet || COLLECTION.test(type)) return []
        const said = names.get(node.name) ?? /\[\s*(?:[^\]]*,\s*)?Column(?:Attribute)?\s*\(\s*"([^"\n]{1,200})"/.exec(text)?.[1]
        if (said) return [said]
        if (!entities.has(tail(type))) return [node.name]
        // Another table's row: the column holds its key
        return own.has(`${node.name}Id`) ? [] : [`${node.name}Id`]
      })
    },

    /** The code that reads and changes the table. Never `known`: an object may be changed far from where it is read and saved. */
    usersOf(entity) {
      const links = linksOf(model().sets.get(entity.id) ?? [])
      return { reads: links.filter(link => link.kind === 'reads'), changes: links.filter(link => link.kind === 'writes'), known: false }
    },
  }
}

module.exports = { entityFramework }
