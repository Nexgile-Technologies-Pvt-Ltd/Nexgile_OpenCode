/**
 * CWK-3: what the checks of a cloud run left for the person (`RunLeft`). The thread's host puts it together when the thread reported
 * (`runLeft`) and tells the platform with the steps; the platform shows it on the run's page and is the only one that writes it into the
 * pull request (`withRunLeft`): under "Left for you", or in the first line that nobody checked the change.
 *
 * Pure and browser-safe.
 */
import { FILES_NAMED, RUN_LEFT_LIMITS, stops, type RunCheck, type RunFinding, type RunLeft, type RunLeftLine } from './run-findings.ts'
import { plainForMarkdown } from './try-out.ts'

export { RUN_LEFT_LIMITS, runLeftSchema, type RunLeft, type RunLeftLine } from './run-findings.ts'

const short = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '').trimEnd()}…`)

/** `src/basket.ts:41` */
export function findingPlace(finding: Pick<RunFinding, 'file' | 'line'>): string | undefined {
  return finding.file ? (finding.line ? `${finding.file}:${finding.line}` : finding.file) : undefined
}

/** What is left of the checks of a round that is over. `changedSince`: files were changed after the last one. */
export function runLeft(check: RunCheck | undefined, options: { at: string; changedSince: boolean }): RunLeft {
  const { at } = options
  if (!check?.rounds) return { at, notChecked: check?.notChecked ?? 'ended', lines: [] }
  const line = (weight: RunLeftLine['weight'], text: string, finding?: RunFinding): RunLeftLine => {
    const place = finding && findingPlace(finding)
    return {
      weight,
      ...(finding?.criterion ? { criterion: finding.criterion } : finding?.rule ? { rule: finding.rule } : {}),
      ...(place ? { place: short(place, RUN_LEFT_LIMITS.placeChars) } : {}),
      text: short(text.replace(/\s+/g, ' ').trim(), RUN_LEFT_LIMITS.textChars),
    }
  }
  const lines = check.findings.map(finding => line(finding.weight, [finding.problem, finding.shows].filter(Boolean).join(' '), finding))
  // What the builder left as it was, and the next check had nothing against: the person can look at the reason
  if (!check.findings.some(stops)) {
    for (const claim of check.claims ?? []) {
      if (stops(claim.finding)) lines.push(line('note', `A check found: "${claim.finding.problem}" The code was left as it is: ${claim.because} The next check found nothing wrong with that.`, claim.finding))
    }
  }
  if (check.noCriteria) lines.push(line('note', 'The item has no "Done when" lines. The change was checked against the requirement.'))
  const { notRead = [], notChecked } = check
  if (notRead.length) {
    // The record names so many files at most; how many there were is in its numbers
    const count = Math.max(notRead.length, notRead.length >= FILES_NAMED && check.files !== undefined && check.filesRead !== undefined ? check.files - check.filesRead : 0)
    lines.push(line('note', `The check did not read ${count === 1 ? 'this file, which is' : 'these files, which are'} too long: ${notRead.slice(0, 10).join(', ')}${count > 10 ? ` and ${count - 10} more` : ''}.`))
  }
  if (options.changedSince || notChecked) {
    const why = notChecked === 'budget' ? 'the budget for it was used up' : notChecked === 'no_answer' ? 'the checker gave no answer' : notChecked === 'unreadable' ? 'it holds nothing that can be read as text' : 'the run had no check left'
    lines.push(line('note', `What was changed after the last check was not checked again: ${why}.`))
  }
  const more = lines.length - RUN_LEFT_LIMITS.lines
  return { at, lines: lines.slice(0, RUN_LEFT_LIMITS.lines), ...(more > 0 ? { more } : {}) }
}

/** `left` with its texts cut, and then without its last lines, so that `fits` says yes. */
export function cutRunLeft(left: RunLeft, fits: (left: RunLeft) => boolean): RunLeft {
  let told = left
  for (const chars of [400, 240, 160, 100]) {
    if (fits(told)) return told
    told = { ...left, lines: left.lines.map(line => ({ ...line, text: short(line.text, chars), ...(line.place ? { place: short(line.place, chars) } : {}), ...(line.rule ? { rule: short(line.rule, chars) } : {}) })) }
  }
  const { lines } = told
  for (let kept = lines.length; !fits(told) && kept > 0;) {
    kept -= 1
    told = { ...told, lines: lines.slice(0, kept), more: (left.more ?? 0) + lines.length - kept }
  }
  return told
}

// ─── The pull request ───────────────────────────────────────────────────────

const LEFT_START = '<!-- nexgile-left-for-you -->'
const LEFT_END = '<!-- /nexgile-left-for-you -->'
const FIRST_LINE = '<!-- nexgile-not-checked -->'

const WEIGHTS = { stops: '**Put right before you merge**', should: 'Should be put right', note: 'To know' } as const
const NOT_CHECKED = {
  budget: 'the budget was used up before',
  no_answer: 'the checker gave no answer',
  unreadable: 'the change holds nothing that can be read as text',
  ended: 'the run ended before the check',
} as const

function lineForMarkdown({ weight, criterion, rule, place, text }: RunLeftLine): string {
  const about = criterion ? `"Done when" line ${criterion}` : rule && plainForMarkdown(rule)
  return `- [ ] ${WEIGHTS[weight]}${place ? `, \`${place.replace(/[`\r\n]/g, '')}\`` : ''}${about ? ` (${about})` : ''}: ${plainForMarkdown(text)}`
}

function moreForMarkdown(more: number, named: number): string {
  if (named > 0) return `- [ ] And ${more} more. The page of the run lists what has no room here.`
  return `- [ ] ${more === 1 ? 'One thing is' : `${more} things are`} left for you. The page of the run lists ${more === 1 ? 'it' : 'them'}.`
}

/**
 * The description of a pull request with what is left, in place of what the platform wrote there before; what a person ticked stays ticked, and what
 * others wrote stays where it is. `body` itself when it says so already. `names`: how many of the lines are written out.
 */
export function withRunLeft(body: string, left: Pick<RunLeft, 'notChecked' | 'lines' | 'more'>, names: number = RUN_LEFT_LIMITS.lines): string {
  let text = body.replace(/\r\n/g, '\n')
  const before = text.trim()
  const start = text.indexOf(LEFT_START)
  const end = start < 0 ? -1 : text.indexOf(LEFT_END, start)
  let ticked = new Set<string>()
  if (end > start) {
    ticked = new Set([...text.slice(start, end).matchAll(/^\s*[-*] \[x\] (.*)$/gim)].map(match => match[1]!.trim()))
    text = [text.slice(0, start).trimEnd(), text.slice(end + LEFT_END.length).trim()].filter(Boolean).join('\n\n')
  }
  // The line, and the empty ones after it that came with it
  text = text.replace(new RegExp(`^.*${FIRST_LINE}.*(?:\\n+|$)`, 'gm'), '').trim()
  const first = left.notChecked ? `**Not checked by a second agent:** ${NOT_CHECKED[left.notChecked]}. Read this change with more care. ${FIRST_LINE}` : ''
  const named = left.lines.slice(0, Math.max(0, names))
  const more = left.lines.length - named.length + (left.more ?? 0)
  const rows = [...named.map(lineForMarkdown), ...(more > 0 ? [moreForMarkdown(more, named.length)] : [])].map(row => (ticked.has(row.slice('- [ ] '.length).trim()) ? row.replace('- [ ] ', '- [x] ') : row))
  const next = [first, text, rows.length ? [LEFT_START, '## Left for you', '', ...rows, LEFT_END].join('\n') : ''].filter(Boolean).join('\n\n')
  return next === before ? body : next
}
