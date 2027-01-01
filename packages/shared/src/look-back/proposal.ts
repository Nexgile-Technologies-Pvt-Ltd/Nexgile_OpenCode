/**
 * What a look back proposes to take over for the next time (WIS-6), and when two proposals say the same. Browser-safe.
 */
import type { SideServiceKind } from '@nexgile/protocol/side-services'
import { contentOf, deniedIn, saysNot, wordsOf } from '../memory/tidy/words.ts'
import type { PromptPart } from '../prompt-hints/hints.ts'
import type { Place } from './types.ts'

/** Where it goes: into the instructions, the memory, a new skill, a rule for some files, the environment, or beside the box of a person's next first message. */
export const PROPOSAL_KINDS = ['instructions', 'environment', 'memory', 'skill', 'rule', 'ask'] as const
export type ProposalKind = (typeof PROPOSAL_KINDS)[number]

export interface Proposal {
  id: string
  kind: ProposalKind
  /** The step that led to it. */
  at: Place
  /** What is taken over, as a person reads it. For `line` and `part` it is English, and the page says it in the reader's language. */
  text: string
  /** A line that the program made itself from the record. */
  line?: { says: 'run_first'; command: string; first: string } | { says: 'needs_service'; command: string; service: SideServiceKind }
  /** The files that a rule is for. */
  files?: string
  skill?: { name: string; steps: string[] }
  service?: SideServiceKind
  packages?: string[]
  /** What the first message left out and a later one said. */
  part?: PromptPart
  by: 'record' | 'model'
}

/** The kinds that write a sentence somewhere: the same sentence in two of these places is one proposal. */
const SENTENCES: readonly ProposalKind[] = ['instructions', 'memory', 'rule']

/** A short name of a text: the same words have the same one. No secret depends on it. */
function hashOf(text: string): string {
  let [a, b] = [0x811c9dc5, 0x01000193]
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index)
    a = Math.imul(a ^ code, 0x01000193) >>> 0
    b = Math.imul(b + code, 0x5bd1e995) >>> 0
    b ^= b >>> 15
  }
  return a.toString(36) + (b >>> 0).toString(36)
}

const identityOf = ({ kind, text, service, packages, part, skill }: Omit<Proposal, 'id'>): string =>
  kind === 'environment' ? [service ?? '', ...(packages ?? []).sort()].join(' ')
  : part ?? (kind === 'skill' ? skill?.name ?? text : [...contentOf(wordsOf(text)), saysNot(wordsOf(text)) ? 'not' : ''].join(' '))

export const proposed = (proposal: Omit<Proposal, 'id'>): Proposal => ({ ...proposal, id: `${proposal.kind}-${hashOf(identityOf(proposal))}` })

const codeIn = (text: string): string[] => [...text.matchAll(/`([^`]+)`/g)].map(([, code]) => code!.replace(/\s+/g, ' ').trim())

/** Whether two sentences say the same in other words. "Use pnpm, not npm" and "Use npm, not pnpm" do not. */
export function isSameSentence(a: string, b: string): boolean {
  const [one, two] = [contentOf(wordsOf(a)), contentOf(wordsOf(b))]
  if (one.size === 0 || two.size === 0) return a.trim() === b.trim()
  const [no, not] = [deniedIn(a), deniedIn(b)]
  if (no.size !== not.size && (no.size === 0 || not.size === 0)) return false
  if ([...no].some(word => two.has(word) && !not.has(word)) || [...not].some(word => one.has(word) && !no.has(word))) return false
  const [numbers, others] = [one, two].map(words => [...words].filter(word => /^\d[\d.,:]*$/.test(word)).sort().join(' '))
  if (numbers !== others) return false
  // Two sentences that name commands or files, and none in common, speak of different things
  const [codes, commands] = [codeIn(a), new Set(codeIn(b))]
  const isShared = codes.some(code => commands.has(code))
  if (codes.length > 0 && commands.size > 0 && !isShared) return false
  const both = [...one].filter(word => two.has(word)).length
  return both / (one.size + two.size - both) >= 0.6 || (isShared && both / Math.min(one.size, two.size) >= 0.6)
}

export type Alike = Pick<Proposal, 'kind' | 'text'> & Partial<Pick<Proposal, 'line' | 'service' | 'packages' | 'part' | 'skill'>>

export function isAlike(a: Alike, b: Alike): boolean {
  if (SENTENCES.includes(a.kind) && SENTENCES.includes(b.kind)) {
    if (a.line?.says === 'needs_service' && b.line?.says === 'needs_service') return a.line.service === b.line.service
    if (a.line && b.line) return JSON.stringify(a.line) === JSON.stringify(b.line)
    const line = a.line ?? b.line
    if (line?.says === 'run_first' && codeIn(a.line ? b.text : a.text).includes(line.first)) return true
    return isSameSentence(a.text, b.text)
  }
  if (a.kind !== b.kind) return false
  if (a.kind === 'environment') return (!!a.service && a.service === b.service) || (!!a.packages?.length && !!b.packages?.length && a.packages.every(name => b.packages!.includes(name)))
  if (a.kind === 'skill') return a.skill?.name === b.skill?.name || isSameSentence(a.text, b.text)
  return a.part && b.part ? a.part === b.part : isSameSentence(a.text, b.text)
}

/** The first of these that are not alike, and not like one of `known`. */
export function without(proposals: readonly Proposal[], known: readonly Alike[], most: number): Proposal[] {
  const left: Proposal[] = []
  for (const proposal of proposals) if (left.length < most && ![...known, ...left].some(one => isAlike(one, proposal))) left.push(proposal)
  return left
}

export interface JoinedProposal extends Proposal {
  /** The chats that it came from, the last one first; `times` is how many. */
  from: { sessionId: string; proposalId: string; at: Place }[]
  times: number
}

/** The proposals of several chats, the most frequent first. `chats` begins with the last one, whose words are taken. */
export function joinProposals(chats: readonly { sessionId: string; proposals: readonly Proposal[] }[]): JoinedProposal[] {
  const joined: JoinedProposal[] = []
  const byId = new Map<string, JoinedProposal>()
  for (const { sessionId, proposals } of chats) {
    for (const proposal of proposals) {
      const from = { sessionId, proposalId: proposal.id, at: proposal.at }
      const same = byId.get(proposal.id) ?? joined.find(one => isAlike(one, proposal))
      if (!same) {
        const one = { ...proposal, from: [from], times: 1 }
        joined.push(one)
        byId.set(proposal.id, one)
      } else if (!same.from.some(one => one.sessionId === sessionId)) {
        same.from.push(from)
        same.times++
        byId.set(proposal.id, same)
      }
    }
  }
  return joined.sort((a, b) => b.times - a.times)
}
