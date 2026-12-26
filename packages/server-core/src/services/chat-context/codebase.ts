/**
 * `#codebase`: the code most relevant to the message, found with the local codebase index of
 * the session's project folder (symbol + keyword search, offline, kept current by a file
 * watcher; see @nexgile/shared/codebase-index).
 *
 * `#codebase` searches with the rest of the message; `#codebase <symbol>` (or a quoted query)
 * searches for that only. The `#` menu shows the index status and the argument picker suggests
 * symbols from the index.
 *
 * In a cloud workspace the folder is one of a connected repository: its index starts with the folders the
 * project chose, and what it has no room for is found in the repository's own, larger index (`hosted-code.ts`). That
 * one also answers while the folder's own index is still built for the first time (`OWN_INDEX_WAIT_MS`).
 */

import { basename, dirname, join, resolve } from 'node:path'
import { fileExtension, getCodebaseIndex, isDatabaseCode, type CodebaseIndex, type CodebaseSearchHit, type CodebaseSearchResult, type CodebaseSymbolMatch } from '@nexgile/shared/codebase-index'
import { isExportLanguage } from '@nexgile/shared/codebase-index/readers'
import type { ChatContextArgumentSuggestion, ChatContextStatus, ResolvedChatContext } from '@nexgile/shared/protocol'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { hitsHere, hostedCode, mergeResults, type HostedFolderIndex } from './hosted-code'
import type { ContextIgnore } from './ignore'

export interface CodebaseContextOptions {
  /** Most snippets added */
  maxHits?: number
  /** Most characters of code in total */
  maxChars?: number
  /**
   * The agent ignore files. The index skips `.nexgileignore` matches itself, but not the global
   * ignore file or the `agentIgnoreFiles` setting, so results are checked again here.
   */
  ignore?: ContextIgnore
  /** Instead of `OWN_INDEX_WAIT_MS` (tests) */
  ownIndexWaitMs?: number
}

/**
 * How long a question waits for the first build of the folder's own index when the repository's index could answer it.
 * 20,000 files take half a minute on a small runner, as long as the composer waits for an answer at all.
 */
const OWN_INDEX_WAIT_MS = 5_000

/** A file of the index (path relative to `folder`) the ignore files exclude. */
function excludedFromIndex(ignore: ContextIgnore | undefined, folder: string, path: string): boolean {
  return !!ignore?.checkRead(join(folder, path), false)
}

const FENCE_LANGUAGE: Record<string, string> = {
  ts: 'ts', tsx: 'tsx', mts: 'ts', cts: 'ts', js: 'js', jsx: 'jsx', mjs: 'js', cjs: 'js',
  py: 'python', pyi: 'python', go: 'go', rs: 'rust', java: 'java', kt: 'kotlin', kts: 'kotlin',
  cs: 'csharp', swift: 'swift', scala: 'scala', dart: 'dart', rb: 'ruby', php: 'php',
  c: 'c', h: 'c', cc: 'cpp', cpp: 'cpp', cxx: 'cpp', hpp: 'cpp', m: 'objectivec', mm: 'objectivec',
  sh: 'bash', bash: 'bash', zsh: 'bash', fish: 'fish', ps1: 'powershell',
  graphql: 'graphql', gql: 'graphql', graphqls: 'graphql', gqls: 'graphql', proto: 'protobuf', html: 'html', css: 'css', scss: 'scss',
  less: 'less', json: 'json', jsonc: 'jsonc', yaml: 'yaml', yml: 'yaml', toml: 'toml', xml: 'xml',
  vb: 'vb', cshtml: 'razor', vbhtml: 'razor', razor: 'razor', aspx: 'html', ascx: 'html', master: 'html', xaml: 'xml',
  config: 'xml', settings: 'xml', resx: 'xml', edmx: 'xml', csproj: 'xml', vbproj: 'xml', fsproj: 'xml', sqlproj: 'xml', props: 'xml', targets: 'xml', slnx: 'xml', slnf: 'json',
  jsp: 'html', jspx: 'xml', jspf: 'html', tag: 'html', tagx: 'xml', tagf: 'html', gsp: 'html', tld: 'xml', xhtml: 'html', ftl: 'html', ftlh: 'html', ftlx: 'xml',
  vm: 'html', vtl: 'html', erb: 'erb', ejs: 'html', haml: 'haml', slim: 'slim', pug: 'pug', hbs: 'handlebars', handlebars: 'handlebars',
  mustache: 'handlebars', j2: 'jinja', jinja: 'jinja', jinja2: 'jinja', njk: 'jinja', twig: 'twig', liquid: 'liquid', cfm: 'html', cfc: 'html',
  md: 'markdown', mdx: 'mdx', vue: 'vue', svelte: 'svelte', lua: 'lua', r: 'r', ex: 'elixir', exs: 'elixir',
}

function fenceLanguage(path: string): string {
  const extension = fileExtension(path)
  return FENCE_LANGUAGE[extension] ?? (extension === 'sql' || isDatabaseCode(path) ? 'sql' : '')
}

/** A fence longer than any backtick run inside the code. */
function fenceFor(text: string): string {
  let longest = 2
  for (const match of text.matchAll(/`{3,}/g)) longest = Math.max(longest, match[0].length)
  return '`'.repeat(longest + 1)
}

const HALF_WORDS = { spec: 'specification', body: 'body', page: 'page', code: 'code file' } as const

/** Each line with its number in the file: a model that has to count from the passage's first line is often one off. A last `…` says that the passage was cut. */
function numbered(hit: CodebaseSearchHit): string {
  const lines = hit.text.split('\n')
  return lines.map((line, i) => (line === '…' && i === lines.length - 1 ? line : `${hit.textLines?.[i] ?? hit.startLine + i}: ${line}`)).join('\n')
}

function formatHit(hit: CodebaseSearchHit): string {
  // A passage begins before what it defines (imports, comments): without its own line a symbol is said to be on the passage's first
  const line = (i: number) => (hit.symbolLines?.[i] === undefined || hit.inWords ? '' : `line ${hit.symbolLines[i]}: `)
  const symbols = hit.symbols.length > 0 ? ` (${hit.symbols.slice(0, 4).map((symbol, i) => line(i) + symbol).join(', ')})` : ''
  const fence = fenceFor(hit.text)
  // A package's specification and body, a page and its code are two halves: where the one that was not found is
  const related = (hit.related ?? []).map(r => `The ${HALF_WORDS[r.half]} of ${r.name}: ${r.path}:${r.line}\n`).join('')
  // The passage is shown converted; who changes the file has to write its character set again (CIX-9)
  const charset = hit.charset ? `The file is in ${hit.charset}, not in UTF-8. Keep that when you change it.\n` : ''
  // A process or a decision table is shown in words, with the lines of the file (CIX-8); a platform's export has only the lines of its words (DBR-9)
  const words = hit.inWords ? `This says in words what the file holds (${hit.inWords}); the lines are those of ${isExportLanguage(hit.inWords) ? 'these words, not of the file' : 'the file'}.\n` : ''
  const text = hit.inWords ? hit.text : numbered(hit)
  return `### ${hit.path}:${hit.startLine}-${hit.endLine}${symbols}\n${related}${charset}${words}${fence}${hit.inWords ? 'markdown' : fenceLanguage(hit.path)}\n${text}\n${fence}`
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`
}

/**
 * The folder #codebase may index: the session's working directory, unless that is the
 * session's own data folder (`…/sessions/<id>`, used when no project folder was chosen).
 */
export function codebaseFolder(workingDirectory: string | undefined, sessionId: string | undefined): string | undefined {
  if (!workingDirectory) return undefined
  const dir = resolve(workingDirectory)
  if (sessionId && basename(dir) === sessionId && basename(dirname(dir)) === 'sessions') return undefined
  return dir
}

/** The message without its `#tokens`: what `#codebase` searches with when it has no argument. */
export function codebaseQueryFromMessage(message: string | undefined): string {
  return (message ?? '').replace(/(^|[\s(])#[a-z][\w-]*/gi, '$1').replace(/\s+/g, ' ').trim()
}

/** The index of the session's folder, with the folders that come first in its repository and its code page. */
function indexOf(folder: string): CodebaseIndex {
  const index = getCodebaseIndex(folder)
  const first = hostedCode()?.firstFolders(folder)
  const reading = hostedCode()?.reading(folder)
  const isNew = [first && index.setAreas({ first, open: [] }), reading && index.setCodeRules({ choices: [], ...reading })].includes(true)
  // An index that is built moves files in and out for them: until then it answers from what it has
  if (isNew && index.status().state === 'ready') void index.refresh().catch(() => {})
  return index
}

/** The larger index of the folder's repository, once the folder's own had no room for all files. */
const besideOf = (index: CodebaseIndex, folder: string): HostedFolderIndex | null =>
  index.status().truncated ? (hostedCode()?.beside(folder) ?? null) : null

/** Whether the folder's own index is built within `ms`. A build that failed says so in the search. */
async function builtWithin(index: CodebaseIndex, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<false>(done => { timer = setTimeout(() => done(false), ms) })
  try {
    return await Promise.race([index.ensureReady().then(() => true, () => true), late])
  } finally {
    clearTimeout(timer)
  }
}

/** Keys and passwords in the code of a connected repository are masked, as in every other search of it. */
function masked(found: CodebaseSearchResult, folder: string): CodebaseSearchResult {
  if (!hostedCode()?.firstFolders(folder)) return found
  return { ...found, hits: found.hits.map(hit => ({ ...hit, text: redactSecretsInText(hit.text) })) }
}

const NOTHING_FOUND: CodebaseSearchResult = { hits: [], otherFiles: [], terms: [] }

/** Folders named in the sentence about the index. */
const NAMED_AREAS = 10

export async function resolveCodebaseContext(
  argument: string | undefined,
  message: string | undefined,
  folder: string | undefined,
  options: CodebaseContextOptions = {},
): Promise<ResolvedChatContext> {
  if (!folder) throw new Error('This session has no project folder. Choose one to search its code with #codebase')
  const query = argument?.trim() || codebaseQueryFromMessage(message)
  if (!query) throw new Error('Write what to look for after #codebase, for example #codebase parseConfig')

  const index = indexOf(folder)
  const maxHits = options.maxHits ?? 8
  const ignore = options.ignore?.active ? options.ignore : undefined
  // Room for hits the ignore files remove
  const limits = { maxHits: ignore ? maxHits * 3 : maxHits, maxChars: options.maxChars ?? 24_000, maxHitsPerFile: 2 }
  // While the folder's own index is built for the first time, the repository's answers alone
  const alone = index.status().state === 'ready' ? null : (hostedCode()?.beside(folder) ?? null)
  const early = alone !== null && !(await builtWithin(index, options.ownIndexWaitMs ?? OWN_INDEX_WAIT_MS))
  const own = early ? NOTHING_FOUND : masked(await index.search(query, limits), folder)
  const beside = early ? alone : besideOf(index, folder)
  const searched = beside
    ? mergeResults(own, await hitsHere(await beside.search(query, { ...limits, only: path => early || !index.has(path) }), beside.root, folder), limits)
    : own
  const result = ignore
    ? {
        ...searched,
        hits: searched.hits
          .filter(hit => !excludedFromIndex(ignore, folder, hit.path))
          .slice(0, maxHits)
          .map(hit => (hit.related ? { ...hit, related: hit.related.filter(r => !excludedFromIndex(ignore, folder, r.path)) } : hit)),
        otherFiles: searched.otherFiles.filter(file => !excludedFromIndex(ignore, folder, file)),
      }
    : searched
  const status = index.status()
  const held = beside?.held
  const coverage = held && held.files < held.total
    ? `${held.files.toLocaleString('en-US')} of ${held.total.toLocaleString('en-US')} files${held.areas.length > 0 ? `, chosen by area: ${held.areas.slice(0, NAMED_AREAS).join(', ')}${held.areas.length > NAMED_AREAS ? ' and more' : ''}` : ''}, the others are not indexed`
    : `${(held?.files ?? status.fileCount).toLocaleString('en-US')} indexed files${status.truncated && !held ? ', the folder is larger than the index limit so some files are not indexed' : ''}`
  if (result.hits.length === 0) {
    throw new Error(`No code in ${basename(folder) || folder} matches ${argument ? `"${argument}"` : 'this message'} (${coverage})`)
  }

  const files = new Set(result.hits.map(hit => hit.path))
  const parts = [
    `Code from ${folder} that matches ${argument ? `"${argument}"` : 'the message'}, found by the local codebase index (symbol and keyword search over ${coverage}). Paths are relative to that folder. The number before each line of code is its line in the file and not part of the code. The matches can be incomplete: read the files with your tools before relying on or changing code that is not shown.`,
    ...result.hits.map(formatHit),
  ]
  if (result.otherFiles.length > 0) {
    parts.push(`Other files that may be relevant:\n${result.otherFiles.map(file => `- ${file}`).join('\n')}`)
  }
  return {
    label: `codebase${argument ? `: ${argument}` : ''} (${plural(result.hits.length, 'snippet')}, ${plural(files.size, 'file')})`,
    body: parts.join('\n\n'),
    attrs: { path: folder, ...(argument ? { query: argument } : {}), language: 'markdown' },
  }
}

/** Index state for the `#` menu. Asking builds the index in the background, so the first send does not wait. */
export function codebaseStatus(folder: string | undefined): ChatContextStatus {
  if (!folder) return { state: 'unavailable', reason: 'no-working-directory' }
  const index = indexOf(folder)
  void index.ensureReady().catch(() => {})
  const status = index.status()
  return {
    state: status.state === 'ready' ? 'ready' : status.state === 'error' ? 'error' : 'preparing',
    itemCount: Math.max(status.fileCount, besideOf(index, folder)?.held?.files ?? 0),
    truncated: status.truncated,
    ...(status.error ? { error: status.error } : {}),
  }
}

/** What a suggested symbol is: `function`, `package body`, `trigger on employees`, `procedure in payroll_api`. */
function kindOf(symbol: CodebaseSymbolMatch): string {
  const half = symbol.half === 'body' ? ' body' : symbol.half === 'spec' && symbol.kind === 'package' ? ' specification' : ''
  return `${symbol.kind}${half}${symbol.of ? ` ${symbol.kind === 'trigger' ? 'on' : symbol.kind === 'handler' ? 'of' : 'in'} ${symbol.of}` : ''}`
}

/** Symbols from the index matching what was typed after `#codebase`. */
export async function suggestCodebaseArguments(folder: string | undefined, query: string, limit = 20, ignore?: ContextIgnore): Promise<ChatContextArgumentSuggestion[]> {
  if (!folder || !query.trim()) return []
  const active = ignore?.active ? ignore : undefined
  const index = indexOf(folder)
  const most = active ? limit * 3 : limit
  const own = await index.searchSymbols(query, most)
  const more = besideOf(index, folder)?.symbols(query, most, path => !index.has(path)) ?? []
  // The best of both in turn; a name typed in full comes first wherever it is
  const typed = query.trim().toLowerCase()
  const symbols = [...own.map((symbol, i) => ({ symbol, at: i })), ...more.map((symbol, i) => ({ symbol, at: i + 0.5 }))]
    .map(({ symbol, at }) => ({ symbol, at: symbol.name.toLowerCase() === typed ? at - most : at }))
    .sort((a, b) => a.at - b.at)
    .map(({ symbol }) => symbol)
    .filter(symbol => !excludedFromIndex(active, folder, symbol.path))
    .slice(0, limit)
  return symbols.map(symbol => ({
    value: symbol.name,
    label: symbol.name,
    detail: `${kindOf(symbol)} · ${symbol.path}:${symbol.line}`,
  }))
}
