/**
 * JSY-5: the versions a connected document system keeps of a document's original, proposed as the document's history.
 *
 * The person picks the knowledge file that is the original's copy here. Its connector lists the versions, newest or
 * oldest first; each one from before the document was made here becomes a proposed entry with its day, its number and the
 * name the source gives, and the original's address as its proof. Whether somebody approved a version, and what its note
 * means, a person says: they correct an entry before they confirm it.
 *
 * No database connection is held while the source answers, which it has `ANSWER_MS` for.
 */
import type { Db } from '@nexgile/db'
import { PAST_VERSION_LIMITS, type PastVersionsProposed } from '@nexgile/platform-client'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { ApiError } from '../../http/errors.ts'
import { ConnectorError, type ConnectorRegistry, type SourceVersion } from '../../knowledge/connectors/connector.ts'
import type { SpecsChangeActor } from '../store.ts'
import { dayOf, lockPastDocument, proofFile, proposeEntries, refused, type PastVersionsEnv, type ProposedEntry } from './store.ts'

const ANSWER_MS = 20_000

/** The kinds of sources that have versions to list, in this process. */
export const kindsWithVersions = (connectors: ConnectorRegistry): string[] => connectors.kinds.filter((kind) => connectors.get(kind)!.listsVersions === true)

/** A name or a note of the source as one line that fits; null when nothing is left. */
const line = (text: string | null | undefined, max: number): string | null => {
  const one = (text ?? '')
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const chars = [...one]
  return one === '' ? null : chars.length <= max ? one : `${chars.slice(0, max - 1).join('')}…`
}

/** A source's versions as entries, the oldest first; one it lists twice counts once. Pure. */
export function entriesOfVersions(versions: readonly SourceVersion[]): ProposedEntry[] {
  const seen = new Set<string>()
  return versions
    .toSorted((a, b) => a.madeAt.getTime() - b.madeAt.getTime())
    .flatMap((v): ProposedEntry[] => {
      const version = line(v.label, PAST_VERSION_LIMITS.versionChars)
      if (!version || seen.has(version)) return []
      seen.add(version)
      return [{ version, datedOn: dayOf(v.madeAt), datedAt: v.madeAt, author: line(v.by, PAST_VERSION_LIMITS.nameChars), approvedBy: null, approvedOn: null, meaning: null, quote: line(v.note, PAST_VERSION_LIMITS.quoteChars) }]
    })
}

/** Asks the source and keeps its versions as proposed entries of the document. */
export async function proposeFromSource(env: PastVersionsEnv & { db: Db; connectors: ConnectorRegistry }, actor: SpecsChangeActor, at: { orgId: string; documentId: string; fileId: string }): Promise<PastVersionsProposed> {
  const who = { userId: actor.userId, name: 'specs.past_versions.from_source' }
  const file = await env.db.withOrg(
    at.orgId,
    async (tx) => {
      const document = await lockPastDocument(tx, at.documentId)
      return proofFile(tx, { userId: actor.userId, projectId: document.projectId }, at.fileId)
    },
    who,
  )
  const connector = file.source && env.connectors.get(file.source.kind)
  if (!file.source || !connector?.listsVersions) throw refused('no_versions_there', 'This file does not come from a connected source whose versions can be read.', { fileId: at.fileId })
  const signal = AbortSignal.timeout(ANSWER_MS)
  let versions: readonly SourceVersion[]
  try {
    const reader = await connector.open({ orgId: at.orgId, sourceId: file.source.id }, { signal, db: env.db })
    versions = (await reader.versions?.({ externalId: file.source.externalId }, { signal })) ?? []
  } catch (err) {
    if (err instanceof ConnectorError && err.code === 'not_found') throw refused('not_at_source', 'The original is not at the source any more.', { fileId: at.fileId })
    if (err instanceof ConnectorError && err.code === 'unauthorized') throw refused('source_refused', 'The source did not accept the connection.', { fileId: at.fileId })
    if (err instanceof ConnectorError || signal.aborted) throw new ApiError('unavailable')
    throw err
  }
  const { url, name } = file.source
  return env.db.withOrg(
    at.orgId,
    async (tx) =>
      proposeEntries(
        tx,
        await lockPastDocument(tx, at.documentId),
        // an address with a token in it stays out, as in a search's answer (knowledge/origins.ts)
        { origin: 'source', proof: null, url: url !== null && url.length <= PAST_VERSION_LIMITS.urlChars && redactSecretsInText(url) === url ? url : null, sourceName: name || null, askedBy: actor.userId, now: new Date(env.now()) },
        entriesOfVersions(versions),
      ),
    who,
  )
}
