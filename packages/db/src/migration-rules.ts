/**
 * The expand-and-contract rules of `migrate verify` (OPS-03 step 5; docs/cloud/deploy.md, "Migration rules").
 *
 * Each release must work with the schema before and after its own migrations, because the previous release keeps
 * serving while a deploy runs and comes back on a rollback (which never runs a down migration). So a new migration
 * file may not, on a table or column that already exists:
 *
 * - `DROP TABLE`, `ALTER TABLE … DROP [COLUMN]`,
 * - `ALTER … RENAME` (tables, columns, constraints, indexes, types, any object) or `ALTER … SET SCHEMA`,
 * - `ALTER TABLE … ALTER [COLUMN] … [SET DATA] TYPE`,
 * - `ALTER TABLE … ALTER [COLUMN] … SET NOT NULL`,
 *
 * unless the file has a `-- contract: <git sha>` line naming the release where the code stopped using it, and that
 * release is already deployed to production. "Already exists" means created outside this change: objects that this
 * file, or an earlier new file of the same change, creates are free to change.
 *
 * Index builds on an existing table use `CREATE INDEX CONCURRENTLY`, which cannot run inside a transaction: such a
 * file starts with `-- migrate: no-transaction`, holds only `CREATE INDEX CONCURRENTLY`, `DROP INDEX CONCURRENTLY`
 * and `REINDEX … CONCURRENTLY`, and drops each index it creates first (`DROP INDEX CONCURRENTLY IF EXISTS <name>`),
 * because a failed concurrent build leaves an invalid index behind and the runner runs the file again from the top.
 *
 * The check reads SQL statements and `DO` blocks. It does not see SQL built at run time (`EXECUTE` in a `DO` block),
 * and it skips function bodies, which run later. Files numbered below FIRST_CHECKED_MIGRATION were written before
 * these rules and are applied everywhere; files of the base commit with unchanged content passed when they merged.
 */
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** The first migration number the rules check (0001 to 0015 were on `main` before them). */
export const FIRST_CHECKED_MIGRATION = 16

/** The first line of a file that runs outside a transaction, one statement at a time. */
export const NO_TRANSACTION_LINE = '-- migrate: no-transaction'

const CONTRACT_LINE = /^--\s*contract\s*:\s*(.*?)\s*$/i
const GIT_SHA = /^[0-9a-f]{7,40}$/

export type TokenKind = 'word' | 'ident' | 'string' | 'number' | 'dollar' | 'punct'

export interface Token {
  kind: TokenKind
  /** Unquoted words are lower-cased; quoted identifiers keep their case; dollar tokens hold the body. */
  value: string
  /** 1-based line where the token starts. */
  line: number
  /** Offsets into the text the token came from. */
  start: number
  end: number
}

export interface Comment {
  text: string
  line: number
  /** A `--` comment (the directives are line comments). */
  lineComment: boolean
}

export interface Statement {
  tokens: Token[]
  /** The statement's source text, without the closing semicolon. */
  text: string
  line: number
}

/** Splits SQL into tokens and comments: strings, quoted identifiers, dollar quotes and nested block comments. */
export function tokenize(sql: string): { tokens: Token[]; comments: Comment[] } {
  const tokens: Token[] = []
  const comments: Comment[] = []
  let i = 0
  let line = 1
  const n = sql.length
  const advanceTo = (to: number) => {
    for (let k = i; k < to; k++) if (sql.charCodeAt(k) === 10) line++
    i = to
  }
  while (i < n) {
    const c = sql[i]!
    const next = sql[i + 1]
    if (c === '\n' || c === ' ' || c === '\t' || c === '\r' || c === '\f') {
      advanceTo(i + 1)
      continue
    }
    if (c === '-' && next === '-') {
      const endOfLine = sql.indexOf('\n', i)
      const to = endOfLine === -1 ? n : endOfLine
      comments.push({ text: sql.slice(i, to).trimEnd(), line, lineComment: true })
      advanceTo(to)
      continue
    }
    if (c === '/' && next === '*') {
      const startLine = line
      let depth = 1
      let k = i + 2
      while (k < n && depth > 0) {
        if (sql[k] === '/' && sql[k + 1] === '*') {
          depth++
          k += 2
        } else if (sql[k] === '*' && sql[k + 1] === '/') {
          depth--
          k += 2
        } else k++
      }
      comments.push({ text: sql.slice(i, k), line: startLine, lineComment: false })
      advanceTo(k)
      continue
    }
    const start = i
    const startLine = line
    // E'...' (backslash escapes), and the other prefixed strings (B'', X'', N'', U&'') read as plain strings.
    if ((c === 'e' || c === 'E') && next === "'") {
      const end = readQuoted(sql, i + 1, "'", true)
      tokens.push({ kind: 'string', value: sql.slice(i + 2, end - 1), line: startLine, start, end })
      advanceTo(end)
      continue
    }
    if (c === "'") {
      const end = readQuoted(sql, i, "'", false)
      tokens.push({ kind: 'string', value: sql.slice(i + 1, end - 1).replace(/''/g, "'"), line: startLine, start, end })
      advanceTo(end)
      continue
    }
    if (c === '"') {
      const end = readQuoted(sql, i, '"', false)
      tokens.push({ kind: 'ident', value: sql.slice(i + 1, end - 1).replace(/""/g, '"'), line: startLine, start, end })
      advanceTo(end)
      continue
    }
    if (c === '$') {
      const tag = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i, i + 66))
      if (tag) {
        const close = sql.indexOf(tag[0], i + tag[0].length)
        const end = close === -1 ? n : close + tag[0].length
        tokens.push({ kind: 'dollar', value: sql.slice(i + tag[0].length, close === -1 ? n : close), line: startLine, start, end })
        advanceTo(end)
        continue
      }
    }
    if (/[A-Za-z_\u0080-￿]/.test(c)) {
      let k = i + 1
      while (k < n && /[A-Za-z0-9_$\u0080-￿]/.test(sql[k]!)) k++
      tokens.push({ kind: 'word', value: sql.slice(i, k).toLowerCase(), line: startLine, start, end: k })
      advanceTo(k)
      continue
    }
    if (/[0-9]/.test(c)) {
      let k = i + 1
      while (k < n && /[0-9._eE]/.test(sql[k]!)) k++
      tokens.push({ kind: 'number', value: sql.slice(i, k), line: startLine, start, end: k })
      advanceTo(k)
      continue
    }
    tokens.push({ kind: 'punct', value: c, line: startLine, start, end: i + 1 })
    advanceTo(i + 1)
  }
  return { tokens, comments }
}

/** The offset just after a quoted run that starts at `from` (doubled quotes, and backslashes when `backslash`). */
function readQuoted(sql: string, from: number, quote: string, backslash: boolean): number {
  let k = from + 1
  while (k < sql.length) {
    const ch = sql[k]!
    if (backslash && ch === '\\') {
      k += 2
      continue
    }
    if (ch === quote) {
      if (sql[k + 1] === quote) {
        k += 2
        continue
      }
      return k + 1
    }
    k++
  }
  return sql.length
}

/** Splits SQL text into statements at top-level semicolons (`BEGIN ATOMIC … END` bodies stay whole). */
export function splitStatements(sql: string): Statement[] {
  const { tokens } = tokenize(sql)
  const out: Statement[] = []
  let current: Token[] = []
  let atomicDepth = 0
  const flush = (endOffset: number) => {
    if (current.length > 0) {
      out.push({ tokens: current, text: sql.slice(current[0]!.start, endOffset).trim(), line: current[0]!.line })
    }
    current = []
  }
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k]!
    if (t.kind === 'punct' && t.value === ';' && atomicDepth === 0) {
      flush(t.start)
      continue
    }
    if (t.kind === 'word') {
      if (t.value === 'atomic' && current.at(-1)?.kind === 'word' && current.at(-1)?.value === 'begin') atomicDepth++
      else if (atomicDepth > 0 && t.value === 'case') atomicDepth++
      else if (atomicDepth > 0 && t.value === 'end') atomicDepth--
    }
    current.push(t)
  }
  flush(sql.length)
  return out
}

/** A cursor over a statement's tokens. */
class Cursor {
  i = 0
  constructor(readonly tokens: Token[]) {}
  peek(offset = 0): Token | undefined {
    return this.tokens[this.i + offset]
  }
  isWord(...words: string[]): boolean {
    for (let k = 0; k < words.length; k++) {
      const t = this.tokens[this.i + k]
      if (!t || t.kind !== 'word' || t.value !== words[k]) return false
    }
    return true
  }
  /** Consumes the words when they come next. */
  eat(...words: string[]): boolean {
    if (!this.isWord(...words)) return false
    this.i += words.length
    return true
  }
  isPunct(value: string): boolean {
    const t = this.peek()
    return t?.kind === 'punct' && t.value === value
  }
  done(): boolean {
    return this.i >= this.tokens.length
  }
  /** A possibly qualified name (`a`, `"A"`, `public.a`); `public.` is dropped so both spellings match. */
  name(): string | undefined {
    const parts: string[] = []
    const first = this.peek()
    if (!first || (first.kind !== 'word' && first.kind !== 'ident')) return undefined
    parts.push(first.value)
    this.i++
    while (this.isPunct('.') && (this.peek(1)?.kind === 'word' || this.peek(1)?.kind === 'ident')) {
      parts.push(this.peek(1)!.value)
      this.i += 2
    }
    if (parts.length > 1 && parts[0] === 'public') parts.shift()
    return parts.join('.')
  }
}

/** Splits tokens at top-level commas (outside parentheses). */
function splitTopLevel(tokens: Token[]): Token[][] {
  const out: Token[][] = [[]]
  let depth = 0
  for (const t of tokens) {
    if (t.kind === 'punct' && t.value === '(') depth++
    if (t.kind === 'punct' && t.value === ')') depth--
    if (t.kind === 'punct' && t.value === ',' && depth === 0) out.push([])
    else out.at(-1)!.push(t)
  }
  return out.filter((part) => part.length > 0)
}

/** One statement the rules care about. */
export interface Change {
  kind: 'drop-table' | 'drop-column' | 'rename' | 'set-schema' | 'alter-type' | 'set-not-null' | 'create-index' | 'create-index-concurrently' | 'drop-index-concurrently' | 'reindex-concurrently' | 'other'
  /** `table`, `table.column` or `<object kind>:<name>`. */
  target: string
  /** Objects this target counts as new when they are in the created set. */
  newIf: string[]
  line: number
  /** For indexes: the index name (undefined when the statement names none) and whether it says IF EXISTS. */
  indexName?: string
  ifExists?: boolean
}

/** Objects a statement creates, as `table:<name>`, `column:<table>.<column>`, `<kind>:<name>`. */
export interface Analysis {
  created: string[]
  changes: Change[]
}

const CREATE_KINDS = new Set(['table', 'index', 'view', 'sequence', 'type', 'function', 'procedure', 'schema', 'domain', 'policy', 'trigger', 'extension', 'role', 'aggregate', 'collation', 'operator'])
const CONSTRAINT_WORDS = new Set(['constraint', 'primary', 'unique', 'check', 'foreign', 'exclude'])

/** What one statement creates and changes. `DO` bodies are read too; function bodies are not. */
export function analyzeStatement(statement: Statement): Analysis {
  const result: Analysis = { created: [], changes: [] }
  const c = new Cursor(statement.tokens)
  const first = c.peek()
  if (!first || first.kind !== 'word') return result

  if (first.value === 'do') {
    const body = statement.tokens.find((t) => t.kind === 'dollar' || t.kind === 'string')
    if (body) {
      const bodyTokens = tokenize(body.value).tokens.map((t) => ({ ...t, line: t.line + body.line - 1 }))
      for (const sub of subStatements(bodyTokens)) mergeAnalysis(result, analyzeStatement(sub))
    }
    return result
  }

  if (c.eat('create')) {
    c.eat('or', 'replace')
    c.eat('unique')
    while (c.eat('global') || c.eat('local') || c.eat('temporary') || c.eat('temp') || c.eat('unlogged') || c.eat('materialized') || c.eat('recursive') || c.eat('trusted') || c.eat('procedural')) {
      // modifiers
    }
    const kindToken = c.peek()
    if (!kindToken || kindToken.kind !== 'word') return result
    const kind = kindToken.value
    c.i++
    if (kind === 'index') {
      const concurrently = c.eat('concurrently')
      c.eat('if', 'not', 'exists')
      let indexName: string | undefined
      if (!c.isWord('on')) indexName = c.name()
      if (!c.eat('on')) return result
      c.eat('only')
      const table = c.name()
      if (!table) return result
      // An index lies in the schema of its table, and `create index` cannot name another one
      if (indexName) indexName = table.slice(0, table.lastIndexOf('.') + 1) + indexName
      if (indexName) result.created.push(`index:${indexName}`)
      result.changes.push({
        kind: concurrently ? 'create-index-concurrently' : 'create-index',
        target: table,
        newIf: [`table:${table}`],
        line: first.line,
        ...(indexName ? { indexName } : {}),
      })
      return result
    }
    if (!CREATE_KINDS.has(kind)) return result
    c.eat('if', 'not', 'exists')
    const name = c.name()
    if (name) result.created.push(`${kind}:${name}`)
    return result
  }

  if (c.eat('drop')) {
    if (c.eat('table')) {
      c.eat('if', 'exists')
      for (const part of splitTopLevel(statement.tokens.slice(c.i))) {
        const pc = new Cursor(part)
        const table = pc.name()
        if (table && !['cascade', 'restrict'].includes(table)) {
          result.changes.push({ kind: 'drop-table', target: table, newIf: [`table:${table}`], line: part[0]!.line })
        }
      }
      return result
    }
    if (c.eat('index')) {
      const concurrently = c.eat('concurrently')
      const ifExists = c.eat('if', 'exists')
      const indexName = c.name()
      result.changes.push({
        kind: concurrently ? 'drop-index-concurrently' : 'other',
        target: indexName ? `index:${indexName}` : 'index',
        newIf: [],
        line: first.line,
        ...(indexName ? { indexName } : {}),
        ifExists,
      })
      return result
    }
    return result
  }

  if (c.eat('reindex')) {
    if (statement.tokens.some((t) => t.kind === 'word' && t.value === 'concurrently')) {
      result.changes.push({ kind: 'reindex-concurrently', target: 'reindex', newIf: [], line: first.line })
    } else result.changes.push({ kind: 'other', target: 'reindex', newIf: [], line: first.line })
    return result
  }

  if (c.eat('alter')) {
    if (c.eat('table')) {
      c.eat('if', 'exists')
      c.eat('only')
      const table = c.name()
      if (!table) return result
      if (c.isPunct('*')) c.i++
      for (const action of splitTopLevel(statement.tokens.slice(c.i))) analyzeTableAction(table, action, result)
      return result
    }
    // ALTER <kind> [IF EXISTS] <name> … RENAME / SET SCHEMA (any other object).
    c.eat('materialized')
    const kindToken = c.peek()
    if (!kindToken || kindToken.kind !== 'word') return result
    const kind = kindToken.value
    c.i++
    c.eat('if', 'exists')
    const name = c.name() ?? kind
    const words = topLevelWords(statement.tokens.slice(c.i))
    const renameAt = words.indexOf('rename')
    if (renameAt >= 0) {
      result.changes.push({ kind: 'rename', target: `${kind}:${name}`, newIf: [`${kind}:${name}`], line: first.line })
    } else if (hasSequence(words, ['set', 'schema'])) {
      result.changes.push({ kind: 'set-schema', target: `${kind}:${name}`, newIf: [`${kind}:${name}`], line: first.line })
    }
    return result
  }
  return result
}

function analyzeTableAction(table: string, action: Token[], result: Analysis): void {
  const c = new Cursor(action)
  const line = action[0]!.line
  const tableNew = `table:${table}`
  if (c.eat('add')) {
    const explicit = c.eat('column')
    const t = c.peek()
    if (!explicit && t?.kind === 'word' && CONSTRAINT_WORDS.has(t.value)) return
    c.eat('if', 'not', 'exists')
    const column = c.name()
    if (column) result.created.push(`column:${table}.${column}`)
    return
  }
  if (c.eat('drop')) {
    const explicit = c.eat('column')
    const t = c.peek()
    if (!explicit && t?.kind === 'word' && ['constraint', 'default', 'not', 'identity', 'expression'].includes(t.value)) return
    c.eat('if', 'exists')
    const column = c.name()
    if (column) result.changes.push({ kind: 'drop-column', target: `${table}.${column}`, newIf: [tableNew, `column:${table}.${column}`], line })
    return
  }
  if (c.eat('rename')) {
    if (c.eat('to')) {
      result.changes.push({ kind: 'rename', target: table, newIf: [tableNew], line })
      return
    }
    if (c.eat('constraint')) {
      const constraint = c.name()
      result.changes.push({ kind: 'rename', target: `${table} constraint ${constraint ?? ''}`.trim(), newIf: [tableNew], line })
      return
    }
    c.eat('column')
    const column = c.name()
    result.changes.push({ kind: 'rename', target: `${table}.${column ?? ''}`, newIf: [tableNew, `column:${table}.${column}`], line })
    return
  }
  if (c.eat('set', 'schema')) {
    result.changes.push({ kind: 'set-schema', target: table, newIf: [tableNew], line })
    return
  }
  if (c.eat('alter')) {
    c.eat('column')
    const column = c.name()
    if (!column) return
    const newIf = [tableNew, `column:${table}.${column}`]
    if (c.isWord('type') || c.isWord('set', 'data', 'type')) {
      result.changes.push({ kind: 'alter-type', target: `${table}.${column}`, newIf, line })
    } else if (c.isWord('set', 'not', 'null')) {
      result.changes.push({ kind: 'set-not-null', target: `${table}.${column}`, newIf, line })
    }
  }
}

/** Words outside parentheses. */
function topLevelWords(tokens: Token[]): string[] {
  const out: string[] = []
  let depth = 0
  for (const t of tokens) {
    if (t.kind === 'punct' && t.value === '(') depth++
    else if (t.kind === 'punct' && t.value === ')') depth--
    else if (depth === 0 && t.kind === 'word') out.push(t.value)
  }
  return out
}

function hasSequence(words: string[], seq: string[]): boolean {
  for (let k = 0; k + seq.length <= words.length; k++) if (seq.every((w, j) => words[k + j] === w)) return true
  return false
}

/** In a PL/pgSQL body: each `create`, `alter`, `drop` or `reindex` up to the next semicolon is a statement. */
function subStatements(tokens: Token[]): Statement[] {
  const out: Statement[] = []
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k]!
    if (t.kind !== 'word' || !['create', 'alter', 'drop', 'reindex'].includes(t.value)) continue
    const prev = tokens[k - 1]
    // `execute 'drop …'` is a string, never a word here; skip words that continue an expression (`x.alter`).
    if (prev?.kind === 'punct' && prev.value === '.') continue
    const body: Token[] = []
    for (let j = k; j < tokens.length; j++) {
      const s = tokens[j]!
      if (s.kind === 'punct' && s.value === ';') break
      body.push(s)
    }
    out.push({ tokens: body, text: '', line: t.line })
    k += body.length - 1
  }
  return out
}

function mergeAnalysis(into: Analysis, from: Analysis): void {
  into.created.push(...from.created)
  into.changes.push(...from.changes)
}

export interface RuleFile {
  file: string
  id: number
  sql: string
  sha256: string
}

/** A file's `-- contract:` values (top-level line comments only). */
export function contractReleases(sql: string): string[] {
  const out: string[] = []
  for (const comment of tokenize(sql).comments) {
    if (!comment.lineComment) continue
    const m = CONTRACT_LINE.exec(comment.text)
    if (m) out.push(m[1]!)
  }
  return out
}

/** Whether the file's first line is the no-transaction line. */
export function isNoTransaction(sql: string): boolean {
  return sql.replace(/^﻿/, '').split(/\r?\n/, 1)[0]!.trim() === NO_TRANSACTION_LINE
}

/**
 * Problems with a no-transaction file's statements (also checked by `migrate up`, which refuses the file): only
 * concurrent index statements, each created index named and dropped first with IF EXISTS. Empty when it is fine
 * or when the file is not a no-transaction file.
 */
export function noTransactionProblems(file: string, sql: string): string[] {
  const problems: string[] = []
  const lines = sql.split(/\r?\n/)
  const directiveAt = lines.findIndex((l) => l.trim() === NO_TRANSACTION_LINE)
  if (directiveAt > 0) problems.push(`${file}:${directiveAt + 1}: "${NO_TRANSACTION_LINE}" must be the first line of the file`)
  if (!isNoTransaction(sql)) return problems
  const statements = splitStatements(sql)
  if (statements.length === 0) problems.push(`${file}: a no-transaction file needs at least one statement`)
  const droppedFirst = new Set<string>()
  for (const statement of statements) {
    const changes = analyzeStatement(statement).changes
    const change = changes.length === 1 ? changes[0] : undefined
    const where = `${file}:${statement.line}`
    if (change?.kind === 'drop-index-concurrently') {
      if (change.indexName && change.ifExists) droppedFirst.add(change.indexName)
      continue
    }
    if (change?.kind === 'reindex-concurrently') continue
    if (change?.kind === 'create-index-concurrently') {
      if (!change.indexName) problems.push(`${where}: name the index, so the file can drop it first when it runs again`)
      else if (!droppedFirst.has(change.indexName)) {
        problems.push(
          `${where}: put "drop index concurrently if exists ${change.indexName};" before this statement: a failed concurrent build leaves an invalid index, and the file runs again from the top`,
        )
      }
      continue
    }
    problems.push(`${where}: a no-transaction file may hold only CREATE INDEX CONCURRENTLY, DROP INDEX CONCURRENTLY and REINDEX … CONCURRENTLY (found: ${snippet(statement.text)})`)
  }
  return problems
}

export interface ExpandContractOptions {
  /** The base commit's migration files (file name → sha256). Files there with the same content are not checked. */
  base?: Map<string, string>
  /** Git SHAs with a successful production deployment; undefined when the list was not given. */
  productionReleases?: string[]
  /** Defaults to FIRST_CHECKED_MIGRATION. */
  firstChecked?: number
}

export interface ExpandContractReport {
  /** Rule violations (verify exits 1). */
  problems: string[]
  /** The migration files themselves are wrong against the base commit (verify exits 2). */
  fileProblems: string[]
  notes: string[]
  /** Files the rules were applied to. */
  checked: string[]
}

const RULE_TEXT: Record<string, string> = {
  'drop-table': 'DROP TABLE',
  'drop-column': 'DROP COLUMN',
  rename: 'ALTER … RENAME',
  'set-schema': 'ALTER … SET SCHEMA',
  'alter-type': 'ALTER COLUMN … TYPE',
  'set-not-null': 'SET NOT NULL',
}

/** Applies the rules to the files of this change, in order. */
export function checkExpandContract(files: RuleFile[], options: ExpandContractOptions = {}): ExpandContractReport {
  const report: ExpandContractReport = { problems: [], fileProblems: [], notes: [], checked: [] }
  const firstChecked = options.firstChecked ?? FIRST_CHECKED_MIGRATION
  const names = new Set(files.map((f) => f.file))
  if (options.base) {
    for (const baseFile of [...options.base.keys()].sort()) {
      if (!names.has(baseFile)) report.fileProblems.push(`${baseFile} is in the base commit but not here: applied migrations are never deleted or renamed`)
    }
  }
  const created = new Set<string>()
  for (const f of [...files].sort((a, b) => a.id - b.id)) {
    const baseSha = options.base?.get(f.file)
    if (baseSha !== undefined) {
      if (baseSha !== f.sha256) report.fileProblems.push(`${f.file} differs from the base commit's copy: a merged migration never changes; add a new file instead`)
      continue
    }
    if (f.id < firstChecked) continue
    report.checked.push(f.file)
    report.problems.push(...noTransactionProblems(f.file, f.sql))
    const noTransaction = isNoTransaction(f.sql)
    const contracts = contractReleases(f.sql)
    const violations: string[] = []
    for (const statement of splitStatements(f.sql)) {
      const analysis = analyzeStatement(statement)
      for (const change of analysis.changes) {
        const isNew = change.newIf.some((key) => created.has(key))
        const where = `${f.file}:${change.line}`
        if (change.kind === 'create-index' && !isNew) {
          report.problems.push(
            `${where}: CREATE INDEX on ${change.target}, a table that already exists, blocks its writes for the whole build; use CREATE INDEX CONCURRENTLY in a file that starts with "${NO_TRANSACTION_LINE}"`,
          )
        } else if ((change.kind === 'create-index-concurrently' || change.kind === 'drop-index-concurrently' || change.kind === 'reindex-concurrently') && !noTransaction) {
          report.problems.push(`${where}: CONCURRENTLY cannot run inside a transaction; put this statement in its own file that starts with "${NO_TRANSACTION_LINE}"`)
        } else if (RULE_TEXT[change.kind] && !isNew) {
          violations.push(`${where}: ${RULE_TEXT[change.kind]} on ${change.target}`)
        }
      }
      for (const key of analysis.created) created.add(key)
    }
    if (violations.length === 0) continue
    if (contracts.length === 0) {
      for (const v of violations) {
        report.problems.push(
          `${v} breaks the release that is still serving (and the one a rollback brings back); expand first, and contract in a later release with a "-- contract: <git sha of the release where the code stopped using it>" line once that release is in production`,
        )
      }
      continue
    }
    for (const release of contracts) {
      if (!GIT_SHA.test(release)) {
        report.problems.push(`${f.file}: "-- contract: ${release}" must name a git commit (7 to 40 lower-case hex digits)`)
        continue
      }
      if (!options.productionReleases) {
        report.notes.push(`${f.file}: contract release ${release} is not confirmed here (no --production-releases list given); CI confirms it against the production deployments`)
        continue
      }
      if (!options.productionReleases.some((sha) => sha.startsWith(release))) {
        report.problems.push(
          `${f.file}: contract release ${release} has no successful production deployment (${options.productionReleases.length} known); ${violations.length === 1 ? 'its change waits' : 'its changes wait'} until that release is in production`,
        )
      }
    }
  }
  return report
}

/** The base commit's migration files: name → sha256 (no other check; the base passed when it merged). */
export function readBaseFiles(dir: string): Map<string, string> {
  if (!existsSync(dir)) throw new Error(`base migrations folder not found: ${dir}`)
  const out = new Map<string, string>()
  for (const file of readdirSync(dir).sort()) {
    if (!file.endsWith('.sql')) continue
    out.set(file, createHash('sha256').update(readFileSync(join(dir, file), 'utf8')).digest('hex'))
  }
  return out
}

/**
 * The production release list written by scripts/deploy/production-releases.ts: `{ "releases": ["<sha>", …] }` or a
 * plain array. Throws on anything else, so a broken download never reads as "nothing in production".
 */
export function parseProductionReleases(text: string): string[] {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('the production release list is not JSON')
  }
  const list = Array.isArray(data) ? data : (data as { releases?: unknown } | null)?.releases
  if (!Array.isArray(list)) throw new Error('the production release list has no "releases" array')
  for (const sha of list) {
    if (typeof sha !== 'string' || !/^[0-9a-f]{40}$/.test(sha)) throw new Error(`the production release list holds ${JSON.stringify(sha)}, which is not a full git sha`)
  }
  return list as string[]
}

function snippet(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > 60 ? `${flat.slice(0, 57)}...` : flat
}
