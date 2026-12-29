/**
 * OLD-3: the code that rules are shown with (docs/specs/rule-verdicts.md): what stands around the lines they rest on
 * (`@nexgile/shared/codebase-index/code-around`), what other files say about the names in it, and what a reader that could not tell
 * asked for.
 *
 * The files are read from the Git host at the commit of the evidence, with credentials masked. Nothing of them is kept. A
 * repository that the person who started the run may not open, and a file that `.nexgileignore` keeps from agents, are not read:
 * the rule says so.
 */
import { codeAround, declaredIn, filesTakenIn, joinedParts, namesUsed, type CodePart, type LineSpan } from '@nexgile/shared/codebase-index/code-around'
import { codePieces, likeName, pieceText } from '@nexgile/shared/codebase-index/code-pieces'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import type { RuleVerdictReason } from '@nexgile/platform-client'
import type { RuleToCheck, ShownCode } from '@nexgile/spec-model/rule-verdicts'
import type { HiddenFromAgent } from '../design-docs/agent-ignore.ts'
import { headCode, isFile, type CoverageEnv } from '../design-docs/coverage.ts'
import type { ProjectRepository } from '../design-docs/code-rules.ts'
import { atMost } from '../at-most.ts'
import { CODE_FILE_MAX_BYTES, READS_AT_ONCE, type CodeCheckEnv, type CodeRepository } from '../rule-evidence/check.ts'
import { codeFileText } from '../rule-evidence/file-text.ts'
import type { CodePlace, VerdictRow } from './store.ts'

export interface RuleCodeEnv {
  evidence: CodeCheckEnv
  hidden: NonNullable<CodeCheckEnv['hidden']>
  coverage: CoverageEnv
}

export const RULE_CODE_LIMITS = {
  /** Characters of code in one prompt. What only helps goes first when there is more. */
  chars: 120_000,
  /** Other files that are looked into for the names of one rule. */
  otherFiles: 4,
  /** Lines shown of a file that a reader asked for. */
  askedLines: 250,
} as const
const L = RULE_CODE_LIMITS

type Missing = Extract<RuleVerdictReason, 'code_gone' | 'no_access' | 'hidden'>

/** The files of a project's repositories, each read once. */
export class RuleCodeFiles {
  private readonly texts = new Map<string, Promise<string | Missing>>()
  private readonly trees = new Map<string, Promise<{ commit: string; paths: string[]; byBase: Map<string, string[]> }>>()
  private readonly rules = new Map<string, Promise<HiddenFromAgent>>()
  private readonly byId: Map<string, CodeRepository>
  private readonly slot = atMost(READS_AT_ONCE)

  constructor(
    private readonly env: RuleCodeEnv,
    private readonly orgId: string,
    repositories: readonly CodeRepository[],
    private readonly projectRepositories: readonly ProjectRepository[],
    /** The Git repositories (their ids in small letters) that the person may open; null: all. */
    private readonly readable: ReadonlySet<string> | null,
  ) {
    this.byId = new Map(repositories.map((r) => [r.id, r]))
  }

  private once<T>(map: Map<string, Promise<T>>, key: string, make: () => Promise<T>): Promise<T> {
    let value = map.get(key)
    if (!value) map.set(key, (value = make()))
    return value
  }

  /** The text of a file at a commit (null: at the head), or why there is none. A host that does not answer throws. */
  text(place: Pick<CodePlace, 'repositoryId' | 'path' | 'commit'>): Promise<string | Missing> {
    return this.once(this.texts, JSON.stringify([place.repositoryId, place.commit, place.path]), async () => {
      const repo = place.repositoryId === null ? undefined : this.byId.get(place.repositoryId)
      if (!repo || repo.silent) return 'code_gone'
      if (this.readable !== null && !this.readable.has(repo.gitRepositoryId.toLowerCase())) return 'no_access'
      const host = this.env.evidence.host(this.orgId, repo)
      const ref = { orgId: this.orgId, repositoryId: repo.id, owner: repo.owner, name: repo.name }
      const isHidden = await this.once(this.rules, repo.id, () => this.env.hidden(host, ref, repo))
      if (isHidden(place.path)) return 'hidden'
      const commit = place.commit ?? (await this.slot(() => host.getBranchHead(ref, repo.defaultBranch ?? 'main')))?.commitSha
      if (!commit) return 'code_gone'
      const got = await this.slot(() => host.readFileAt(ref, commit, place.path, CODE_FILE_MAX_BYTES))
      return (got?.bytes ? codeFileText(place.path, got.bytes, repo.codePage) : null) ?? 'code_gone'
    })
  }

  /** The names of a repository's files at its head; empty when there is no list. */
  tree(repositoryId: string): Promise<{ commit: string; paths: string[]; byBase: Map<string, string[]> }> {
    return this.once(this.trees, repositoryId, async () => {
      const repo = this.projectRepositories.find((r) => r.id === repositoryId)
      const none = { commit: '', paths: [], byBase: new Map<string, string[]>() }
      if (!repo) return none
      try {
        const { tree } = await headCode(this.env.coverage, this.orgId, repo, { stale: true, cachedHead: true })
        const paths = [...tree.files].filter(([, file]) => isFile(file)).map(([path]) => path)
        return { commit: tree.commitSha, paths, byBase: Map.groupBy(paths, baseOf) }
      } catch (err) {
        // it only helps: without it the reader says what it misses
        this.env.evidence.logger.warn('The list of files could not be read to look a name up', { event: 'specs.rule_verdicts.tree_failed', repository_id: repositoryId, error: err instanceof Error ? err.name : 'unknown' })
        return none
      }
    })
  }
}

/** What the functions below need of it. */
export type CodeFiles = Pick<RuleCodeFiles, 'text' | 'tree'>

/** A file's name without its folder and ending, in small letters. */
const baseOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '').toLowerCase()
const folderOf = (path: string): string => path.slice(0, path.lastIndexOf('/') + 1)
/** Files of these names, the ones that stand nearest first. */
const nearest = (paths: readonly string[], from: string): string[] => {
  const shared = (path: string) => {
    let n = 0
    while (n < path.length && path[n] === from[n]) n++
    return n
  }
  return paths.toSorted((a, b) => Number(folderOf(b) === folderOf(from)) - Number(folderOf(a) === folderOf(from)) || shared(b) - shared(a) || (a < b ? -1 : 1))
}

/** A part of a file that a rule is shown with. */
interface Part extends CodePart {
  repositoryId: string
  commit: string | null
  path: string
  text: string
  asked?: true
}

export interface RuleCode {
  blocks: ShownCode[]
  /** By the rule's id: the blocks that belong to it, with the lines it rests on. */
  of: Map<string, RuleToCheck['code']>
  /** Rules without any code, and why. */
  missing: Map<string, Missing>
  /** The commit whose code was read, by the rule's id. */
  commits: Map<string, string>
}

type RuleOf = Pick<VerdictRow, 'id' | 'code' | 'needs' | 'askedMore'>

/** The code that these rules are shown with. */
export async function codeOfRules(files: CodeFiles, rules: readonly RuleOf[]): Promise<RuleCode> {
  const missing: RuleCode['missing'] = new Map()
  const commits: RuleCode['commits'] = new Map()
  const parts = new Map<string, Part[]>()
  await Promise.all(
    rules.map(async (rule) => {
      const own: Part[] = []
      let why: Missing = 'code_gone'
      for (const [, places] of Map.groupBy(rule.code, (p) => JSON.stringify([p.repositoryId, p.commit, p.path]))) {
        const [first] = places as [CodePlace, ...CodePlace[]]
        const text = await files.text(first)
        if (isMissing(text)) {
          why = text
          continue
        }
        const found = codeAround(first.path, text, places)
        if (found.length === 0) continue
        if (first.commit && !commits.has(rule.id)) commits.set(rule.id, first.commit)
        const at = { repositoryId: first.repositoryId!, commit: first.commit, path: first.path, text }
        own.push(...found.map((p) => ({ ...p, ...at })))
        own.push(...(await fromOtherFiles(files, at, found, places)))
      }
      if (own.length === 0) return void missing.set(rule.id, why)
      if (rule.askedMore && rule.needs) own.push(...(await neededCode(files, rule, rule.needs)))
      parts.set(rule.id, own)
    }),
  )
  return { ...blocksOf(rules, parts), missing, commits }
}

const isMissing = (text: string): text is Missing => text === 'code_gone' || text === 'no_access' || text === 'hidden'

/** What other files say about the names in the lines of a rule: the copybooks and modules its file takes in, and files called like a name in it. */
async function fromOtherFiles(files: CodeFiles, at: Omit<Part, keyof CodePart>, found: readonly CodePart[], places: readonly LineSpan[]): Promise<Part[]> {
  const names = namesUsed(at.path, at.text, found.filter((p) => p.why === 'evidence' && p.to - p.from < CODE_WINDOW).length > 0 ? found.filter((p) => p.why === 'evidence') : places)
  const { byBase, commit } = await files.tree(at.repositoryId)
  const takenIn = filesTakenIn(at.path, at.text)
  const wanted = [...takenIn, ...[...names].filter((n) => !takenIn.has(n))].flatMap((base) => nearest(byBase.get(base) ?? [], at.path).slice(0, 1)).filter((path) => path !== at.path)
  const out: Part[] = []
  for (const path of [...new Set(wanted)]) {
    if (new Set(out.map((p) => p.path)).size >= L.otherFiles) break
    // the same commit first: the file may be another one at the head
    let text = await files.text({ repositoryId: at.repositoryId, path, commit: at.commit })
    const read = isMissing(text) && commit !== '' && at.commit !== null ? commit : at.commit
    if (isMissing(text) && read !== at.commit) text = await files.text({ repositoryId: at.repositoryId, path, commit: read })
    if (isMissing(text)) continue
    out.push(...declaredIn(path, text, names).map((p) => ({ ...p, repositoryId: at.repositoryId, commit: read, path, text: text as string })))
  }
  return out
}
/** Of longer evidence only the lines that were named say which names matter. */
const CODE_WINDOW = 250

/** What a reader named that could not tell: a file, a program, or a routine of the files the rule rests on. Empty when nothing is called like it. */
export async function neededCode(files: CodeFiles, rule: Pick<VerdictRow, 'code'>, needs: string): Promise<Part[]> {
  const words = [...new Set((needs.match(/[\p{L}\p{N}_#$@][\p{L}\p{N}_#$@./-]*/gu) ?? []).map((w) => w.replace(/(?<![./-])[./-]+$/, '')).filter((w) => w.length > 2))]
  const names = new Set(words.map((w) => w.toLowerCase()))
  const out: Part[] = []
  for (const [, [first]] of Map.groupBy(rule.code, (p) => JSON.stringify([p.repositoryId, p.commit, p.path])) as Map<string, [CodePlace, ...CodePlace[]]>) {
    if (first.repositoryId === null) continue
    const own = await files.text(first)
    const at = { repositoryId: first.repositoryId, commit: first.commit }
    // a routine or a field of the same file, that was too far away to be shown
    if (!isMissing(own)) out.push(...declaredIn(first.path, own, names).map((p) => ({ ...p, ...at, path: first.path, text: own, asked: true as const })))
    const { paths, byBase, commit } = await files.tree(first.repositoryId)
    const isThere = (word: string) => paths.filter((p) => p === word || p.endsWith(`/${word}`))
    const named = words.flatMap((w) => (w.includes('/') || /\.\w+$/.test(w) ? isThere(w) : nearest(byBase.get(w.toLowerCase()) ?? [], first.path))).filter((p) => p !== first.path)
    for (const path of [...new Set(named)].slice(0, 2)) {
      let read = first.commit
      let text = await files.text({ repositoryId: first.repositoryId, path, commit: read })
      if (isMissing(text) && commit !== '') text = await files.text({ repositoryId: first.repositoryId, path, commit: (read = commit) })
      if (isMissing(text)) continue
      out.push(...partsAskedFor(path, text, names).map((p) => ({ ...p, repositoryId: first.repositoryId!, commit: read, path, text: text as string, asked: true as const })))
    }
    if (out.length > 0) break
  }
  return out
}

/** Of a file that was asked for: all of a short one, else the routines and declarations that were named with it, else its beginning. */
function partsAskedFor(path: string, text: string, names: ReadonlySet<string>): CodePart[] {
  const lines = text.split(/\r\n|\r|\n/).length
  const whole = (to: number): CodePart[] => [{ name: path.slice(path.lastIndexOf('/') + 1), from: 1, to, why: 'names' }]
  if (lines <= L.askedLines) return whole(lines)
  const liked = new Set([...names].map((n) => likeName('paragraph', n)))
  const routines = codePieces(path, text).filter((p) => likeName(p.kind, p.name) !== '' && liked.has(likeName(p.kind, p.name)))
  const named = [...declaredIn(path, text, names), ...routines.map((p): CodePart => ({ name: p.name, from: p.from, to: p.to, why: 'names' }))]
  if (named.length === 0) return whole(L.askedLines)
  let room: number = L.askedLines
  return joinedParts(named).filter((p) => (room -= p.to - p.from + 1) >= 0 || p === named[0])
}

/** The parts of all rules as the blocks of one prompt: each piece of a file once, and as much as fits. */
function blocksOf(rules: readonly RuleOf[], parts: ReadonlyMap<string, readonly Part[]>): Pick<RuleCode, 'blocks' | 'of'> {
  const all = [...parts.values()].flat()
  // what only helps goes first when there is more than a prompt should have
  const size = (list: readonly Part[]) => [...Map.groupBy(list, fileKey).values()].reduce((n, of) => n + joinedParts(of).reduce((m, p) => m + pieceText(of[0]!.text, p).length, 0), 0)
  let kept = all
  for (const isLess of [(p: Part) => p.why === 'caller', (p: Part) => p.why === 'names' && !p.asked]) {
    if (size(kept) <= L.chars) break
    kept = kept.filter((p) => !isLess(p))
  }
  const blocks: Array<ShownCode & { file: string; to: number }> = []
  for (const [file, of] of Map.groupBy(kept, fileKey)) {
    for (const p of joinedParts(of)) {
      const asked = p.why !== 'evidence' && of.some((o) => o.asked && o.from >= p.from && o.to <= p.to)
      blocks.push({ key: `C${blocks.length + 1}`, file, path: of[0]!.path, name: p.name, why: asked ? 'asked' : p.why, from: p.from, to: p.to, code: redactSecretsInText(pieceText(of[0]!.text, p)) })
    }
  }
  const of = new Map<string, RuleToCheck['code']>()
  for (const rule of rules) {
    const own = parts.get(rule.id)
    if (!own) continue
    of.set(
      rule.id,
      blocks.flatMap((b) => {
        if (!own.some((p) => fileKey(p) === b.file && p.from <= b.to && p.to >= b.from)) return []
        const lines = rule.code.filter((c) => fileKey({ repositoryId: c.repositoryId!, commit: c.commit, path: c.path }) === b.file && c.from <= b.to && c.to >= b.from).map((c) => ({ from: Math.max(c.from, b.from), to: Math.min(c.to, b.to) }))
        return [{ key: b.key, lines }]
      }),
    )
  }
  return { blocks: blocks.map(({ file: _file, to: _to, ...block }) => block), of }
}
const fileKey = (p: Pick<Part, 'repositoryId' | 'commit' | 'path'>): string => JSON.stringify([p.repositoryId, p.commit, p.path])
