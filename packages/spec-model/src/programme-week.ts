/**
 * The numbers of a programme and the page about one week (SGN-4.2, docs/specs/programmes.md). Pure: the server counts, the
 * browser and the agent's tools only read what is made here.
 *
 * - `addNumbers`: the sum of several projects.
 * - `weekText`: the page as the numbers alone say it, with what changed since the last one. A person or the agent may
 *   write it better.
 * - `unprovenSentences`: the sentences that have neither a number nor a link, which a page may not have.
 * - `unknownNumbers`: the numbers of a text that are none of this week's or the last one's, so that nobody sends a number
 *   that was made up or is of yesterday. "0 of 12 phases" is one of them when 0 and 12 were counted, but not of each other.
 */

/** The states of a work item, in their order; as `WORK_ITEM_STATUSES` of the platform's client. */
export const PROGRAMME_ITEM_STATES = ['backlog', 'ready', 'blocked', 'in_progress', 'in_review', 'done', 'canceled'] as const
export type ProgrammeItemState = (typeof PROGRAMME_ITEM_STATES)[number]

export interface ProjectNumbers {
  phases: { approved: number; total: number }
  openPoints: number
  items: Record<ProgrammeItemState, number>
  tests: { failed: number; total: number }
  lateRequests: number
}

export const noNumbers = (): ProjectNumbers => ({
  phases: { approved: 0, total: 0 },
  openPoints: 0,
  items: { backlog: 0, ready: 0, blocked: 0, in_progress: 0, in_review: 0, done: 0, canceled: 0 },
  tests: { failed: 0, total: 0 },
  lateRequests: 0,
})

/** The sum of several projects' numbers; nothing of the arguments is changed. */
export function addNumbers(all: readonly ProjectNumbers[]): ProjectNumbers {
  const sum = noNumbers()
  for (const n of all) {
    sum.phases.approved += n.phases.approved
    sum.phases.total += n.phases.total
    sum.openPoints += n.openPoints
    for (const state of PROGRAMME_ITEM_STATES) sum.items[state] += n.items[state]
    sum.tests.failed += n.tests.failed
    sum.tests.total += n.tests.total
    sum.lateRequests += n.lateRequests
  }
  return sum
}

/** Every work item but the canceled ones. */
export const itemsInAll = (n: ProjectNumbers): number => PROGRAMME_ITEM_STATES.reduce((sum, state) => (state === 'canceled' ? sum : sum + n.items[state]), 0)

/** What a week's page was written from: the projects that publish, how many do not, and the releases that are planned. */
export interface WeekNumbers {
  projects: Array<{ id: string; name: string; numbers: ProjectNumbers }>
  /** Projects of the programme that keep their numbers to themselves. */
  silent: number
  releases: Array<{ id: string; name: string; date: string | null; ready: number; projects: number }>
}

/** The five numbers a page tells, each with the words behind it. */
const TOLD: ReadonlyArray<{ of(n: ProjectNumbers): number; say(n: ProjectNumbers, change: string): string }> = [
  { of: (n) => n.phases.approved, say: (n, c) => `${n.phases.approved} of ${n.phases.total} ${n.phases.total === 1 ? 'phase' : 'phases'} approved${c}` },
  { of: (n) => n.openPoints, say: (n, c) => `${n.openPoints} open ${n.openPoints === 1 ? 'point' : 'points'}${c}` },
  { of: (n) => n.items.done, say: (n, c) => `${n.items.done} of ${itemsInAll(n)} work ${itemsInAll(n) === 1 ? 'item' : 'items'} done${c}` },
  { of: (n) => n.items.blocked, say: (n, c) => `${n.items.blocked} blocked${c}` },
  { of: (n) => n.tests.failed, say: (n, c) => `${n.tests.failed} of ${n.tests.total} ${n.tests.total === 1 ? 'test' : 'tests'} failed${c}` },
  { of: (n) => n.lateRequests, say: (n, c) => `${n.lateRequests} late ${n.lateRequests === 1 ? 'dependency' : 'dependencies'}${c}` },
]

const changeOf = (now: number, before: number | undefined): string => (before === undefined || now === before ? '' : now > before ? ` (+${now - before})` : ` (-${before - now})`)
const told = (now: ProjectNumbers, before: ProjectNumbers | undefined): string => TOLD.map((t) => t.say(now, changeOf(t.of(now), before ? t.of(before) : undefined))).join(', ')

/** Text that Markdown shows as it is written. */
const plain = (text: string): string => text.replace(/\s+/g, ' ').replace(/[\\`*_[\]<>#|~!()]/g, '\\$&')

export interface WeekTextInput {
  now: WeekNumbers
  /** The numbers of the page before, and its day in words. */
  before: { numbers: WeekNumbers; day: string } | null
  /** The address of a project's row on the programme's page, and of a release. */
  projectHref(id: string): string
  releaseHref(id: string): string
}

/** The page as the numbers alone say it. */
export function weekText({ now, before, projectHref, releaseHref }: WeekTextInput): string {
  const was = new Map(before?.numbers.projects.map((p) => [p.id, p.numbers]))
  // the sum is compared over the projects that both pages counted: one that joined or left is no change of the others
  const both = now.projects.filter((p) => was.has(p.id))
  const all = addNumbers(now.projects.map((p) => p.numbers))
  const lines = ['## All projects', '']
  const count = now.projects.length
  if (count === 0) lines.push(`0 projects publish their numbers to this programme.`)
  else lines.push(`${count} ${count === 1 ? 'project publishes its' : 'projects publish their'} numbers. Together: ${told(all, before && both.length === count && before.numbers.projects.length === count ? addNumbers(before.numbers.projects.map((p) => p.numbers)) : undefined)}.`)
  if (now.silent > 0) lines.push('', `${now.silent} ${now.silent === 1 ? 'project keeps its numbers to itself and is' : 'projects keep their numbers to themselves and are'} not counted.`)
  if (before) lines.push('', `The changes in brackets are those since ${before.day}.`)
  if (count > 0) {
    lines.push('', '## Project by project', '')
    for (const p of now.projects) lines.push(`- [${plain(p.name)}](${projectHref(p.id)}): ${told(p.numbers, was.get(p.id))}${before && !was.has(p.id) ? ', new on this page' : ''}.`)
  }
  if (now.releases.length > 0) {
    lines.push('', '## Releases', '')
    for (const r of now.releases) lines.push(`- [${plain(r.name)}](${releaseHref(r.id)})${r.date ? `, planned for ${r.date}` : ''}: ${r.ready} of ${r.projects} ${r.projects === 1 ? 'project is' : 'projects are'} ready.`)
  }
  return lines.join('\n')
}

// ---- what a page may say ----

const LINK = /!?\[((?:\\.|[^[\]\\])*)\]\((?:\\.|[^()\\]|\([^()]*\))*\)|<https?:\/\/[^\s>]+>|https?:\/\/\S+/g
const MARKED = '\uE000'

/** The paragraphs and list items of a text, without headings that are no sentences, tables, rules and list marks. */
function passages(markdown: string): string[] {
  const out: string[] = []
  let open = false
  for (const raw of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim()
    const item = /^(?:>\s*)*(?:[-*+]|\d{1,9}[.)])\s+(?!\s)(?:\[[ xX]\]\s+(?!\s))?(.*)$/.exec(line)
    const heading = /^(?:>\s*)*#{1,6}\s+(?!\s)(|.*?(?!##|\s).)\s*#*$/.exec(line)
    const text = (item?.[1] ?? heading?.[1] ?? line.replace(/^(?:>\s*)+/, '')).trim()
    if (text === '' || /^\|/.test(text) || /^(?:[-*_=]\s*){3,}$/.test(text) || /^(?:```|~~~)/.test(text)) {
      open = false
      continue
    }
    if (heading) {
      if (/[.!?…]$/.test(text)) out.push(text)
      open = false
      continue
    }
    if (open && !item) out[out.length - 1] += ` ${text}`
    else out.push(text)
    open = true
  }
  return out
}

/** Words whose dot ends no sentence when a number or a link follows it, as in "approx. 3". */
const SHORT = /(?:^|[^\p{L}])(?:approx|ca|circa|cf|e\.g|fig|i\.e|incl|max|min|no|nos|nr|p|pp|sec|v|vs)\.$/iu

/**
 * The sentences of a passage. `Intl.Segmenter` ends none before a number or a link that a small letter follows ("All is
 * well. 3 tests failed."), so that the first would pass for its neighbour's number: those are ended here.
 */
function sentences(passage: string): string[] {
  const out: string[] = []
  for (const { segment } of new Intl.Segmenter('en', { granularity: 'sentence' }).segment(passage)) {
    let from = 0
    for (const end of segment.matchAll(/[.!?…]["'’”)\]]*\s+(?=["'‘“(\[]?[\p{Nd}\uE000])/gu)) {
      if (SHORT.test(segment.slice(from, end.index + 1))) continue
      out.push(segment.slice(from, end.index + end[0].length))
      from = end.index + end[0].length
    }
    out.push(segment.slice(from))
  }
  return out
}

/** The sentences without a number or a link behind them, as they are written, at most `max`. */
export function unprovenSentences(markdown: string, max = 20): string[] {
  const out: string[] = []
  for (const passage of passages(markdown)) {
    // a link is one mark, so that no dot of its address ends a sentence
    const links: string[] = []
    const marked = passage.replace(LINK, (all) => {
      links.push(all)
      return MARKED
    })
    let at = 0
    for (const segment of sentences(marked)) {
      const text = segment.replace(/\uE000/g, () => links[at++] ?? '').trim()
      if (!/[\p{L}\p{N}]/u.test(segment) || /\p{Nd}/u.test(segment) || segment.includes(MARKED)) continue
      out.push(text)
      if (out.length === max) return out
    }
  }
  return out
}

/** Where the links of a text lead. */
export function linkTargets(markdown: string): string[] {
  return [...markdown.matchAll(LINK)].map((m) => {
    const inner = /\]\(\s*<?((?:\\.|[^\s()<>\\]|\([^()]*\))*)/.exec(m[0])?.[1]
    return inner ?? m[0].replace(/^<|>$/g, '')
  })
}

/** Every number this week's page may say: what was counted now and last time, and what is between the two. */
export function knownNumbers(now: WeekNumbers, before: WeekNumbers | null): Set<string> {
  const known = new Set<string>(['1', '7'])
  const add = (n: number) => known.add(String(Math.abs(n)))
  const share = (part: number, whole: number) => {
    if (whole > 0) for (const n of [Math.floor((part * 100) / whole), Math.round((part * 100) / whole), Math.ceil((part * 100) / whole)]) known.add(`${n}%`)
  }
  const counts = (n: ProjectNumbers): number[] => [n.phases.approved, n.phases.total, n.phases.total - n.phases.approved, n.openPoints, ...PROGRAMME_ITEM_STATES.map((s) => n.items[s]), itemsInAll(n), itemsInAll(n) - n.items.done, n.tests.failed, n.tests.total, n.tests.total - n.tests.failed, n.lateRequests]
  const was = new Map(before?.projects.map((p) => [p.id, p.numbers]))
  const pairs: Array<[ProjectNumbers, ProjectNumbers | undefined]> = now.projects.map((p) => [p.numbers, was.get(p.id)])
  pairs.push([addNumbers(now.projects.map((p) => p.numbers)), before ? addNumbers(before.projects.map((p) => p.numbers)) : undefined])
  if (before) for (const p of before.projects) pairs.push([p.numbers, undefined])
  for (const [n, old] of pairs) {
    const [a, b] = [counts(n), old && counts(old)]
    a.forEach((v, i) => {
      add(v)
      if (b) {
        add(b[i]!)
        add(v - b[i]!)
      }
    })
    for (const x of old ? [n, old] : [n]) {
      share(x.phases.approved, x.phases.total)
      share(x.items.done, itemsInAll(x))
      share(x.tests.failed, x.tests.total)
    }
  }
  // how many projects: that publish, that do not, that a sentence says something of
  for (let i = 0; i <= now.projects.length + now.silent; i++) add(i)
  for (const r of [...now.releases, ...(before?.releases ?? [])]) for (const n of [r.ready, r.projects, r.projects - r.ready]) add(n)
  for (const [n, old] of pairs) for (const x of old ? [n, old] : [n]) for (const part of partsOf(x)) known.add(part)
  return known
}

/** "2 of 12 phases" as `knownNumbers` keeps it. */
const partOf = (part: number | string, whole: number | string, kind: string): string => `${part} of ${whole} ${kind}`

/** What a project has of what: the approved phases and those that are left, the failed tests and the others, and work items in any of their states. */
function partsOf(n: ProjectNumbers): Set<string> {
  const out = new Set<string>()
  for (const [part, whole, kind] of [[n.phases.approved, n.phases.total, 'phases'], [n.tests.failed, n.tests.total, 'tests']] as const) {
    out.add(partOf(part, whole, kind))
    out.add(partOf(whole - part, whole, kind))
  }
  let sums = new Set([0])
  for (const state of PROGRAMME_ITEM_STATES) sums = new Set([...sums, ...[...sums].map((sum) => sum + n.items[state])])
  for (const sum of sums) out.add(partOf(sum, itemsInAll(n), 'work items'))
  return out
}

const MONTHS = 'January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec'
const PARTS = /(?<!\d|\d,)(\d[\d,]*) of (?:the |its |their |all )?(\d[\d,]*) (phases?|work items?|test cases?|tests?)\b/gi
const DATES = new RegExp(`\\d{4}-\\d{2}-\\d{2}|\\b\\d{1,2}(?:st|nd|rd|th)?\\.? (?:${MONTHS})\\b(?:,? \\d{4})?|\\b(?:${MONTHS}) \\d{1,2}(?:st|nd|rd|th)?\\b(?:,? \\d{4})?|\\b(?:${MONTHS}) \\d{4}\\b`, 'g')

/** The numbers of a text that are not in `known`, once each; dates, keys (`PAY-12`), addresses and `names` are not looked at. */
export function unknownNumbers(markdown: string, known: ReadonlySet<string>, names: readonly string[], max = 50): string[] {
  let text = markdown.replace(LINK, (_, label?: string) => ` ${label ?? ''} `).replace(/^[^\S\n]*(?:>[^\S\n]*)*\d{1,9}[.)]\s/gm, ' ')
  text = text.replace(/\\([\\`*_[\]<>#|~!()])/g, '$1')
  // the longest name first: "Tax 2027" is part of "Tax 2027 for towns"
  for (const name of [...names].filter((n) => /\d/.test(n)).sort((a, b) => b.length - a.length)) text = text.split(name.replace(/\s+/g, ' ')).join(' ')
  text = text.replace(DATES, ' ').replace(/\b[A-Z][A-Z0-9]{1,5}-[A-Z]?\d+\b/g, ' ')
  const out = new Set<string>()
  const plain = (n: string) => n.replaceAll(',', '')
  for (const [, part, whole, kind] of text.replace(/(?<![*_])[*_]+(?=\d)|(?<=\d)[*_]+/g, '').matchAll(PARTS)) {
    const [a, b, of] = [plain(part!), plain(whole!), /^phase/i.test(kind!) ? 'phases' : /^test/i.test(kind!) ? 'tests' : 'work items']
    // a number that nobody counted at all is named below, by itself
    if (known.has(a) && known.has(b) && !known.has(partOf(a, b, of))) out.add(partOf(a, b, of))
    if (out.size === max) return [...out]
  }
  for (const [token] of text.matchAll(/\d+(?:[.,]\d+)*\s?%?/g)) {
    const number = token.replace(/\s/g, '').replace(/,(?=\d{3}(?:\D|$))/g, '')
    if (!known.has(number)) out.add(number.slice(0, 40))
    if (out.size === max) break
  }
  return [...out]
}
