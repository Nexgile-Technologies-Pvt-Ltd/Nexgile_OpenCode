/**
 * PAS-1: what a piece of merged work says, from what the runner and the Git host tell of it: its title, a few more words, the
 * tickets that it names, and its day. Pure.
 *
 * What is made here is kept, so nobody is in it: names, addresses and contact data are taken out, and credentials masked.
 */
import type { MergedWork } from '@nexgile/shared/protocol'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { namesWithAddresses, ticketRefs, withoutNames } from '@nexgile/spec-model/change-reason'
import { withoutContactData } from '@nexgile/spec-model/contact-data'
import type { HostMergedRequest } from '../repo-sync/git-host.ts'

export const SOURCE_LIMITS = {
  titleChars: 200,
  /** More words for the agent, thrown away when it has read them. */
  noteChars: 600,
  tickets: 5,
  files: 40,
} as const
const L = SOURCE_LIMITS

/** A piece of merged work, or a finished ticket that no merge names. */
export interface WorkText {
  title: string
  note: string
  /** `SHOP-12`; an issue of the host as `#12` or `!12`. */
  tickets: string[]
}

export const oneLine = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim()
export const cut = (s: string, max: number): string => {
  const chars = [...s]
  return chars.length <= max ? s : `${chars.slice(0, max - 1).join('').trimEnd()}…`
}

const TOKENS = /[\p{L}\p{N}]+/gu
/** Many names, of which a text is only compared with those that one of its words is a part of. */
export class People {
  private readonly byWord = new Map<string, Set<string>>()
  constructor(readonly names: readonly string[]) {
    for (const name of names) {
      for (const part of name.split(/[\s,]+/)) {
        // all of a part has to stand in the text, so its longest word is enough
        const longest = (part.split('@')[0]!.toLowerCase().match(TOKENS) ?? []).reduce((a, b) => (b.length > a.length ? b : a), '')
        if (longest === '') continue
        const of = this.byWord.get(longest)
        if (of) of.add(name)
        else this.byWord.set(longest, new Set([name]))
      }
    }
  }
  in(text: string): string[] {
    const found = new Set<string>()
    for (const word of text.toLowerCase().match(TOKENS) ?? []) for (const name of this.byWord.get(word) ?? []) found.add(name)
    return [...found]
  }
}

/** A text of the code's history as it is kept: without people, contact data and secrets. */
export function kept(text: string, people: readonly string[] | People, alsoNamed: readonly string[] = []): string {
  const clean = redactSecretsInText(text)
  return withoutContactData(withoutNames(clean, [...(people instanceof People ? people.in(clean) : people), ...alsoNamed]))
}

/** The first line of a commit that a host wrote, not a person: what was done stands in the lines after it. */
const HOSTS_OWN = [
  /^Merge pull request #\d+ (?:from|in) (?<branch>\S+).*$/,
  /^Merge (?:remote-tracking )?(?:branch|branches|tag|commit) '(?<branch>[^']+)'.*$/,
  /^Merged in (?<branch>\S+) \(pull request #\d+\)$/,
  /^Merge in \S+ from (?<branch>\S+) to \S+$/,
  /^Merge (?<branch>\S+) (?:into|to) \S+$/,
]
/** What a host puts before or behind the title of a pull request. */
const BESIDE_TITLE = [/^Merged PR \d+: /, /^Pull request #\d+: /, /\s*\((?:#|pull request #)\d+\)\s*$/, /^(?:fixup|squash|amend)! /]
/** Lines that programs write into a commit. */
const PROGRAMS = /^(?:See merge request .*|Merge in \S+ from \S+ to \S+|Change-Id: .*|git-svn-id: .*|\[git-p4: .*\]|Reviewed-on: .*|Closes-Bug: .*|\(cherry picked from commit [0-9a-f]+\)|(?:Squashed )?commit '?[0-9a-f]{7,40}'?:?|Approved by: .*|Related work items: .*|[A-Z][A-Za-z]*-[A-Za-z-]+: .*|-{3,}|\* commit .*:)$/

/** `feature/SHOP-12-basket-sum`: "basket sum". */
const branchWords = (branch: string) => {
  const last = branch.replace(/^(?:refs\/heads\/|origin\/)/, '').split('/').at(-1)!
  const words = last.replace(/^[A-Z][A-Z0-9_]*-\d+[-_]?/, '').replace(/[-_]+/g, ' ').trim()
  return /^(?:patch|branch|dev|develop|development|main|master|trunk|release|hotfix|test|staging)\b/i.test(words) ? '' : words
}

/** Words that say that something was done and not what: a title of these alone says nothing. */
const EMPTY_WORDS = new Set(
  (
    'a an some the my more another small minor quick tiny few final last misc miscellaneous various other others temp temporary hot bug bugs code review reviews pr further additional little big many several stuff thing things and for from of to it its this that again now ' +
    'wip test tests testing work working commit commits change changes changed update updates updated fix fixes fixed fixing hotfix bugfix bugfixes cleanup clean up improvement improvements improve tweak tweaks edit edits adjustment adjustments adjust correction corrections ' +
    'save saving saved progress in checkpoint done finish finished ready ok okay initial first second version todo try trying comment comments feedback address addressed requested merge merged build ci sync backup init new push pushed squash rebase conflict conflicts resolve resolves resolved ' +
    'issue issues problem problems error errors part hopefully really actually finally please oops ups lol asdf qwerty foo bar baz xxx blah bla tmp untitled no message messages empty as per ' +
    'änderung änderungen korrektur korrekturen kleine kleiner diverses zwischenstand anpassung anpassungen behoben fehler modif modifs modification modifications divers cambio cambios arreglo arreglos varios wijziging wijzigingen'
  ).split(' '),
)
/** The same in Japanese, Chinese and Korean, where words are not divided. */
const EMPTY_SIGNS = /^(?:バグ|不具合|軽微な?|ちょっと|一時|とりあえず|修正|変更|更新|テスト|調整|対応|作業中|作業|コミット|しました|した|する|の|を|修改|修复|调整|提交|测试|一下|수정|변경|업데이트|테스트|작업|중)+$/u
/** Keys pressed for the sake of it: `asdf`, `jkl;`, `....`, `aaaa`. */
const PRESSED = /^(?:a?sdf[a-z]{0,20}|dfgh?[a-z]{0,3}|fghj?|h?jkl|qwer?[a-z]{0,20}|zxcv?[a-z]{0,20}|x?cvb[nm]{0,2}|(.)\1+)$/

/** Whether a title says only that something was done: "fix", "wip", "asdf", ".", "修正". */
export function saysNothing(title: string): boolean {
  // the first line of a commit can be a whole file
  const said = oneLine(title)
    .slice(0, 1_000)
    .toLowerCase()
    .replace(/^[\w-]+(?:\([^)]*\))?!?:\s*/, '')
    .replace(/\[[^\]]*\]|(?<![\p{L}\p{N}])[a-z][a-z0-9_]+-\d+|#\d+/gu, ' ')
  const words = said.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  return words.every((word) => /^\d+$/.test(word) || word.length < 2 || EMPTY_WORDS.has(word) || EMPTY_SIGNS.test(word) || PRESSED.test(word))
}

/** What was put right on the way says nothing of the whole: an agent that reads "typo" there would take all of it for one. */
const SMALL_PARTS = /(?<!\p{L})(?:typos?|spelling|lint(?:er|ing)?|eslint|prettier|format(?:ting)?|whitespace|tippfehler|schreibfehler|formatierung)(?!\p{L})/giu

/** The title of a piece of work and what else was written of it, from the commit's text and the first lines of the commits that it brought. */
export function wordsOf(message: string, subjects: readonly string[], request: Pick<HostMergedRequest, 'title' | 'body'> | null): { title: string; rest: string[] } {
  const lines = message.split('\n').map(oneLine).filter((line) => line !== '' && !PROGRAMS.test(line))
  const hosts = HOSTS_OWN.map((pattern) => pattern.exec(lines[0] ?? '')).find((m) => m !== null)
  const branch = hosts?.groups?.branch
  if (hosts) lines.shift()
  const clean = (title: string) => BESIDE_TITLE.reduce((t, pattern) => t.replace(pattern, ''), oneLine(title)).trim()
  const own = subjects.map(oneLine).filter((s) => s !== '' && !HOSTS_OWN.some((pattern) => pattern.test(s)))
  const candidates = [request?.title ?? '', lines[0] ?? '', own.length === 1 ? own[0]! : '', branch ? branchWords(branch) : '', ...own].map(clean).filter(Boolean)
  const title = candidates.find((t) => !saysNothing(t)) ?? candidates[0] ?? ''
  const rest = [request?.body ?? '', ...lines, ...own].map(oneLine).filter((line) => line !== '' && clean(line) !== title && !saysNothing(line.replace(SMALL_PARTS, ' ')))
  return { title, rest: [...new Set(rest)] }
}

/** Words before a number that make it a ticket of this work, and not only one that is named. */
const CLOSES = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|implement(?:s|ed)?|erledigt|behebt|schließt|ferme|corrige|cierra)(?:\s+(?:issues?|tickets?))?:?\s+(?=[#!]\d)/gi

/** The tickets of a piece of work: the keys in its title and its branch, or else the first ones of its text, and the issues that it closes. */
export function ticketsOf(title: string, branch: string, rest: string): string[] {
  const keys = (text: string) => ticketRefs(text).flatMap((ref) => (ref.kind === 'key' ? [ref.key] : []))
  const first = keys(`${title} ${branch.replaceAll('/', ' ')}`)
  const found = first.length > 0 ? first : keys(rest).slice(0, 2)
  const closed = [...`${title}\n${rest}`.matchAll(CLOSES)].flatMap((m) => {
    const after = `${title}\n${rest}`.slice(m.index + m[0].length)
    return ticketRefs(/^[#!]\d+(?:\s*(?:,|and|und|et|y|&)\s*[#!]\d+)*/.exec(after)?.[0] ?? '').flatMap((ref) => (ref.kind === 'key' ? [] : [`${ref.kind === 'issue' ? '#' : '!'}${ref.number}`]))
  })
  return [...new Set([...found, ...closed])].slice(0, L.tickets)
}

export const branchOf = (message: string): string => HOSTS_OWN.map((pattern) => pattern.exec(message.split('\n', 1)[0]!.trim())?.groups?.branch).find((b) => b !== undefined) ?? /^Merge in \S+ from (\S+) to \S+$/m.exec(message)?.[1] ?? ''

/** What is kept of a piece of merged work's texts. */
export function textOf(work: Pick<MergedWork, 'message' | 'subjects'>, request: Pick<HostMergedRequest, 'title' | 'body'> | null, people: readonly string[] | People): WorkText {
  const { title, rest } = wordsOf(work.message, work.subjects, request)
  const named = namesWithAddresses(cut([title, ...rest].join('\n'), 4 * L.noteChars))
  return {
    title: cut(kept(cut(title, 2 * L.titleChars), people, named), L.titleChars),
    note: cut(oneLine(kept(cut(rest.join('; '), 3 * L.noteChars), people, named)), L.noteChars),
    tickets: ticketsOf(title, branchOf(work.message), request ? `${work.message}\n${request.body}` : work.message),
  }
}

const YEAR = 365.25 * 86_400_000
/** Git itself is from 2005; histories that were brought over from older systems begin before it. */
const EARLIEST = Date.UTC(1985, 0, 1)

/**
 * The day of each piece of work of a page, the newest first. When it was written counts: a history that was brought over from
 * another system came into the branch in one night. A day that cannot be (in the future, or years away from the ones around it:
 * a computer with a wrong clock) gives way to the day it came into the branch, or to the day of its neighbours.
 */
export function daysOf(works: ReadonlyArray<Pick<MergedWork, 'writtenAt' | 'at'>>, now: number): Date[] {
  const can = (at: number) => at >= EARLIEST && at <= now + 86_400_000
  const both = works.map((w) => ({ written: Date.parse(w.writtenAt), at: Date.parse(w.at) }))
  const near = (i: number): number | null => {
    const around = both.slice(Math.max(0, i - 5), i + 6).flatMap((w, k) => (k === Math.min(i, 5) ? [] : can(w.written) ? [w.written] : can(w.at) ? [w.at] : [])).sort((a, b) => a - b)
    return around.length === 0 ? null : around[Math.floor(around.length / 2)]!
  }
  return both.map(({ written, at }, i) => {
    const middle = near(i)
    const fits = (day: number) => can(day) && (middle === null || Math.abs(day - middle) <= 2 * YEAR)
    // alone it may be far away from the others: a project that slept for years
    const day = fits(written) ? written : fits(at) ? at : can(written) && can(at) && Math.abs(written - at) < YEAR ? written : (middle ?? (can(at) ? at : now))
    return new Date(Math.min(day, now))
  })
}
