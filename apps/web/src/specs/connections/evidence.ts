/** The file of evidence (LNK-4): of what one can be made, on which paper, and what a refused request says. */
import { EVIDENCE_CODE, EVIDENCE_MAX_PARTS, EVIDENCE_PAPERS, type Connections, type EvidenceCode, type EvidencePaper } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { codeOf, detailNumber, detailString, reasonOf, serviceWords } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'

/** A contract is a file of its own, and a file of the knowledge is a source: nobody agrees to either of them. */
const NO_PAGE: ReadonlySet<string> = new Set(['contract', 'knowledge'])

/** A page of requirements or of a design, one of its requirements or one of its criteria; no other thing, and no heading. */
export function canBeEvidence(answer: Pick<Connections, 'of' | 'nodes'>): boolean {
  const start = answer.nodes.find((n) => n.ref === answer.of)
  if (!start || 'hidden' in start) return false
  if (start.kind === 'spec') return true
  return start.place?.documentId !== undefined && !NO_PAGE.has(start.place.documentKind ?? '') && !start.place.anchor?.startsWith('#')
}

/** Where a sheet of paper is US Letter; it is A4 everywhere else. */
const LETTER_REGIONS: ReadonlySet<string> = new Set(['US', 'CA', 'MX', 'PH', 'CL', 'CO', 'VE', 'CR', 'GT', 'NI', 'PA', 'SV', 'DO', 'PR'])

/** The paper of the browser's language: `en-US` prints on Letter, `en-GB` and a language without a region on A4. */
export function paperOfLanguage(language: string | undefined): EvidencePaper {
  const region = /[-_]([a-z]{2})\b/i.exec(language ?? '')?.[1]?.toUpperCase()
  return region !== undefined && LETTER_REGIONS.has(region) ? 'letter' : 'a4'
}

export const PAPER_KEY = 'nexgile.specs.evidence.paper'
type PaperStorage = Pick<Storage, 'getItem' | 'setItem'>
function paperStorage(): PaperStorage | null {
  try {
    // eslint-disable-next-line craft-agent/no-localstorage -- the web app keeps per-browser choices here (WEB-02); it has no preferences file
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}
/** What the person chose in this browser, else the paper of its language. */
export function keptPaper(storage: Pick<PaperStorage, 'getItem'> | null = paperStorage(), language: string | undefined = globalThis.navigator?.language): EvidencePaper {
  try {
    const kept = EVIDENCE_PAPERS.find((paper) => paper === storage?.getItem(PAPER_KEY))
    if (kept) return kept
  } catch {
    // a browser that refuses to read
  }
  return paperOfLanguage(language)
}
export function keepPaper(paper: EvidencePaper, storage: PaperStorage | null = paperStorage()): void {
  try {
    storage?.setItem(PAPER_KEY, paper)
  } catch {
    // it stays the choice of this visit
  }
}

export const CODE_KEY = 'nexgile.specs.evidence.code'
/** Whether the lines of code go into the file: not before somebody says so in this browser, because the file is for people outside. */
export function keptCode(storage: Pick<PaperStorage, 'getItem'> | null = paperStorage()): EvidenceCode {
  try {
    return EVIDENCE_CODE.find((code) => code === storage?.getItem(CODE_KEY)) ?? 'place'
  } catch {
    return 'place'
  }
}
export function keepCode(code: EvidenceCode, storage: PaperStorage | null = paperStorage()): void {
  try {
    storage?.setItem(CODE_KEY, code)
  } catch {
    // it stays the choice of this visit
  }
}

export function evidenceProblem(error: unknown): SpecsProblem {
  const code = codeOf(error)
  if (code === 'limit_reached' && detailString(error, 'limit') === 'evidence_parts') {
    return { key: 'specs.connections.evidence.errors.tooMany', values: { number: formatNumber(detailNumber(error, 'count') ?? 0), max: detailNumber(error, 'max') ?? EVIDENCE_MAX_PARTS } }
  }
  if (code === 'secret_in_export') return { key: 'specs.connections.evidence.errors.secret' }
  if (code === 'conflict' && reasonOf(error) === 'page_changing') return { key: 'specs.connections.evidence.errors.changing', retryable: true }
  if (code === 'conflict' && reasonOf(error) === 'no_font') return { key: 'specs.connections.evidence.errors.noFont' }
  const ofService = serviceWords(error)
  if (ofService) return { ...ofService, retryable: true }
  if (code === 'unavailable') return { key: 'specs.connections.evidence.errors.unavailable', retryable: true }
  return specsProblem(error)
}
