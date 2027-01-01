/**
 * SOU-2: the `flags` of `note_only_on_paper`: what an answer of a long recovery run finds on pages that other answers of the run proposed. Each
 * is read for itself and checked as a flag of `propose_document` is (named-flags.ts), against the text of its page. Those that hold are kept with
 * the page (specs/flags/add.ts), and the answer names what is wrong with each of the others: a list of forty is not written again for one of them.
 *
 * TRC-9: Create on the page asks about the restricted files that this answer had read as well. A page that was created meanwhile has nobody
 * who would be asked, so nothing that rests on such a file is written there.
 *
 * #2420: a page that a run before wrote gets them as well, for what a text says that is new since (specs/recovery/earlier-pages.ts), and for nothing else.
 */
import type { OrgTx } from '@nexgile/db'
import { readPageFlag } from '@nexgile/platform-client/mcp-tools'
import type { DocumentProposal } from '../../specs/agent-chat/proposals.ts'
import { readMessage } from '../../specs/agent-chat/store.ts'
import { addFlags } from '../../specs/flags/add.ts'
import { fullDepthOn } from '../../specs/full-depth.ts'
import { earlierForFlags, type EarlierPage } from '../../specs/recovery/earlier-pages.ts'
import { readDocuments, type DocumentRow } from '../../specs/recovery/work-store.ts'
import { peopleOf, restrictedAmong } from '../../specs/restricted/files.ts'
import { McpToolFailure } from '../errors.ts'
import { sourcesNamedInRun } from '../run-reads.ts'
import type { McpOrganisation } from '../store.ts'
import type { McpToolContext, McpToolDeps } from './define.ts'
import { inOrg } from './lookup.ts'
import { askedFlags, type AskedFlags, type NamedFlag } from './named-flags.ts'

export interface KeptFlags {
  added: number
  text: string
}

/** Refused flags that the message names; the others are counted. */
const NAMED = 12

type Page = Pick<DocumentRow, 'name' | 'title' | 'kind' | 'messageId' | 'proposalId' | 'documentId'> & Partial<Pick<EarlierPage, 'markdown'>>

const nameKey = (s: string) => s.trim().toLowerCase()

/** The page that is meant: by its name, else by a title that only one has. */
function pageNamed<P extends Page>(documents: readonly P[], name: string): P | null {
  const key = nameKey(name)
  const byName = documents.filter((d) => nameKey(d.name) === key)
  const found = byName.length > 0 ? byName : documents.filter((d) => nameKey(d.title) === key)
  // a feature and its design can have one name: what is said of a rule belongs to the feature
  return found.length > 1 ? (found.find((d) => d.kind === 'feature') ?? null) : (found[0] ?? null)
}

/** What a call named, in one short line: it can be anything. */
const line = (v: unknown) => (typeof v === 'string' ? Array.from(v.replace(/\s+/g, ' ').trim()).slice(0, 80).join('') : '?')
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`

export async function pageFlags(deps: McpToolDeps, ctx: McpToolContext, at: { org: McpOrganisation; projectId: string; runId: string; messageId: string; isLast: boolean }, flags: ReadonlyArray<Record<string, unknown>>): Promise<{ keep(tx: OrgTx, now: Date): Promise<KeptFlags> }> {
  if (!at.isLast) throw new McpToolFailure('invalid_input', 'flags: an area gives its flags with propose_document, at the page that it writes.')
  if (!fullDepthOn(deps.app.flags, at.org.id, ctx.principal.userId)) throw new McpToolFailure('feature_disabled', 'flags: they are turned off for now. Name the differences in your answer.')
  const { org } = at
  const { documents, earlier } = await inOrg(deps, ctx, org, 'note_only_on_paper.pages', async (tx) => ({
    documents: await readDocuments(tx, at.runId), earlier: await tx.readFilesAs({ userId: ctx.principal.userId }, () => earlierForFlags(tx, at.runId, at.messageId)),
  }))
  const isOnNew = ({ other }: NamedFlag) => (other?.fileId !== undefined && earlier.files.has(other.fileId)) || (other?.ticket !== undefined && earlier.tickets.has(other.ticket))
  const refused: Array<{ index: number; problem: string }> = []
  const pages = new Map<Page, Array<{ index: number; flag: NamedFlag }>>()
  const unanswered: Array<{ index: number; why: string }> = []
  for (const [index, input] of flags.entries()) {
    const read = readPageFlag(input)
    if ('problem' in read) {
      refused.push({ index, problem: read.problem })
      continue
    }
    if (read.without) unanswered.push({ index, why: read.without })
    const { page, ...flag } = read.flag
    const doc = pageNamed<Page>(documents, page) ?? pageNamed<Page>(earlier.pages, page)
    if (doc?.markdown !== undefined && !isOnNew(flag)) refused.push({ index, problem: `an earlier run wrote "${doc.name}": only what a text with new="yes" says otherwise is flagged there, with this text in other.` })
    else if (doc) pages.set(doc, [...(pages.get(doc) ?? []), { index, flag }])
    else refused.push({ index, problem: `the run has no page "${page}": take the name of one of the pages in your instructions.` })
  }
  const asked: Array<{ doc: Page; own: Array<{ index: number; flag: NamedFlag }>; check: AskedFlags }> = []
  for (const [doc, own] of pages) asked.push({ doc, own, check: await askedFlags(deps, ctx, { orgId: org.id, projectId: at.projectId }, own.map((o) => o.flag), []) })
  return {
    async keep(tx, now) {
      const given = (await tx.named('mcp.page_flags.given')<{ ids: string[] }>`select given_files::text[] as ids from spec_agent_chat_messages where org_id = ${tx.orgId} and id = ${at.messageId}`)[0]?.ids ?? []
      const rests = (await restrictedAmong(tx, at.projectId, await peopleOf(tx, at.projectId), given)).map((f) => f.id)
      let [added, known] = [0, 0]
      const refuse = (own: ReadonlyArray<{ index: number }>, problem: string) => refused.push(...own.map(({ index }) => ({ index, problem })))
      for (const { doc, own, check } of asked) {
        const proposal = (await readMessage(tx, doc.messageId))?.proposals.find((p): p is DocumentProposal => p.id === doc.proposalId && p.kind === 'document')
        if (!proposal) {
          refuse(own, `the page "${doc.name}" is not proposed any more: leave it out.`)
          continue
        }
        if (doc.documentId !== null && rests.length > 0) {
          refuse(own, `${doc.markdown === undefined ? `a person created "${doc.name}" meanwhile` : `"${doc.name}" is in the project already`}, and what you read is restricted: name it in your answer instead.`)
          continue
        }
        const { flags: held, read, refused: wrong } = await check.sift(tx, { projectId: at.projectId, markdown: doc.markdown ?? proposal.markdown, kind: doc.kind, renumbered: new Map() })
        refused.push(...wrong.map((r) => ({ index: own[r.index]!.index, problem: r.problem })))
        const done = await addFlags(tx, doc, held.map((f) => ({ ...f, ...(rests.length > 0 ? { rests } : {}), ...(doc.markdown === undefined ? {} : { run: at.runId }) })), now)
        added += done?.added ?? 0
        known += done?.known ?? 0
        await sourcesNamedInRun(tx, ctx, at.projectId, read.map((r) => ({ ...r, withCode: false })), now)
      }
      refused.sort((a, b) => a.index - b.index)
      const isRefused = new Set(refused.map((r) => r.index))
      const without = unanswered.filter((u) => !isRefused.has(u.index))
      const names = refused.slice(0, NAMED).map((r) => `flags[${r.index}] (${line(flags[r.index]!.page)}, ${line(flags[r.index]!.at)}): ${r.problem}`)
      const more = refused.length > NAMED ? `\nand ${refused.length - NAMED} more.` : ''
      return {
        added,
        text: [
          `${plural(added, 'flag')} ${added === 1 ? 'stands' : 'stand'} at ${added === 1 ? 'its line' : 'their lines'}${known > 0 ? `, and ${known} ${known === 1 ? 'was' : 'were'} there already` : ''}.`,
          ...(without.length > 0 ? [`Kept without answers, so a person answers in their own words: ${without.slice(0, NAMED).map((u) => `flags[${u.index}] (${u.why})`).join(', ')}. Do not give ${without.length === 1 ? 'it' : 'them'} again.`] : []),
          ...(refused.length > 0 ? [`${plural(refused.length, 'flag')} ${refused.length === 1 ? 'was' : 'were'} not kept:\n${names.join('\n')}${more}\nCorrect ${refused.length === 1 ? 'it' : 'these'} and call again with ${refused.length === 1 ? 'it' : 'these'} alone.`] : []),
        ].join(' '),
      }
    },
  }
}
