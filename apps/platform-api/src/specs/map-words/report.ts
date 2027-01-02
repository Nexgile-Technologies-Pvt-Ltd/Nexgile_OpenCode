/**
 * What the agent's "Analyze requirements" says about the company map (USE-5), for whoever reads the report: a finding that names an entry is there for those who may see the entry, and for nobody else,
 * also not as a number in the counts. The report itself is kept as the agent gave it.
 */
import type { OrgTx } from '@nexgile/db'
import type { Viewer } from '../../company-map/access.ts'
import { keyOfName } from '../../company-map/needs.ts'
import { COMPANY_MAP_KINDS_OF_WORDS, countingWords } from './words.ts'

interface Finding { entry?: unknown; rewrite?: unknown; rewriteDropped?: unknown; suggestionId?: unknown }
type Report = Record<string, unknown>
const findingsOf = (report: Report | null): Finding[] => { const agent = report?.agent as { findings?: unknown } | undefined; return Array.isArray(agent?.findings) ? (agent.findings as Finding[]) : [] }
const aboutMap = (finding: Finding): finding is Finding & { entry: string } => typeof finding.entry === 'string'

/** `viewer` null: nobody who sees the map, such as a guest, or the map is switched off. */
export async function reportFor(tx: OrgTx, viewer: Viewer | null, now: number | Date, report: Report | null): Promise<Report | null> {
  const findings = findingsOf(report)
  const names = [...new Set(findings.filter(aboutMap).map(({ entry }) => entry))].filter((name) => COMPANY_MAP_KINDS_OF_WORDS.some((kind) => name.startsWith(`${kind}/`)))
  if (!findings.some(aboutMap)) return report
  const seen = new Set(viewer === null || names.length === 0 ? [] : (await countingWords(tx, viewer, now, names.map(keyOfName))).map(({ entry }) => entry))
  const left = findings.filter((finding) => !aboutMap(finding) || seen.has(finding.entry))
  const rewrites = left.filter(({ rewrite, rewriteDropped }) => rewrite || rewriteDropped).length
  const fixed = left.filter(({ suggestionId }) => suggestionId).length
  return { ...report, agent: { ...(report!.agent as object), findings: left }, counts: { ...(report!.counts as Record<string, number> | undefined), agent: left.length, rewrites, fixed, noFix: left.length - fixed } }
}
