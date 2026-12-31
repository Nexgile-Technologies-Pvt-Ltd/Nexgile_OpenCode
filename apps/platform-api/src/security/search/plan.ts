/**
 * How a search is cut into questions, in which order they are asked, and what they will cost (SCN-2). Pure.
 *
 * A part is what one agent reads at once: files of one folder that belong together, small enough to be read completely. The parts where somebody from
 * outside gets furthest come first, so that a limit in dollars is spent on them; what the limit does not reach is named in the result.
 */
import type { RepositorySurvey, SurveyedFile } from '@nexgile/shared/security-scan/survey'
import type { Suspicion } from '@nexgile/spec-model/agent-jobs-search'

export const PLAN = {
  /** Of one part. A larger file is a part of its own. */
  lines: 1_200,
  files: 5,
  places: 40,
  parts: 1_500,
  /** Claims, and known findings, in one question of the second look. */
  claims: 4,
  known: 6,
} as const

export type PartFile = Pick<SurveyedFile, 'path' | 'lines' | 'bytes' | 'ways' | 'dangers' | 'tests' | 'covered'>

export interface PlannedPart {
  files: PartFile[]
  title: string
  /** Ways in and marked places. */
  places: number
  bytes: number
  weight: number
}

/** How much harm the places of a kind do when they are what they look like. Each search has its own (profiles.ts). */
export type Harm = Readonly<Record<string, number>>
export const WEAKNESS_HARM: Harm = {
  sql_injection: 9, command_injection: 10, code_injection: 10, unsafe_deserialization: 9, path_traversal: 7, request_forgery: 7, secret_in_code: 8, unsafe_upload: 6, weak_sign_in: 7, missing_access_check: 6,
  cross_site_scripting: 5, xml_entities: 5, prototype_pollution: 5, insecure_connection: 4, open_redirect: 3, race_condition: 3, cross_site_request: 3, insecure_setting: 2, data_exposed: 2, weak_cryptography: 2, resource_exhaustion: 2,
}

const placesOf = (file: PartFile): number => file.ways.length + Object.values(file.dangers).reduce((sum, lines) => sum + lines!.length, 0)
const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')))

/** A way in beside a dangerous place is what an attacker looks for. */
function weightOf(files: readonly PartFile[], of: Harm): number {
  const kinds = new Set(files.flatMap((file) => Object.keys(file.dangers)))
  const harm = [...kinds].map((kind) => of[kind] ?? 1).sort((a, b) => b - a).slice(0, 4).reduce((sum, n) => sum + n, 0)
  const ways = files.reduce((sum, file) => sum + file.ways.length, 0)
  return harm + (ways > 0 ? 10 + Math.min(10, ways) : 0)
}

function commonFolder(paths: readonly string[]): string {
  let common = folderOf(paths[0]!).split('/')
  for (const path of paths) {
    const parts = folderOf(path).split('/')
    let same = 0
    while (same < common.length && common[same] === parts[same]) same++
    common = common.slice(0, same)
  }
  return common.join('/')
}

/** What a part is called: its file, or the folder with the names of its files. */
export function titleOf(files: ReadonlyArray<Pick<PartFile, 'path'>>): string {
  const paths = files.map((file) => file.path)
  if (paths.length === 1) return cutTitle(paths[0]!)
  const folder = commonFolder(paths)
  const names = paths.map((path) => (folder === '' ? path : path.slice(folder.length + 1)))
  return cutTitle(`${folder === '' ? '' : `${folder}/`}${names.join(', ')}`)
}
const cutTitle = (title: string): string => {
  const chars = [...title]
  return chars.length <= 1_000 ? title : `${chars.slice(0, 999).join('')}…`
}

const asPart = (files: PartFile[], harm: Harm): PlannedPart => ({ files, title: titleOf(files), places: files.reduce((sum, f) => sum + placesOf(f), 0), bytes: files.reduce((sum, f) => sum + f.bytes, 0), weight: weightOf(files, harm) })

/** The parts of what a survey found, the heaviest first. `left`: files for which there is no part any more. */
export function partsOf(survey: Pick<RepositorySurvey, 'files' | 'since'>, harm: Harm = WEAKNESS_HARM): { parts: PlannedPart[]; left: PartFile[] } {
  const near = survey.since ? new Set([...survey.since.changed, ...survey.since.users]) : null
  const files = survey.files
    .filter((file) => near === null || near.has(file.path))
    .map(({ path, lines, bytes, ways, dangers, tests, covered }): PartFile => ({ path, lines, bytes, ways, dangers, ...(tests ? { tests } : {}), ...(covered ? { covered } : {}) }))
    .sort((a, b) => (folderOf(a.path) < folderOf(b.path) ? -1 : folderOf(a.path) > folderOf(b.path) ? 1 : a.path < b.path ? -1 : 1))
  const parts: PartFile[][] = []
  let open: PartFile[] = []
  const close = () => {
    if (open.length > 0) parts.push(open)
    open = []
  }
  for (const file of files) {
    const isFull =
      open.length >= PLAN.files || open.reduce((sum, f) => sum + f.lines, file.lines) > PLAN.lines || open.reduce((sum, f) => sum + placesOf(f), placesOf(file)) > PLAN.places || (open.length > 0 && !belongs(open[0]!.path, file.path))
    if (isFull) close()
    open.push(file)
  }
  close()
  const all = parts.map((some) => asPart(some, harm)).sort((a, b) => b.weight - a.weight || (a.title < b.title ? -1 : 1))
  return { parts: all.slice(0, PLAN.parts), left: all.slice(PLAN.parts).flatMap((part) => part.files) }
}

/** The same folder, or two small folders beside each other below the same one. */
function belongs(a: string, b: string): boolean {
  const [x, y] = [folderOf(a), folderOf(b)]
  if (x === y) return true
  const [above, other] = [folderOf(x), folderOf(y)]
  return above !== '' && above === other && above.includes('/')
}

// ── what it costs ───────────────────────────────────────────────────────────

/** US dollars for a million tokens. */
export interface ModelPrice {
  input: number
  output: number
  cacheRead: number
}

/** For a model of which nobody entered a price: as the larger ones cost, so that a limit holds for it too. */
export const UNKNOWN_PRICE: ModelPrice = { input: 5, output: 25, cacheRead: 0.5 }

/**
 * Tokens that one question takes, measured with the made-up set and with code of our own (scripts/security-eval, docs/cloud/code-searches.md#what-it-costs).
 * An agent that reads more also asks more often, and each time the provider reads all of it again from its cache: `cached` grows with the square of the size.
 */
const TOKENS = {
  targets: { input: 20_000, cached: 60_000, output: 4_000 },
  follow: { input: 7_000, inputOfByte: 1.75, cachedOfSquare: 0.000_58, output: 7_000, outputOfByte: 0.49 },
  disprove: { input: 16_000, cached: 13_000, output: 5_000 },
} as const
/** What comes on top where there is much other code: each question looks into it, however small its own part is. */
const AROUND = {
  targets: { input: 40_000, cached: 200_000, output: 3_000 },
  follow: { input: 30_000, cached: 1_500_000, output: 10_000 },
  disprove: { input: 20_000, cached: 400_000, output: 5_000 },
} as const
/** With so much other code, an agent looks at as much of it as it ever does. */
const AROUND_BYTES = 80_000
/** A larger part is not read whole: its agent goes from one marked place to the next. */
const READ_BYTES = 80_000

const usd = (price: ModelPrice, tokens: { input: number; cached: number; output: number }): number => (tokens.input * price.input + tokens.cached * price.cacheRead + tokens.output * price.output) / 1_000_000

const around = (price: ModelPrice, tokens: (typeof AROUND)[keyof typeof AROUND], others: number): number => usd(price, tokens) * Math.min(1, Math.max(0, others) / AROUND_BYTES)

/** `inAll`: the bytes of all the code that is there, of which a part is one. */
export const costOf = {
  targets: (price: ModelPrice, inAll: number): number => usd(price, TOKENS.targets) + around(price, AROUND.targets, inAll),
  follow(price: ModelPrice, part: { bytes: number }, inAll: number): number {
    const t = TOKENS.follow
    const bytes = Math.min(part.bytes, READ_BYTES)
    return usd(price, { input: t.input + bytes * t.inputOfByte, cached: bytes * bytes * t.cachedOfSquare, output: t.output + bytes * t.outputOfByte }) + around(price, AROUND.follow, inAll - part.bytes)
  },
  disprove: (price: ModelPrice, inAll: number): number => usd(price, TOKENS.disprove) + around(price, AROUND.disprove, inAll),
}

/** Claims that a part of usual code brings, whatever stands in it: few weaknesses, but always rules that no test asks for (`claimsEach` of a profile). A part of a few lines brings fewer. */
const CLAIMS_EACH = 0.5
/** Claims that a part will bring: few in usual code, many where marked places stand close together, which is code that does little else. */
const probableClaims = ({ bytes, places }: { bytes: number; places: number }, each: number): number => each * Math.min(1, bytes / 3_000) + 0.17 * places * Math.min(1, places / (bytes / 1_000) / 3)

/** How many questions the second look will need for what these parts bring. */
export const looksAt = (parts: ReadonlyArray<{ bytes: number; places: number }>, each = CLAIMS_EACH): number => parts.reduce((sum, part) => sum + probableClaims(part, each), 0) / (PLAN.claims * 0.8)

export const bytesOf = (files: ReadonlyArray<{ bytes: number }>): number => files.reduce((sum, file) => sum + file.bytes, 0)

/** What a whole search costs. */
export function costOfParts(price: ModelPrice, parts: ReadonlyArray<{ bytes: number; places: number }>, inAll: number = bytesOf(parts), each = CLAIMS_EACH): number {
  if (parts.length === 0) return 0
  return (parts.length > ORDER_FROM ? costOf.targets(price, inAll) : 0) + parts.reduce((sum, part) => sum + costOf.follow(price, part, inAll), 0) + Math.max(1, looksAt(parts, each)) * costOf.disprove(price, inAll)
}

/** One or two parts are read soon whatever comes first: nobody is asked which one matters most. */
export const ORDER_FROM = 2

// ── before anybody read the repository ──────────────────────────────────────

type SizedFile = Pick<PartFile, 'path' | 'bytes'>

/** Files that are read for a guess: more of them bring a guess hardly nearer, fewer miss a folder that is not like the others. */
const SAMPLE_FILES = 48
/** Files up to `bytes`, and what is usual for them when the sample holds none or few: the share with something marked in it, and places in a kilobyte. */
const SIZES = [
  { bytes: 2_000, marked: 0.25, density: 0.6 },
  { bytes: 8_000, marked: 0.4, density: 0.3 },
  { bytes: 24_000, marked: 0.6, density: 0.25 },
  { bytes: Number.POSITIVE_INFINITY, marked: 0.7, density: 0.2 },
] as const
/** What is usual counts as much as this many files that were read. */
const USUAL = { files: 2, bytes: 8_000, lines: 200, bytesOfLine: 40 } as const

const sizeOf = (bytes: number): number => SIZES.findIndex((size) => bytes < size.bytes)
const byPath = (a: SizedFile, b: SizedFile): number => (a.path < b.path ? -1 : 1)

/** Which files to read for a guess: spread evenly over the sizes and the folders, large ones a little more often. All of a small repository. */
export function sampleOf<T extends SizedFile>(files: readonly T[]): T[] {
  if (files.length <= SAMPLE_FILES) return [...files]
  const weightOfFile = (file: T): number => Math.sqrt(file.bytes + 500)
  const step = files.reduce((sum, file) => sum + weightOfFile(file), 0) / SAMPLE_FILES
  let [passed, next] = [0, step / 2]
  return [...files]
    .sort((a, b) => sizeOf(a.bytes) - sizeOf(b.bytes) || byPath(a, b))
    .filter((file) => {
      passed += weightOfFile(file)
      if (passed < next) return false
      next += step * Math.ceil((passed - next) / step + Number.EPSILON)
      return true
    })
}

/**
 * The parts as they will probably be. `read`: the files of the sample; `marked`: those of them with a way in or a dangerous place. The others are taken to be
 * like the ones of their size that were read, and are put into parts in the same way as those of a survey.
 */
export function guessedParts(files: readonly SizedFile[], read: ReadonlySet<string>, marked: ReadonlyMap<string, PartFile>, harm: Harm = WEAKNESS_HARM): PlannedPart[] {
  const seen = SIZES.map(() => ({ read: 0, marked: 0, bytes: 0, lines: 0, places: 0, rest: 0.5 }))
  for (const { path, bytes } of files) {
    if (!read.has(path)) continue
    const size = seen[sizeOf(bytes)]!
    const file = marked.get(path)
    size.read++
    if (file) Object.assign(size, { marked: size.marked + 1, bytes: size.bytes + file.bytes, lines: size.lines + file.lines, places: size.places + placesOf(file) })
  }
  const probable = [...files].sort(byPath).flatMap(({ path, bytes }): PartFile[] => {
    const known = marked.get(path)
    if (read.has(path)) return known ? [known] : []
    const [size, usual] = [seen[sizeOf(bytes)]!, SIZES[sizeOf(bytes)]!]
    size.rest += (size.marked + usual.marked * USUAL.files) / (size.read + USUAL.files)
    if (size.rest < 1) return []
    size.rest--
    const places = Math.round((bytes * (size.places + (usual.density * USUAL.bytes) / 1_000)) / (size.bytes + USUAL.bytes))
    const bytesOfLine = (size.bytes + USUAL.lines * USUAL.bytesOfLine) / (size.lines + USUAL.lines)
    return [{ path, bytes, lines: Math.ceil(bytes / bytesOfLine), ways: [], dangers: { other: Array.from({ length: Math.max(1, places) }, () => 1) } }]
  })
  return partsOf({ files: probable, since: null }, harm).parts
}

// ── the second look ─────────────────────────────────────────────────────────

export interface Claim extends Suspicion {
  id: string
  /** The part that brought it. */
  part: number
  /** The lines around its place, with their numbers. */
  extract: string
}

const RANK = { critical: 0, high: 1, medium: 2, low: 3 } as const
const sign = (claim: Suspicion): string => {
  const at = claim.steps.at(-1)!
  return `${claim.kind}\0${at.file}\0${at.line}`
}

/** What several parts found at the same place is one claim: the one with the longer way, as bad as the worst of them. */
export function joinClaims<T extends Suspicion>(claims: readonly T[]): T[] {
  const by = new Map<string, T>()
  for (const claim of claims) {
    const key = sign(claim)
    const same = by.get(key)
    if (!same) by.set(key, claim)
    else {
      const fuller = claim.steps.length > same.steps.length ? claim : same
      const worse = RANK[claim.severity] < RANK[same.severity] ? claim : same
      by.set(key, { ...fuller, severity: worse.severity, cwe: [...new Set([...same.cwe, ...claim.cwe])] })
    }
  }
  return [...by.values()]
}

/** The questions of the second look, the worst claims first; those that end in one file go to one agent, which reads it once. */
export function inQuestions<T extends Suspicion>(claims: readonly T[], size: number = PLAN.claims): T[][] {
  const byFile = new Map<string, T[]>()
  for (const claim of [...claims].sort((a, b) => RANK[a.severity] - RANK[b.severity])) {
    const file = claim.steps.at(-1)!.file
    const same = byFile.get(file)
    if (same) same.push(claim)
    else byFile.set(file, [claim])
  }
  const questions: T[][] = []
  const small: T[] = []
  for (const claimsOfFile of byFile.values()) {
    for (let i = 0; i < claimsOfFile.length; i += size) {
      const some = claimsOfFile.slice(i, i + size)
      if (some.length === size) questions.push(some)
      else small.push(...some)
    }
  }
  for (let i = 0; i < small.length; i += size) questions.push(small.slice(i, i + size))
  return questions.sort((a, b) => RANK[a[0]!.severity] - RANK[b[0]!.severity])
}

// ── the limit ───────────────────────────────────────────────────────────────

/** A question that costs more than this many times what is expected goes round in circles, and is ended. */
export const MOST_TIMES = 3
export const LEAST_USD = 0.01

/**
 * How much the next question may cost at the most, or null when the limit has no room for it. `spent`: with the most that the questions at work can still cost;
 * `kept`: for what comes after this step. A question begins only when what is expected of it fits; how far it may go beyond is also bounded by the limit.
 */
export function mostFor(expected: number, money: { limit: number; spent: number; kept: number }): number | null {
  const room = money.limit - money.spent - money.kept
  if (room < Math.max(LEAST_USD, expected)) return null
  return Math.floor(Math.min(room, Math.max(LEAST_USD * 5, expected * MOST_TIMES)) * 10_000) / 10_000
}
