/**
 * The legal documents (OPS-14, #475): the seven pages of the web app (`/legal/<document>`, apps/web/src/legal/*.md) and
 * the published versions of the three a person accepts, which both the API (apps/platform-api/src/legal) and the web
 * app read, so they always agree on what is current.
 *
 * Publishing a new version (docs/legal/publishing.md): add it at the end of its document's list here and set the same
 * `version` and `requiresReacceptance` in the front matter of apps/web/src/legal/<document>.md; the web build fails
 * when they differ (apps/web/build/legal-documents.ts). A version is the date it takes effect, `YYYY-MM-DD`.
 *
 * - `requiresReacceptance: true`: everyone accepts it again before using the API (403 `legal_not_accepted`).
 * - `false`: someone who accepted an earlier version needs nothing more; the web app shows `web.legal.updated` for
 *   LEGAL_UPDATED_BANNER_DAYS after the version's date. Whoever never accepted the document accepts the current one.
 */

/** Every page under `/legal/`, in the order the links show them. */
export const LEGAL_DOCUMENTS = ['terms', 'acceptable-use', 'privacy', 'subprocessors', 'cookies', 'dpa', 'notices'] as const
export type LegalDocument = (typeof LEGAL_DOCUMENTS)[number]

/** The documents a person accepts before using the API. */
export const ACCEPTED_DOCUMENTS = ['terms', 'acceptable-use', 'privacy'] as const
export type AcceptedDocument = (typeof ACCEPTED_DOCUMENTS)[number]

export interface LegalVersion {
  /** The date it takes effect, YYYY-MM-DD */
  version: string
  requiresReacceptance: boolean
}

/** Every published version of the accepted documents, oldest first. */
export const LEGAL_VERSIONS: Record<AcceptedDocument, readonly LegalVersion[]> = {
  terms: [{ version: '2026-12-02', requiresReacceptance: true }],
  'acceptable-use': [{ version: '2026-12-02', requiresReacceptance: true }],
  privacy: [{ version: '2026-12-02', requiresReacceptance: true }],
}

/** How long the web app shows `web.legal.updated` after a version that needs no new acceptance takes effect. */
export const LEGAL_UPDATED_BANNER_DAYS = 30

export const LEGAL_VERSION_PATTERN = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/

export function isLegalDocument(value: unknown): value is LegalDocument {
  return typeof value === 'string' && (LEGAL_DOCUMENTS as readonly string[]).includes(value)
}

export function isAcceptedDocument(value: unknown): value is AcceptedDocument {
  return typeof value === 'string' && (ACCEPTED_DOCUMENTS as readonly string[]).includes(value)
}

/** The page of a document, relative to the web app's origin. */
export function legalDocumentPath(document: LegalDocument): string {
  return `/legal/${document}`
}

/** The newest version of an accepted document. */
export function currentLegalVersion(document: AcceptedDocument, versions = LEGAL_VERSIONS): LegalVersion {
  const list = versions[document]
  const last = list[list.length - 1]
  if (!last) throw new Error(`LEGAL_VERSIONS.${document} lists no version`)
  return last
}

/**
 * The oldest version someone may have accepted and still be up to date: the newest version that asked for a new
 * acceptance, or the first version when none did.
 */
export function minimumLegalVersion(document: AcceptedDocument, versions = LEGAL_VERSIONS): string {
  const list = versions[document]
  for (let i = list.length - 1; i > 0; i--) if (list[i]!.requiresReacceptance) return list[i]!.version
  const first = list[0]
  if (!first) throw new Error(`LEGAL_VERSIONS.${document} lists no version`)
  return first.version
}

/** The problems of a version list: empty, a version that is not a date, or not in increasing order. */
export function legalVersionProblems(versions: Record<string, readonly LegalVersion[]> = LEGAL_VERSIONS): string[] {
  const problems: string[] = []
  for (const document of ACCEPTED_DOCUMENTS) {
    const list = versions[document] ?? []
    if (list.length === 0) problems.push(`${document}: no version`)
    list.forEach((entry, i) => {
      if (!LEGAL_VERSION_PATTERN.test(entry.version)) problems.push(`${document}: version "${entry.version}" is not YYYY-MM-DD`)
      if (i > 0 && entry.version <= list[i - 1]!.version) problems.push(`${document}: version ${entry.version} does not come after ${list[i - 1]!.version}`)
    })
  }
  return problems
}

export interface AcceptedVersion {
  document: AcceptedDocument
  version: string
}

export interface LegalStatus {
  /** What the person accepts before using the API: each document whose accepted version is older than its minimum. */
  required: Array<{ document: AcceptedDocument; version: string }>
  /** Changed documents the person need not accept again, within LEGAL_UPDATED_BANNER_DAYS of their date. */
  updated: Array<{ document: AcceptedDocument; version: string }>
}

/** What a person who accepted `accepted` (any versions, any order) must accept, and which changes to show, at `now`. */
export function legalStatus(accepted: readonly AcceptedVersion[], now: Date, versions = LEGAL_VERSIONS): LegalStatus {
  const status: LegalStatus = { required: [], updated: [] }
  for (const document of ACCEPTED_DOCUMENTS) {
    const newest = accepted.filter(row => row.document === document).map(row => row.version).sort().pop()
    const current = currentLegalVersion(document, versions)
    if (!newest || newest < minimumLegalVersion(document, versions)) {
      status.required.push({ document, version: current.version })
      continue
    }
    if (newest >= current.version) continue
    const since = Date.parse(`${current.version}T00:00:00Z`)
    if (now.getTime() >= since && now.getTime() < since + LEGAL_UPDATED_BANNER_DAYS * 86_400_000) status.updated.push({ document, version: current.version })
  }
  return status
}
