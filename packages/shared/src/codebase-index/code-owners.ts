/**
 * RPO-12: who owns the files of a repository, as its CODEOWNERS file says, in the way of the Git host that reads it.
 *
 * - **GitHub** (docs.github.com, "About code owners"): the first of `.github/CODEOWNERS`, `CODEOWNERS` and
 *   `docs/CODEOWNERS`; patterns as in `.gitignore`, without `!`, `[ ]` and an escaped `#`; the last line that matches a file
 *   says who owns it, and a line without an owner says that nobody does. A line that cannot be read is passed over.
 * - **GitLab** (docs.gitlab.com, "Syntax of CODEOWNERS file"): the first of `CODEOWNERS`, `docs/CODEOWNERS` and
 *   `.gitlab/CODEOWNERS`; sections (`[Billing][2] @acme/billing`), each with its own last match and owners for the lines
 *   that name none, so that a file can have the owners of several sections; `!` takes files out of a section; a pattern
 *   names files, never a folder without its last slash.
 *
 * An owner is a name that somebody wrote into a file: text to show, compared with accounts and never with anything else.
 *
 * Browser-safe and free of Node imports.
 */
import { parsePathPattern, PATTERN_MAX_CHARS, pathMatches, type PathPattern } from './path-patterns.ts'

/** Whose rules hold: GitLab's for its projects, GitHub's for every other host (Azure DevOps has none of its own, and Bitbucket's
 * `.bitbucket/CODEOWNERS` has another syntax, which is not read). */
export type CodeOwnersSyntax = 'github' | 'gitlab'

export const CODE_OWNERS_PLACES: Readonly<Record<CodeOwnersSyntax, readonly string[]>> = {
  github: ['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS'],
  gitlab: ['CODEOWNERS', 'docs/CODEOWNERS', '.gitlab/CODEOWNERS'],
}

export const CODE_OWNERS_LIMITS = {
  /** A larger file is not read. GitHub reads up to 3 MB. */
  bytes: 1024 * 1024,
  /** Lines with a pattern; more are counted as not read. */
  rules: 10_000,
  /** Of them those that begin with a wildcard, in one section: each is compared with every file. */
  wildcards: 1_000,
  /** Owners of one line, and of one file from all sections. */
  owners: 50,
  /** The longest name: a GitLab group with all its parents. */
  ownerChars: 255,
} as const

interface Rule {
  /** Its place in the file: of two rules that match, the later one holds. */
  at: number
  pattern: PathPattern
  /** Matches files only: `src/*` of GitHub takes the files of that folder and not those of the folders in it, and a pattern of GitLab never names a folder. */
  filesOnly: boolean
  owners: readonly string[]
}

/**
 * The rules of one section. A file is compared with the few that can match it: those that begin with folders it is in, or
 * name one of its folders at any depth. Only rules that begin with a wildcard (`*.sql`) are tried for every file.
 */
class RuleSet {
  private readonly byStart = new Map<string, Rule[]>()
  private readonly byName = new Map<string, Rule[]>()
  private readonly wild: Rule[] = []
  /** What holds for everything in a folder. */
  private readonly folders = new Map<string, Rule | null>()

  /** False: too many begin with a wildcard. */
  add(rule: Rule): boolean {
    const { anchored, segments } = rule.pattern
    const [first, second] = segments
    if (!anchored || (first!.globstar && second)) {
      const name = (anchored ? second : first)!.literal
      return name === undefined ? this.addWild(rule) : put(this.byName, name, rule)
    }
    const fixed = segments.findIndex((s) => s.literal === undefined)
    const start = segments.slice(0, fixed < 0 ? segments.length : fixed).map((s) => s.literal)
    return start.length === 0 ? this.addWild(rule) : put(this.byStart, start.join('/'), rule)
  }

  private addWild(rule: Rule): boolean {
    return this.wild.length < CODE_OWNERS_LIMITS.wildcards && this.wild.push(rule) > 0
  }

  /** The last rule that matches the folder or file `names` itself, later than `best`. */
  private last(names: readonly string[], isDir: boolean, best: Rule | null): Rule | null {
    const look = (rules: readonly Rule[] | undefined) => {
      for (let i = (rules?.length ?? 0) - 1; i >= 0; i--) {
        const rule = rules![i]!
        if (best && rule.at < best.at) return
        if ((!isDir || !rule.filesOnly) && pathMatches(rule.pattern, names, 0, isDir)) best = rule
      }
    }
    look(this.wild)
    let start = ''
    for (const [i, name] of names.entries()) {
      start = i === 0 ? name : `${start}/${name}`
      look(this.byStart.get(start))
      look(this.byName.get(name))
    }
    return best
  }

  private ofFolder(names: readonly string[]): Rule | null {
    if (names.length === 0) return null
    const path = names.join('/')
    let rule = this.folders.get(path)
    if (rule === undefined) this.folders.set(path, (rule = this.last(names, true, this.ofFolder(names.slice(0, -1)))))
    return rule
  }

  /** The rule that says who owns a file. */
  of(names: readonly string[]): Rule | null {
    return this.last(names, false, this.ofFolder(names.slice(0, -1)))
  }
}

function put(map: Map<string, Rule[]>, key: string, rule: Rule): true {
  const rules = map.get(key)
  if (rules) rules.push(rule)
  else map.set(key, [rule])
  return true
}

interface Section {
  name: string | null
  /** Of the lines that name none. */
  owners: readonly string[]
  rules: RuleSet
  /** `!` of GitLab: nobody owns these files in this section, whatever comes later. */
  excluded: RuleSet
}

export interface CodeOwnersFile {
  syntax: CodeOwnersSyntax
  rules: number
  /** Everybody who owns something, in the order of the file, each once. */
  owners: readonly string[]
  /** Lines that say nothing here, though they are no comments: a pattern or an owner that the host cannot read either. */
  notRead: number
}

const MENTION = /^@{1,2}[A-Za-z0-9_][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9_][A-Za-z0-9_.-]*)*$/
const EMAIL = /^[^\s@<>()"',;:\\]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/

export const isCodeOwner = (text: string): boolean => text.length <= CODE_OWNERS_LIMITS.ownerChars && (MENTION.test(text) || EMAIL.test(text))
/** The same owner written in another way: names of accounts and teams differ by more than their case. */
export const codeOwnerKey = (owner: string): string => owner.toLowerCase()

/** The words of a line; a backslash keeps the space after it in a word. */
function wordsOf(line: string): string[] {
  const words: string[] = []
  let word = ''
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!
    if (c === '\\' && i + 1 < line.length) word += c + line[++i]!
    else if (c === ' ' || c === '\t') {
      if (word) words.push(word)
      word = ''
    } else word += c
  }
  if (word) words.push(word)
  return words
}

const newSection = (name: string | null, owners: readonly string[] = []): Section => ({ name, owners, rules: new RuleSet(), excluded: new RuleSet() })

/** `[Name]`, `^[Name]`, `[Name][2]`, each with owners after it; null: no heading. */
function headingOf(line: string): { name: string; owners: string[] } | null {
  const m = /^\^?\[([^\][]{1,200})\](?:\[\d{1,3}\])?(?:\s+(.*))?$/.exec(line)
  const name = m?.[1]?.trim()
  return m && name ? { name, owners: wordsOf(m[2] ?? '').filter(isCodeOwner) } : null
}

const NOBODY: readonly string[] = []

/** The pattern of GitHub: that of `.gitignore`, but for what GitHub names as not working. */
function githubPattern(text: string): Pick<Rule, 'pattern' | 'filesOnly'> | null {
  if (/^[!#]|^\\#|[[\]]/.test(text)) return null
  const pattern = parsePathPattern(text)
  return pattern && { pattern, filesOnly: pattern.anchored && /(?:^|\/)\*$/.test(text) }
}

/** The pattern of GitLab, which names files: `docs/` is everything in it at any depth, `docs/**` its own files. */
function gitlabPattern(raw: string): Pick<Rule, 'pattern' | 'filesOnly'> | null {
  const text = raw.replace(/^\\#/, '#')
  const rooted = text.startsWith('/') ? text : `/**/${text}`
  const pattern = parsePathPattern(rooted.endsWith('/') ? `${rooted}**/*` : rooted.replace(/\/\*\*$/, '/*'))
  return pattern && { pattern, filesOnly: true }
}

const patternOf = (text: string, syntax: CodeOwnersSyntax) => (text.length > PATTERN_MAX_CHARS ? null : syntax === 'github' ? githubPattern(text) : gitlabPattern(text))

/** The names of a line without the comment that GitHub takes after them. */
function namesOf(words: readonly string[], syntax: CodeOwnersSyntax): readonly string[] {
  const comment = syntax === 'github' ? words.findIndex((w) => w.startsWith('#')) : -1
  return comment < 0 ? words : words.slice(0, comment)
}

const distinct = (owners: readonly string[]): string[] => [...new Map(owners.map((o) => [codeOwnerKey(o), o])).values()].slice(0, CODE_OWNERS_LIMITS.owners)

/** The owners in a repository's CODEOWNERS file. */
export class CodeOwners {
  private constructor(
    readonly file: CodeOwnersFile,
    private readonly sections: readonly Section[],
  ) {}

  static parse(text: string, syntax: CodeOwnersSyntax): CodeOwners {
    let section = newSection(null)
    const sections = [section]
    const names = new Map<string, string>()
    let rules = 0
    let notRead = 0
    for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
      const line = raw.trim()
      if (!line || line.startsWith('#')) continue
      const heading = syntax === 'gitlab' ? headingOf(line) : null
      if (heading) {
        const known = sections.find((s) => s.name?.toLowerCase() === heading.name.toLowerCase())
        section = known ?? newSection(heading.name, heading.owners)
        if (!known) sections.push(section)
        else if (heading.owners.length > 0) known.owners = heading.owners
        continue
      }
      const [first = '', ...rest] = wordsOf(line)
      const said = namesOf(rest, syntax)
      const own = said.filter(isCodeOwner)
      const excludes = syntax === 'gitlab' && first.startsWith('!')
      const pattern = patternOf(excludes ? first.slice(1) : first, syntax)
      // GitHub passes over a line with an owner that is none; GitLab passes over that owner
      const wrong = own.length < said.length
      // one owner is written one way, whatever case a line has it in
      const owners = excludes ? [] : distinct(own.length > 0 ? own : section.owners).map((o) => names.get(codeOwnerKey(o)) ?? o)
      const taken = pattern && rules < CODE_OWNERS_LIMITS.rules && !(wrong && syntax === 'github') && (excludes ? section.excluded : section.rules).add({ ...pattern, at: rules, owners })
      if (!taken || wrong) notRead++
      if (!taken) continue
      rules++
      for (const o of owners) if (!names.has(codeOwnerKey(o))) names.set(codeOwnerKey(o), o)
    }
    return new CodeOwners({ syntax, rules, notRead, owners: [...names.values()] }, sections)
  }

  /** The owners of a file, each as the CODEOWNERS file has it first; none: nobody is named for it. */
  of(path: string): readonly string[] {
    const names = path.split('/')
    const found: Array<readonly string[]> = []
    for (const s of this.sections) {
      const rule = s.rules.of(names)
      if (rule && !s.excluded.of(names)) found.push(rule.owners)
    }
    return found.length < 2 ? (found[0] ?? NOBODY) : distinct(found.flat())
  }

  /** The owners of whatever is in a folder, unless a line speaks of some of its files. */
  ofFolder(path: string): readonly string[] {
    // no pattern names this file, so that only those match that take everything
    return this.of(`${path.replace(/\/+$/, '')}/\u0000`)
  }
}
