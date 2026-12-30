/**
 * IMP-10: when two reports are one security finding. Two runs of the agent word the same weakness differently, so the
 * place in the code decides, with the kind; the words count only where the reports name no more than a file.
 *
 * Two reports are the same when they share a place and their kinds match, or when they share a file and their titles
 * are the same words. A place is shared when the file is the same (and the repository, when both name one) and
 * - both name a function, route or class there, and it is the same one, or
 * - both give lines, and the ranges overlap, or are at most `NEAR_LINES` lines apart (a second run reads a file
 *   somebody edited) unless the names differ: small routes one below the other each miss their own check.
 *
 * When in doubt they are two findings: a report taken for another one would be lost, a double one is only closed.
 */
import type { SecurityFindingEvidence, SecurityFindingKind } from '@nexgile/platform-client'

export const NEAR_LINES = 10

export interface FindingReport {
  title: string
  kind: SecurityFindingKind
  evidence: readonly SecurityFindingEvidence[]
}

/**
 * A missing check of who may do something is called either. Not `data_exposure`: an answer that gives the database's
 * error away and a missing check are two weaknesses, often of one function.
 */
const FAMILY: Partial<Record<SecurityFindingKind, string>> = { access_check: 'access', authentication: 'access' }

const kindsMatch = (a: SecurityFindingKind, b: SecurityFindingKind): boolean => a === b || (FAMILY[a] !== undefined && FAMILY[a] === FAMILY[b])

/** `./src/a.ts`, `/src/a.ts` and `src\a.ts` are one path. */
export const normalPath = (path: string): string => path.trim().replaceAll('\\', '/').replace(/^(\.?\/)+/, '').replace(/\/{2,}/g, '/')

/** `updatePrice()`, `updatePrice` and `Orders.updatePrice` are one place. */
const normalPlace = (place: string): string => {
  const plain = place.trim().replace(/^([^(]*)\(.*\)$/, '$1').trim()
  // a route (`PUT /prices/:id`) keeps its path; a member loses its class
  return (plain.includes('/') ? plain.replace(/\s+/g, ' ') : (plain.split(/[.#]|::/).filter(Boolean).at(-1) ?? plain)).toLowerCase()
}

const words = (title: string): string =>
  title
    .toLowerCase()
    .normalize('NFKC')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .join(' ')

const sameFile = (a: SecurityFindingEvidence, b: SecurityFindingEvidence): boolean =>
  normalPath(a.path) === normalPath(b.path) && (a.repository === null || b.repository === null || a.repository.toLowerCase() === b.repository.toLowerCase())

const linesOf = (e: SecurityFindingEvidence): [number, number] | null => (e.startLine === null ? null : [e.startLine, Math.max(e.startLine, e.endLine ?? e.startLine)])

export function samePlace(a: SecurityFindingEvidence, b: SecurityFindingEvidence): boolean {
  if (!sameFile(a, b)) return false
  const named = Boolean(a.place && b.place)
  if (named && normalPlace(a.place!) === normalPlace(b.place!)) return true
  const x = linesOf(a)
  const y = linesOf(b)
  const near = named ? 0 : NEAR_LINES
  return x !== null && y !== null && x[0] - near <= y[1] && y[0] - near <= x[1]
}

export function sameFinding(a: FindingReport, b: FindingReport): boolean {
  const shared = (test: (x: SecurityFindingEvidence, y: SecurityFindingEvidence) => boolean) => a.evidence.some((x) => b.evidence.some((y) => test(x, y)))
  if (kindsMatch(a.kind, b.kind) && shared(samePlace)) return true
  const title = words(a.title)
  return title !== '' && title === words(b.title) && shared(sameFile)
}

/** The places of a finding after another report of it: the new ones are added, up to `max`. */
export function mergedEvidence(before: readonly SecurityFindingEvidence[], more: readonly SecurityFindingEvidence[], max: number): SecurityFindingEvidence[] {
  const out = [...before]
  for (const e of more) if (out.length < max && !out.some((o) => samePlace(o, e) || (sameFile(o, e) && !e.place && e.startLine === null))) out.push(e)
  return out
}
