/**
 * What the automatic review writes on a code host (PRQ-1): the comment of a finding, the summary and the check. Pure.
 *
 * The words around a finding are English; the finding itself is in the language of the pull request (agent-jobs-review.ts). What an agent
 * wrote may hold what a stranger put into the pull request, so none of it reaches the page as more than text: no picture (its address could
 * carry something out), no link, no HTML, nobody is called by `@name`, no other issue is mentioned by `#12`, and nothing is a command of the host.
 *
 * Each host reads a comment in its own way and offers its own ways on (hosts/words.ts), so every text here is written for one of them.
 */
import type { FindingCounts } from './store.ts'
import type { ReviewCategory, ReviewCertainty, ReviewSeverity } from '@nexgile/spec-model/agent-jobs-review'
import type { CoworkThread } from '@nexgile/platform-client'
import { COVER_MARK, findingMark, fixMark, SUMMARY_MARK, type CheckState } from './host.ts'
import type { HostWords } from './hosts/words.ts'
import { NOTHING_TO_READ, type NotReadWhy } from './reading.ts'

const FILES_NAMED = 100

const CODE_SPAN = /(`[^`\n]+`)/
const ADDRESS = /\b(?:(?:https?|ftp|mailto|data|javascript):|www\.)[^\s<>`]+/gi
const NO_WIDTH = '\u200b'

function plainPart(text: string): string {
  return text
    .replace(/[\\[*]|~(?=~)|(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, '\\$&')
    .replaceAll('<', '&lt;')
    .replaceAll('`', "'")
    .replace(/[@#](?=[\w-])/g, `$&${NO_WIDTH}`)
    .replace(/\bGH(?=-\d)/gi, `$&${NO_WIDTH}`)
    // a merge request and an epic of GitLab, a pull request of Azure DevOps: each would say there that it was mentioned here
    .replace(/[!&](?=\d)/g, `$&${NO_WIDTH}`)
    // a command to the host, or to a program that reads its comments
    .replace(/^([^\S\n]*\/)(?=[a-z])/gim, `$1${NO_WIDTH}`)
    // a list, a heading, a quotation, a line under a heading
    .replace(/^([^\S\n]*)(#{1,6}(?=\s|$)|[-+=>]|\d+(?=[.)](?:\s|$)))/gm, (_, space: string, sign: string) => (/^\d/.test(sign) ? `${space}${sign}${NO_WIDTH}` : `${space}\\${sign}`))
}

/** What somebody hears whose role in the organisation gives no work to an agent. */
export const MAY_NOT_START = 'Your role in this organisation of Nexgile may not start work: ask somebody who may'

/** A text as it is, where the host would read Markdown. What stands between backticks stays, as code; so does an address, which nobody can press. */
export function plainText(text: string): string {
  return text
    .split(CODE_SPAN)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part
            .replace(ADDRESS, (address) => `\`${address}\``)
            .split(CODE_SPAN)
            .map((p, k) => (k % 2 === 1 ? p : plainPart(p)))
            .join(''),
    )
    .join('')
}

/** A block of code whose fence is longer than any in it. */
export function fenced(code: string, info = ''): string {
  const longest = Math.max(2, ...[...code.matchAll(/`{3,}/g)].map((m) => m[0].length))
  const fence = '`'.repeat(longest + 1)
  return `${fence}${info}\n${code}${code === '' || code.endsWith('\n') ? '' : '\n'}${fence}`
}

export const SEVERITY_WORDS: Readonly<Record<ReviewSeverity, string>> = { must: 'Must be fixed', should: 'Should be fixed', note: 'Note' }
const CERTAINTY_WORDS: Readonly<Record<ReviewCertainty, string>> = { sure: 'sure', likely: 'likely', unsure: 'not sure' }

export interface FindingWords {
  id: string
  path: string
  line: number
  /** The first line, when it is about several. */
  startLine: number | null
  severity: ReviewSeverity
  category: ReviewCategory
  certainty: ReviewCertainty
  title: string
  reason: string
  failure: string
  suggestion: string | null
  /** The lines that it is about. */
  code: string
  /** PRQ-2: the line of the team's rules that it breaks, and the file that it stands in. */
  rule: string | null
  rulePath: string | null
}

const withEnd = (sentence: string): string => (/[.!?…:。！？]$/.test(sentence) ? sentence : `${sentence}.`)
const code = (text: string): string => `\`${text.replaceAll('`', "'").replace(/[\r\n]/g, ' ')}\``
const head = (f: FindingWords): string => `**${SEVERITY_WORDS[f.severity]}** · ${CERTAINTY_WORDS[f.certainty]}`
const paragraphs = (f: FindingWords): string[] => [`**${plainText(withEnd(f.title))}** ${plainText(f.reason)}`, ...(f.failure ? [`How it goes wrong: ${plainText(f.failure)}`] : []), ...(f.rule && f.rulePath ? [`Breaks a rule of this team, in ${code(f.rulePath)}: “${plainText(f.rule)}”`] : [])]
const FOOT = 'Written by the automatic review of Nexgile. Close this conversation if it is no problem: it is not written again.'

/** One of our sentences, in the words of the host. */
const inWords = (sentence: string, h: HostWords): string => (h.request === 'pull request' ? sentence : sentence.replaceAll('pull request', h.request))
const small = (text: string, h: HostWords): string => (h.hasHtml ? `<sub>${text}</sub>` : text)
/** A part that is folded where the host can: elsewhere its title stands above it. */
const folded = (title: string, parts: readonly string[], h: HostWords): string => (h.hasHtml ? [`<details><summary>${title}</summary>`, ...parts, '</details>'] : [`**${title}**`, ...parts]).join('\n\n')

/** The comment beside the line, with the change in the host's own form, which a person takes over with one press, or as code where the host has none for it. */
export function findingComment(f: FindingWords, h: HostWords): string {
  const form = f.suggestion === null ? null : h.suggestion({ line: f.line, startLine: f.startLine, text: f.suggestion })
  const change = f.suggestion === null ? [] : form !== null ? [fenced(f.suggestion, form)] : ['Proposed instead:', fenced(f.suggestion)]
  const lines = f.startLine === null || h.hasRanges ? '' : ` · lines ${f.startLine} to ${f.line}`
  return h.safe([`${head(f)}${lines}`, ...paragraphs(f), ...change, small(FOOT, h), h.hidden(findingMark(f.id))].join('\n\n'))
}

/** The same for a comment at the file: it says the line, and shows the change as code. */
export function fileComment(f: FindingWords, h: HostWords): string {
  return h.safe([`${head(f)} · line ${f.line}`, ...paragraphs(f), ...(f.code ? [fenced(f.code)] : []), ...(f.suggestion !== null ? ['Proposed instead:', fenced(f.suggestion)] : []), small(FOOT, h), h.hidden(findingMark(f.id))].join('\n\n'))
}

const short = (sha: string): string => sha.slice(0, 7)

/** What stands there once a commit repaired it: the finding can still be read, folded where the host can. A proposed change is not there any more, so that nobody presses it. */
export function solvedComment(f: FindingWords, sha: string, h: HostWords): string {
  return h.safe([`**Solved in ${short(sha)}**`, folded(plainText(f.title), [plainText(f.reason), ...(f.failure ? [`How it went wrong: ${plainText(f.failure)}`] : [])], h), h.hidden(findingMark(f.id))].join('\n\n'))
}

/** Our answer under a finding that somebody gave to an agent. It says how that thread stands, and changes with it. */
export function fixAnswer(commentId: number, thread: Pick<CoworkThread, 'state' | 'link' | 'pullRequest' | 'error'>, h: HostWords): string {
  const open = thread.link ? ` [Open the thread](${thread.link})` : ''
  const { state, pullRequest } = thread
  const repair = pullRequest && /^https?:\/\/[^\s()<>]+$/.test(pullRequest.url) ? `[${h.request === 'merge request' ? '!' : '#'}${pullRequest.number}](${pullRequest.url})` : null
  const said =
    state === 'finished' ? (repair ? `**Finished.** The repair is in ${repair}, which goes into the branch of this ${h.request}. Look at it before you merge it.` : '**Finished,** without a change to the code. The thread says why.')
    : state === 'failed' ? `**It was not repaired.** ${plainText(withEnd(thread.error?.message || 'The agent could not do it'))}`
    : state === 'stopped' ? '**Stopped.** The agent works on it no more.'
    : state === 'needs_you' ? '**The agent needs a person.** Answer in the thread, and it goes on.'
    : 'An agent works on it.'
  return h.safe([`${said}${open}`, h.hidden(fixMark(commentId))].join('\n\n'))
}

/** Why no agent works on it: one line. */
export const fixRefusal = (commentId: number, sentence: string, h: HostWords): string => h.safe([plainText(withEnd(sentence)), h.hidden(fixMark(commentId))].join('\n\n'))

// ── the summary and the check ───────────────────────────────────────────────

const many = (n: number, one: string, more: string): string => `${n} ${n === 1 ? one : more}`

/** "1 must be fixed · 1 should be fixed · 2 notes", or null when nothing is open. */
export function countWords(c: Pick<FindingCounts, 'must' | 'should' | 'note'>): string | null {
  const words = [c.must > 0 ? `${c.must} must be fixed` : '', c.should > 0 ? `${c.should} should be fixed` : '', c.note > 0 ? many(c.note, 'note', 'notes') : ''].filter(Boolean)
  return words.length > 0 ? words.join(' · ') : null
}

const NOT_READ_WORDS: Readonly<Record<NotReadWhy, string>> = {
  lock: 'a lock file', generated: 'written by a program', binary: 'not text', renamed: 'only renamed', moved: 'only moved', removed: 'deleted', none_new: 'read before',
  no_patch: 'the code host shows no difference of it', room: 'there was no room for it', left_out: 'left out by the settings',
}

/** Who can change it, and where. */
const RAISE_LIMIT = 'when an Owner or Admin raises the limit in Nexgile (Settings, Git, Automatic review).'

/** Stands where a host says how somebody asks for the same review again (`HostWords.again`). */
const AGAIN = '{again}'

/** Why a review did not come to its end, in words for everybody who reads the pull request. */
const REASON_WORDS: Readonly<Record<string, string>> = {
  cost_limit: 'It reached the cost that one review may have.',
  day_cost_limit: 'The agents of this organisation reached what they may cost today. It starts again with the next commit, or tomorrow, when {again}.',
  budget_ended: 'The budget of this organisation is used up. The review starts again with the next commit, or when {again}, once the budget has room.',
  timeout: 'It took too long.',
  turn_failed: 'The AI model did not give an answer that could be used.',
  unreadable_answer: 'The AI model did not give an answer that could be used.',
  no_ai_connection: 'The organisation has no AI connection that can be used. An Owner or Admin sets one up in Nexgile, Settings, AI.',
  runner_unavailable: 'Its workspace could not be reached.',
  running_limit: 'All workspaces of the organisation were in use for hours.',
  plan_limit: 'The plan of the organisation has no room for its workspace.',
  runner_time_limit: 'The workspaces of the organisation used up their hours of this month.',
  checkout_failed: 'The commit could not be read.',
  host_unavailable: 'The comments could not be written.',
  interrupted: 'It was interrupted again and again. It starts again when {again}.',
  internal: 'Something went wrong in Nexgile. It starts again when {again}.',
  switched_off: 'The automatic review was switched off.',
  newer_commit: 'A newer commit is reviewed instead.',
  closed: 'The pull request was closed.',
  draft: 'The pull request became a draft.',
  author_left_out: 'The settings of this repository leave out the pull requests of this account. It is reviewed all the same when {again}.',
  fork_left_out: 'It comes from a fork, and an Owner or Admin has not allowed reviews of those (Nexgile, Settings, Git, Automatic review).',
  stranger_left_out: 'Whoever opened it may not write to this repository, and an Owner or Admin has not allowed reviews of pull requests from outside (Nexgile, Settings, Git, Automatic review). It is reviewed all the same when {again}.',
  fork_unreadable: 'It comes from a fork, and this code host does not give its commits to a connection of this repository.',
  pr_cost_limit: `It reached what the reviews of this pull request may cost. They begin again ${RAISE_LIMIT}`,
}
/** The day on which the limit of the day, or of the month, of `at` begins anew. */
function beginsAnew(at: Date, of: 'day' | 'month'): string {
  const next = of === 'day' ? Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate() + 1) : Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1)
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(next)
}

/** `at`: when the review ended. */
export function reasonWords(reason: string | null, h: HostWords, at: Date | null = null): string {
  if (reason === 'repository_day_limit') return `The reviews of this repository have used up what they may cost in one day. They begin again${at ? ` on ${beginsAnew(at, 'day')} (UTC)` : ' tomorrow'}, or ${RAISE_LIMIT}`
  if (reason === 'repository_month_limit') return `The reviews of this repository have used up what they may cost in one month. They begin again${at ? ` on ${beginsAnew(at, 'month')} (UTC)` : ' next month'}, or ${RAISE_LIMIT}`
  return inWords((reason !== null && Object.hasOwn(REASON_WORDS, reason) && REASON_WORDS[reason]) || 'Something went wrong.', h).replaceAll(AGAIN, h.again)
}

export interface SummaryFinding extends FindingWords {
  /** Its comment on the host, or null: it stands only here. */
  url: string | null
}

export interface SummaryInput {
  headSha: string
  /** What the change does. */
  says: string | null
  counts: Omit<FindingCounts, 'dropped' | 'lines'>
  open: readonly SummaryFinding[]
  /** Titles of what this commit solved. */
  solved: readonly string[]
  notRead: ReadonlyArray<{ path: string; why: NotReadWhy }>
  /** The host listed no more files. */
  moreFiles: boolean
  /** Why it did not come to its end, or did not begin (`isLeftOut`); null: it did. */
  missing: string | null
  isLeftOut?: boolean
  /** PRQ-2: the files with the team's rules that it was given, from the branch that the pull request goes into. */
  rules?: { branch: string; files: ReadonlyArray<{ path: string; state: string }> } | null
  /** The page of the review in Nexgile, or null. */
  url: string | null
}

function notReadPart(o: Pick<SummaryInput, 'notRead' | 'moreFiles'>, h: HostWords): string[] {
  const left = o.notRead.filter((f) => !NOTHING_TO_READ.has(f.why))
  const nothing = o.notRead.filter((f) => NOTHING_TO_READ.has(f.why))
  const out: string[] = []
  if (left.length > 0) {
    out.push(`**Not read: ${many(left.length, 'file', 'files')}.** The change is larger than one review reads; the parts where a mistake costs most were read first.`)
    out.push(folded('Files that were not read', [`${left.slice(0, FILES_NAMED).map((f) => `- ${code(f.path)}: ${NOT_READ_WORDS[f.why]}`).join('\n')}${left.length > FILES_NAMED ? `\n- and ${left.length - FILES_NAMED} more` : ''}`], h))
  }
  if (o.moreFiles) out.push('The code host does not list all files of a change of this size. Those that it does not list were not read.')
  if (nothing.length > 0) {
    const by = new Map<NotReadWhy, number>()
    for (const f of nothing) by.set(f.why, (by.get(f.why) ?? 0) + 1)
    out.push(`Nothing to read in ${many(nothing.length, 'file', 'files')}: ${[...by].map(([why, n]) => `${n} ${NOT_READ_WORDS[why]}`).join(', ')}.`)
  }
  return out
}

const RULES_SHOWN = 10
/** Which rules of the team it followed, and which it did not get whole. */
function rulesPart(rules: NonNullable<SummaryInput['rules']> | null): string[] {
  const all = rules?.files ?? []
  const read = all.filter((f) => f.state === 'read' || f.state === 'cut')
  const names = (list: typeof all): string => `${list.slice(0, RULES_SHOWN).map((f) => code(f.path)).join(', ')}${list.length > RULES_SHOWN ? ` and ${list.length - RULES_SHOWN} more` : ''}`
  const of = (...states: string[]) => all.filter((f) => states.includes(f.state))
  const out: string[] = []
  if (read.length > 0) out.push(`Follows ${names(read)} of ${code(rules!.branch)}.`)
  if (of('cut').length > 0) out.push(`Too long, so the end was not read: ${names(of('cut'))}.`)
  if (of('too_large', 'no_room').length > 0) out.push(`Too long, so it was not read: ${names(of('too_large', 'no_room'))}.`)
  if (of('link', 'not_text').length > 0) out.push(`Not a text file, so it was not read: ${names(of('link', 'not_text'))}.`)
  return out.length > 0 ? [out.join(' ')] : []
}

/** The one comment of the pull request that is changed at each run. */
export function summaryComment(o: SummaryInput, h: HostWords): string {
  const lines: string[] = [h.hidden(SUMMARY_MARK), '### Nexgile review']
  if (o.missing !== null) lines.push(`**${o.isLeftOut ? `The commit ${short(o.headSha)} was not reviewed.` : 'This review did not come to its end.'}** ${o.missing} What is open from before still counts.`)
  if (o.says) lines.push(plainText(o.says))
  const counts = countWords(o.counts)
  lines.push(counts ? `**${counts}**` : o.missing !== null ? '' : o.counts.filesRead === 0 && o.counts.solved === 0 ? 'There was nothing to review in this commit.' : '**No mistakes found.**')
  if (o.open.length > 0) lines.push(o.open.map((f) => `- **${SEVERITY_WORDS[f.severity]}** ${f.url ? `[${code(`${f.path}:${f.line}`)}](${f.url})` : code(`${f.path}:${f.line}`)} ${plainText(withEnd(f.title))}`).join('\n'))
  // what could not stand beside its line is written out here
  for (const f of o.open.filter((x) => x.url === null)) lines.push(folded(`${plainText(f.title)} (${plainText(f.path)}, line ${f.line})`, [...paragraphs(f), ...(f.suggestion !== null ? ['Proposed instead:', fenced(f.suggestion)] : [])], h))
  if (o.solved.length > 0) lines.push(`Solved in ${short(o.headSha)}: ${o.solved.map((t) => plainText(t.replace(/[.\s]+$/, ''))).join('; ')}.`)
  lines.push(...notReadPart(o, h), ...rulesPart(o.rules ?? null))
  lines.push(small(`${o.counts.files > 0 ? `Read ${o.counts.filesRead} of ${many(o.counts.files, 'file', 'files')} at ${short(o.headSha)}. ` : ''}This text is changed at each new commit.${o.url ? ` [Open in Nexgile](${o.url})` : ''}`, h))
  const text = lines.filter((l) => l !== '').join('\n\n')
  return h.safe(text.length <= h.maxChars ? text : `${text.slice(0, h.maxChars).replace(/<details>(?![\s\S]*<\/details>)[\s\S]*$/, '')}\n\n…`)
}

/** The review's own words, above its comments: the summary has the rest. */
export const reviewWords = (headSha: string, written: number, h: HostWords): string => `${h.hidden(COVER_MARK)}\n\nNexgile read this change at ${short(headSha)} and wrote ${many(written, 'comment', 'comments')}. The summary stands in the conversation of the ${h.request}.`

/** What the check of a commit says. `holdsMerge` false: also a mistake that must be fixed does not let it fail, because the team wants no merge held back. */
export function checkState(row: { status: string; reason: string | null; counts: FindingCounts | null; finishedAt?: Date | null }, summary: string | null, h: HostWords, holdsMerge = true): CheckState {
  const reasonOf = () => reasonWords(row.reason, h, row.finishedAt ?? null)
  const ended = (conclusion: CheckState['conclusion'], title: string): CheckState => ({ status: 'completed', conclusion, title, summary: reasonOf(), line: `${title}. ${reasonOf()}` })
  if (row.status === 'queued') return { status: 'queued', line: 'Waits to begin' }
  if (row.status === 'running') return { status: 'in_progress', line: `Reads the ${h.request}` }
  if (row.status === 'canceled') return ended('cancelled', 'Cancelled')
  if (row.status === 'skipped') return ended('skipped', 'Not reviewed')
  if (row.status === 'failed') return ended('neutral', 'The review did not come to its end')
  const c = row.counts
  const must = c?.must ?? 0
  const title = (c && countWords(c)) ?? 'No mistakes found'
  return { status: 'completed', conclusion: must === 0 ? 'success' : holdsMerge ? 'failure' : 'neutral', title, summary: summary ?? '', line: title }
}
