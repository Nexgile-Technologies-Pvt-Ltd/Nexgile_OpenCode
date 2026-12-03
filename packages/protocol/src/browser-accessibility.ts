/**
 * What browser_tool's `check-accessibility` tells the model (BRW-14): the failed axe-core rules of
 * a page, worst first, in a few hundred characters per rule at most. The Coding Agent's
 * `browser_check_accessibility` (its `accessibilityReport.ts`).
 *
 * The main process runs axe-core, bundled with the app (nothing is fetched, so the check works
 * offline), in an isolated world of the agent's page, and hands the findings here, already
 * trimmed to what is shown (`ACCESSIBILITY_PAGE_RUN_SOURCE`). The words are the model's, so they
 * stay English.
 *
 * PURE: no Electron, no fs.
 */

/** The axe-core rules that run: every WCAG 2.0, 2.1 and 2.2 rule at levels A and AA, no best practices. */
export const AXE_WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] as const

/** At most this many rules are listed; the rest are counted. */
export const ACCESSIBILITY_MAX_RULES = 20

/** At most this many elements are listed per rule; the rest are counted. */
export const ACCESSIBILITY_MAX_ELEMENTS = 5

/** An element's HTML is cut to this many characters. */
export const ACCESSIBILITY_SNIPPET_CHARS = 120

/** The whole report is at most this many characters. */
export const ACCESSIBILITY_REPORT_CHARS = 6_000

/** How long one check may take. */
export const ACCESSIBILITY_TIMEOUT_MS = 30_000

/** The answer when the session has no page to check. */
export const ACCESSIBILITY_NO_PAGE =
  'No page is open in this session yet. Open one with navigate first, then check it with check-accessibility.'

/**
 * The part of the page a call asks to check, or undefined for the whole page. A left-out argument
 * sent as "", "null" or "undefined" means the whole page: no page names an element so.
 */
export function accessibilitySelectorOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const selector = value.trim()
  return selector === '' || /^(null|undefined)$/i.test(selector) ? undefined : selector
}

/** An element's selector, and a rule's own sentence, are cut to these. */
const TARGET_CHARS = 100
const HELP_CHARS = 160

const IMPACT_ORDER: Readonly<Record<string, number>> = { critical: 0, serious: 1, moderate: 2, minor: 3 }

/** One element a rule failed on: a CSS selector for it and its HTML, as axe-core gives them. */
export interface AccessibilityElement {
  target: string
  html: string
}

/** One failed axe-core rule. */
export interface AccessibilityViolation {
  /** axe-core's rule ID, such as `image-alt`. */
  id: string
  /** `critical`, `serious`, `moderate` or `minor`; axe-core may leave it out. */
  impact?: string | null
  /** axe-core's one sentence for the rule, such as "Images must have alternative text". */
  help: string
  /** axe-core's tags for the rule: its WCAG level (`wcag2a`) and success criteria (`wcag111`) among them. */
  tags: readonly string[]
  /** The first elements it failed on, in page order. */
  nodes: readonly AccessibilityElement[]
  /** How many elements it failed on in all, `nodes` included. */
  nodeCount: number
}

/** One run of the check on one page. */
export interface AccessibilityCheck {
  /** The page, as the report names it: its path and query, such as `/a11y`. */
  page: string
  /** The part of the page that was checked, when not all of it. */
  selector?: string
  /** The version of axe-core that ran. */
  axeVersion: string
  violations: readonly AccessibilityViolation[]
  /** How many different elements the violations are on. */
  elementCount: number
  /** How many rules axe-core could not decide by itself (its `incomplete` results). */
  incomplete: number
  /** Whether the page has a frame, which the check does not enter. */
  hasFrames: boolean
}

/** What the page sends back from a run (`ACCESSIBILITY_PAGE_RUN_SOURCE`). */
export interface AccessibilityPageRun {
  version?: string
  violations?: AccessibilityViolation[]
  elementCount?: number
  incomplete?: number
  hasFrames?: boolean
  noMatch?: boolean
  badSelector?: string
  missing?: boolean
}

/** `A` or `AA`, from a rule's tags; undefined for a rule with neither. */
export function wcagLevelOf(tags: readonly string[]): 'A' | 'AA' | undefined {
  if (tags.some((tag) => /^wcag2\d?a$/.test(tag))) return 'A'
  if (tags.some((tag) => /^wcag2\d?aa$/.test(tag))) return 'AA'
  return undefined
}

/** The WCAG success criteria a rule's tags name: `wcag143` is 1.4.3, `wcag1410` is 1.4.10. */
export function successCriteriaOf(tags: readonly string[]): string[] {
  const criteria: string[] = []
  for (const tag of tags) {
    const match = /^wcag(\d)(\d)(\d{1,2})$/.exec(tag)
    if (match) {
      const criterion = `${match[1]}.${match[2]}.${match[3]}`
      if (!criteria.includes(criterion)) criteria.push(criterion)
    }
  }
  return criteria
}

/** Worst impact first, then by rule ID. */
export function sortViolations(violations: readonly AccessibilityViolation[]): AccessibilityViolation[] {
  const rank = (violation: AccessibilityViolation) => IMPACT_ORDER[violation.impact ?? ''] ?? 4
  return [...violations].sort((a, b) => rank(a) - rank(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

/** The report's first line: what was checked, and what it found. */
function headline(check: AccessibilityCheck): string {
  const where = check.selector ? `${JSON.stringify(check.selector)} on ${check.page}` : check.page
  const head = `Accessibility check of ${where} (axe-core ${check.axeVersion}, WCAG 2.2 A and AA)`
  if (check.violations.length === 0) return `${head}: no problems found.`
  const rules = check.violations.length
  const elements = Math.max(check.elementCount, 1)
  return `${head}: ${rules} ${rules === 1 ? 'rule' : 'rules'} failed on ${elements} ${elements === 1 ? 'element' : 'elements'}.`
}

function oneLine(text: string, limit: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat
}

/** `- label (critical, WCAG A, 4.1.2): Form elements must have labels. 1 element: input <input type="text">` */
export function violationLine(violation: AccessibilityViolation): string {
  const level = wcagLevelOf(violation.tags)
  const about = [
    violation.impact || undefined,
    level ? `WCAG ${level}` : undefined,
    successCriteriaOf(violation.tags).join(', ') || undefined,
  ].filter((part): part is string => part !== undefined)
  const help = oneLine(violation.help, HELP_CHARS).replace(/\.$/, '')
  const count = Math.max(violation.nodeCount, violation.nodes.length)
  const shown = violation.nodes.slice(0, ACCESSIBILITY_MAX_ELEMENTS).map((node) => {
    const target = oneLine(node.target, TARGET_CHARS)
    const html = oneLine(node.html, ACCESSIBILITY_SNIPPET_CHARS)
    return html ? `${target} ${html}` : target
  })
  const more = count - shown.length
  const elements = count === 0 ? '' : ` ${count} ${count === 1 ? 'element' : 'elements'}: ${shown.join('; ')}${more > 0 ? `; and ${more} more` : ''}`
  return `- ${violation.id}${about.length > 0 ? ` (${about.join(', ')})` : ''}: ${help}.${elements}`
}

/**
 * The command's answer. Rules worst first (critical, serious, moderate, minor), then by rule ID; at
 * most `ACCESSIBILITY_MAX_RULES` rules and `ACCESSIBILITY_MAX_ELEMENTS` elements a rule, the rest
 * counted as "and N more"; never over `ACCESSIBILITY_REPORT_CHARS` characters.
 */
export function formatAccessibilityReport(check: AccessibilityCheck): string {
  const notes = [
    ...(check.hasFrames ? ['Frames inside the page are not checked.'] : []),
    ...(check.incomplete > 0 ? [`Some rules need a person to judge (${check.incomplete}); they are not listed.`] : []),
  ]
  const lines = [headline(check)]
  const sorted = sortViolations(check.violations)
  // What the notes and a closing "and N more rules" line may need
  const reserve = notes.reduce((total, note) => total + note.length + 1, 0) + 40
  let used = lines[0]!.length
  let listed = 0
  for (const violation of sorted.slice(0, ACCESSIBILITY_MAX_RULES)) {
    const line = violationLine(violation)
    if (used + 1 + line.length + reserve > ACCESSIBILITY_REPORT_CHARS) break
    lines.push(line)
    used += 1 + line.length
    listed++
  }
  if (listed < sorted.length) {
    const more = sorted.length - listed
    lines.push(`- and ${more} more ${more === 1 ? 'rule' : 'rules'}`)
  }
  return [...lines, ...notes].join('\n').slice(0, ACCESSIBILITY_REPORT_CHARS)
}

/** The page as the report names it: its path and query (`/a11y`), or the address itself for a page with no path. */
export function accessibilityPageLabel(url: string): string {
  try {
    const parsed = new URL(url)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return `${parsed.pathname}${parsed.search}`
  } catch {
    // Not a URL: shown as it is
  }
  return url.length > 120 ? `${url.slice(0, 119)}…` : url
}

/** The report, or the error a page run asks for, from what the page sent back. */
export function accessibilityResultOf(run: AccessibilityPageRun, url: string, selector: string | undefined): { ok: true; text: string; problems: number } | { ok: false; message: string } {
  if (run.missing) return { ok: false, message: 'axe-core did not load in the page, so nothing was checked.' }
  if (run.badSelector !== undefined) {
    return { ok: false, message: `${JSON.stringify(selector)} is not a CSS selector the page accepts: ${run.badSelector} Leave out the selector to check the whole page.` }
  }
  if (run.noMatch) {
    return { ok: false, message: `No element on ${accessibilityPageLabel(url)} matches ${JSON.stringify(selector)}, so nothing was checked. Leave out the selector to check the whole page.` }
  }
  const check: AccessibilityCheck = {
    page: accessibilityPageLabel(url),
    ...(selector ? { selector } : {}),
    axeVersion: run.version || 'unknown',
    violations: run.violations ?? [],
    elementCount: run.elementCount ?? 0,
    incomplete: run.incomplete ?? 0,
    hasFrames: run.hasFrames === true,
  }
  return { ok: true, text: formatAccessibilityReport(check), problems: check.violations.length }
}

/**
 * Runs axe in the page's isolated world, where axe-core was loaded (`window.axe` there never
 * touches the page's own globals), and answers an `AccessibilityPageRun`. An expression: `options`
 * is spliced in as JSON.
 */
export function accessibilityPageRunSource(selector: string | undefined): string {
  const options = {
    selector: selector ?? null,
    tags: [...AXE_WCAG_TAGS],
    maxNodes: ACCESSIBILITY_MAX_ELEMENTS,
    targetChars: 300,
    htmlChars: 400,
  }
  return `(async (options) => {
  const axe = window.axe
  if (!axe || typeof axe.run !== 'function') return { missing: true }
  if (options.selector) {
    try {
      if (document.querySelectorAll(options.selector).length === 0) return { noMatch: true }
    } catch (error) {
      return { badSelector: error && error.message ? String(error.message) : String(error) }
    }
  }
  const context = options.selector ? { include: [options.selector] } : document
  const results = await axe.run(context, {
    runOnly: { type: 'tag', values: options.tags },
    resultTypes: ['violations'],
    iframes: false,
    elementRef: false,
    ancestry: false,
    xpath: false,
  })
  const targetOf = (node) => (node.target || []).map((part) => (Array.isArray(part) ? part.join(' >>> ') : String(part))).join(' ')
  const elements = new Set()
  const violations = (results.violations || []).map((violation) => {
    const nodes = violation.nodes || []
    for (const node of nodes) elements.add(targetOf(node))
    return {
      id: String(violation.id),
      impact: typeof violation.impact === 'string' ? violation.impact : null,
      help: String(violation.help || ''),
      tags: Array.isArray(violation.tags) ? violation.tags.map(String) : [],
      nodeCount: nodes.length,
      nodes: nodes.slice(0, options.maxNodes).map((node) => ({
        target: targetOf(node).slice(0, options.targetChars),
        html: String(node.html || '').slice(0, options.htmlChars),
      })),
    }
  })
  return {
    version: String(axe.version || ''),
    violations,
    elementCount: elements.size,
    incomplete: Array.isArray(results.incomplete) ? results.incomplete.length : 0,
    hasFrames: document.querySelector('iframe, frame') !== null,
  }
})(${JSON.stringify(options)})`
}
