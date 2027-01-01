/**
 * Code that nobody uses, as the claims of a search (SCN-5). Which code that is says the code graph of the search's own workspace (`codeGraph:unused`, DBR-8,
 * docs/specs/unused-code.md): the list that Specs shows, by the same program, and what is less sure beside it, since agents look at each piece here. Here it is put into words, joined where a whole file goes at once, and held against
 * what people and production said of it in Specs. Agents then look for users that a graph cannot see. Pure, but for `saidInSpecs`.
 */
import type { OrgTx } from '@nexgile/db'
import { knownCode } from '../../specs/unused-code/service.ts'
import { keptId } from '../../specs/unused-code/classify.ts'
import type { LookAnswer, LookFound } from '../../specs/unused-code/ask.ts'
import { SEARCH_LIMITS, type SearchSeverity, type SuspectPiece, type Suspicion } from '@nexgile/spec-model/agent-jobs-search'

/** From so many lines on, taking it out is worth more than tidying up. */
const MANY_LINES = 200
/** Of one search: more are named as not read. */
export const UNUSED_MAX = 400

/** By what a finding of before is known again: its lines may have moved in the file, its words are the program's. */
export const signOf = (of: { path: string | null; title: string }): string => `${of.path}\0${of.title}`

const quote = (name: string): string => `\`${name.replaceAll('`', "'")}\``
const nameOf = (one: Pick<LookFound, 'name' | 'in'>): string => (one.in === null ? one.name : `${one.in}.${one.name}`)

const WHY: Readonly<Record<LookFound['why'], (one: LookFound) => string>> = {
  nothing_uses: () => 'Nothing in the code of this repository names it.',
  open_unused: () => 'It is open to other code, and none in this repository takes it.',
  only_unused: ({ by }) => `Only ${by ? quote(by) : 'other code'} uses it, and nobody uses that either.`,
  only_tests: () => 'Only tests use it.',
  file_alone: () => 'Nothing leads to the file that it is in.',
  never_sent: () => 'It waits for a message that nothing in this repository sends.',
}
const KIND: Readonly<Partial<Record<LookFound['why'], string>>> = { only_tests: 'only_tests_use', never_sent: 'never_sent' }

const claimOf = (kind: string, title: string, why: string, at: Pick<LookFound, 'file' | 'line'>, lines: number): Suspicion => ({
  kind, cwe: [], severity: (kind === 'unused_file' || lines >= MANY_LINES ? 'medium' : 'low') satisfies SearchSeverity, certainty: 'likely', title, why, steps: [{ file: at.file, line: Math.max(1, at.line), code: '', what: why }], proposal: '',
  amount: { value: lines, unit: 'lines', of: null },
})

const TITLE = (kind: string, name: string): string =>
  kind === 'only_tests_use' ? `Only tests use ${quote(name)}` : kind === 'never_sent' ? `Nothing sends what ${quote(name)} waits for` : `Nobody uses ${quote(name)}`

const pieceOf = (one: LookFound): SuspectPiece => {
  const kind = KIND[one.why] ?? 'unused_code'
  return { name: nameOf(one), line: Math.max(1, one.line), lines: one.lines, kind, title: TITLE(kind, nameOf(one)), why: WHY[one.why](one) }
}

/** A piece of a file as a claim of its own: by itself, or when an agent found users of the rest of the file. */
export const pieceClaim = (file: string, { kind, title, why, line, lines }: SuspectPiece): Suspicion => claimOf(kind, title, why, { file, line }, lines)

/**
 * `used`: pieces that a list of production saw, or that a person put back, by `keptId`. `known`: what the list of findings holds already, by `signOf`: a file with such a
 * piece in it is not asked for as a whole, since an agent or a person looked at its pieces one by one before. The largest first, so that a limit is spent on them.
 */
export function unusedClaims(answer: Pick<LookAnswer, 'found' | 'files'>, used: ReadonlySet<string> = new Set(), known: ReadonlySet<string> = new Set()): Suspicion[] {
  const byFile = Map.groupBy(answer.found, (one) => one.file)
  const claims: Suspicion[] = []
  for (const [file, all] of byFile) {
    const left = all.filter((one) => !used.has(keptId(one)))
    // what is inside something that goes too goes with it
    const goes = new Set(left.map((one) => one.name))
    const pieces = left.filter((one) => one.in === null || !goes.has(one.in.split('.').at(-1)!)).map(pieceOf)
    const isWhole = left.length === all.length && all.every((one) => one.whole) && (all.length > 1 || all[0]!.why === 'file_alone')
    if (isWhole && !pieces.some(({ title }) => known.has(signOf({ path: file, title })))) {
      const onlyTests = left.every((one) => one.why === 'only_tests')
      const names = left.map(nameOf)
      const shown = `${names.slice(0, 12).map(quote).join(', ')}${names.length > 12 ? ` and ${names.length - 12} more` : ''}`
      const first = all.reduce((a, b) => (b.line < a.line ? b : a))
      const why = `In it: ${shown}. ${[...new Set(all.map((one) => WHY[one.why](one)))].slice(0, 3).join(' ')}`
      const claim = claimOf(onlyTests ? 'only_tests_use' : 'unused_file', onlyTests ? `Only tests use what is in ${quote(file)}` : `Nobody uses what is in ${quote(file)}`, why, first, left.reduce((sum, one) => sum + one.lines, 0))
      claims.push(pieces.length > 1 ? { ...claim, pieces: pieces.slice(0, SEARCH_LIMITS.pieces) } : claim)
    } else claims.push(...pieces.map((one) => pieceClaim(file, one)))
  }
  return claims.sort((a, b) => b.amount!.value - a.amount!.value || (a.title < b.title ? -1 : 1))
}

/**
 * Pieces of this repository's code that somebody uses though no code shows it, as Specs knows it: a list of production has seen them, or a person put them back. The
 * lists belong to a project of Specs; that a piece is not claimed here tells nobody what stands in them.
 */
export async function saidInSpecs(tx: OrgTx, repositoryId: string): Promise<Set<string>> {
  const connections = await tx.named('code_search.specs_connections')<{ projectId: string; id: string }>`
    select project_id as "projectId", id from spec_project_repositories where org_id = ${tx.orgId} and git_repository_id = ${repositoryId} limit 50`
  const used = new Set<string>()
  for (const { projectId, id } of connections) {
    const known = await knownCode(tx, projectId, id)
    for (const one of known?.all ?? []) if (one.class === 'used' || one.isKept) used.add(keptId(one.thing))
    for (const kept of known?.kept ?? []) used.add(keptId(kept))
  }
  return used
}
