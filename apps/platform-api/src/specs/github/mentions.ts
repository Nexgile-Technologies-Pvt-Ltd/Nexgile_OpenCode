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
 */

/** Items one pull request links at most; the rest are named in the PR comment's note. */
export const MENTIONS_PER_PR = 20

export interface Mention {
  /** `NEX-12`. */
  key: string
  projectKey: string
  number: number
  where: 'title' | 'body' | 'branch'
}

const TEXT_KEY = /\b([A-Z][A-Z0-9]{1,5})-(\d{1,6})\b/g
const BRANCH_KEY = /(?:^|[/_-])([A-Za-z][A-Za-z0-9]{1,5})-(\d{1,6})(?=$|[/_-])/g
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

function push(out: Mention[], seen: Set<string>, projectKey: string, digits: string, where: Mention['where']): void {
  if (digits.startsWith('0')) return
  const key = `${projectKey}-${digits}`
  if (seen.has(key)) return
  seen.add(key)
  out.push({ key, projectKey, number: Number(digits), where })
}

/** The keys `pr` mentions, each once, in order of first appearance. */
export function mentionedKeys(pr: { title?: string | null; body?: string | null; headRef?: string | null }): Mention[] {
  const out: Mention[] = []
  const seen = new Set<string>()
  for (const m of (pr.title ?? '').matchAll(TEXT_KEY)) push(out, seen, m[1]!, m[2]!, 'title')
  for (const m of withoutFencedCode(pr.body ?? '').matchAll(TEXT_KEY)) push(out, seen, m[1]!, m[2]!, 'body')
  for (const m of (pr.headRef ?? '').matchAll(BRANCH_KEY)) push(out, seen, m[1]!.toUpperCase(), m[2]!, 'branch')
  return out
}
