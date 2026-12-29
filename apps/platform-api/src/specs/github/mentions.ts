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
 *
 * A pull request that takes another one back (`Revert "NEX-12 Lock the account"`, as every host's button writes it) names the item whose change
 * it takes out of the code: its keys are `takesBack`, and its merge finishes nothing. A key that stands beside the quoted title, or after a
 * closing word in the description, is work that it does. What takes back such a pull request (`Revert "Revert "…""`, `Reapply "…"`) does the work again.
 */

/** Items one pull request links at most; the rest are named in the PR comment's note. */
export const MENTIONS_PER_PR = 20
/** The pull requests that one takes back by their numbers; the hosts' buttons write one. */
const REQUESTS_TAKEN_BACK = 10

export interface Mention {
  /** `NEX-12`. */
  key: string
  projectKey: string
  number: number
  where: 'title' | 'body' | 'branch'
  /** Named in the body without a word that says this pull request does the item. */
  inPassing?: true
  /** The pull request takes this item's change out of the code. */
  takesBack?: true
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

/** `Revert "NEX-12 Lock the account"`, also behind words of one's own ("NEX-20 Revert "NEX-12 …""); a long title is cut before the closing quote. */
const TAKES_BACK_QUOTED = /^(.*?)\b(revert|reapply)[\t ]*:?[\t ]*["“](.+)$/is
/** `revert: feat(login): NEX-12 lock the account`, as the convention for commit messages has it. */
const TAKES_BACK_CONVENTION = /^()(revert)(?:\([^)]*\))?!?:\s*(.+)$/is
/** "Reverts NEX-12", with the key right after the word: "Revert to the old layout (NEX-12)" is work on NEX-12. */
const TAKES_BACK_KEY = /^()([Rr]evert)s?[\t ]+([A-Z][A-Z0-9]{1,5}-\d{1,6}\b.*)$/s

/**
 * What a title says that the pull request takes back: the words of the pull request that it names, and those of its own before them. `isBack` is false
 * when it takes back what took it back, so that the work is in the code again. Null for any other title.
 */
export function takenBackIn(title: string): { own: string; quoted: string; isBack: boolean } | null {
  const m = TAKES_BACK_QUOTED.exec(title) ?? TAKES_BACK_CONVENTION.exec(title) ?? TAKES_BACK_KEY.exec(title)
  if (!m) return null
  const quoted = m[3]!
  const inner = takenBackIn(quoted)
  const isBack = /^revert$/i.test(m[2]!) ? !inner?.isBack : (inner?.isBack ?? false)
  return { own: m[1]!, quoted, isBack }
}

/** "Reverts acme/api#42", "This reverts merge request !42", as the hosts write it: a sentence of its own. */
const REVERTS_REQUEST = /^[ \t]*(?:this )?reverts (?:(?:merge|pull) request |PR )?([\w.-]+(?:\/[\w. -]+)+)?[#!](\d{1,9})\b/gim

/** The pull requests of `repo` that this one takes back, by the number that the host's button writes into its description or its branch (`revert-42-nex-12-lockout`). */
export function requestsTakenBack(pr: { body?: string | null; headRef?: string | null }, repo: string): number[] {
  const out = new Set<number>()
  for (const m of withoutFencedCode(pr.body ?? '').matchAll(REVERTS_REQUEST)) if (!m[1] || m[1].toLowerCase() === repo.toLowerCase()) out.add(Number(m[2]))
  const branch = /^revert-(\d{1,9})-/.exec(pr.headRef ?? '')
  if (branch && out.size === 0) out.add(Number(branch[1]))
  return [...out].filter((n) => n > 0).slice(0, REQUESTS_TAKEN_BACK)
}

/** The branch of a host's button: `revert-42-nex-12-lockout`, `revert-1a2b3c4d`, `nex-12-lockout-revert-from-main` (Azure DevOps). */
const BACK_BRANCH = /^revert[-/]|-revert-from-/i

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
  const title = (pr.title ?? '').slice(0, 1024)
  const back = takenBackIn(title)
  for (const m of (back?.isBack ? back.own : title).matchAll(TEXT_KEY)) push(out, seen, m[1]!, m[2]!, 'title')
  if (back?.isBack) {
    // what the description says that this pull request does comes first: "Fixes NEX-12" below `Revert "NEX-12 …"`
    for (const m of body.matchAll(TEXT_KEY)) if (claimed.has(`${m[1]}-${m[2]}`)) push(out, seen, m[1]!, m[2]!, 'body', claimed)
    const branch = [...(pr.headRef ?? '').matchAll(BRANCH_KEY)].map((m) => [m[1]!.toUpperCase(), m[2]!] as const)
    const isButton = BACK_BRANCH.test(pr.headRef ?? '')
    const quoted = [...back.quoted.matchAll(TEXT_KEY)].map((m) => [m[1]!, m[2]!] as const)
    // a branch that a person named after their own item; the button's has the name of the branch that it takes back
    if (!isButton) for (const [k, n] of branch) if (!quoted.some(([a, b]) => a === k && b === n)) push(out, seen, k, n, 'branch')
    const own = out.length
    for (const [k, n] of quoted) push(out, seen, k, n, 'title')
    if (isButton) for (const [k, n] of branch) push(out, seen, k, n, 'branch')
    if (out.length === 0) for (const m of body.matchAll(TEXT_KEY)) push(out, seen, m[1]!, m[2]!, 'body', claimed)
    for (const m of out.slice(own)) m.takesBack = true
    return out
  }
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
