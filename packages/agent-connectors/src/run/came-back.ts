/**
 * What a system says about a mail after it has taken it: it did not arrive. A mailbox that is full or an address that does not exist is found out minutes or days later, and then a
 * report comes into the mailbox of whoever has sent it, or a mark stands at the message. An agent's action is long done by then, and nobody reads the reports of programs.
 *
 * The function in `came_back` of an action looks for that. It gets what was sent, and gives those of them that came back. It only reads. (docs/agents/came-back.md)
 */
import { startOf } from '@nexgile/agent-spec/cut'
import type { WrittenByUs } from './answered.ts'
import { addressesIn, isAddress } from './asking.ts'
import { CLOCKS_MS } from './common.ts'
import type { PrepareParts } from './index.ts'
import { everyPart, headAndBody, headOf, partsOf, textFrom } from './texts/mime.ts'

/**
 * Why: `no_address`: there is no such mailbox, or it is closed. `full`: it takes nothing more. `too_large`: the mail was too large for it. `refused`: the other side does not want it.
 * `not_reached`: nobody has answered over there for days. `other`: the system does not say.
 */
export const CAME_BACK_WHYS = ['no_address', 'full', 'too_large', 'refused', 'not_reached', 'other'] as const
export type CameBackWhy = (typeof CAME_BACK_WHYS)[number]
export interface CameBackThere {
  /** Which of them. */
  attempt: string
  at: string
  /** The system goes on trying, so it can still arrive. */
  isLate: boolean
  why: CameBackWhy
  /** Whom it did not reach, as far as the system says it. */
  who: string[]
  /** What the other side has said, in its words. */
  said: string
}
export interface CameBackParts extends PrepareParts {
  /** What was sent, the oldest first. All of them have the same in the fields that `came_back` names. */
  sent: readonly WrittenByUs[]
  /** What came before that somebody has looked at already. */
  since: string
}
/** The function in `came_back` of an action. */
export type CameBack = (parts: CameBackParts) => Promise<CameBackThere[]>
/** By the id of the system and the name in `came_back`. */
export type AppCameBack = Readonly<Record<string, Readonly<Record<string, CameBack>>>>

const MOST_SAID = 500
const MOST_WHO = 50

// ── The reports of mail systems (RFC 3464) ───────────────────────────────────────────────────────────────────────

/** One address in a report. */
export interface ReportedOne { address: string; isLate: boolean; why: CameBackWhy; said: string }
/** A report that a mail did not arrive. */
export interface MailReport {
  /** Its number over there. */
  id: string
  at: number
  /** The conversation in which it stands. Null: the system does not say it. */
  conversation: string | null
  ones: ReportedOne[]
  /** The numbers that the mail systems have given to the mail it is about (`Message-ID`). Empty: it names none. */
  about: string[]
  /** The head of the mail it is about, as far as it came back too. Null: it did not. */
  original: Map<string, string> | null
}

/** https://www.rfc-editor.org/rfc/rfc3463.html, and the codes that Microsoft adds: https://learn.microsoft.com/en-us/exchange/mail-flow-best-practices/non-delivery-reports-in-exchange-online/non-delivery-reports-in-exchange-online */
export function whyOf(status: string, said = ''): CameBackWhy {
  const [, subject, detail] = /^[245]\.(\d{1,3})\.(\d{1,3})$/.exec(status) ?? []
  const [about, one] = [Number(subject ?? 0), Number(detail ?? 0)]
  if (about === 2 && one === 2) return 'full'
  if ((about === 2 && one === 3) || (about === 3 && one === 4)) return 'too_large'
  // 5.2.1: the mailbox is closed. 5.4.4 and 5.1.2: nobody knows where this domain is, and 5.1.10 of a domain: it takes no mail at all (RFC 7505)
  if (about === 1 && ![7, 8].includes(one)) return 'no_address'
  if ((about === 2 && one === 1) || (about === 4 && one === 4) || (about === 4 && one === 310)) return 'no_address'
  if (about === 7 || (about === 1 && [7, 8].includes(one))) return 'refused'
  if (about === 4) return 'not_reached'
  // older programs say 5.0.0 or 5.5.0 for everything, and then the words say more
  if (/\b(quota|mailbox(?: is)? full|over ?quota|insufficient storage)\b/i.test(said)) return 'full'
  if (/\b(user unknown|unknown user|no such (?:user|recipient|mailbox|address)|does ?n[o']t exist|(?:user|mailbox|recipient|address) (?:was )?not found|mailbox unavailable|unrouteable address|host (?:or domain name )?not found)\b/i.test(said)) return 'no_address'
  if (/\b(spam|blocked|blacklist\w*|rejected|denied|policy)\b/i.test(said)) return 'refused'
  return 'other'
}

/** `rfc822; kim@example.com` */
function addressOf(line: string | undefined): string | null {
  const found = /^\s*(?:rfc822|utf-8)\s*;\s*(.+?)\s*$/i.exec(line ?? '')?.[1]
  return found === undefined ? null : found.replace(/^<|>$/g, '').trim() || null
}
const numbersIn = (line: string | undefined): string[] => (line ?? '').match(/<[^<>\s]+>/g) ?? []
const plain = (text: string): string => startOf(text.replace(/\s+/g, ' ').trim(), MOST_SAID)

/**
 * Reads a mail as it goes over the net. Null: it is no report, or one that something did arrive. Some programs write none of the lines that RFC 3464 names, and say in
 * `X-Failed-Recipients` whom they mean.
 */
export function reportIn(bytes: Uint8Array): Pick<MailReport, 'ones' | 'about' | 'original'> | null {
  const { head } = headAndBody(bytes)
  const parts = everyPart(partsOf(bytes))
  const told = parts.find(({ type }) => type === 'message/delivery-status' || type === 'message/global-delivery-status')
  const back = parts.find(({ type }) => ['message/rfc822', 'message/rfc822-headers', 'text/rfc822-headers', 'message/global', 'message/global-headers'].includes(type))
  const ones: ReportedOne[] = []
  if (told) {
    // one group of lines for the report, and one for each address
    for (const group of textFrom(told.bytes, told.line).split(/\r?\n[ \t]*\r?\n/)) {
      const lines = headOf(group)
      const address = addressOf(lines.get('final-recipient')) ?? addressOf(lines.get('original-recipient'))
      const action = (lines.get('action') ?? '').trim().toLowerCase()
      const status = /\d\.\d{1,3}\.\d{1,3}/.exec(lines.get('status') ?? '')?.[0] ?? ''
      if (address === null || !(action === 'failed' || action === 'delayed' || (action === '' && status !== '' && !status.startsWith('2')))) continue
      const isLate = action === 'delayed' || (action === '' && status.startsWith('4'))
      const said = plain((lines.get('diagnostic-code') ?? '').replace(/^\s*[\w-]+\s*;\s*/, ''))
      // whoever was written to knows the address that stands in the mail, and not the one behind it
      ones.push({ address: addressOf(lines.get('original-recipient')) ?? address, isLate, why: whyOf(status, said), said: said || status })
    }
  }
  if (ones.length === 0) {
    const words = parts.find(({ type }) => type === 'text/plain')
    const said = plain(words ? textFrom(words.bytes, words.line) : '')
    for (const address of (head.get('x-failed-recipients') ?? '').split(',').map((one) => one.trim()).filter(isAddress)) ones.push({ address, isLate: false, why: whyOf(/\b5\.\d{1,3}\.\d{1,3}\b/.exec(said)?.[0] ?? '', said), said })
  }
  if (ones.length === 0) return null
  const original = back ? headAndBody(back.bytes).head : null
  // the references name the whole conversation, and the last one is what this answers
  const about = [numbersIn(original?.get('message-id')), numbersIn(head.get('in-reply-to')), numbersIn(head.get('references')).slice(-1)].find((one) => one.length > 0) ?? []
  return { ones, original, about }
}

/**
 * For a system that says of an address, and not of a mail, that nothing arrives there. It is about the last one of ours that went to it before that. `to`: who got one of ours, as the
 * system says it in its answer or as the input names them.
 */
export function lastTo(sent: readonly WrittenByUs[], to: (one: WrittenByUs) => readonly string[], address: string, at: number): WrittenByUs | undefined {
  return sent.findLast((one) => Date.parse(one.at) <= at + CLOCKS_MS && to(one).some((other) => other.toLowerCase() === address.toLowerCase()))
}

export interface ReportedOf {
  /** In which conversation this one stands. */
  conversation(one: WrittenByUs): string | null
  /** The head of the mail that came back says by our number whose it is. Null: this system writes no number of ours there. */
  mark: string | null
  /** The number that the mail systems know it by. Asked for only when a report can be about it. */
  numberOf(one: WrittenByUs): Promise<string | null>
}
const sentTo = ({ input }: WrittenByUs): Set<string> => new Set(['to', 'cc', 'bcc'].flatMap((name) => addressesIn(input[name])).map((one) => one.toLowerCase()))
/** So many of them are asked for their number when no address of a report stands in one. */
const MOST_ASKED = 20

/**
 * Which of ours each report is about. A report that names a mail is about that one or about none of ours: everybody can write our address as the sender into a mail, and
 * then the reports about it come to us. One that names none counts for the last mail of ours in its conversation that went to this address.
 */
export async function reportedOf(reports: readonly MailReport[], sent: readonly WrittenByUs[], { conversation, mark, numberOf }: ReportedOf): Promise<CameBackThere[]> {
  const numbers = new Map<string, Promise<string | null>>()
  const known = (one: WrittenByUs) => numbers.get(one.attempt) ?? numbers.set(one.attempt, numberOf(one)).get(one.attempt)!
  const found: CameBackThere[] = []
  for (const report of [...reports].sort((a, b) => a.at - b.at)) {
    const before = sent.filter(({ at }) => Date.parse(at) <= report.at + CLOCKS_MS)
    const names = new Set(report.ones.map(({ address }) => address.toLowerCase()))
    const isTo = (one: WrittenByUs) => [...sentTo(one)].some((address) => names.has(address))
    const isIn = (one: WrittenByUs) => report.conversation !== null && conversation(one) === report.conversation
    const number = mark === null ? undefined : report.original?.get(mark.toLowerCase())
    let ours: WrittenByUs | undefined
    if (number !== undefined) ours = before.find(({ uuid }) => uuid === number)
    else if (report.about.length > 0) {
      const newest = [...before].reverse()
      const likely = [...newest.filter((one) => isTo(one) || isIn(one)), ...newest.filter((one) => !isTo(one) && !isIn(one)).slice(0, MOST_ASKED)]
      for (const one of likely) if (report.about.includes((await known(one)) ?? '')) { ours = one; break }
    } else ours = before.findLast((one) => isTo(one) && isIn(one))
    if (ours === undefined) continue
    const ends = report.ones.filter(({ isLate }) => !isLate)
    const those = ends.length > 0 ? ends : report.ones
    found.push({ attempt: ours.attempt, at: new Date(report.at).toISOString(), isLate: ends.length === 0, why: those[0]!.why, who: [...new Set(those.map(({ address }) => address))].slice(0, MOST_WHO), said: those[0]!.said })
  }
  return found
}
