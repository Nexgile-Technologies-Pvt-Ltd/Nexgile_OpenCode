/**
 * What an answer about connections says of each thing (LNK-1): its key, title and state, read for all of them in one statement.
 * A thing that is gone since its link was read has no row.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { KNOWLEDGE_TRANSCRIPT_CONTENT_TYPES, type ConnectionPart } from '@nexgile/platform-client'
import type { FinishItemStatus, FinishWorkflow } from '@nexgile/spec-model/features'
import { isReportOf, personKey } from '../../feedback/evidence.ts'
import { BLOCK_HEADING_SQL, saidIn, type Said } from '@nexgile/file-readers/transcript-text'
import { ACCEPTED_LINKS, FITS } from '../../testing/rule-rows.ts'
import { productRun } from '../../testing/store.ts'
import { TELLING_RESULTS, type TellingResult } from '../controls/state.ts'
import { withdrawalsShown } from '../source-changes/switch.ts'
import { idOf, kindOf, placeOf } from './refs.ts'

/** The last result of a test on the product, and whether the case still has the steps it ran with. */
export interface LastResult {
  result: TellingResult
  at: string
  same: boolean
}

export interface SpecDetails {
  slug: string
  title: string
  type: string
  workflow: FinishWorkflow
  finishedAt: string | null
  total: number
  done: number
  canceled: number
  statuses: FinishItemStatus[]
}
export interface DocumentDetails {
  kind: string
  name: string | null
  title: string
  specId: string | null
  spec: string | null
  specTitle: string | null
  isApproved: boolean
  isRetired: boolean
  isEmpty: boolean
}
export interface TextDetails extends DocumentDetails {
  markdown: string
}
export interface ItemDetails {
  number: number
  title: string
  status: string
  statusName: string | null
  specId: string | null
}
export interface ThemeDetails {
  number: number
  title: string
  status: string
  people: number
}
export interface FeedbackDetails {
  number: number
  title: string
  status: string
}
export interface TestDetails {
  number: number
  title: string
  status: string
  last: LastResult | null
}
/** An active test of a criterion of one of the specs, or of a rule of one of the features. */
export interface ProofRow {
  /** The spec with `id` a criterion, or the feature with `id` a rule. */
  of: string
  id: string
  testId: string
  /** The words of the criterion when it was linked. */
  key: string | null
  /** False when the rule says something else since. */
  fits: boolean
  last: LastResult | null
}
/** A comment, or a file of a chat, that a source names. */
export interface SaidDetails {
  author: string | null
  body: string | null
  /** When it was written. */
  at: string | null
  isThere: boolean
}

export interface Details {
  specs: Map<string, SpecDetails>
  documents: Map<string, DocumentDetails>
  texts: Map<string, TextDetails>
  items: Map<string, ItemDetails>
  themes: Map<string, ThemeDetails>
  feedback: Map<string, FeedbackDetails>
  tests: Map<string, TestDetails>
  proofs: ProofRow[]
  said: Map<string, SaidDetails>
  /** Of a sentence in the text of a recorded meeting, by its source: who says it, and how many seconds after the beginning. */
  spoken: Map<string, Said>
  /** The knowledge files that their source withdrew. */
  withdrawn: Set<string>
}
export const noDetails = (): Details => ({ specs: new Map(), documents: new Map(), texts: new Map(), items: new Map(), themes: new Map(), feedback: new Map(), tests: new Map(), proofs: [], said: new Map(), spoken: new Map(), withdrawn: new Set() })

/** Texts are read for the words of a requirement: of this many documents, the ones that were named first. */
export const TEXTS_MAX = 20
const COMMENT_CHARS = 300

const uuids = (ids: Iterable<string>) => `{${[...new Set(ids)].join(',')}}`

const documentJson = (tx: OrgTx): SqlFragment => tx.fragment`
  'kind', d.kind, 'name', d.name, 'title', d.title, 'specId', d.spec_id, 'spec', s.slug, 'specTitle', s.title, 'isApproved', d.lock = 'approved', 'isRetired', d.retired_at is not null, 'isEmpty', d.size_bytes = 0`

/** The last result that says something of the test case `c`, on the product, as `LastResult`. */
export const lastTelling = (tx: OrgTx): SqlFragment => tx.fragment`(
  select jsonb_build_object('result', e.result, 'at', coalesce(e.finished_at, e.updated_at), 'same', e.case_steps = c.steps and e.case_preconditions = c.preconditions)
  from test_executions e join test_runs t on t.org_id = e.org_id and t.id = e.run_id and t.deleted_at is null and ${productRun(tx)}
  where e.org_id = c.org_id and e.case_id = c.id and e.result = any(${`{${TELLING_RESULTS.join(',')}}`}::text[])
  order by e.finished_at desc nulls last, e.id desc limit 1)`

/** What to read, of `refs` and of the criteria and rules that links of tests name. */
export interface DetailsQuery {
  refs: readonly string[]
  /** The specs whose criteria tests name: their words say whether a result is of today. */
  specsOfTests: readonly string[]
  /** The rows of sources that are comments or files of a chat. */
  said: readonly string[]
  /** The rows of sources that quote a knowledge file. */
  passages: readonly string[]
}

/** Rows of the details of `parts`; what is of another part is left out. Of files the person may not open nothing is found. */
export async function readDetails(tx: OrgTx, reader: { projectId: string; userId: string }, q: DetailsQuery, parts: ReadonlySet<ConnectionPart>, into: Details): Promise<void> {
  const org = tx.orgId
  const ids = (kind: string) => q.refs.flatMap((r) => (kindOf(r) === kind ? [idOf(r)] : []))
  const arms: SqlFragment[] = []
  const arm = (part: ConnectionPart, wanted: readonly string[], sql: SqlFragment) => void (parts.has(part) && wanted.length > 0 && arms.push(sql))

  const places = q.refs.flatMap((r) => (kindOf(r) === 'requirement' || kindOf(r) === 'criterion' ? [placeOf(r)] : []))
  const [placeDocuments, testSpecs] = [[...new Set(places.map((p) => p.documentId))], [...new Set(q.specsOfTests)]]

  // the spec of a place too: it stands for a criterion that is not in the text any more
  const specs = ids('spec')
  arm('documents', [...specs, ...placeDocuments], tx.fragment`
    select 'spec', s.id::text, jsonb_build_object('slug', s.slug, 'title', s.title, 'type', s.type, 'workflow', s.workflow, 'finishedAt', s.finished_at, 'total', w.total, 'done', w.done, 'canceled', w.canceled, 'statuses', coalesce(w.statuses, '{}'))
    from specs s cross join lateral (
      select count(*)::int as total, count(*) filter (where i.status = 'done')::int as done, count(*) filter (where i.status = 'canceled')::int as canceled, array_agg(distinct i.status) as statuses
      from work_items i where i.org_id = s.org_id and i.spec_id = s.id) w
    where s.org_id = ${org} and s.project_id = ${reader.projectId} and s.deleted_at is null
      and s.id in (select unnest(${uuids(specs)}::uuid[]) union select pd.spec_id from spec_documents pd where pd.org_id = ${org} and pd.id = any(${uuids(placeDocuments)}::uuid[]))`)
  const documents = [...ids('feature'), ...ids('design'), ...ids('page')]
  arm('documents', documents, tx.fragment`
    select 'document', d.id::text, jsonb_build_object(${documentJson(tx)}) from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${org} and d.deleted_at is null and d.id = any(${uuids(documents)}::uuid[])`)

  // the texts of the places, and of the criteria that tests are linked to
  const texts = [...new Set([...placeDocuments, ...testSpecs])].slice(0, TEXTS_MAX)
  arm('documents', [...placeDocuments, ...texts], tx.fragment`
    select 'text', d.id::text, jsonb_build_object(${documentJson(tx)}, 'markdown', case when d.id = any(${uuids(texts)}::uuid[]) or d.spec_id = any(${uuids(texts)}::uuid[]) then d.markdown else '' end)
    from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${org} and d.deleted_at is null and (d.id = any(${uuids(placeDocuments)}::uuid[]) or (d.spec_id = any(${uuids(testSpecs)}::uuid[]) and d.kind in ('requirements', 'bugfix')))`)

  const items = ids('work_item')
  arm('work', items, tx.fragment`
    select 'item', i.id::text, jsonb_build_object('number', i.number, 'title', i.title, 'status', i.status, 'statusName', st.name, 'specId', i.spec_id)
    from work_items i left join spec_work_item_statuses st on st.org_id = i.org_id and st.id = i.status_id
    where i.org_id = ${org} and i.project_id = ${reader.projectId} and i.id = any(${uuids(items)}::uuid[])`)

  const themes = ids('theme')
  arm('feedback', themes, tx.fragment`
    select 'theme', t.id::text, jsonb_build_object('number', t.number, 'title', t.title, 'status', t.status, 'people', (select count(distinct ${personKey(tx)}) from feedback_items i where ${isReportOf(tx)}))
    from feedback_themes t where t.org_id = ${org} and t.project_id = ${reader.projectId} and t.id = any(${uuids(themes)}::uuid[])`)
  const feedback = ids('feedback')
  arm('feedback', feedback, tx.fragment`
    select 'feedback', f.id::text, jsonb_build_object('number', f.number, 'title', f.title, 'status', f.status)
    from feedback_items f where f.org_id = ${org} and f.project_id = ${reader.projectId} and f.id = any(${uuids(feedback)}::uuid[])`)

  const tests = ids('test')
  arm('tests', tests, tx.fragment`
    select 'test', c.id::text, jsonb_build_object('number', c.number, 'title', c.title, 'status', c.status, 'last', ${lastTelling(tx)})
    from test_cases c where c.org_id = ${org} and c.project_id = ${reader.projectId} and c.deleted_at is null and c.id = any(${uuids(tests)}::uuid[])`)
  // the proof of each place, also of one whose tests are further away than the answer goes
  arm('tests', placeDocuments, tx.fragment`
    select 'proof', c.id::text, jsonb_build_object('of', cc.spec_id, 'id', cc.criterion_id, 'testId', c.id, 'key', cc.criterion_key, 'fits', true, 'last', ${lastTelling(tx)})
    from spec_documents pd join test_case_criteria cc on cc.org_id = pd.org_id and cc.spec_id = pd.spec_id join test_cases c on c.org_id = cc.org_id and c.id = cc.case_id and c.deleted_at is null and c.status = 'active'
    where pd.org_id = ${org} and pd.id = any(${uuids(placeDocuments)}::uuid[])`)
  arm('tests', placeDocuments, tx.fragment`
    select 'proof', c.id::text, jsonb_build_object('of', f.document_id, 'id', f.ref, 'testId', c.id, 'key', null, 'fits', ${FITS(tx)}, 'last', ${lastTelling(tx)})
    from ${ACCEPTED_LINKS(tx, { retired: true })} where l.org_id = ${org} and f.document_id = any(${uuids(placeDocuments)}::uuid[]) and f.ref is not null and c.status = 'active'`)

  arm('sources', q.said, tx.fragment`
    select 'said', r.id::text, jsonb_build_object('author', u.display_name, 'body', left(m.body, ${COMMENT_CHARS + 1}), 'at', m.created_at, 'isThere', h.id is not null or a.id is not null)
    from requirement_sources r
      left join spec_comments m on r.kind = 'comment' and m.org_id = r.org_id and m.id = r.ref_id left join spec_comment_threads h on h.org_id = m.org_id and h.id = m.thread_id and h.project_id = r.project_id left join users u on u.id = m.author_user_id
      left join spec_agent_chat_attachments a on r.kind = 'attachment' and a.org_id = r.org_id and a.id = r.ref_id and a.user_id = ${reader.userId}
    where r.org_id = ${org} and r.id = any(${uuids(q.said)}::uuid[])`)

  // files are read as the person reads them
  const files = ids('knowledge')
  arm('sources', withdrawalsShown(org) ? files : [], tx.fragment`
    select 'withdrawn', f.id::text, null::jsonb from knowledge_files f where f.org_id = ${org} and f.id = any(${uuids(files)}::uuid[]) and f.source_state = 'withdrawn' and f.withdrawn_at is not null`)
  // the time finds the block of a transcript: the names in its heading are given later, and changed. Another file with a time in a heading is no meeting
  const heading = (of: SqlFragment) => tx.fragment`${of}.heading_path[cardinality(${of}.heading_path)]`
  arm('sources', q.passages, tx.fragment`
    select 'spoken', r.id::text, jsonb_build_object('heading', coalesce(min(${heading(tx.fragment`c`)}), ${heading(tx.fragment`r`)}), 'quote', r.quote, 'text', string_agg(c.text, chr(10) order by c.ordinal),
      'named', (select p.speaker_names from spec_projects p where p.org_id = r.org_id and p.id = r.project_id))
    from requirement_sources r join knowledge_files f on f.org_id = r.org_id and f.id = r.file_id
      left join knowledge_chunks c on c.org_id = f.org_id and c.file_id = f.id and c.version = f.current_version and split_part(${heading(tx.fragment`c`)}, ' ', 1) = split_part(${heading(tx.fragment`r`)}, ' ', 1)
    where r.org_id = ${org} and r.id = any(${uuids(q.passages)}::uuid[]) and r.quote is not null and ${heading(tx.fragment`r`)} ~ ${BLOCK_HEADING_SQL}
      and (exists (select 1 from knowledge_recordings k where k.org_id = f.org_id and k.file_id = f.id)
        or exists (select 1 from knowledge_versions v where v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version and v.content_type = any(${`{${KNOWLEDGE_TRANSCRIPT_CONTENT_TYPES.join(',')}}`}::text[])))
    group by r.id, r.org_id, r.project_id, r.quote, r.heading_path`)

  if (arms.length === 0) return
  const all = arms.map((a) => tx.fragment`(${a})`).reduce((a, b) => tx.fragment`${a} union all ${b}`)
  const rows = await tx.readFilesAs({ userId: reader.userId }, () => tx.named('specs.connections.details')<{ k: string; id: string; x: unknown }>`select r.k, r.id, r.x from (${all}) as r(k, id, x)`)
  for (const { k, id, x } of rows) {
    switch (k) {
      case 'spec': into.specs.set(id, x as SpecDetails); break
      case 'document': into.documents.set(id, x as DocumentDetails); break
      case 'text': into.texts.set(id, x as TextDetails); break
      case 'item': into.items.set(id, x as ItemDetails); break
      case 'theme': into.themes.set(id, x as ThemeDetails); break
      case 'feedback': into.feedback.set(id, x as FeedbackDetails); break
      case 'test': into.tests.set(id, x as TestDetails); break
      case 'proof': into.proofs.push(x as ProofRow); break
      case 'said': into.said.set(id, x as SaidDetails); break
      case 'withdrawn': into.withdrawn.add(id); break
      case 'spoken': {
        const { heading, text, quote, named } = x as { heading: string; text: string | null; quote: string; named: boolean }
        const said = saidIn(heading, text, quote)
        if (said) into.spoken.set(id, named ? said : { ...said, speaker: null })
        break
      }
    }
  }
}
