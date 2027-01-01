/**
 * The part of a graph that `uses.cjs` reads, as one small database: for a program that answers who uses something where
 * neither the repository nor the engine is (WIS-1, docs/cloud/code-index-on-the-platform.md).
 *
 * `writePortable` makes it of a finished graph. It has a sixth of the size: the engine's searches, documentation, flows and
 * most of its indexes stay behind, ids are numbers, and paths and the names of open references are written once. The
 * numbers follow the order of the engine's ids, so that what the engine lists by id comes in the same order. `nodes`,
 * `edges` and `unresolved_refs` are there under the names that the engine gives them, as far as `uses.cjs` asks for them.
 *
 * Files at `hidden` are left out, with everything in them: the agent may not see them. What stands between quotes in a
 * signature is left out as well: it can be a password, and no answer has it.
 *
 * `openPortable` gives what `usesOf` wants of a graph: the few methods of the engine that it calls, over that database.
 */
'use strict'

const fs = require('node:fs')

/** Raised when the tables or what is in them change. A reader refuses other ones. */
const PORTABLE_GRAPH_VERSION = 1
/** As many ids go into one statement. */
const AT_ONCE = 500
/** Open references that `uses.cjs` looks at; the others are for the engine's own passes. */
const REFERENCES = "reference_kind IN ('calls', 'reads', 'writes', 'executes', 'instantiates', 'imports', 'decorates') OR (reference_kind = 'references' AND col = -2)"

const TABLES = `
  CREATE TABLE about (version INTEGER NOT NULL, files INTEGER NOT NULL);
  CREATE TABLE file_ (n INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE, listed INTEGER NOT NULL);
  CREATE TABLE text_ (n INTEGER PRIMARY KEY, text TEXT NOT NULL UNIQUE);
  CREATE TABLE node_ (n INTEGER PRIMARY KEY, id INTEGER NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL, qualified_name TEXT, file INTEGER NOT NULL,
    language TEXT NOT NULL, start_line INTEGER NOT NULL, end_line INTEGER NOT NULL, start_column INTEGER NOT NULL, signature TEXT);
  CREATE TABLE edges (n INTEGER PRIMARY KEY, source INTEGER NOT NULL, target INTEGER NOT NULL, kind TEXT NOT NULL, line INTEGER, metadata TEXT, is_code INTEGER NOT NULL);
  CREATE TABLE ref_ (n INTEGER PRIMARY KEY, source INTEGER NOT NULL, name INTEGER NOT NULL, kind TEXT NOT NULL, line INTEGER NOT NULL, col INTEGER NOT NULL, name_line INTEGER, name_col INTEGER,
    file INTEGER NOT NULL, language TEXT NOT NULL, status TEXT NOT NULL, tail INTEGER NOT NULL);
  CREATE VIEW nodes AS SELECT n.id, n.kind, n.name, coalesce(n.qualified_name, n.name) AS qualified_name, f.path AS file_path, n.language, n.start_line, n.end_line, n.start_column, n.signature
    FROM node_ n JOIN file_ f ON f.n = n.file;
  CREATE VIEW unresolved_refs AS SELECT r.source AS from_node_id, a.text AS reference_name, r.kind AS reference_kind, r.line, r.col, r.name_line, r.name_col, f.path AS file_path, r.language, r.status, b.text AS name_tail
    FROM ref_ r JOIN text_ a ON a.n = r.name JOIN file_ f ON f.n = r.file JOIN text_ b ON b.n = r.tail;`

const INDEXES = `
  CREATE UNIQUE INDEX node_id ON node_(id);
  CREATE INDEX node_lower_name ON node_(lower(name));
  CREATE INDEX node_name ON node_(name);
  CREATE INDEX node_file ON node_(file);
  CREATE INDEX node_kind ON node_(kind);
  CREATE INDEX edge_source ON edges(source);
  CREATE INDEX edge_target ON edges(target);
  CREATE INDEX ref_tail ON ref_(tail);
  CREATE INDEX ref_source ON ref_(source);
  CREATE INDEX ref_file ON ref_(file);
  CREATE INDEX ref_kind ON ref_(kind) WHERE kind <> 'calls';`

const QUOTED = /(["'\u0060])(?:\\.|(?!\1)[^\\])+\1?/g
/** Without what stands between quotes. */
const withoutTexts = text => text.replace(QUOTED, '$1$1')

/**
 * Writes the portable form of the graph in `database` to `out`; answers what is in it. `hidden`: paths of files that are left
 * out. `isCodeEdge`: the engine's condition for a link of the code, about `e.source`, `e.target` and `e.kind`.
 */
function writePortable({ database, out, hidden = [], isCodeEdge }) {
  const { DatabaseSync } = require('node:sqlite')
  fs.rmSync(out, { force: true })
  const db = new DatabaseSync(out)
  try {
    db.exec('PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; PRAGMA temp_store = MEMORY')
    db.exec(TABLES)
    db.prepare('ATTACH ? AS graph').run(database)
    db.exec('CREATE TEMP TABLE hidden_ (path TEXT PRIMARY KEY) WITHOUT ROWID; CREATE TEMP TABLE ids (id TEXT PRIMARY KEY, n INTEGER NOT NULL) WITHOUT ROWID')
    const hide = db.prepare('INSERT OR IGNORE INTO hidden_ VALUES (?)')
    db.exec('BEGIN')
    for (const path of hidden) hide.run(path)
    db.exec(`
      INSERT INTO file_ (path, listed) SELECT path, 1 FROM graph.files WHERE path NOT IN (SELECT path FROM hidden_) ORDER BY path;
      INSERT OR IGNORE INTO file_ (path, listed) SELECT DISTINCT file_path, 0 FROM graph.nodes WHERE file_path NOT IN (SELECT path FROM hidden_);
      INSERT OR IGNORE INTO file_ (path, listed) SELECT DISTINCT file_path, 0 FROM graph.unresolved_refs WHERE file_path NOT IN (SELECT path FROM hidden_);
      INSERT INTO ids SELECT id, row_number() OVER (ORDER BY id) FROM graph.nodes WHERE file_path NOT IN (SELECT path FROM hidden_);
      INSERT INTO node_ (id, kind, name, qualified_name, file, language, start_line, end_line, start_column, signature)
        SELECT i.n, s.kind, s.name, nullif(s.qualified_name, s.name), f.n, s.language, s.start_line, s.end_line, s.start_column, s.signature
        FROM graph.nodes s JOIN ids i ON i.id = s.id JOIN file_ f ON f.path = s.file_path ORDER BY s.rowid;
      INSERT INTO edges (source, target, kind, line, metadata, is_code)
        SELECT a.n, b.n, e.kind, e.line, CASE WHEN e.metadata LIKE '%"dd"%' THEN e.metadata END, iif(${isCodeEdge}, 1, 0)
        FROM graph.edges e JOIN ids a ON a.id = e.source JOIN ids b ON b.id = e.target ORDER BY e.id;
      INSERT INTO text_ (text) SELECT reference_name FROM graph.unresolved_refs WHERE ${REFERENCES} UNION SELECT name_tail FROM graph.unresolved_refs WHERE ${REFERENCES};
      INSERT INTO ref_ (source, name, kind, line, col, name_line, name_col, file, language, status, tail)
        SELECT i.n, a.n, u.reference_kind, u.line, u.col, u.name_line, u.name_col, f.n, u.language, u.status, b.n
        FROM graph.unresolved_refs u JOIN ids i ON i.id = u.from_node_id JOIN text_ a ON a.text = u.reference_name JOIN text_ b ON b.text = u.name_tail JOIN file_ f ON f.path = u.file_path
        WHERE ${REFERENCES} ORDER BY u.id;`)
    // An import is no secret, and which file it brings is asked for
    const signed = db.prepare("SELECT n, signature FROM node_ WHERE kind <> 'import' AND (signature LIKE '%\"%' OR signature LIKE '%''%' OR signature LIKE '%\u0060%')").all()
    const sign = db.prepare('UPDATE node_ SET signature = ? WHERE n = ?')
    for (const { n, signature } of signed) sign.run(withoutTexts(signature), n)
    // Two names can be one without their texts: `ref_` goes to the first of them
    const named = db.prepare("SELECT n, text FROM text_ WHERE (text LIKE '%\"%' OR text LIKE '%''%' OR text LIKE '%\u0060%') AND n IN (SELECT name FROM ref_ WHERE kind <> 'imports')").all()
    const known = db.prepare('SELECT n FROM text_ WHERE text = ?')
    const rename = db.prepare('UPDATE text_ SET text = ? WHERE n = ?')
    const moved = ['name', 'tail'].map(column => db.prepare(`UPDATE ref_ SET ${column} = ? WHERE ${column} = ?`))
    if (named.length > 0) db.exec('CREATE INDEX temp_name ON ref_(name); CREATE INDEX temp_tail ON ref_(tail)')
    for (const { n, text } of named) {
      const without = withoutTexts(text)
      if (without === text) continue
      const other = known.get(without)
      if (other) for (const move of moved) move.run(other.n, n)
      if (other) db.prepare('DELETE FROM text_ WHERE n = ?').run(n)
      else rename.run(without, n)
    }
    if (named.length > 0) db.exec('DROP INDEX temp_name; DROP INDEX temp_tail')
    const files = Number(db.prepare('SELECT count(*) AS n FROM file_ WHERE listed = 1').get().n)
    db.prepare('INSERT INTO about VALUES (?, ?)').run(PORTABLE_GRAPH_VERSION, files)
    db.exec('COMMIT')
    db.exec(INDEXES)
    db.exec('DETACH graph; DROP TABLE temp.hidden_; DROP TABLE temp.ids; ANALYZE; VACUUM')
    return { version: PORTABLE_GRAPH_VERSION, files, bytes: fs.statSync(out).size }
  } finally {
    db.close()
  }
}

const nodeOf = row => ({
  id: row.id, kind: row.kind, name: row.name, qualifiedName: row.qualified_name, filePath: row.file_path, language: row.language,
  startLine: row.start_line, endLine: row.end_line, startColumn: row.start_column, signature: row.signature ?? undefined,
})
const linkOf = row => ({ source: row.source, target: row.target, kind: row.kind, line: row.line ?? undefined, metadata: row.metadata ? JSON.parse(row.metadata) : undefined })
const marks = list => list.map(() => '?').join(',')

/** `db`: the opened portable form (anything with `prepare(sql).all(…)` and `.get(…)`). Throws for another version. */
function openPortable(db) {
  let version = null
  try { version = db.prepare('SELECT version FROM about').get()?.version } catch { /* no graph of ours */ }
  if (version !== PORTABLE_GRAPH_VERSION) throw Object.assign(new Error('The file is no portable graph of this version'), { graphCode: version ? 'other_version' : 'not_portable' })
  const statements = new Map()
  const statement = sql => {
    if (!statements.has(sql)) statements.set(sql, db.prepare(sql))
    return statements.get(sql)
  }
  const inParts = (ids, ask) => {
    const wanted = [...new Set(ids)]
    const found = []
    for (let at = 0; at < wanted.length; at += AT_ONCE) for (const row of ask(wanted.slice(at, at + AT_ONCE))) found.push(row)
    return found
  }
  const links = (end, ids, kinds = []) => inParts(ids, some => statement(`SELECT source, target, kind, line, metadata FROM edges WHERE ${end} IN (${marks(some)}) AND is_code = 1${kinds.length > 0 ? ` AND +kind IN (${marks(kinds)})` : ''} ORDER BY ${end}, kind, n`)
    .all(...some, ...kinds)).map(linkOf)
  const getNodesByIds = ids => new Map(inParts(ids, some => statement(`SELECT * FROM nodes WHERE id IN (${marks(some)}) ORDER BY id`).all(...some)).map(row => [row.id, nodeOf(row)]))
  const graph = {
    getNodesByIds,
    getNode: id => getNodesByIds([id]).get(id) ?? null,
    getOutgoingEdgesFrom: (ids, kinds) => links('source', ids, kinds),
    getIncomingEdgesTo: (ids, kinds) => links('target', ids, kinds),
    getFiles: () => statement('SELECT path FROM file_ WHERE listed = 1 ORDER BY path').all(),
    idOfFile: file => statement("SELECT id FROM nodes WHERE kind = 'file' AND file_path = ?").get(file)?.id ?? 0,
    fileOfId: id => statement("SELECT file_path AS file FROM nodes WHERE id = ? AND kind = 'file'").get(id)?.file ?? null,
  }
  return { graph, db: { prepare: statement } }
}

module.exports = { PORTABLE_GRAPH_VERSION, openPortable, withoutTexts, writePortable }
