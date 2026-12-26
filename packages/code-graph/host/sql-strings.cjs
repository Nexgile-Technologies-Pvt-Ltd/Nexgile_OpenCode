/**
 * The tables that SQL in the strings of a program reads and writes. A Java system without MyBatis keeps its SQL in
 * constants (`"INSERT INTO orders (" + COLUMNS + ")"`) or puts it together line by line, and programs in other languages do
 * the same. The engine reads a string that is given to a database call as it stands and no other, so of such a system's
 * tables it seemed that only the scripts that make them use them.
 *
 * `linkSqlStrings` reads those strings at the end of each build and writes the links into the graph, from the constant or
 * the routine that holds the string: what uses the constant is a use through it. The engine links a constant to its uses
 * in its own file only, so those of other files (`OrderQueries.INSERT`) are written too, for constants with SQL. The links
 * have `provenance` `sql-string`, and the open references column -1, so all of them are made anew each time.
 *
 * Strings that `+` or `append` join are one text, with a constant of the same file in its place. A text is taken for SQL when it is a
 * statement (`insert into …`, `select … from …`). A part of one (`" inner join order_item i on "`) counts for a table that a
 * script of the repository makes and whose name is no plain word, so that "from the list" is no use of a table `list`.
 * What a program only shows to people is never run: the string of an `example`, a `placeholder`, a `description`.
 */
'use strict'

const { MAX_FILES, near, readFile, tableFinder, tablesOf } = require('./mappers.cjs')

const PROVENANCE = 'sql-string'
/** The column of the open references that a build writes itself, by who writes them: no place in a file has such a one. */
const OPEN_COLUMNS = { sqlStrings: -1, queryBuilder: -2 }
const OPEN_COLUMN = OPEN_COLUMNS.sqlStrings
/** Languages, the quotes of their strings, and what their comments start with. */
const JAVA = { strings: ['"""', '"'], comments: '//' }
const SCRIPT = { strings: ['`', '"', "'"], comments: '//' }
const LANGUAGES = { java: JAVA, kotlin: JAVA, groovy: { strings: ['"""', "'''", '"', "'"], comments: '//' }, csharp: { ...JAVA, strings: ['"""', '@"', '"'] }, go: { strings: ['`', '"'], comments: '//' }, typescript: SCRIPT, tsx: SCRIPT, javascript: SCRIPT, jsx: SCRIPT, python: { strings: ['"""', "'''", '"', "'"], comments: '#' } }
const MAX_BYTES = 1024 * 1024
/** How long a text may get, and how many strings it may be made of. */
const MAX_TEXT = 256 * 1024
const MAX_PARTS = 2_000

/** Languages in which a constant of another class is said with the class's name, and how many of those names are kept. */
const WITH_CLASS = new Set(['java', 'kotlin', 'groovy', 'csharp'])
const MAX_NAMED = 500_000

const STRING = {
  '"""': '"""([\\s\\S]*?)"""',
  "'''": "'''([\\s\\S]*?)'''",
  '@"': '@\\$?"((?:""|[^"])*)"',
  '`': '`((?:\\\\[\\s\\S]|[^`\\\\])*)`',
  '"': '"((?:\\\\.|[^"\\\\\\n])*)"',
  "'": "'((?:\\\\.|[^'\\\\\\n])*)'",
}
/** Something a file must have for a string of it to be SQL. */
const MAYBE = /["'`][\s(]*(?:select|insert|update|delete|merge|with|from|join|inner|left|right|full|cross|truncate)\s/i
const STATEMENT = /^[\s(]*(?:select\b[\s\S]*\bfrom\b|insert\s+(?:ignore\s+)?into\b|update\s+\S+\s+(?:(?:as\s+)?\w+\s+)?set\b|delete\s+from\b|merge\s+into\b|with\s+\w[\s\S]*\bas\s*\(|truncate\s+table\b)/i
const PART = /\b(?:from|join|into|update)\s/i
/** What a part of a statement has, at its start or in it, and a sentence that names a table has not. */
const LIKE_SQL = /^[\s(),]*(?:and|as|cross|except|exists|from|full|group|having|in|inner|intersect|join|left|natural|not|on|or|order|right|select|set|union|using|values|when|where|with)\b|=|\(\s*select\b|\w\.\w|^\s*\w+\s+\w+\s*,/i
const JOIN = /\b(?:(?:natural|inner|cross|(?:left|right|full)(?:\s+outer)?)\s+)?join\s/i
const JOINED = /^\s*\+\s*(?:([^+;"'`]{1,300}?)\s*\+\s*)?$/
const APPENDED = /^\s*\)\s*\.\s*append\s*\(\s*(?:([^;"'`]{1,300}?)\s*\)\s*\.\s*append\s*\(\s*)?$/i

/** Before a string that people read: `example: "select …"`, `placeholder="select …"`, `placeholder={'select …'}`. */
const SHOWN = /(?:^|[^\p{L}\d_$])(?:examples?|samples?|placeholder|hint|help(?:_?[tT]ext)?|tool[tT]ip|description|caption|label|title)["']?\s*(?::|=)\s*[{(]?\s*$/u

const patterns = new Map()
/** A comment (no group), or a string of `language` with its text in the only group that has one. */
function patternOf(language) {
  if (!patterns.has(language)) {
    const { strings, comments } = LANGUAGES[language]
    patterns.set(language, new RegExp([comments === '#' ? '#[^\\n]*' : '//[^\\n]*|/\\*[\\s\\S]*?\\*/', ...strings.map(quote => STRING[quote]), ...(strings.includes("'") ? [] : ["'(?:\\\\.|[^'\\\\\\n])+'"])].join('|'), 'g'))
  }
  return patterns.get(language)
}

/** The strings of a program: where each starts and ends, and its text with the line it starts on. */
function stringsOf(text, language) {
  const found = []
  let line = 1
  let counted = 0
  for (const match of text.matchAll(patternOf(language))) {
    for (; counted < match.index; counted++) if (text.charCodeAt(counted) === 10) line++
    const said = match.slice(1).find(group => group !== undefined)
    if (said === undefined) {
      // A comment stands for nothing between two strings, a character for a value
      if (/^(?:\/|#)/.test(match[0])) found.push({ from: match.index, to: match.index + match[0].length, isComment: true })
      continue
    }
    // its place is kept, with no words in it: two strings around it are not one text
    if (SHOWN.test(text.slice(Math.max(0, match.index - 60), match.index))) { found.push({ from: match.index, to: match.index + match[0].length, line, text: '' }); continue }
    const plain = match[0].startsWith('@') ? said.replaceAll('""', '"') : said.replace(/\\[nrt]/g, ' ').replace(/\\([^\n])/g, '$1')
    // `{schema}.orders` is a table whose schema is a setting; any other name in braces is a value
    found.push({ from: match.index, to: match.index + match[0].length, line, text: plain.replace(/\$?\{\w+\}\./g, '').replace(/(^|[^$#{])\{([^{}\n]*)\}/g, '$1${$2}') })
  }
  return found
}

/** The names of a file that one string alone is given to: `TABLE = "orders"`. */
function constantsOf(text, strings) {
  const said = new Map()
  for (const { from, to, isComment, text: value } of strings) {
    if (isComment || !/^\s*[;,\n)]/.test(text.slice(to, to + 20))) continue
    const name = /([\p{L}_$][\p{L}\d_$]*)\s*(?::\s*[\w.]+\s*)?:?=\s*$/u.exec(text.slice(Math.max(0, from - 200), from))?.[1]
    if (name) said.set(name, said.has(name) ? null : value)
  }
  return said
}

/** The texts a program puts together with `+` or `append`, each as the pieces `tablesOf` reads. */
function textsOf(text, language) {
  const strings = stringsOf(text, language)
  const constants = constantsOf(text, strings)
  const texts = []
  let open = null
  let end = 0
  let between = ''
  for (const one of strings) {
    if (one.isComment) {
      if (open) between += text.slice(end, one.from)
      end = one.to
      continue
    }
    if (open) between += text.slice(end, one.from)
    end = one.to
    // Two strings side by side are one in Python; elsewhere a `+` or `).append(` stands between them, and maybe a value
    const joined = open && open.length < MAX_PARTS ? JOINED.exec(between) ?? APPENDED.exec(between) ?? (language === 'python' && /^\s*$/.test(between) ? [''] : null) : null
    if (joined) {
      if (joined[1] !== undefined) open.push({ text: constants.get(joined[1].split('.').at(-1).trim()) ?? '${}', line: one.line })
      open.push({ text: one.text, line: one.line })
    } else {
      close()
      open = [{ text: one.text, line: one.line }]
      texts.push(open)
    }
    between = ''
  }
  close()
  return texts

  /** A value after the last string is a part of the text too: `"from orders_" + year` names no table. */
  function close() {
    if (open && /^\s*(?:\+|\)\s*\.\s*append\s*\()/i.test(between || text.slice(end, end + 200))) open.push({ text: '${}', line: open.at(-1).line })
  }
}

/** A part of a statement may join a table to one that stands in another part. The scanner knows a join only behind a `from`. */
function withFrom(pieces, sql) {
  const at = sql.search(JOIN)
  if (at < 0 || /\bfrom\s/i.test(sql.slice(0, at))) return pieces
  let before = 0
  return pieces.flatMap((piece) => {
    const from = at - before
    before += piece.text.length
    return from >= 0 && from < piece.text.length ? [{ ...piece, text: piece.text.slice(0, from) }, { ...piece, text: ' from dual ' }, { ...piece, text: piece.text.slice(from) }] : [piece]
  })
}

/** The tables of one text: `{ kind, name, line, isStatement }`. */
function tablesOfText(pieces, engine) {
  const sql = pieces.map(piece => piece.text).join('')
  if (sql.length > MAX_TEXT || !PART.test(sql)) return []
  const isStatement = STATEMENT.test(sql)
  if (!isStatement && !LIKE_SQL.test(sql)) return []
  return tablesOf(isStatement ? pieces : withFrom(pieces, sql), engine, { isFragment: !isStatement }).map(table => ({ ...table, isStatement }))
}

/** Where a file names a constant by its class, `{ file, line, name }`: `OrderQueries.INSERT`, or `INSERT` it has imported. */
function namesOf(text, file) {
  const lines = text.split('\n')
  const imported = new Map()
  for (const line of lines) {
    const found = /^\s*(?:import\s+static\s+|import\s+)[\w.]*?\b([A-Z]\w*)\.([A-Z][A-Z\d_]*)\s*;?\s*$/.exec(line)
    if (found) imported.set(found[2], `${found[1]}.${found[2]}`)
  }
  return lines.flatMap((line, index) => (/^\s*(?:import\b|\/\/|\*)/.test(line)
    ? []
    : [...line.matchAll(/(?<![\w.])(?:([A-Z]\w*)\.)?([A-Z][A-Z\d_]*)\b(?!\s*[.(])/g)].flatMap(([, holder, name]) => {
        const whole = holder ? `${holder}.${name}` : imported.get(name)
        return whole ? [{ file, line: index + 1, name: whole }] : []
      })))
}

/** Finds the id of the routine or constant that holds a line of a file. */
function holderFinder(db) {
  // A class made on the line is behind the string: `jdbc.update(INSERT, new Setter() {`
  const holderAt = db.prepare(`SELECT id FROM nodes WHERE file_path = ? AND start_line <= ? AND end_line >= ? AND NOT (kind = 'class' AND start_line = ?)
    AND kind NOT IN ('import', 'export', 'namespace', 'package', 'module', 'parameter', 'section') ORDER BY end_line - start_line, start_line DESC LIMIT 1`)
  return (file, line) => holderAt.get(file, line, line, line)?.id
}

/** Writes the links of the SQL in strings into `db`, the graph of the project at `root`; `engine` is `linkMappers`'. */
function linkSqlStrings(db, root, engine) {
  const languages = Object.keys(LANGUAGES)
  const files = db.prepare(`SELECT DISTINCT file_path AS file, language FROM nodes WHERE kind = 'file' AND language IN (${languages.map(() => '?').join(',')}) ORDER BY file_path LIMIT ?`).all(...languages, MAX_FILES)
  const holderOf = holderFinder(db)
  const isLinked = db.prepare('SELECT 1 FROM edges WHERE source = ? AND target = ? AND kind = ? AND provenance IS NOT ? LIMIT 1')
  const link = db.prepare(`INSERT OR IGNORE INTO edges (source, target, kind, line, col, provenance) VALUES (?, ?, ?, ?, 0, '${PROVENANCE}')`)
  const leaveOpen = db.prepare(`INSERT INTO unresolved_refs (from_node_id, reference_name, reference_kind, line, col, file_path, language, status, name_tail) VALUES (?, ?, ?, ?, ${OPEN_COLUMN}, ?, ?, 'failed', ?)`)
  const refer = db.prepare(`INSERT OR IGNORE INTO edges (source, target, kind, line, col, provenance) VALUES (?, ?, 'references', ?, 0, '${PROVENANCE}')`)
  const tableOf = tableFinder(db)
  /** Where constants are named by their class, and the constants whose text is SQL by that name. */
  const named = []
  const constants = new Map()
  const constantOf = db.prepare("SELECT c.id, c.name, o.name AS holder FROM nodes c JOIN edges e ON e.target = c.id AND e.kind = 'contains' JOIN nodes o ON o.id = e.source WHERE c.id = ? AND c.kind IN ('constant', 'field', 'property')")

  db.exec('BEGIN')
  try {
    db.exec(`DELETE FROM edges WHERE provenance = '${PROVENANCE}'`)
    db.exec(`DELETE FROM unresolved_refs WHERE col = ${OPEN_COLUMN} AND reference_kind IN ('reads', 'writes')`)
    for (const { file, language } of files) {
      const text = readFile(root, file, MAX_BYTES)
      // `linkMappers` has read the SQL of MyBatis
      if (text !== null && WITH_CLASS.has(language) && named.length < MAX_NAMED) named.push(...namesOf(text, file))
      if (text === null || !MAYBE.test(text) || text.includes('org.apache.ibatis.annotations')) continue
      const said = new Set()
      for (const pieces of textsOf(text, language)) {
        for (const { kind, name, line, isStatement } of tablesOfText(pieces, engine)) {
          const isPlainWord = !/[_\d$]/.test(name.split('.').at(-1))
          const table = isPlainWord && !isStatement ? null : tableOf(name, file)
          if (!table && (!isStatement || isPlainWord)) continue
          const source = holderOf(file, line)
          const once = `${source}\0${kind}\0${name}`
          if (!source || said.has(once)) continue
          said.add(once)
          const constant = constantOf.get(source)
          if (constant) constants.set(`${constant.holder}.${constant.name}`, [...(constants.get(`${constant.holder}.${constant.name}`) ?? []).filter(one => one.id !== source), { id: source, file }])
          if (!table) leaveOpen.run(source, name, kind, line, file, language, name.split('.').at(-1))
          else if (!isLinked.get(source, table.id, kind, PROVENANCE)) link.run(source, table.id, kind, line)
        }
      }
    }
    for (const { file, line, name } of named) {
      // Of two classes of one name, the nearer one's
      const constant = constants.get(name)?.toSorted((a, b) => near(b.file, file) - near(a.file, file))[0]
      const source = constant && constant.file !== file ? holderOf(file, line) : null
      if (source) refer.run(source, constant.id, line)
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

module.exports = { OPEN_COLUMNS, constantsOf, holderFinder, linkSqlStrings, stringsOf }
