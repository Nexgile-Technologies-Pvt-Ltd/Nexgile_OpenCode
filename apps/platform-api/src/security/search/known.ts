/** What the list of findings already holds of a repository, for the questions of a search (SCN-2). */
import type { OrgTx } from '@nexgile/db'
import type { CodeAmount, CodeFindingConfidence, CodeFindingSeverity } from '@nexgile/platform-client'
import { ALIKE_CODE } from '../findings/match.ts'
import { cleanFinding } from '../findings/clean.ts'
import type { IncomingFinding } from '../findings/types.ts'
import { codePrint, codeTokens, type CodeWindow, likeness, maskSecretLines } from '@nexgile/shared/security-scan/fingerprint'

export const SOURCE = { kind: 'own_scan', name: '' } as const

export interface KnownRow {
  id: string
  key: string | null
  kind: string
  title: string
  description: string | null
  steps: string[]
  path: string | null
  line: number | null
  code: CodeWindow | null
  severity: CodeFindingSeverity
  confidence: CodeFindingConfidence
  amount: CodeAmount | null
}

/** Open findings of earlier searches of this area that are still on this branch. */
export async function openFindings(tx: OrgTx, repositoryId: string, branch: string, area: string): Promise<KnownRow[]> {
  return tx.named('code_search.open_findings')<KnownRow>`
    select f.id, p.source_key as key, f.kind, f.title, f.description, f.steps, p.path, p.start_line as line, f.code, f.severity, f.confidence, f.amount
    from security_findings f join security_finding_places p on p.org_id = f.org_id and p.finding_id = f.id
    where f.org_id = ${tx.orgId} and f.repository_id = ${repositoryId} and f.area = ${area} and f.state in ('new', 'confirmed', 'in_repair')
      and p.source_kind = ${SOURCE.kind} and p.branch = ${branch} and p.gone_at is null
    order by f.first_seen_at, f.id limit 2000`
}

export interface KnownHere {
  file: string
  line: number | null
  kind: string
  title: string
  isNone: boolean
}

/** What an agent does not have to find again in these files: open ones of earlier searches, and those of any source that a person settled. */
export async function knownIn(tx: OrgTx, repositoryId: string, files: readonly string[], area: string): Promise<KnownHere[]> {
  return tx.named('code_search.known_in')<KnownHere>`
    select f.path as file, f.start_line as line, f.kind, f.title, f.state in ('not_a_problem', 'accepted') as "isNone" from security_findings f
    where f.org_id = ${tx.orgId} and f.repository_id = ${repositoryId} and f.area = ${area} and f.path = any(array(select jsonb_array_elements_text(${JSON.stringify(files)}::text::jsonb)))
      and (f.state in ('not_a_problem', 'accepted') or (f.state in ('new', 'confirmed', 'in_repair') and exists (
        select 1 from security_finding_places p where p.org_id = f.org_id and p.finding_id = f.id and p.source_kind = ${SOURCE.kind} and p.gone_at is null)))
    order by f.path, f.start_line limit 200`
}

/** A step of a finding, as it is kept and shown: `src/orders.ts:12 The id comes in from the address.` */
export const stepText = (step: { file: string; line: number; what: string }): string => `${step.file}:${step.line} ${step.what}`.trim()
/** The file that a kept step names. */
export const fileOfStep = (text: string): string | null => /^(.+?):\d+(?:\s|$)/.exec(text)?.[1] ?? null

/** Whether one of the files on the way of a finding is another one now. */
export const isTouched = (finding: Pick<KnownRow, 'path' | 'steps'>, changed: ReadonlySet<string>): boolean => [finding.path, ...finding.steps.map(fileOfStep)].some((file) => file !== null && changed.has(file))

export interface MaybeMoved {
  id: string
  path: string
  /** The flagged lines. */
  lines: string[]
}

/**
 * Known findings of which one that was found now, in another file, may be the moved one. A search does not name every known finding again: those that nobody touched, those
 * that a person settled, and those of other sources. So somebody has to look whether their code still stands where it was.
 */
export async function maybeMoved(tx: OrgTx, repositoryId: string, findings: readonly IncomingFinding[], lookedFor: readonly string[], area: string): Promise<MaybeMoved[]> {
  const now = findings.map((finding) => cleanFinding(finding, SOURCE.kind)).filter((f) => f.path !== null && f.print !== null)
  if (now.length === 0) return []
  const known = await tx.named('code_search.maybe_moved')<{ id: string; kind: string; path: string; line: number; endLine: number | null; code: CodeWindow }>`
    select id, kind, path, start_line as line, end_line as "endLine", code from security_findings
    where org_id = ${tx.orgId} and repository_id = ${repositoryId} and area = ${area} and path is not null and start_line is not null and code is not null
      and kind = any(array(select jsonb_array_elements_text(${JSON.stringify([...new Set(now.map((f) => f.kind))])}::text::jsonb)))
      and not (id = any(array(select value::uuid from jsonb_array_elements_text(${JSON.stringify(lookedFor)}::text::jsonb))))
    order by first_seen_at desc, id limit 5000`
  return known.flatMap(({ id, kind, path, line, endLine, code }) => {
    const print = codePrint(code, line, endLine ?? line)
    if (!print || !now.some((f) => f.kind === kind && f.path !== path && likeness(print.anchor, f.print!.anchor) >= ALIKE_CODE)) return []
    return [{ id, path, lines: code.lines.slice(line - code.startLine, (endLine ?? line) - code.startLine + 1) }]
  })
}

/** Whether these lines are still somewhere in a file, however it is formatted now. */
export function isStillIn(file: readonly string[] | null, lines: readonly string[]): boolean {
  const wanted = codeTokens(lines.join('\n'))
  return file !== null && wanted.length > 0 && `\0${codeTokens(maskSecretLines(file).join('\n')).join('\0')}\0`.includes(`\0${wanted.join('\0')}\0`)
}
