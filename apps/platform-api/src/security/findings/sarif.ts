/**
 * The list as a file in the format SARIF 2.1.0, and such a file of a scanner read (SCN-1,
 * https://docs.oasis-open.org/sarif/sarif/v2.1.0/sarif-v2.1.0.html). Pure.
 *
 * Out: one run for each repository. Each result carries the id of its finding (`OWN_PRINT`), so a file of ours that is taken in again adds
 * nothing. What somebody called no problem or accepted is written as suppressed, as the format wants it.
 *
 * In: what a tool reports as failed and nobody suppressed there. A tool may say little: every part but the message can be missing.
 */
import type { CodeAmount, CodeFindingConfidence, CodeFindingSeverity } from '@nexgile/platform-client'
import type { CodeWindow } from '@nexgile/shared/security-scan/fingerprint'
import { isQualityArea, QUALITY_KINDS } from '@nexgile/shared/security-scan/quality-kinds'
import { WEAKNESS_KINDS, type WeaknessKind } from '@nexgile/shared/security-scan/weakness-kinds'
import { ApiError } from '../../http/errors.ts'
import { wordsOf } from './repair-words.ts'
import { isOpen, isQuiet } from './states.ts'
import type { FileRow } from './store.ts'
import type { IncomingFinding } from './types.ts'

type Json = Record<string, unknown>

/** The name of our program in a file, and the print by which we know our own findings again. */
export const OWN_TOOL = 'Nexgile'
const OWN_PRINT = 'nexgileFinding/v1'
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

// ── out ─────────────────────────────────────────────────────────────────────

const LEVEL: Record<CodeFindingSeverity, 'error' | 'warning' | 'note'> = { critical: 'error', high: 'error', medium: 'warning', low: 'note' }
/** Readers of SARIF sort by this number (0 to 10); the bounds are the ones that they and `severityOf` use. */
const NUMBER: Record<CodeFindingSeverity, string> = { critical: '9.5', high: '8.0', medium: '5.5', low: '2.0' }
const PRECISION: Record<CodeFindingConfidence, string> = { sure: 'very-high', likely: 'high', unsure: 'low' }

const uriOf = (path: string): string => path.split('/').map(encodeURIComponent).join('/')

export interface SarifOptions {
  /** The page of a finding in the app. */
  pageOf: (findingId: string) => string
  /** The English words of a kind. */
  titleOfKind: (area: string, kind: string) => string
}

export function sarifFile(rows: readonly FileRow[], { pageOf, titleOfKind }: SarifOptions): string {
  const runs = [...Map.groupBy(rows, (row) => row.repositoryId).values()].map((findings) => {
    const { repositoryId, repositoryName, repositoryUrl, defaultBranch } = findings[0]!
    const rules = [...Map.groupBy(findings, ({ area, kind }) => `${area}/${kind}`)]
    const index = new Map(rules.map(([id], i) => [id, i]))
    return {
      tool: { driver: { name: OWN_TOOL, rules: rules.map(([id, of]) => ({ id, shortDescription: { text: titleOfKind(of[0]!.area, of[0]!.kind) }, properties: { tags: [of[0]!.area, ...cweTags(of)] } })) } },
      automationDetails: { id: `nexgile/${repositoryId}/` },
      originalUriBaseIds: { SRCROOT: { description: { text: 'The root of the repository.' } } },
      ...(repositoryUrl ? { versionControlProvenance: [{ repositoryUri: repositoryUrl, ...(defaultBranch ? { branch: defaultBranch } : {}) }] } : {}),
      results: findings.map((f) => resultOf(f, index.get(`${f.area}/${f.kind}`)!, pageOf(f.id))),
      columnKind: 'utf16CodeUnits',
      properties: { repository: repositoryName },
    }
  })
  return JSON.stringify({ $schema: 'https://json.schemastore.org/sarif-2.1.0.json', version: '2.1.0', runs }, null, 1)
}

/** The CWE numbers of a rule: those of its findings, or the first of its kind, so that every reader knows what it is. */
function cweTags(findings: readonly FileRow[]): string[] {
  const own = [...new Set(findings.flatMap((f) => f.cwe))].sort((a, b) => a - b).slice(0, 20)
  const numbers = own.length > 0 ? own : (WEAKNESS_KINDS[findings[0]!.kind as WeaknessKind] ?? []).slice(0, 1)
  return numbers.map((n) => `external/cwe/cwe-${String(n).padStart(3, '0')}`)
}

function resultOf(f: FileRow, ruleIndex: number, page: string): Json {
  const text = [f.title, f.description, ...(f.proposal ? [`What to change: ${f.proposal}`] : [])].filter((part) => part).join('\n\n')
  const region = f.startLine === null ? null : { startLine: f.startLine, endLine: f.endLine ?? f.startLine }
  const flagged = region && f.code ? f.code.lines.slice(region.startLine - f.code.startLine, region.endLine - f.code.startLine + 1) : []
  return {
    ruleId: `${f.area}/${f.kind}`, ruleIndex, level: LEVEL[f.severity], kind: 'fail', message: { text },
    ...(f.path === null
      ? {}
      : {
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: uriOf(f.path), uriBaseId: 'SRCROOT' },
                ...(region ? { region: { ...region, ...(flagged.length > 0 ? { snippet: { text: flagged.join('\n') } } : {}) } } : {}),
                ...(f.code ? { contextRegion: { startLine: f.code.startLine, endLine: f.code.startLine + f.code.lines.length - 1, snippet: { text: f.code.lines.join('\n') } } } : {}),
              },
            },
          ],
        }),
    partialFingerprints: { [OWN_PRINT]: f.id, ...(f.printExact ? { 'nexgileCode/v1': f.printExact } : {}) },
    ...(f.steps.length > 0 ? { codeFlows: [{ message: { text: wordsOf(f.area)?.way ?? 'How somebody gets in' }, threadFlows: [{ locations: f.steps.map((step) => ({ location: { message: { text: step } } })) }] }] } : {}),
    ...(isQuiet(f.state) ? { suppressions: [{ kind: 'external', status: 'accepted', ...(f.stateReason ? { justification: f.stateReason } : {}) }] } : {}),
    ...(f.state === 'repaired' ? { baselineState: 'absent' } : {}),
    ...(f.commit ? { provenance: { firstDetectionTimeUtc: f.firstSeenAt.toISOString(), lastDetectionTimeUtc: f.lastSeenAt.toISOString() } } : {}),
    hostedViewerUri: page,
    properties: {
      // by this number other programs take a result for a weakness
      ...(isQualityArea(f.area) ? {} : { 'security-severity': NUMBER[f.severity] }), precision: PRECISION[f.confidence], severity: f.severity, state: f.state, isOpen: isOpen(f.state), foundBy: f.foundBy.map(({ kind, name }) => (name === kind ? kind : name)),
      ...(f.acceptedUntil ? { acceptedUntil: f.acceptedUntil } : {}), ...(f.advisories.length > 0 ? { advisories: f.advisories } : {}),
      ...(f.amount ? { counted: f.amount } : {}),
      ...(f.dependency ? { package: { ecosystem: f.dependency.ecosystem, name: f.dependency.name, version: f.dependency.version, fixedIn: f.dependency.fixedIn ?? null } } : {}),
    },
  }
}

// ── in ──────────────────────────────────────────────────────────────────────

export interface SarifRun {
  /** The name of the tool. */
  source: string
  /** The addresses under which the tool knows the repository. */
  repositories: string[]
  branch: string | null
  commit: string | null
  /** When the tool ended, when it says so. */
  endedAt: Date | null
  /** The tool says that it could not do all its work: what it does not name may still be there. */
  isBroken: boolean
  findings: IncomingFinding[]
  /** Findings of a list like ours, when the file is one that we wrote; `finding` null: it was not open any more. */
  own: Array<{ id: string; finding: IncomingFinding | null }>
}

const obj = (value: unknown): Json => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : {})
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value : null)
const count = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null)
const refuse = (message: string) => new ApiError('validation_failed', undefined, { details: [{ path: 'body', message }] })

/** Reads a file; 400 with the reason when it is none of SARIF 2.1.0. */
export function readSarif(bytes: Uint8Array): SarifRun[] {
  let file: Json
  try {
    file = obj(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)))
  } catch {
    throw refuse('is not JSON in UTF-8')
  }
  if (!Array.isArray(file.runs)) throw refuse('is not a SARIF file: it has no "runs"')
  if (typeof file.version !== 'string' || !file.version.startsWith('2.1')) throw refuse(`must be SARIF 2.1.0, and this file says ${JSON.stringify(file.version ?? null).slice(0, 40)}`)
  return file.runs.map((run, i) => readRun(obj(run), `runs[${i}]`))
}

function readRun(run: Json, at: string): SarifRun {
  // read as an empty list, it would say that nothing is weak any more
  if (run.results !== undefined && run.results !== null && !Array.isArray(run.results)) throw refuse(`${at}.results must be a list`)
  const driver = obj(obj(run.tool).driver)
  const components = [driver, ...list(obj(run.tool).extensions).map(obj)]
  const places = list(run.versionControlProvenance).map(obj)
  const ends = list(run.invocations).map((one) => Date.parse(text(obj(one).endTimeUtc) ?? '')).filter((at) => !Number.isNaN(at))
  const result: SarifRun = {
    source: (text(driver.name) ?? 'SARIF').trim(),
    repositories: places.map((place) => text(place.repositoryUri)).filter((uri) => uri !== null),
    branch: text(places[0]?.branch)?.replace(/^refs\/heads\//, '') ?? null,
    commit: text(places[0]?.revisionId),
    endedAt: ends.length > 0 ? new Date(Math.max(...ends)) : null,
    // a run without results did not look (SARIF 2.1.0, 3.14.23), and what is no result may have been one
    isBroken: !Array.isArray(run.results) || run.results.some((one) => obj(one) !== one) || list(run.invocations).some((one) => obj(one).executionSuccessful === false),
    findings: [], own: [],
  }
  const context = { run, components, bases: obj(run.originalUriBaseIds), artifacts: list(run.artifacts).map(obj) }
  for (const one of list(run.results).map(obj)) {
    const id = result.source === OWN_TOOL ? text(obj(one.partialFingerprints)[OWN_PRINT]) : null
    const finding = (one.kind === undefined || one.kind === 'fail') && one.baselineState !== 'absent' && !isSuppressed(one) ? readResult(one, context) : null
    if (id && UUID.test(id)) result.own.push({ id: id.toLowerCase(), finding })
    else if (finding) result.findings.push(finding)
  }
  return result
}

/** Suppressed at the tool, unless somebody still looks at it or said no. */
const isSuppressed = (result: Json): boolean => {
  const all = list(result.suppressions).map(obj)
  return all.length > 0 && all.every(({ status }) => status !== 'underReview' && status !== 'rejected')
}

interface RunContext {
  run: Json
  components: Json[]
  bases: Json
  artifacts: Json[]
}

/** The rule of a result: by its number, by its name, or by the name of the group that it is in (`CA1000/1` is of `CA1000`). */
function ruleOf(result: Json, { components }: RunContext): { id: string | null; rule: Json; component: Json } {
  const ref = obj(result.rule)
  const id = text(result.ruleId) ?? text(ref.id)
  const at = count(obj(ref.toolComponent).index)
  const component = (at === null ? undefined : components[at + 1]) ?? components[0]!
  const index = count(result.ruleIndex) ?? count(ref.index)
  const byIndex = index === null ? undefined : list(component.rules)[index]
  if (byIndex) return { id: id ?? text(obj(byIndex).id), rule: obj(byIndex), component }
  if (id === null) return { id, rule: {}, component }
  for (let name = id; name; name = name.includes('/') ? name.slice(0, name.lastIndexOf('/')) : '') {
    for (const one of components) {
      const rule = rulesByName(one).get(name)
      if (rule) return { id, rule, component: one }
    }
  }
  return { id, rule: {}, component }
}

const named = new WeakMap<Json, Map<string, Json>>()
function rulesByName(component: Json): Map<string, Json> {
  let rules = named.get(component)
  if (!rules) {
    rules = new Map(list(component.rules).map(obj).flatMap((rule) => (text(rule.id) ? [[text(rule.id)!, rule] as const] : [])))
    named.set(component, rules)
  }
  return rules
}

/** The words of a message: written out, or kept once at the rule or the tool with places for what differs. `[words](1)` points into the file: the words stay. */
function messageOf(message: Json, rule: Json, component: Json): string | null {
  const id = text(message.id)
  const found = text(message.text) ?? text(message.markdown) ?? (id ? (text(obj(obj(rule.messageStrings)[id]).text) ?? text(obj(obj(component.globalMessageStrings)[id]).text)) : null)
  if (!found) return null
  const given = list(message.arguments)
  return found.replace(/\{(\d{1,3})\}/g, (whole, n: string) => (typeof given[Number(n)] === 'string' ? (given[Number(n)] as string) : whole)).replace(/(?<!\\)\[((?:[^\]\\]|\\.){1,500})\]\(\d{1,9}\)/g, '$1')
}

const NAMES: Record<string, CodeFindingSeverity> = {
  critical: 'critical', blocker: 'critical', high: 'high', error: 'high', major: 'high', important: 'high', medium: 'medium', moderate: 'medium', warning: 'medium', low: 'low', minor: 'low', note: 'low', info: 'low', informational: 'low', none: 'low',
}
/** Only these are more than a topic when they stand among the tags. */
const WORDS: ReadonlyMap<string, CodeFindingSeverity> = new Map((['critical', 'high', 'medium', 'low'] as const).map((word) => [word, word]))
const byNumber = (n: number): CodeFindingSeverity => (n >= 9 ? 'critical' : n >= 7 ? 'high' : n >= 4 ? 'medium' : 'low')

/** A word of the tool about a result or a rule, under one of these names or with the name of the tool before it (`zizmor/severity`). */
function said(properties: Json, ...names: string[]): string {
  const key = names.find((name) => properties[name] !== undefined) ?? Object.keys(properties).find((one) => one.includes('/') && names.includes(one.slice(one.lastIndexOf('/') + 1)))
  return key ? String(properties[key]).toLowerCase() : ''
}

/** How bad it is: by the number from 0 to 10, by a word of the tool, and only then by the level, which most tools set to "error" for all. */
export function severityOf(result: Json, rule: Json): CodeFindingSeverity {
  for (const properties of [obj(result.properties), obj(rule.properties)]) {
    const number = Number.parseFloat(String(properties['security-severity'] ?? properties.cvssv3_baseScore ?? ''))
    if (number >= 0 && number <= 10) return byNumber(number)
    const word = NAMES[said(properties, 'security-severity', 'severity', 'issue_severity')] ?? list(properties.tags).map((tag) => WORDS.get(String(tag).toLowerCase())).find((one) => one)
    if (word) return word
  }
  return NAMES[text(result.level) ?? text(obj(rule.defaultConfiguration).level) ?? 'warning'] ?? 'medium'
}

function confidenceOf(result: Json, rule: Json): CodeFindingConfidence {
  for (const properties of [obj(result.properties), obj(rule.properties)]) {
    const word = said(properties, 'precision', 'confidence', 'issue_confidence')
    if (word === 'very-high') return 'sure'
    if (word === 'high' || word === 'medium') return 'likely'
    if (word === 'low') return 'unsure'
  }
  return 'likely'
}

const cweIn = (value: string): number[] => [...value.matchAll(/\bcwe[-_ :/]*(\d{1,5})\b/gi)].map((match) => Number(match[1]))

/** From the tags and the classes of the rule and the result. */
function cweOf(result: Json, rule: Json): number[] {
  const words: string[] = []
  for (const one of [result, rule]) {
    const properties = obj(one.properties)
    for (const tag of [...list(properties.tags), ...list(properties.cwe), properties.cwe]) if (typeof tag === 'string') words.push(tag)
  }
  const classes = [...list(result.taxa).map(obj), ...list(rule.relationships).map((one) => obj(obj(one).target))]
  for (const target of classes) {
    const id = text(target.id)
    if (id && /^cwe/i.test(text(obj(target.toolComponent).name) ?? '')) words.push(/^\d+$/.test(id) ? `CWE-${id}` : id)
  }
  return [...new Set(words.flatMap(cweIn))]
}

const decoded = (uri: string): string => {
  try {
    return decodeURIComponent(uri)
  } catch {
    return uri
  }
}

/** Where a file is, as the tool writes it: from the root of the repository, or a whole address on the machine where the tool ran (paths.ts reads those). */
function pathOf(place: Json, { bases, artifacts }: RunContext): string | null {
  const index = count(place.index)
  const at = text(place.uri) ? place : index === null ? place : obj(artifacts[index]?.location)
  const uri = text(at.uri)
  if (!uri) return null
  const path = decoded(uri.replace(/[?#].*$/, ''))
  const base = text(at.uriBaseId)
  const root = base ? rootOf(base, bases) : null
  if (/^[a-z][a-z0-9+.-]*:/i.test(uri) && !/^[a-z]:[\\/]/i.test(path)) {
    // a whole address: without the root of the repository, when the file says which that is
    for (const name of Object.keys(bases)) {
      const known = rootOf(name, bases)
      if (known && known !== '/' && path.startsWith(known)) return path.slice(known.length)
    }
    return path.replace(/^file:\/{2,}/i, '/')
  }
  // a base below the root of the repository (`src/`), written from the root
  return root && !/^[a-z][a-z0-9+.-]*:/i.test(root) && !root.startsWith('/') ? `${root}${path}` : path
}

/** The address of a named root: its own, or one below another. */
function rootOf(name: string, bases: Json, depth = 0): string | null {
  const base = obj(bases[name])
  const uri = text(base.uri)
  if (uri === null) return null
  const under = text(base.uriBaseId)
  const above = under && depth < 5 ? rootOf(under, bases, depth + 1) : null
  return `${above ?? ''}${decoded(uri)}`
}

const codeOf = (region: Json): CodeWindow | null => {
  const [startLine, snippet] = [count(region.startLine), text(obj(region.snippet).text)]
  return startLine && snippet ? { startLine, lines: snippet.replace(/\r?\n$/, '').split(/\r?\n/) } : null
}

/** The part of a rule's help that says what to change. */
function advice(help: Json): string | null {
  const words = text(help.markdown) ?? text(help.text)
  if (!words) return null
  const part = /(?:^|\n)#{1,4} *(?:recommendations?|remediation|how to fix(?: it)?|solution|fix)\b[^\n]*\n([\s\S]*?)(?=\n#{1,4} |$)/i.exec(words)?.[1]?.trim()
  return part || words
}

const isOurFile = ({ run }: Pick<RunContext, 'run'>): boolean => text(obj(obj(run.tool).driver).name) === OWN_TOOL

/** What our other searches found (SCN-5) says so in its rule, `speed/query_in_loop`, and is none about security in another list either. */
function ofOurs(id: string | null, result: Json, { run }: RunContext): Pick<IncomingFinding, 'area' | 'kind' | 'amount'> | null {
  const [area, kind] = (id ?? '').split('/')
  if (!isOurFile({ run }) || !area || !kind || !isQualityArea(area) || !(QUALITY_KINDS[area] as readonly string[]).includes(kind)) return null
  const { value, unit, of } = obj(obj(result.properties).counted)
  return { area, kind, amount: typeof value === 'number' && typeof unit === 'string' ? { value, unit: unit as CodeAmount['unit'], of: text(of) } : null }
}

function readResult(result: Json, context: RunContext): IncomingFinding {
  const { id, rule, component } = ruleOf(result, context)
  const message = messageOf(obj(result.message), rule, component)
  const short = text(obj(rule.shortDescription).text)
  const full = text(obj(rule.fullDescription).text)
  const place = obj(obj(list(result.locations)[0]).physicalLocation)
  const region = obj(place.region)
  // some tools name each finding by its rule alone ("Semgrep Finding: …"): then the message says more, as in a file of our own, where a rule is a kind
  const says = short && !(id && short.includes(id)) && !isOurFile(context) ? short : (message ?? short ?? full)
  const title = says?.split(/\n|(?<=[.!?])(?<!\b(?:e\.g|i\.e|etc|vs)\.) (?![a-z])/)[0]?.trim().replace(/\.$/, '') || text(rule.name) || id || 'A finding without a name'
  const explains = isOurFile(context) && message?.startsWith(`${title}\n`) ? message.slice(title.length).trim() : message
  const told = [explains, full].filter((words, i, all): words is string => words !== null && words.trim().replace(/\.$/, '') !== title && all.indexOf(words) === i)
  const flow = obj(list(obj(list(result.codeFlows)[0]).threadFlows)[0])
  const steps = list(flow.locations).flatMap((one) => {
    const location = obj(obj(one).location)
    const [words, at] = [messageOf(obj(location.message), rule, component), obj(location.physicalLocation)]
    const [path, line] = [pathOf(obj(at.artifactLocation), context), count(obj(at.region).startLine)]
    const where = path ? `${path}${line ? `:${line}` : ''}` : null
    return words || where ? [[words, where && `(${where})`].filter((part) => part).join(' ')] : []
  })
  const prints = obj(result.fingerprints)
  return {
    cwe: cweOf(result, rule), rule: id, severity: severityOf(result, rule), confidence: confidenceOf(result, rule), title,
    key: text(result.correlationGuid) ?? text(prints[Object.keys(prints).sort().at(-1) ?? '']) ?? null,
    description: told.join('\n\n') || null, steps, proposal: text(obj(obj(list(result.fixes)[0]).description).text) ?? advice(obj(rule.help)),
    path: pathOf(obj(place.artifactLocation), context), startLine: count(region.startLine) || null, endLine: count(region.endLine) || null, code: codeOf(obj(place.contextRegion)) ?? codeOf(region),
    advisories: [...new Set([id ?? '', ...list(obj(rule.properties).tags).filter((tag) => typeof tag === 'string')].flatMap((words) => words.match(/\b(?:CVE-\d{4}-\d{4,}|GHSA(?:-[23456789cfghjmpqrvwx]{4}){3})\b/gi) ?? []))],
    url: text(result.hostedViewerUri) ?? text(rule.helpUri), ...ofOurs(id, result, context),
  }
}
