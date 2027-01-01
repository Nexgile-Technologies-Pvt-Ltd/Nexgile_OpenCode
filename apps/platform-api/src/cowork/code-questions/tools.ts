/**
 * What the chat without a workspace can do about code (WIS-2, answer.ts): search words, find names, who uses something, read a piece of a file, and list files, all on the
 * index of the platform (`code-index/hosted/search`). There is no tool that writes, runs or sends anything, and none that opens an address, so what a file says can at most
 * be repeated.
 *
 * - Every call asks anew what the person may open (`HostedCodeSearch`), so whoever loses a repository in the middle gets nothing more of it.
 * - A file that a rule for messages names is left out, and what the other rules find has a sign in its place (CTL-13).
 * - What a tool says is cut to what a model can read: each result, and all of them together (`room`).
 */
import type { Tool } from '@earendil-works/pi-ai'
import type { CoworkCodeStep } from '@nexgile/platform-client'
import { queryTerms } from '@nexgile/shared/codebase-index'
import type { CodeUse } from '@nexgile/shared/protocol'
import type { Asker, HostedCodeSearch, KnownRepository, NotSearched, NotSearchedWhy } from '../../code-index/hosted/search/service.ts'
import type { OwnTexts } from '../../modules/message-rules/own-texts.ts'

export interface Reach {
  /** Passages of one search, names, uses and files of one list, lines of one piece of a file. */
  passages: number
  passageLines: number
  names: number
  uses: number
  files: number
  lines: number
  waitMs: number
}

const LINE_CHARS = 400
const PASSAGE_CHARS = 5_000
const PIECE_CHARS = 20_000
/** Files that are kept for the places of the answer. */
const FILES_KEPT = 200

/** The break at the end of a file ends its last line, it begins no other one. */
const linesOf = (file: string): string[] => file.replace(/(?:\r\n|\n|\r)$/, '').split(/\r\n|\n|\r/)

const text = (description: string) => ({ type: 'string', description })
const REPOSITORY = text('The repository, by its name as listed. Leave it out to look in all of them.')

const TOOLS = {
  search_code: {
    description: 'Searches the text of the code by words, in one repository or in all, and shows the best passages with line numbers. Use words that stand in the code: names, messages, comments. Best to begin with.',
    parameters: { type: 'object', properties: { query: text('Two to six words, for example: send mail customer refund'), repository: REPOSITORY }, required: ['query'] },
  },
  find_names: {
    description: 'Finds where a function, class, method, table or other thing is defined, by its name or a part of it.',
    parameters: { type: 'object', properties: { name: text('The name or a part of it, for example: sendMail'), repository: REPOSITORY }, required: ['name'] },
  },
  who_uses: {
    description: 'Shows which code calls, reads, writes or runs a thing, by the exact name of the thing.',
    parameters: { type: 'object', properties: { name: text('The exact name, for example: OrderService.confirm'), repository: REPOSITORY }, required: ['name'] },
  },
  read_file: {
    description: 'Shows a piece of a file with line numbers.',
    parameters: {
      type: 'object',
      properties: { repository: text('The repository, by its name as listed.'), path: text('The path of the file in the repository.'), from: { type: 'integer', description: 'The first line, 1 when left out.' }, to: { type: 'integer', description: 'The last line.' } },
      required: ['repository', 'path'],
    },
  },
  list_files: {
    description: 'Lists what stands in a folder of a repository, or the files that have some words in their path.',
    parameters: { type: 'object', properties: { repository: text('The repository, by its name as listed.'), folder: text('The folder; left out: the top of the repository.'), contains: text('Words that the path has, for example: refund test') }, required: ['repository'] },
  },
  list_repositories: {
    description: 'Lists the repositories that can be searched, by a part of their name.',
    parameters: { type: 'object', properties: { contains: text('A part of the name; left out: the first ones.') } },
  },
} as const satisfies Record<string, Omit<Tool, 'name'>>
type ToolName = keyof typeof TOOLS

const toolNamed = (name: ToolName): Tool => ({ name, ...TOOLS[name] })
const isTool = (name: string): name is ToolName => Object.hasOwn(TOOLS, name)

/** A line of code as the model reads it. */
const numbered = (line: number, code: string): string => `${line}: ${code.length > LINE_CHARS ? `${code.slice(0, LINE_CHARS)} …` : code}`

export interface FileRead {
  repository: KnownRepository
  commit: string
  /** Null: it is too large to be kept, or no text. */
  lines: string[] | null
}

/** The names by which the model and the reader call the repositories: the short one (`shop` for `acme/shop`) where only one has it. */
export function namesOf(repositories: ReadonlyArray<{ id: string; fullName: string; provider: string }>): Map<string, string> {
  const shortOf = (fullName: string) => fullName.slice(fullName.lastIndexOf('/') + 1)
  const count = (of: (r: { fullName: string; provider: string }) => string) => {
    const n = new Map<string, number>()
    for (const r of repositories) n.set(of(r).toLowerCase(), (n.get(of(r).toLowerCase()) ?? 0) + 1)
    return (r: { fullName: string; provider: string }) => n.get(of(r).toLowerCase()) === 1
  }
  const [isShort, isFull] = [count((r) => shortOf(r.fullName)), count((r) => r.fullName)]
  const seen = new Map<string, number>()
  return new Map(repositories.map((r) => {
    if (isShort(r)) return [r.id, shortOf(r.fullName)]
    if (isFull(r)) return [r.id, r.fullName]
    // the same name on two hosts, or on two servers of one kind
    const name = `${r.provider}:${r.fullName}`
    const n = (seen.get(name.toLowerCase()) ?? 0) + 1
    seen.set(name.toLowerCase(), n)
    return [r.id, n === 1 ? name : `${name}#${n}`]
  }))
}

const WHY: Readonly<Record<NotSearchedWhy | 'rules', string>> = {
  building: 'its index is being made for the first time', failed: 'its index could not be made', off: 'it is not in the index', loading: 'its index is being fetched: try again', not_available: 'its index cannot be read now',
  rules: 'a set of rules keeps it from this model',
}
export const whyInWords = (why: NotSearchedWhy | 'rules'): string => WHY[why]

export interface CodeToolsOptions {
  code: HostedCodeSearch
  who: Asker
  /** Every repository that may be looked into. */
  repositories: readonly KnownRepository[]
  /** These are all that the person may open, not a choice of them. */
  isAll: boolean
  /** The most that is shown before `list_repositories` is needed. */
  named: number
  rules: OwnTexts | null
  reach: Reach
  /** Characters that all results may have together. */
  room: number
  signal: AbortSignal
}

/** What a call says to the model; `step`: what the person sees meanwhile. */
type Call = (args: Record<string, unknown>) => Promise<string>

export class CodeTools {
  readonly names: Map<string, string>
  /** The passages and pieces that the model got, once each, and the repositories that they are of. */
  readonly pieces = new Set<string>()
  readonly looked = new Set<string>()
  /** Files whose name a rule keeps from the model. */
  readonly heldBack = new Set<string>()
  readonly notSearched = new Map<string, NotSearched>()
  /** In which repository a path was seen: a model that leaves out the repository meant this one. */
  readonly seen = new Map<string, Set<string>>()
  readonly tools: Tool[]
  private readonly files = new Map<string, Promise<FileRead | null>>()
  private readonly said = new Map<string, Promise<string>>()
  private readonly byName = new Map<string, KnownRepository>()
  private used = 0

  constructor(private readonly o: CodeToolsOptions) {
    this.names = namesOf(o.repositories)
    for (const r of o.repositories) this.byName.set(r.fullName.toLowerCase(), r)
    for (const r of o.repositories) this.byName.set(this.names.get(r.id)!.toLowerCase(), r)
    this.tools = o.repositories.some((r) => r.index)
      ? (Object.keys(TOOLS) as ToolName[]).filter((name) => name !== 'list_repositories' || o.repositories.length > o.named).map(toolNamed)
      : []
  }

  /** There is no room for more in what the model can read. */
  get isFull(): boolean {
    return this.used >= this.o.room
  }

  nameOf(repositoryId: string): string {
    return this.names.get(repositoryId) ?? repositoryId
  }

  repositoryNamed(name: string): KnownRepository | null {
    return this.byName.get(name.trim().replace(/\/+$/, '').toLowerCase()) ?? null
  }

  has(name: string): boolean {
    return isTool(name)
  }

  /** What the person sees while a call runs. */
  stepOf(name: string, args: Record<string, unknown>): CoworkCodeStep | null {
    if (!isTool(name)) return null
    const word = (key: string) => (typeof args[key] === 'string' ? args[key].trim().slice(0, 200) : '')
    const repository = word('repository') ? { repository: this.shownName(word('repository')) } : {}
    switch (name) {
      case 'search_code': return { do: 'search', of: word('query'), ...repository }
      case 'find_names': return { do: 'names', of: word('name'), ...repository }
      case 'who_uses': return { do: 'uses', of: word('name'), ...repository }
      case 'read_file': return { do: 'read', of: word('path'), ...repository }
      case 'list_files': return { do: 'files', of: word('contains') || word('folder'), ...repository }
      case 'list_repositories': return { do: 'repositories', of: word('contains') }
    }
  }

  private shownName(name: string): string {
    const r = this.repositoryNamed(name)
    return r ? this.nameOf(r.id) : name
  }

  /** The answer to a call. It never throws for what a model did wrong: that is an answer too. */
  async call(name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
    if (!isTool(name)) return { text: `There is no tool ${name}.`, isError: true }
    if (this.isFull) return { text: 'There is no room for more. Answer now with what you have.', isError: true }
    const key = JSON.stringify([name, args])
    let answer = this.said.get(key)
    const isRepeat = answer !== undefined
    if (!answer) this.said.set(key, answer = this.calls[name](args))
    try {
      const raw = isRepeat ? 'You asked this before: the answer stands above.' : await answer
      const texts = this.o.rules ? await this.o.rules.clean([raw], this.o.signal) : [raw]
      if (!texts) return { text: 'The rules of the organisation could not be checked now, so nothing can be shown. Try once more.', isError: true }
      const left = this.o.room - this.used
      const whole = texts[0]!
      const cut = whole.length > left ? `${whole.slice(0, Math.max(0, left))}\n(cut: there is no room for more)` : whole
      this.used += cut.length
      return { text: cut, isError: false }
    } catch (error) {
      this.said.delete(key)
      if (error instanceof Wrong) return { text: error.message, isError: true }
      throw error
    }
  }

  /** The whole file, as it is in the index now, for a piece of it and for the places of the answer. Null: it is not there, or the person may not open it. */
  file(repository: KnownRepository, path: string): Promise<FileRead | null> {
    const key = `${repository.id}:${path}`
    let file = this.files.get(key)
    if (!file) {
      file = this.readFile(repository, path)
      this.files.set(key, file)
      file.catch(() => this.files.delete(key))
      if (this.files.size > FILES_KEPT) this.files.delete(this.files.keys().next().value!)
    }
    return file
  }

  private async readFile(repository: KnownRepository, path: string): Promise<FileRead | null> {
    const got = await this.o.code.file(this.o.who, { repositoryId: repository.id, path, waitMs: this.o.reach.waitMs })
    if (!got) return null
    if ('why' in got) {
      this.notSearched.set(repository.id, { id: repository.id, fullName: repository.fullName, why: got.why })
      throw new Wrong(`${this.nameOf(repository.id)} cannot be read now: ${WHY[got.why]}.`)
    }
    return got.file && { repository, commit: got.commit, lines: got.file.text === null ? null : linesOf(got.file.text) }
  }

  // ---------------------------------------------------------------------------------------------------------------------

  private readonly calls: Readonly<Record<ToolName, Call>> = {
    search_code: async (args) => {
      const query = wordOf(args, 'query')
      const { passages, passageLines, waitMs } = this.o.reach
      const found = await this.o.code.words(this.o.who, { query, repositoryIds: this.in(args), maxHits: passages, maxHitsEach: passages, excerpt: null, maxChars: PASSAGE_CHARS, waitMs })
      const words = queryTerms(query)
      this.missed(found.notSearched)
      if (found.words === 0) return 'None of these words can be searched. Use words that stand in the code.'
      const shown = found.hits.flatMap((hit) => {
        if (this.isHeldBack(hit.repositoryId, hit.path)) return []
        this.took(hit.repositoryId, hit.path, hit.startLine)
        const name = `${this.nameOf(hit.repositoryId)}/${hit.path}`
        // What a diagram says in words has no line for each of its sentences
        if (hit.inWords) return [`${name}, lines ${hit.startLine} to ${hit.endLine}, a ${hit.inWords} told in words\n${hit.text}`]
        const lines = hit.text.split('\n')
        const at = lines.findIndex((line) => words.some((word) => line.toLowerCase().includes(word)))
        const from = lines.length <= passageLines ? 0 : Math.min(Math.max(0, at - 2), lines.length - passageLines)
        return [`${name}\n${lines.slice(from, from + passageLines).map((line, i) => numbered(hit.textLines?.[from + i] ?? hit.startLine + from + i, line)).join('\n')}`]
      })
      if (shown.length === 0) return `Nothing has these words in ${count(found.searchedCount, 'repository', 'repositories')}.${this.held()}`
      return `${shown.join('\n\n')}${this.held()}`
    },

    find_names: async (args) => {
      const name = wordOf(args, 'name')
      if (name.length < 2) throw new Wrong('A name has at least two letters.')
      const { names: limit, waitMs } = this.o.reach
      const found = await this.o.code.names(this.o.who, { text: name, repositoryIds: this.in(args), limit, waitMs })
      this.missed(found.notSearched)
      const shown = found.hits.flatMap((hit) => {
        if (this.isHeldBack(hit.repositoryId, hit.path)) return []
        this.took(hit.repositoryId, hit.path, hit.line)
        return [`${this.nameOf(hit.repositoryId)}/${hit.path}:${hit.line} ${hit.kind} ${hit.name}${hit.of ? ` of ${hit.of}` : ''}`]
      })
      return shown.length === 0 ? `Nothing with this name is defined in ${count(found.searchedCount, 'repository', 'repositories')}.${this.held()}` : `${shown.join('\n')}${this.held()}`
    },

    who_uses: async (args) => {
      const symbol = wordOf(args, 'name')
      const { uses: limit, waitMs } = this.o.reach
      const found = await this.o.code.callers(this.o.who, { symbol, repositoryIds: this.in(args), steps: 2, limit, waitMs })
      this.missed(found.notSearched)
      const parts = found.hits.map(({ repositoryId, answer }) => {
        const name = this.nameOf(repositoryId)
        const at = (file: string | null, line: number | null) => (file ? `${name}/${file}${line ? `:${line}` : ''}` : name)
        const useOf = (use: CodeUse) => {
          if (this.isHeldBack(repositoryId, use.file)) return []
          this.took(repositoryId, use.file, use.line)
          return [`${at(use.file, use.line)} ${use.name} ${use.how} it${use.steps > 1 ? ` through ${use.through ?? 'other code'}` : ''}${use.test ? ' (test)' : ''}`]
        }
        if (!answer.target) return [`${symbol} is the name of several things in ${name}. Ask again with one of these names:`, ...answer.matches.slice(0, 20).map((m) => `${at(m.file, m.line)} ${m.what} ${m.name}${m.in ? ` in ${m.in}` : ''}`)].join('\n')
        const { target, uses, total, maybe } = answer
        return [
          `${target.what} ${target.name}, defined at ${at(target.file, target.line)}: ${count(total, 'use', 'uses')}${total > uses.length ? `, the first ${uses.length} here` : ''}`,
          ...uses.flatMap(useOf),
          ...(maybe.uses.length > 0 ? ['It may also be used here (the code does not say of what type the thing is):', ...maybe.uses.slice(0, 10).flatMap(useOf)] : []),
        ].join('\n')
      })
      if (parts.length > 0) return `${parts.join('\n\n')}${this.held()}`
      const similar = found.similar.map((hit) => `${this.nameOf(hit.repositoryId)}/${hit.path}:${hit.line} ${hit.kind} ${hit.name}`)
      return similar.length > 0 ? `Nothing has exactly this name. Names like it:\n${similar.join('\n')}` : 'Nothing with this name is known. Search for the word with search_code.'
    },

    read_file: async (args) => {
      const { repository, path } = await this.pathOf(args)
      if (this.isHeldBack(repository.id, path)) return `A rule of the organisation keeps the file ${path} from models. Say so when it matters.`
      const file = await this.file(repository, path)
      const name = this.nameOf(repository.id)
      if (!file) {
        const like = await this.o.code.paths(this.o.who, { repositoryId: repository.id, contains: path.slice(path.lastIndexOf('/') + 1), limit: 10, waitMs: this.o.reach.waitMs })
        const files = like && 'found' in like ? like.found.files.map((f) => f.path) : []
        throw new Wrong(`${name} has no file ${path}.${files.length > 0 ? ` It has: ${files.join(', ')}` : ''}`)
      }
      if (!file.lines) return `${name}/${path} is too large to be read here, or it is no text.`
      const { lines } = file
      const from = Math.min(Math.max(1, numberOf(args, 'from') ?? 1), lines.length)
      const to = Math.min(lines.length, Math.max(from, numberOf(args, 'to') ?? from + this.o.reach.lines - 1), from + this.o.reach.lines - 1)
      const shown: string[] = []
      let chars = 0
      for (let n = from; n <= to && chars < PIECE_CHARS; n++) {
        const line = numbered(n, lines[n - 1]!)
        chars += line.length + 1
        shown.push(line)
      }
      this.took(repository.id, path, from)
      const last = from + shown.length - 1
      return `${name}/${path}, lines ${from} to ${last} of ${lines.length}\n${shown.join('\n')}`
    },

    list_files: async (args) => {
      const repository = this.oneOf(args)
      const [folder, contains] = [optionalWord(args, 'folder'), optionalWord(args, 'contains')]
      const got = await this.o.code.paths(this.o.who, { repositoryId: repository.id, limit: this.o.reach.files, waitMs: this.o.reach.waitMs, ...(folder ? { folder } : {}), ...(contains ? { contains } : {}) })
      if (!got) throw new Wrong(`There is no repository ${this.nameOf(repository.id)}.`)
      if ('why' in got) {
        this.missed([{ id: repository.id, fullName: repository.fullName, why: got.why }])
        throw new Wrong(`${this.nameOf(repository.id)} cannot be searched now: ${WHY[got.why]}.`)
      }
      const { folders, files, total } = got.found
      this.looked.add(repository.id)
      for (const { path } of files) this.remember(repository.id, path)
      if (total === 0) return contains ? 'No file has these words in its path.' : 'There is no such folder.'
      const more = total - folders.length - files.length
      return [...folders.map((f) => `${f.path}/ (${count(f.files, 'file', 'files')})`), ...files.map((f) => f.path), ...(more > 0 ? [`and ${more} more`] : [])].join('\n')
    },

    list_repositories: async (args) => {
      const contains = optionalWord(args, 'contains')?.toLowerCase()
      const found = contains ? this.o.repositories.filter((r) => r.fullName.toLowerCase().includes(contains)) : this.o.repositories
      if (found.length === 0) return 'No repository has this in its name.'
      // A name is said only after the Git host said a moment ago that the person may open it
      const { named } = await this.o.code.known(this.o.who, found.slice(0, 100).map((r) => r.id), 100)
      return [...named.map((r) => `${this.nameOf(r.id)}${r.why ? ` (cannot be searched: ${WHY[r.why]})` : ''}`), ...(found.length > 100 ? [`and ${found.length - 100} more`] : [])].join('\n')
    },
  }

  // ---------------------------------------------------------------------------------------------------------------------

  /** The repositories that a call is about; null: all that the person may open. */
  private in(args: Record<string, unknown>): string[] | null {
    if (optionalWord(args, 'repository')) return [this.oneOf(args).id]
    return this.o.isAll ? null : this.o.repositories.filter((r) => r.index).map((r) => r.id)
  }

  private oneOf(args: Record<string, unknown>): KnownRepository {
    const name = wordOf(args, 'repository')
    const repository = this.repositoryNamed(name)
    if (!repository) {
      const like = this.o.repositories.filter((r) => r.fullName.toLowerCase().includes(name.toLowerCase())).slice(0, 10).map((r) => this.nameOf(r.id))
      throw new Wrong(`There is no repository ${name} that this chat can look into.${like.length > 0 ? ` There is: ${like.join(', ')}` : ''}`)
    }
    if (repository.why) throw new Wrong(`${this.nameOf(repository.id)} cannot be searched now: ${WHY[repository.why]}.`)
    return repository
  }

  /** The file of a call, also when its path begins with the name of the repository, as the places in an answer do. */
  private async pathOf(args: Record<string, unknown>): Promise<{ repository: KnownRepository; path: string }> {
    const repository = this.oneOf(args)
    const path = wordOf(args, 'path').replaceAll('\\', '/').replace(/^(?:\.?\/)+/, '')
    const begins = `${this.nameOf(repository.id)}/`
    if (!path.toLowerCase().startsWith(begins.toLowerCase()) || await this.file(repository, path)) return { repository, path }
    return { repository, path: path.slice(begins.length) }
  }

  private took(repositoryId: string, path: string, line: number): void {
    this.pieces.add(`${repositoryId}:${path}:${line}`)
    this.looked.add(repositoryId)
    this.remember(repositoryId, path)
  }

  private remember(repositoryId: string, path: string): void {
    const there = this.seen.get(path) ?? new Set<string>()
    this.seen.set(path, there.add(repositoryId))
  }

  private isHeldBack(repositoryId: string, path: string): boolean {
    if (!this.o.rules?.leavesOut(path)) return false
    this.heldBack.add(`${repositoryId}:${path}`)
    return true
  }

  private held(): string {
    return this.heldBack.size > 0 ? `\n\nA rule of the organisation keeps ${count(this.heldBack.size, 'file', 'files')} from models, so ${this.heldBack.size === 1 ? 'it is' : 'they are'} left out. Say so when it matters.` : ''
  }

  private missed(list: readonly NotSearched[]): void {
    for (const one of list) this.notSearched.set(one.id, one)
  }
}

/** What a model did wrong, in words that it can use. */
class Wrong extends Error {}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

function optionalWord(args: Record<string, unknown>, key: string): string | null {
  const value = args[key]
  return typeof value === 'string' && value.trim() !== '' ? value.trim().slice(0, 1_000) : null
}
function wordOf(args: Record<string, unknown>, key: string): string {
  const word = optionalWord(args, key)
  if (word === null) throw new Wrong(`"${key}" is missing: it has to be a text.`)
  return word
}
function numberOf(args: Record<string, unknown>, key: string): number | null {
  // Some models send numbers as texts
  const n = Number(args[key])
  return args[key] !== null && args[key] !== undefined && args[key] !== '' && Number.isFinite(n) ? Math.trunc(n) : null
}
