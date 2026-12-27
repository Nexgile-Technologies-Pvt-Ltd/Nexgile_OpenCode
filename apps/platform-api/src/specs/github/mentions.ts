/**
 * Work item keys a pull request mentions (SPC-12 step 2), pure:
 *
 * - in the title and the body, written in upper case as people write them (`\b([A-Z][A-Z0-9]{1,5})-(\d{1,6})\b`), outside
 *   the fenced code blocks of the body (``` or ~~~ fences; inline code counts);
 * - in the head branch name, in any case, between separators (`/`, `-`, `_`, the start and the end), so
 *   `nex-12-lockout` and `feature/NEX-12` both name `NEX-12`.
 *
 * A number with a leading zero (`NEX-012`) is no key: keys are numbered from 1 with no zeros in front. Each key is listed
 * once, in the order it first appears (title, body, branch). Which of them link is decided against the projects
 * connected to the repository and their items (`MENTIONS_PER_PR` at most per pull request).
 *
 * A description also names items the pull request does not do ("GOV-16 stays a separate task", "builds on GOV-13"). A key
 * of the body therefore says whether the body claims it: after a closing word on its line ("Fixes NEX-12 and NEX-14",
 * "Work item: [NEX-12](…)"), or in the list under a line that ends in one ("Closes:"). Any other key of the body is
 * `inPassing`: it links only when nothing else names an item (`mentionedItems` of `apply.ts`).
 */

/** Items one pull request links at most; the rest are named in the PR comment's note. */
export const MENTIONS_PER_PR = 20

export interface Mention {
  /** `NEX-12`. */
  key: string
  projectKey: string
  number: number
  where: 'title' | 'body' | 'branch'
  /** Named in the body without a word that says this pull request does the item. */
  inPassing?: true
}

const TEXT_KEY = /\b([A-Z][A-Z0-9]{1,5})-(\d{1,6})\b/g
const BRANCH_KEY = /(?:^|[/_-])([A-Za-z][A-Za-z0-9]{1,5})-(\d{1,6})(?=$|[/_-])/g
/** Words after which a description names what the pull request does, GitHub's own among them. */
const CLOSING = /^(?:close[sd]?|closing|fix(?:e[sd]|ing)?|resolve[sd]?|resolving|implement(?:s|ed|ing)?|complete[sd]?|completing|finish(?:e[sd]|ing)?)$/i
/** What may stand between a closing word and a key after it: "Fixes NEX-1, NEX-2 and [NEX-3](…)". */
const JOINING = /^(?:and|or|also|the|task|tasks|issue|issues)$/i
const LIST_LINE = /^\s*(?:[-*+]|\d{1,3}[.)])\s/
/** "Work item: [NEX-12](…)", an address, a word (with the number of a key), or one other character. */
const TOKEN = /\bwork items?\b|\bhttps?:\/\/[^\s)]+|[A-Za-z][A-Za-z0-9]*(?:-\d+)?|[\s\S]/gi
const BETWEEN = /^[\s,;:&*_`[\]()#"'+/-]$/
const FENCE = /^ {0,3}(`{3,}|~{3,})/

/** The body without the lines of its fenced code blocks (an unclosed fence runs to the end, as CommonMark reads it). */
export function withoutFencedCode(body: string): string {
  const out: string[] = []
  let open: string | null = null
  for (const line of body.split(/\r?\n/)) {
    const m = FENCE.exec(line)
    if (open) {
      // a closing fence is the same character, at least as long, with nothing after it but spaces
      if (m && m[1]![0] === open[0] && m[1]!.length >= open.length && /^ {0,3}[`~]+\s*$/.test(line)) open = null
      continue
    }
    if (m) {
      open = m[1]!
      continue
    }
    out.push(line)
  }
  return out.join('\n')
}

/** The keys the body says this pull request does: after a closing word on the line, or in the list under one. */
function claimedKeys(body: string): Set<string> {
  const out = new Set<string>()
  let list = false
  for (const line of body.split('\n')) {
    if (line.trim() === '') continue
    let claims: boolean = list && LIST_LINE.test(line)
    list = claims
    let keySince = true
    const text = claims ? line.replace(LIST_LINE, '') : line
    for (const [token] of text.matchAll(TOKEN)) {
      if (CLOSING.test(token) || /^work items?$/i.test(token)) {
        claims = true
        keySince = false
      } else if (/^https?:/i.test(token) || /^[A-Z][A-Z0-9]{1,5}-\d{1,6}$/.test(token)) {
        if (claims) for (const [key] of token.matchAll(TEXT_KEY)) out.add(key)
        keySince = true
      } else if (!BETWEEN.test(token) && !JOINING.test(token)) claims = false
    }
    if (claims && !keySince) list = true
  }
  return out
}

function push(out: Mention[], seen: Set<string>, projectKey: string, digits: string, where: Mention['where'], claimed?: ReadonlySet<string>): void {
  if (digits.startsWith('0')) return
  const key = `${projectKey}-${digits}`
  if (seen.has(key)) {
    // the branch names what the body named only in passing
    if (!claimed) delete out.find((m) => m.key === key)!.inPassing
    return
  }
  seen.add(key)
  out.push({ key, projectKey, number: Number(digits), where, ...(claimed && !claimed.has(key) ? { inPassing: true as const } : {}) })
}

/** The keys `pr` mentions, each once, in order of first appearance. */
export function mentionedKeys(pr: { title?: string | null; body?: string | null; headRef?: string | null }): Mention[] {
  const out: Mention[] = []
  const seen = new Set<string>()
  const body = withoutFencedCode(pr.body ?? '')
  const claimed = claimedKeys(body)
  for (const m of (pr.title ?? '').matchAll(TEXT_KEY)) push(out, seen, m[1]!, m[2]!, 'title')
  for (const m of body.matchAll(TEXT_KEY)) push(out, seen, m[1]!, m[2]!, 'body', claimed)
  for (const m of (pr.headRef ?? '').matchAll(BRANCH_KEY)) push(out, seen, m[1]!.toUpperCase(), m[2]!, 'branch')
  return out
}

/**
 * The items among `byRun` (those a cloud run linked to its pull request, origin `thread`) that the pull request leaves
 * out. The brief of a story's run asks the agent to name each task it finished in the description ("Closes NEX-3,
 * NEX-4"), so a task is left out when the description
 *
 * - names it without saying that the pull request does it, while it claims another item ("NEX-7 is of the other
 *   repository and is not changed here"), or
 * - does not name it at all, while it claims two or more items: that is the list of what was finished.
 *
 * A description that claims one item at most (the title and the branch name the first task) lists nothing, so every
 * task follows the pull request, as before the rule.
 */
export function leftOut(byRun: readonly string[], claimed: ReadonlySet<string>, inPassing: ReadonlySet<string>): string[] {
  if (claimed.size === 0) return []
  return byRun.filter((id) => !claimed.has(id) && (inPassing.has(id) || claimed.size >= 2))
}
