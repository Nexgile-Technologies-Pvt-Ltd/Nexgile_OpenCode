/**
 * DFT-4: the words of what is made when a person says that the code is wrong: the bug, whole enough that nobody has to look for
 * anything (the question, what both sides say, repository, file, line and commit, that a person decided and why), and the draft of a test for
 * the words that are right. Written here and not by the agent, so that it is there at once and without an AI connection.
 *
 * What documents, code and people say is quoted: it stands there as it is, and none of it is a link, a mention or a heading of the
 * bug. The rows it comes from have their secrets hidden already (words.ts, decide.ts).
 *
 * Who decided is not named in any of these texts: they stay when that person's account is deleted, or when they are called something else. The
 * item, the comment and the test have that person as their author, and the page of the difference says it.
 */
import { COMMENT_LIMITS, TEST_LIMITS, WORK_ITEM_LIMITS } from '@nexgile/platform-client'
import { parseEarsStatement } from '@nexgile/spec-model/ears'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'

export interface BugText {
  /** `AC-014.1 in the requirements of Saved basket`. */
  what: string
  says: string | null
  value: string | null
}

export interface BugCode {
  repository: string | null
  path: string
  from: number
  to: number
  commit: string
  url: string | null
  says: string | null
  value: string | null
}

export interface BugInput {
  number: number
  /** The address of the difference. */
  url: string
  question: string
  right: BugText
  /** What has to change; null: who reads a work item may not see code here (BRN-4), so it says where to look instead. */
  code: readonly BugCode[] | null
  /** Documents that say something else as well. */
  others: readonly BugText[]
  /** Another document says something else too, which not everybody who reads the bug may open. */
  hasMore?: boolean
  pullRequest: { number: number; url: string | null; author: string | null; mergedAt: Date | null } | null
  reason: string | null
  /** The criterion that is right, by its id in its document. */
  criterion: string | null
}

const cut = (text: string, max: number): string => {
  const chars = [...text]
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('')}…`
}
const oneLine = (text: string): string => text.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
/** Somebody's words with every sign of Markdown as it is. */
const plain = (text: string): string => text.replace(/[\\`*_[\]<>&#|~]/g, String.raw`\$&`)
const quoted = (text: string): string => text.trim().split('\n').map((line) => `> ${plain(line.trim())}`.trimEnd()).join('\n')
/** One line of code: no tick of its own ends it. */
const inCode = (text: string): string => `\`${oneLine(text).replaceAll('`', "'")}\``
function fenced(text: string, path: string): string {
  const own = Math.max(0, ...[...text.matchAll(/`{3,}/g)].map((m) => m[0].length))
  const fence = '`'.repeat(Math.max(3, own + 1))
  const language = /\.([a-z0-9]{1,10})$/i.exec(path)?.[1]?.toLowerCase() ?? ''
  return `${fence}${language}\n${text.replace(/(?<!\n)\n+$/, '')}\n${fence}`
}
const link = (words: string, url: string | null): string => (url ? `[${words}](${url.replace(/[()\s]/g, encodeURIComponent)})` : words)
/** `21 December 2026`: what the bug says is no screen of one reader, so it is in no time zone of theirs. */
const dayOf = (at: Date): string => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(at)
const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

export function bugTitle(b: Pick<BugInput, 'code' | 'right' | 'question'>): string {
  const values = [...new Set((b.code ?? []).flatMap((c) => c.value ?? []))]
  const says = b.right.value && values.length > 0 ? `The code says ${values.join(' and ')}, not ${b.right.value}` : 'The code does not do what was agreed'
  return cut(oneLine(`${says}: ${b.question}`), WORK_ITEM_LIMITS.titleChars)
}

function purposeWith(b: BugInput, max: number): string {
  const said = (t: BugText): string => (t.says ? quoted(cut(t.says, max)) : t.value ? quoted(t.value) : '> (it says nothing about it)')
  const out = [`**${plain(oneLine(b.question))}**`, 'The documents and the code said different things. A person decided that the code is wrong.']
  if (b.reason) out.push('Why:', quoted(cut(b.reason, max)))
  out.push(`**What is right**, in ${plain(b.right.what)}:`, said(b.right))
  if (b.code === null) out.push(`**What the code says** stands on the page of ${link(`difference ${b.number}`, b.url)}, for everybody who may open its repository.`)
  else
    for (const c of b.code) {
      const lines = c.to > c.from ? `lines ${c.from} to ${c.to}` : `line ${c.from}`
      out.push(
        `**What the code says**, in ${link(`${inCode(c.path)}, ${lines}`, c.url)}${c.repository ? ` of ${inCode(c.repository)}` : ''} at commit ${inCode(c.commit.slice(0, 12))}:`,
        c.says ? fenced(cut(c.says, max), c.path) : '> (nobody could read it)',
      )
    }
  for (const other of b.others) out.push(`**This says something else too**, in ${plain(other.what)}:`, said(other))
  if (b.hasMore) out.push(`**Another document says something else too.** The page of ${link(`difference ${b.number}`, b.url)} shows it to everybody who may open it.`)
  const pr = b.pullRequest
  if (pr) out.push(`It came with ${link(`pull request #${pr.number}`, b.code === null ? null : pr.url)}${pr.author ? ` of ${plain(oneLine(pr.author))}` : ''}${pr.mergedAt ? `, merged on ${dayOf(pr.mergedAt)}` : ''}.`)
  out.push(`${link(`Difference ${b.number}`, b.url)} ends by itself once both sides say the same.`)
  return out.join('\n\n')
}

export function bugPurpose(b: BugInput): string {
  const fits = (text: string) => new TextEncoder().encode(text).length <= WORK_ITEM_LIMITS.sectionBytes
  return [1000, 400, 100].map((max) => purposeWith(b, max)).find(fits) ?? cut(purposeWith(b, 100), WORK_ITEM_LIMITS.sectionBytes / 4)
}

/**
 * The comment on a work item that is there for the same lines already: what this difference is about, and what is right by it. `isShort`: only
 * that there is this difference, for readers who may not open its document, or where the rules of the organisation refuse the words.
 */
export function bugAlso(b: BugInput, isShort = false): string {
  const what = link(`Difference ${b.number}`, b.url)
  const by = 'A person decided that the code is wrong.'
  if (isShort) return [`${what} is about the same mistake. ${by}`, endOf(b)].join('\n\n')
  return withRight(b, (max) => `${what} is about the same mistake: **${plain(oneLine(cut(b.question, max)))}** ${by}`)
}

/**
 * The comment on the bug of an earlier answer that somebody has begun, when the difference is answered again: whoever waits for the new answer
 * reads that it is there. `words`: whether the bug says it already (`same`), says it since now (`new`), or keeps what somebody wrote into it
 * (`own`), so that what is right stands here.
 */
export function bugAgain(b: BugInput, words: 'same' | 'new' | 'own', isShort = false): string {
  const start = `${link(`Difference ${b.number}`, b.url)} is decided again: a person says that the code is wrong.`
  if (words === 'same') return `${start} What this item says still counts.`
  if (words === 'new') return `${start} This item says now what is right.`
  if (isShort) return `${start} Somebody wrote into this item, so its words stay. What is right by the new answer stands on the page of the difference.`
  return withRight(b, () => `${start} Somebody wrote into this item, so its words stay.`)
}

const endOf = (b: Pick<BugInput, 'number' | 'url'>): string => `${link(`Difference ${b.number}`, b.url)} ends by itself once both sides say the same.`

/** A comment that begins so and goes on with what is right and where the code is. */
function withRight(b: BugInput, start: (max: number) => string): string {
  const words = (max: number): string =>
    [
      start(max),
      `**What is right**, in ${plain(b.right.what)}:`,
      quoted(cut(b.right.says ?? b.right.value ?? '(it says nothing about it)', max)),
      ...(b.code ?? []).map((c) => `**In the code**: ${link(`${inCode(c.path)}, line ${c.from}`, c.url)}.`),
      endOf(b),
    ].join('\n\n')
  return [1000, 200].map(words).find((text) => [...text].length <= COMMENT_LIMITS.bodyChars) ?? cut(words(100), COMMENT_LIMITS.bodyChars)
}

/** "Done when": the words that are right, and that both sides come to one value. */
export function bugAcceptance(b: BugInput): string[] {
  const right = b.right.says ?? b.right.value
  return [
    cut(oneLine(`The code does what ${b.right.what} says${right ? `: ${right}` : '.'}`), 1000),
    ...(b.right.value && b.code !== null ? [cut(oneLine(`${b.code.map((c) => inCode(c.path)).join(' and ')} and the documents come to the same: ${b.right.value}.`), 1000)] : []),
  ]
}

export interface DraftTest {
  title: string
  description: string
  preconditions: string
  steps: Array<{ action: string; expected: string }>
}

/** The draft of a test for the criterion that is right, in its own words: what it waits for is the step, what the system shall do is expected. */
export function draftTest(b: Pick<BugInput, 'number' | 'url' | 'question'> & { criterion: { id: string; text: string }; language: SpecLanguage }): DraftTest {
  const text = oneLine(b.criterion.text)
  const said = parseEarsStatement(text, b.language)
  const before = [said?.feature, said?.state].flatMap((part) => (part ? [capital(plain(oneLine(part)))] : []))
  const when = said?.trigger ?? said?.condition ?? null
  // the whole criterion is what is expected where its parts cannot be told, and in the words of another language
  const expected = said && b.language === 'en' ? `${capital(said.system)} shall ${said.negative ? 'not ' : ''}${said.response}` : text
  return {
    title: cut(oneLine(`${b.question} (${b.criterion.id})`), TEST_LIMITS.titleChars),
    description: [`A draft for the bug of ${link(`difference ${b.number}`, b.url)}: a person decided that this is right and the code is wrong.`, quoted(cut(b.criterion.text, 1000))].join('\n\n'),
    preconditions: before.join('\n\n'),
    steps: [{ action: cut(when ? capital(oneLine(when)) : `Go through what ${b.criterion.id} describes`, TEST_LIMITS.stepChars), expected: cut(expected, TEST_LIMITS.stepChars) }],
  }
}
