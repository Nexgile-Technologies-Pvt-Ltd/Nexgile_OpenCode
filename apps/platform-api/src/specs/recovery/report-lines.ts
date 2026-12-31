/**
 * WHL-5: what a person has to decide after a long run, gathered from where it stands (docs/specs/recovery-runs.md#the-report). Read only:
 *
 * - `flag:<thread>`, `flag:<page>.<n>`: a difference at a sentence of a page (report-flags.ts, docs/specs/comments.md#flags), decided there, or here
 *   while nobody took the page over (report-waiting.ts);
 * - `promise:<id>`: what people wrote and no code does (`recovery_promises`);
 * - `question:<message>:<question>`: what an area could not find out and asked in its chat;
 * - `rule:<id>`: a rule that no agent could make agree with its code (`rule_verdicts`);
 * - `tree:<feature>:<n>`: what documents and code say otherwise about a feature of the tree;
 * - `merge:<name>`: a feature that says what another one says;
 * - `point:<id>`: an open point of the project that pages of the run rest on.
 *
 * What is a flag already is no promise and no difference of the tree beside it. `linesOfRun` is the one place that knows of these. Whoever finds another kind of difference adds it there, and the page, the numbers, the
 * order, the message and the files have it. Each line says what it rests on: whoever may not open one of these files does not get it.
 */
import { wholeProject, type OrgTx } from '@nexgile/db'
import {
  openPointKey,
  openQuestionKey,
  RECOVERY_REPORT_LIMITS,
  type AgentChatAnswers,
  type AgentChatQuestion,
  type OpenPointState,
  type RecoveryReportKind,
  type RecoveryReportLine,
  type RecoveryReportSide,
} from '@nexgile/platform-client'
import type { ProductFeature } from '@nexgile/spec-model/product-tree'
import { readableKnowledgeFiles } from '../../knowledge/authz.ts'
import { ticketAddress } from '../../trackers/client.ts'
import { trackersOf } from '../../trackers/store.ts'
import { fitText } from '../fit-text.ts'
import type { SettledFlag } from '../flags/stored.ts'
import { pointRows, pointsFor, type OpenPointRow } from '../open-points/store.ts'
import { filePage } from '../repo-sync/host-pages.ts'
import { codeLinesUrl } from '../rule-evidence/rows.ts'
import { listVerdicts, type VerdictRow } from '../rule-verdicts/store.ts'
import { uuidArray } from '../work-items/rules.ts'
import { codeAddresses } from './code-addresses.ts'
import { flaggedEarlier, type ReportPage } from './report-pages.ts'
import { quoteKeyOf, readPromises, type PromisePlace, type PromiseRow } from './source-store.ts'
import { flagsOfRun, isAbout, saysTheSame, sideOfFlag, type FlagLine } from './report-flags.ts'
import type { FlagAt } from './report-waiting.ts'
import { readAreas, readRepositories, type AreaRow, type RunRow } from './store.ts'
import { readFeatures } from './tree-store.ts'
import { readMerges } from './work-store.ts'

const L = RECOVERY_REPORT_LIMITS

type Side = RecoveryReportSide
type Decision = NonNullable<RecoveryReportLine['decision']>

/** A line as it stands in what the run left, before anybody ordered it, was asked about it or decided it in the report. */
export interface RunLine {
  id: string
  /** The same for this line in the report of every run of the project. */
  same: string
  kind: RecoveryReportKind
  title: string
  sides: Side[]
  /** Files of Knowledge that it is from. */
  files: string[]
  now: string | null
  page: RecoveryReportLine['page']
  areaId: string | null
  about: string | null
  options: RecoveryReportLine['options']
  does: RecoveryReportLine['does']
  /** Where it was found it is decided already. */
  settled: (Omit<Decision, 'by'> & { by: string | null }) | null
  /** The comment in which a flag is decided. */
  threadId?: string | null
  /** Where it was found somebody was asked about it, and has not said anything since. */
  asked?: { id: string; at: Date } | null
  /** The open point that asks the same, or that it is. */
  point: OpenPointRow | null
  /** Pages that a decision is about: they get the open point. */
  documents: string[]
  /** Of a flag of a page that waits (`does` is `waiting`): where it stands, and what became of its text. */
  waits?: { at: FlagAt[]; question: string | null; as: SettledFlag['as'] | null } | undefined
}

export interface RunLines {
  lines: RunLine[]
  /** Lines that this person does not get, because they may not open what these rest on. */
  closed: number
  /** #2420: the comments that it raised on pages of runs before, by their ids. */
  raisedEarlier?: ReadonlySet<string>
}

export const cut = (text: string, max: number): string => {
  const chars = Array.from(text.replace(/\r\n?/g, '\n').trim())
  return chars.length <= max ? chars.join('') : `${fitText(chars.join(''), max - 1)}…`
}
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()
const title = (text: string) => cut(oneLine(text), L.titleChars)
const says = (text: string) => cut(text, L.sideChars)
const IS_FILE = /\.[a-z][a-z0-9]{0,5}$/i
/** A sentence of the tree without the files that it names at its end, "… when the parcel is free. (07-delivery.md; src/price.ts)": they are where it comes from, and no part of the question. */
export function withoutFiles(sentence: string): { text: string; files: string[] } {
  const line = oneLine(sentence).trim().replace(/\.$/, '')
  const at = line.endsWith(')') ? line.lastIndexOf('(') : -1
  const [text, files] = [line.slice(0, Math.max(0, at)).trim(), line.slice(at + 1, -1).split(/[;,]/).map((f) => f.trim())]
  // each of them is a file: a remark in brackets stays
  return text && files.every((f) => IS_FILE.test(f)) ? { text, files } : { text: sentence, files: [] }
}
const digest = (...parts: string[]) => new Bun.CryptoHasher('sha256').update(parts.join('\n')).digest('hex')

const NO_SIDE = { name: null, says: null, headings: [], file: null, url: null } satisfies Omit<Side, 'who'>
/** The code says nothing about it. */
const CODE_SILENT: Side = { who: 'code', ...NO_SIDE }

type Unread = Omit<RunLine, 'point'> & { pointId?: string | null }
interface Found {
  lines: Unread[]
  /** Lines that rest on a file whose name nobody can be told, because the row does not say which. */
  closed: number
}

// ---- where they are from ----

/** An answer of a flag of a page that waits, with what its sentence says then. */
const optionOf = ({ n, title, keeps, line, isRecommended }: FlagLine['answers'][number]): RunLine['options'][number] => ({
  id: String(n),
  label: title,
  isRecommended,
  ...(keeps ? { text: { is: 'keeps' } } : line === null ? {} : { text: { is: 'writes', line: says(line) } }),
})

/** The flags of the pages. What the page says stands beside what the other place says. */
function flagLine(f: FlagLine): Unread {
  const other = sideOfFlag(f)
  return {
    id: `flag:${f.id}`,
    same: digest('flag', ...f.same),
    kind: f.kind,
    title: title(f.question ?? (f.says || f.line)),
    sides: [...(other ? [{ ...other, says: other.says === null ? null : says(other.says) }] : []), { ...NO_SIDE, who: 'page', name: f.page.title, says: says(f.line) }],
    files: f.files,
    now: f.wrote ? says(f.wrote) : null,
    page: pageOf(f.page),
    threadId: f.threadId,
    areaId: f.page.areaId,
    about: null,
    options: f.waits.length === 0 ? [] : f.answers.map(optionOf).sort((a, b) => Number(b.isRecommended) - Number(a.isRecommended)).slice(0, L.options),
    does: f.waits.length === 0 ? 'flag' : 'waiting',
    ...(f.waits.length === 0 ? {} : { waits: { at: f.waits, question: f.question, as: f.settled?.as ?? null } }),
    asked: f.asked,
    settled: f.settled && { choice: null, text: f.settled.text === null ? null : cut(f.settled.text, 2_000), why: f.settled.why === null ? null : cut(f.settled.why, 2_000), by: f.settled.by, at: f.settled.at, where: f.waits.length === 0 ? 'page' : 'here' },
    documents: f.pages.flatMap((p) => p.documentId ?? []),
  }
}

const placeOf = (p: PromiseRow): PromisePlace => (p.fileId !== null ? { fileId: p.fileId, fileVersion: p.fileVersion } : { trackerId: p.trackerId!, ticketKey: p.ticketKey!, comment: p.comment })

/** What people wrote and no code does, but for what became a flag on a page. */
async function promises(tx: OrgTx, run: RunRow, flags: readonly FlagLine[]): Promise<Unread[]> {
  const rows = (await readPromises(tx, run.id, { open: true })).filter((p) => !flags.some((f) => isAbout(f, p)))
  if (rows.length === 0) return []
  const trackers = rows.some((p) => p.trackerId !== null) ? await trackersOf(tx, run.projectId) : []
  return rows.map((p) => {
    const tracker = trackers.find((t) => t.id === p.trackerId)
    const side: Side = {
      ...NO_SIDE,
      who: p.fileId ? 'file' : 'ticket',
      name: p.ticketKey ?? p.label,
      says: says(p.quote),
      headings: p.headingPath.slice(0, 50),
      file: p.fileId ? { id: p.fileId, version: p.fileVersion, passage: p.id } : null,
      url: tracker && p.ticketKey ? ticketAddress(tracker.address, p.ticketKey) : null,
    }
    return {
      id: `promise:${p.id}`,
      same: quoteKeyOf(placeOf(p), p.quote),
      kind: 'only_on_paper',
      title: title(p.says),
      sides: [side, CODE_SILENT],
      files: p.fileId ? [p.fileId] : [],
      now: null,
      page: null,
      areaId: p.areaId,
      about: null,
      options: [],
      does: 'decide',
      settled: null,
      documents: [],
    } satisfies Unread
  })
}

interface QuestionRow {
  messageId: string
  areaId: string | null
  questions: AgentChatQuestion[]
  answers: AgentChatAnswers | null
  answeredBy: string | null
  answeredAt: Date | null
  /** Files that the answer read before it asked. */
  files: string[]
}

const labelOf = (q: AgentChatQuestion, optionId: string | undefined) => (q.kind === 'choice' ? (q.options.find((o) => o.id === optionId)?.label ?? null) : null)

/** The questions of the areas. One that several areas asked in the same words is one line, answered as soon as one of them has its answer. */
async function questions(tx: OrgTx, run: RunRow, pages: readonly ReportPage[]): Promise<Unread[]> {
  const rows = await tx.named('specs.recovery.report_questions')<QuestionRow>`
    select m.id as "messageId", j.area_id as "areaId", m.questions, a.answers, a.user_id as "answeredBy", a.created_at as "answeredAt",
      array(select distinct r.file_id::text from recovery_reads r where r.org_id = j.org_id and r.run_id = j.run_id and r.message_id = m.id and r.file_id is not null) as files
    from recovery_jobs j join spec_agent_chat_messages m on m.org_id = j.org_id and m.id = j.message_id
      left join lateral (
        select n.answers, c.user_id, n.created_at from spec_agent_chat_messages n join spec_agent_chats c on c.org_id = n.org_id and c.id = n.chat_id
        where n.org_id = m.org_id and n.chat_id = m.chat_id and n.answers ->> 'messageId' = m.id::text order by n.created_at limit 1
      ) a on true
    where j.org_id = ${tx.orgId} and j.run_id = ${run.id} and j.state = 'done' and m.questions is not null order by j.started_at, j.id`
  const bySame = new Map<string, Unread>()
  for (const row of rows) {
    const own = pages.filter((p) => p.messageId === row.messageId)
    for (const q of row.questions) {
      const given = row.answers?.answers.find((a) => a.questionId === q.id)
      const text = given ? (labelOf(q, given.optionId) ?? given.text ?? '').trim() : ''
      const settled: Unread['settled'] = text ? { choice: 'other', text: cut(text, 2_000), why: null, by: row.answeredBy, at: row.answeredAt?.toISOString() ?? null, where: 'chat' } : null
      const recommended = q.kind === 'choice' ? labelOf(q, q.recommended ?? undefined) : null
      const line: Unread = {
        id: `question:${row.messageId}:${q.id}`,
        same: digest('question', openQuestionKey(q.text)),
        // with an answer that the agent holds for right it is only not sure
        kind: recommended ? 'unclear' : 'missing',
        title: title(q.text),
        sides: [],
        files: row.files,
        now: recommended ? says(recommended) : null,
        page: own.length === 1 ? pageOf(own[0]!) : null,
        areaId: row.areaId,
        about: null,
        options: q.kind === 'choice' ? q.options.map((o) => ({ id: o.id, label: o.label, isRecommended: o.id === q.recommended })).sort((a, b) => Number(b.isRecommended) - Number(a.isRecommended)).slice(0, L.options) : [],
        does: 'decide',
        settled,
        documents: own.flatMap((p) => (p.documentId && !p.isGone ? [p.documentId] : [])),
      }
      const there = bySame.get(line.same)
      if (!there) bySame.set(line.same, line)
      else {
        there.settled ??= line.settled
        there.documents = [...new Set([...there.documents, ...line.documents])]
      }
    }
  }
  return [...bySame.values()]
}

const pageOf = (p: ReportPage): NonNullable<RunLine['page']> => ({
  title: p.title,
  kind: p.kind,
  documentId: p.isGone ? null : p.documentId,
  name: p.name,
  isGone: p.isGone,
  proposal: p.documentId === null ? { messageId: p.messageId, proposalId: p.proposalId } : null,
})

async function rules(tx: OrgTx, run: RunRow, pages: readonly ReportPage[]): Promise<Unread[]> {
  const rows: Array<VerdictRow & { isDecided: boolean }> = []
  for (const state of ['person', 'decided'] as const) rows.push(...(await listVerdicts(tx, run.id, { state, after: null, limit: L.lines })).map((r) => ({ ...r, isDecided: state === 'decided' })))
  if (rows.length === 0) return []
  const addresses = await codeAddresses(tx, rows.flatMap((r) => r.code[0]?.repositoryId ?? []))
  return rows.map((r) => {
    const page = pages.find((p) => (r.recoveryDocumentId !== null ? p.id === r.recoveryDocumentId : p.documentId !== null && p.documentId === r.documentId))
    const read = r.versions.findLast((v) => v.verdict !== null)
    const place = r.code[0]
    const address = place?.repositoryId ? addresses.get(place.repositoryId) : undefined
    const isWrong = r.verdict === 'wrong'
    const text = says(r.text)
    return {
      id: `rule:${r.id}`,
      same: digest('rule', r.wordingKey),
      kind: isWrong ? 'contradicts' : 'unclear',
      title: title(r.text),
      sides: [
        { ...NO_SIDE, who: 'page', name: page?.title ?? r.under, says: text },
        {
          ...NO_SIDE,
          who: 'code',
          name: place ? `${place.path}:${place.from}` : null,
          says: read && (read.says || read.why) ? says(read.says || read.why) : null,
          url: place && address ? codeLinesUrl(address, { path: place.path, lineFrom: place.from, lineTo: place.to, commit: place.commit }) : null,
        },
      ],
      files: [],
      now: null,
      page: page ? pageOf(page) : null,
      areaId: page?.areaId ?? null,
      about: null,
      options: [],
      does: 'rules',
      settled: r.isDecided ? { choice: null, text, why: null, by: r.decidedBy, at: r.decidedAt?.toISOString() ?? null, where: r.pointId ? 'point' : 'rules' } : null,
      pointId: r.pointId,
      documents: [],
    } satisfies Unread
  })
}

const TREE_KIND = { contradicts: 'contradicts', differs: 'differs', written_twice: 'twice', missing: 'missing', unclear: 'unclear' } as const

const nameOf = (text: string) => oneLine(text).toLowerCase()

/** Whether a flag on the page of a feature says what the tree said of the feature. */
const isFlagOf = (flag: FlagLine, f: Pick<ProductFeature, 'name' | 'documentId'>, text: string): boolean =>
  flag.pages.some((p) => (p.documentId !== null && p.documentId === f.documentId) || nameOf(p.title) === nameOf(f.name)) && saysTheSame(flag, text)

/**
 * The flags with the kind that the tree gave them. An agent that writes a page may ask about a difference as if nobody knew the answer: it stays one of
 * the differences, else the report would say that the documents and the code agree.
 */
const asTheTreeSays = (flags: readonly FlagLine[], features: readonly ProductFeature[]): FlagLine[] =>
  flags.map((flag) => {
    if (flag.kind !== 'missing' && flag.kind !== 'unclear') return flag
    const found = features.flatMap((f) => f.differences.filter((d) => (d.kind === 'contradicts' || d.kind === 'differs') && isFlagOf(flag, f, withoutFiles(d.text).text)))
    return found.length === 0 ? flag : { ...flag, kind: TREE_KIND[found[0]!.kind] }
  })

/** What the tree names, but for what became a flag when the page of the feature was written, and what was there when an earlier run wrote it (WLK-3): the report of that run has it. */
async function tree(tx: OrgTx, run: RunRow, features: readonly ProductFeature[], flags: readonly FlagLine[], pages: readonly ReportPage[]): Promise<Unread[]> {
  if (features.length === 0) return []
  const pageOfFeature = (f: { name: string; documentId: string | null }): NonNullable<RunLine['page']> => {
    const own = pages.find((p) => (f.documentId !== null ? p.documentId === f.documentId : p.kind === 'feature' && nameOf(p.title) === nameOf(f.name)))
    return own ? pageOf(own) : { title: f.name, kind: 'feature', documentId: f.documentId, name: null, isGone: false, proposal: null }
  }
  const repositories = await readRepositories(tx, run.id)
  const addresses = await codeAddresses(tx, repositories.map((r) => r.id))
  /** Where a place that the agent named opens: a document of the feature, or a file of the code as the run read it. */
  const placeOf = (f: ProductFeature, name: string): NonNullable<Side['places']>[number] => {
    const fileId = f.sources.find((s) => s.fileId !== null && s.title === name)?.fileId ?? null
    const own = f.places.find((p) => name === p.path || (p.path.endsWith('/') && name.startsWith(p.path)))
    const repository = repositories.find((r) => (own ? r.id === own.repositoryId : repositories.length === 1))
    const address = repository && addresses.get(repository.id)
    // a document that is no source of the feature has a name only: without a folder nobody knows whether it is code
    return { name, fileId, url: fileId === null && address && (own || name.includes('/')) ? filePage(address, { path: name, commit: repository.commitSha }) : null }
  }
  return features.flatMap((f) =>
    f.differences.flatMap((d, n): Unread[] => {
      if (d.known) return []
      const { text, files } = withoutFiles(d.text)
      // the names of its files are no words of the question: "02-at-a-glance.md" holds a number that no flag has
      if (flags.some((flag) => isFlagOf(flag, f, text))) return []
      const isLong = Array.from(oneLine(text)).length > L.titleChars
      return [{
        id: `tree:${f.id}:${n}`,
        same: digest('tree', f.name.toLowerCase(), openQuestionKey(d.text)),
        kind: TREE_KIND[d.kind],
        // the few words of the tree ("code: 50 euros") say too little without it
        title: title(text),
        sides: isLong || files.length > 0 ? [{ ...NO_SIDE, who: 'agent', says: says(isLong ? d.text : files.join(', ')), ...(files.length > 0 ? { places: files.slice(0, L.sidePlaces).map((name) => placeOf(f, name)) } : {}) }] : [],
        files: f.sources.flatMap((s) => s.fileId ?? []),
        now: null,
        page: pageOfFeature(f),
        areaId: null,
        about: f.name,
        options: [],
        does: 'decide',
        settled: null,
        documents: f.documentId ? [f.documentId] : [],
      }]
    }),
  )
}

async function merges(tx: OrgTx, run: RunRow, pages: readonly ReportPage[]): Promise<Unread[]> {
  if (run.state !== 'done') return []
  const byName = new Map(pages.filter((p) => p.kind === 'feature').map((p) => [p.name, p]))
  return (await readMerges(tx, run.id)).flatMap(({ keep, drop, reason }) => {
    const [kept, dropped] = [byName.get(keep.name), byName.get(drop.name)]
    // one of the two is gone: it is written down once
    const isOver = !kept || !dropped || kept.isGone || dropped.isGone
    return [
      {
        id: `merge:${drop.name}`,
        same: digest('merge', keep.name, drop.name),
        kind: 'twice',
        title: title(`${drop.title} / ${keep.title}`),
        sides: [{ ...NO_SIDE, who: 'agent', says: says(reason) }],
        files: [],
        now: null,
        page: dropped ? pageOf(dropped) : null,
        areaId: dropped?.areaId ?? null,
        about: null,
        options: [],
        does: 'features',
        settled: isOver ? { choice: null, text: null, why: null, by: null, at: null, where: 'features' } : null,
        documents: [],
      } satisfies Unread,
    ]
  })
}

/** Open points that pages of the run rest on: those that wait for somebody name them by their key, those that were taken over have them as a source. */
async function points(tx: OrgTx, run: RunRow, pages: readonly ReportPage[]): Promise<Map<string, ReportPage[]>> {
  const keys = new Map<string, ReportPage[]>()
  const add = (key: string, page: ReportPage) => keys.set(key, [...(keys.get(key) ?? []), page])
  for (const p of pages) if (p.documentId === null) for (const key of new Set(p.points)) add(key, p)
  const byDocument = new Map(pages.flatMap((p) => (p.documentId && !p.isGone ? [[p.documentId, p] as const] : [])))
  if (byDocument.size > 0) {
    const rows = await tx.named('specs.recovery.report_points')<{ number: number; documentId: string }>`
      select distinct p.number, r.document_id as "documentId" from requirement_sources r join open_points p on p.org_id = r.org_id and p.id = r.ref_id
      where r.org_id = ${tx.orgId} and r.document_id = any(${uuidArray([...byDocument.keys()])}::uuid[]) and r.kind in ('open_point', 'statement') and r.removed_at is null and r.activated_at is not null and r.anchor_gone_at is null
        and p.project_id = ${run.projectId}`
    for (const r of rows) add(openPointKey(r.number), byDocument.get(r.documentId)!)
  }
  return keys
}

const WHO_OF_SIDE = { knowledge: 'file', attachment: 'file', ticket: 'ticket', work_item: 'ticket', code: 'code', document: 'page', statement: 'page', comment: 'page', web: 'agent' } as const

/** The open points themselves, for a person who may open what their sides are from. */
async function pointLines(tx: OrgTx, run: RunRow, userId: string, rests: ReadonlyMap<string, ReportPage[]>, known: ReadonlySet<string>): Promise<Found> {
  const numbers = [...rests.keys()].flatMap((key) => (/^OP-(\d{1,9})$/i.exec(key)?.[1] ?? []))
  if (numbers.length === 0) return { lines: [], closed: 0 }
  const rows = (await pointRows(tx, tx.fragment`p.project_id = ${run.projectId} and p.number = any(${`{${[...new Set(numbers)].join()}}`}::int[]) and p.kind in ('contradiction', 'assumption')`)).filter((p) => !known.has(p.id))
  const out: Found = { lines: [], closed: 0 }
  for (const p of await pointsFor(tx, { userId }, run.projectId, rows)) {
    if (p.sides.some((s) => !s.readable)) {
      out.closed++
      continue
    }
    const own = rests.get(openPointKey(p.number)) ?? []
    const row = rows.find((r) => r.number === p.number)!
    out.lines.push({
      id: `point:${row.id}`,
      same: digest('point', row.id),
      kind: p.kind === 'contradiction' ? 'contradicts' : 'unclear',
      title: title(p.title),
      sides: p.sides.slice(0, L.sides).map((s) => ({ ...NO_SIDE, who: WHO_OF_SIDE[s.kind], name: s.name, says: s.says ? says(s.says) : null, headings: (s.headingPath ?? []).slice(0, 50), file: s.kind === 'knowledge' && s.fileId ? { id: s.fileId, version: s.fileVersion, passage: null } : null, url: s.url })),
      files: [],
      now: row.assumed ? says(row.assumed) : null,
      page: own[0] ? pageOf(own[0]) : null,
      areaId: own[0]?.areaId ?? null,
      about: null,
      options: [],
      does: 'decide',
      settled: null,
      pointId: row.id,
      documents: [],
    })
  }
  return out
}

// ---- together ----

/** What somebody already keeps as an open point for one of these: the one that a rule became, or the assumption with the words of a question. */
async function withPoints(tx: OrgTx, run: RunRow, lines: readonly Unread[]): Promise<RunLine[]> {
  const isQuestion = (l: Unread) => l.id.startsWith('question:')
  const ids = lines.flatMap((l) => l.pointId ?? [])
  const rows = await pointsOf(tx, run.projectId, ids, lines.some(isQuestion))
  const byId = new Map(rows.map((p) => [p.id, p]))
  const byQuestion = new Map(rows.flatMap((p) => (p.kind === 'assumption' ? [[openQuestionKey(p.title), p] as const] : [])))
  return lines.map(({ pointId, ...line }) => ({ ...line, point: (pointId ? byId.get(pointId) : isQuestion(line) ? byQuestion.get(openQuestionKey(cut(line.title, 300))) : undefined) ?? null }))
}

/** These open points of the project, and (`assumptions`) all that are assumed. */
export async function pointsOf(tx: OrgTx, projectId: string, ids: readonly string[], assumptions = false): Promise<OpenPointRow[]> {
  if (ids.length === 0 && !assumptions) return []
  return pointRows(tx, tx.fragment`p.project_id = ${projectId} and (p.id = any(${uuidArray([...new Set(ids)])}::uuid[]) or (${assumptions} and p.kind = 'assumption'))`)
}

/** Without what this person may not open. */
async function readable(tx: OrgTx, run: RunRow, userId: string, lines: readonly Unread[]): Promise<Found> {
  const files = [...new Set(lines.flatMap((l) => l.files))]
  if (files.length === 0) return { lines: [...lines], closed: 0 }
  const open = await readableKnowledgeFiles(tx, userId, files, { countingIn: run.projectId, whenUnchecked: 'leave_out' })
  const own = lines.filter((l) => l.files.every((f) => open.has(f)))
  return { lines: own.map((l) => ({ ...l, sides: l.sides.map((s) => (s.file ? { ...s, name: open.get(s.file.id)?.name ?? s.name } : s)) })), closed: lines.length - own.length }
}

export interface LinesFor {
  areas?: readonly AreaRow[]
  /**
   * Only lines about one of these pages, for whoever may not read the whole project (report-part.ts): the run is read as the platform does.
   * Features that are the same twice and open points are about other pages too, so they are none of them.
   */
  only?: ReadonlySet<string>
  /** Comments that are none of its lines, by their ids: a later run raised them on its pages (#2420). */
  without?: ReadonlySet<string>
}

/** Everything that a run left for people to decide, as this person may see it; in the order in which it was found. */
export async function linesOfRun(tx: OrgTx, run: RunRow, userId: string, pages: readonly ReportPage[], { areas, only, without }: LinesFor = {}): Promise<RunLines> {
  const whole = <T>(read: () => Promise<T>) => (only ? wholeProject(tx, read) : read())
  const earlier = only ? undefined : await flaggedEarlier(tx, run)
  const { flags: said, closed: unread } = await flagsOfRun(tx, run.projectId, userId, only ? pages.filter((p) => p.documentId !== null && only.has(p.documentId)) : pages, { earlier, without })
  const features = run.treeVersion === 0 ? [] : (await whole(() => readFeatures(tx, run.id))).filter((f) => f.state === 'in')
  const flags = asTheTreeSays(said, features)
  const found = await whole(async () => [...flags.map(flagLine), ...(await promises(tx, run, flags)), ...(await tree(tx, run, features, flags, pages)), ...(await questions(tx, run, pages)), ...(await rules(tx, run, pages)), ...(only ? [] : await merges(tx, run, pages))])
  // the same words of the same place, found twice, are one line
  const once = [...new Map(found.toReversed().map((l) => [l.same, l])).values()].toReversed()
  const own = only ? once.filter((l) => l.page?.documentId != null && only.has(l.page.documentId)) : once
  const { lines, closed } = await readable(tx, run, userId, own)
  const kept = await whole(() => withPoints(tx, run, lines))
  if (only) return { lines: kept, closed: closed + unread }
  const there = await pointLines(tx, run, userId, await points(tx, run, pages), new Set(kept.flatMap((l) => l.point?.id ?? [])))
  const names = new Map((areas ?? (await readAreas(tx, run.id))).map((a) => [a.id, a.name]))
  const all = [...kept, ...(await withPoints(tx, run, there.lines))]
  return { lines: all.map((l) => ({ ...l, about: l.about ?? (l.areaId ? (names.get(l.areaId) ?? null) : null) })), closed: closed + there.closed + unread, raisedEarlier: earlier?.threads }
}

export const isWaiting = (state: OpenPointState): boolean => state === 'open' || state === 'proposed'
