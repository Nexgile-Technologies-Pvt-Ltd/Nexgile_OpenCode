/**
 * Signatures as files show them (SGN-11; 21 CFR 11.50: the printed name, the date and time and the meaning on every form of
 * the text that people read): a table at the end of a Word file or a PDF (`doc-files/collect.ts`), a section at the end of
 * downloaded or published Markdown, and `signatures.md` beside the documents of a zip or a repository export, whose own
 * files stay byte for byte what was signed.
 */
import type { OrgTx } from '@nexgile/db'
import type { DocFileAppendix } from '../../doc-files/content.ts'
import { translator, type Translate } from '../doc-files/words.ts'
import { file, table, words } from '../markdown-table.ts'
import { localMoment, printedMoment } from './record.ts'
import { signaturesWhere, textIn, type SignatureRow } from './store.ts'

const uuidArray = (ids: readonly string[]) => `{${ids.join(',')}}`

export interface PrintedSignature extends Pick<SignatureRow, 'phase' | 'printedName' | 'guestDomain' | 'signedFor' | 'meaning' | 'signedLocal' | 'timeZone' | 'withdrawnAt'> {
  revision: number
  sha256: string
  /** The API contracts that were signed with this text, a design (DSI-1). */
  contracts: { name: string; revision: number; sha256: string }[]
}

/** The signature of `row` on `documentId`; null when it has none on it. */
function printed(row: SignatureRow, documentId: string): PrintedSignature | null {
  const text = textIn(row, documentId)
  if (!text) return null
  const { phase, printedName, guestDomain, signedFor, meaning, signedLocal, timeZone, withdrawnAt } = row
  return { phase, printedName, guestDomain, signedFor, meaning, signedLocal, timeZone, withdrawnAt, revision: text.revision, sha256: text.sha256, contracts: row.documentId === documentId ? row.contracts : [] }
}

const byTime = (rows: SignatureRow[]) => rows.toSorted((a, b) => a.signedAt.getTime() - b.signedAt.getTime())

/** The signatures of the approvals that stand, by document: of what a file of these documents shows. */
export async function standingSignatures(tx: OrgTx, documentIds: readonly string[]): Promise<Map<string, PrintedSignature[]>> {
  if (documentIds.length === 0) return new Map()
  const rows = byTime(await signaturesWhere(tx, tx.fragment`a.withdrawn_at is null and g.document_id = any(${uuidArray(documentIds)}::uuid[])`))
  return new Map([...Map.groupBy(rows, (r) => r.documentId)].map(([id, list]) => [id, list.map((r) => printed(r, id)!)]))
}

/**
 * The signatures of the text of these versions, by version, those of withdrawn approvals too. By its sum: each approval
 * stores a version of its own, so the people who signed one text each have another one.
 */
export async function versionSignatures(tx: OrgTx, versionIds: readonly string[]): Promise<Map<string, PrintedSignature[]>> {
  if (versionIds.length === 0) return new Map()
  const ids = uuidArray(versionIds)
  const versions = await tx.named('specs.signatures.versions')<{ id: string; documentId: string; sha256: string }>`
    select id::text, document_id::text as "documentId", markdown_sha256 as sha256 from spec_document_versions where org_id = ${tx.orgId} and id = any(${ids}::uuid[])`
  const rows = byTime(
    await signaturesWhere(tx, tx.fragment`exists (select 1 from spec_document_versions v where v.org_id = g.org_id and v.id = any(${ids}::uuid[]) and v.document_id = g.document_id and v.markdown_sha256 = g.text_sha256)`),
  )
  return new Map(
    versions.flatMap((v) => {
      const list = rows.filter((r) => r.documentId === v.documentId && r.sha256 === v.sha256)
      return list.length === 0 ? [] : [[v.id, list.map((r) => printed(r, r.documentId)!)] as const]
    }),
  )
}

/** Who signed, as it is printed: a guest with their mail domain, a deputy with whom they signed for. */
export function signerWords(s: Pick<PrintedSignature, 'printedName' | 'guestDomain' | 'signedFor'>, t: Translate): string {
  const name = s.guestDomain ? t('specs.guests.nameWithMark', { name: s.printedName, domain: s.guestDomain }) : s.printedName
  return s.signedFor ? t('specs.deputies.nameFor', { name, person: s.signedFor }) : name
}

const columns = (t: Translate) => [t('specs.signatures.file.name'), t('specs.signatures.file.meaning'), t('specs.signatures.file.when')]
const cells = (s: PrintedSignature, t: Translate) => [signerWords(s, t), s.meaning, printedMoment(s)]
/**
 * On which day the approval was withdrawn, on the clock of the signature beside it: a signature of 05:41 on the 27th in Sydney
 * that was withdrawn minutes later must not say the 26th, which is the day in UTC. In UTC where the zone is not known here.
 */
const withdrawnDay = (at: Date, timeZone: string) => (localMoment(at, timeZone) ?? at.toISOString()).slice(0, 10)
const withdrawnWords = (s: Pick<PrintedSignature, 'withdrawnAt' | 'timeZone'>, t: Translate) => (s.withdrawnAt ? [t('specs.signatures.file.withdrawn', { date: withdrawnDay(s.withdrawnAt, s.timeZone) })] : [])
/** That the text is another one now. An approved plan gets the keys of its work items and its check marks from Nexgile, and the reader is told so. */
const changedWords = (s: Pick<PrintedSignature, 'phase'>, t: Translate) => t(s.phase === 'tasks' ? 'specs.signatures.file.changedPlan' : 'specs.signatures.file.changed')
const textWords = (s: PrintedSignature, sha256: string | null, variant: string | null, t: Translate) => [
  t('specs.signatures.file.text', { revision: s.revision, sha256: s.sha256 }),
  ...(variant === null ? [] : [t('specs.signatures.file.variant', { variant })]),
  ...(sha256 !== null && sha256 !== s.sha256 ? [changedWords(s, t)] : []),
  ...s.contracts.map((c) => t('specs.signatures.file.with', { name: c.name, revision: c.revision, sha256: c.sha256 })),
  ...withdrawnWords(s, t),
]

/**
 * A table of an appendix; `sha256`: of the document's text, null where it is not to be compared. `variant`: the file shows
 * the text of that variant (SCP-10), and what was signed is the text with every variant.
 */
export const signatureGroup = (title: string | null, signatures: readonly PrintedSignature[], sha256: string | null, t: Translate, variant: string | null = null): DocFileAppendix['groups'][number] => ({
  title,
  columns: [...columns(t), t('specs.signatures.file.signed')],
  rows: signatures.map((s) => [...cells(s, t), textWords(s, sha256, variant, t).join('\n')]),
  empty: '',
})

const sumOf = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')

/**
 * `markdown` with its signatures in a section at the end; as it is without any. `variant`: what is shown of it (SCP-10). A
 * cell has one line: a published page and a PDF are made from this text, and an element of HTML is text there.
 */
export function withSignatures(markdown: string, signatures: readonly PrintedSignature[] | undefined, t: Translate, variant: { name: string; markdown: string } | null = null): string {
  const shown = variant?.markdown ?? markdown
  if (!signatures?.length) return shown
  const sha256 = sumOf(markdown)
  return [
    shown.replace(/\n*$/, ''),
    '---',
    `## ${t('specs.signatures.file.title')}`,
    t('specs.signatures.file.intro'),
    `${table([...columns(t), t('specs.signatures.file.signed')], signatures.map((s) => [...cells(s, t).map(words), textWords(s, sha256, variant?.name ?? null, t).map(words).join(' · ')]))}\n`,
  ].join('\n\n')
}

/** A document of a folder: its file there, and the SHA-256 of its text now. */
export type SignedFiles = ReadonlyMap<string, { path: string; sha256: string }>

/**
 * `signatures.md` of each spec that has a signature, by spec: those of withdrawn approvals too, so the file that is once in
 * a repository stays right. `paths`: the file of each document in the spec's folder.
 */
export async function loadSignatureFiles(tx: OrgTx, specIds: readonly string[], documents: ReadonlyArray<{ id: string; markdown: string }>, paths: ReadonlyMap<string, string>, t: Translate = translator()): Promise<Map<string, string>> {
  if (specIds.length === 0) return new Map()
  const rows = byTime(await signaturesWhere(tx, tx.fragment`g.spec_id = any(${uuidArray(specIds)}::uuid[])`))
  if (rows.length === 0) return new Map()
  const files: SignedFiles = new Map(documents.flatMap((d) => (paths.has(d.id) ? [[d.id, { path: paths.get(d.id)!, sha256: sumOf(d.markdown) }] as const] : [])))
  return new Map([...Map.groupBy(rows, (r) => r.specId)].map(([specId, list]) => [specId, signaturesFile(list, files, t)]))
}

/** Pure. A text that has no file here any more, such as that of a deleted contract, is named by what it was. */
export function signaturesFile(rows: readonly SignatureRow[], files: SignedFiles, t: Translate): string {
  const lines = rows.flatMap((r) =>
    [{ documentId: r.documentId, name: null as string | null }, ...r.contracts].map(({ documentId, name }) => {
      const s = printed(r, documentId)!
      const now = files.get(documentId)
      const state = [...(now?.sha256 === s.sha256 ? [] : [changedWords(s, t)]), ...withdrawnWords(s, t)]
      return [now ? file(now.path) : words(name ?? r.phase), ...cells(s, t).map(words), String(s.revision), `\`${s.sha256}\``, state.map(words).join('<br>')]
    }),
  )
  const head = [t('specs.signatures.file.file'), ...columns(t), t('specs.signatures.file.revision'), t('specs.signatures.file.sum'), t('specs.signatures.file.note')]
  return `${[`# ${t('specs.signatures.file.title')}`, t('specs.signatures.file.folderIntro'), table(head, lines)].join('\n\n')}\n`
}
