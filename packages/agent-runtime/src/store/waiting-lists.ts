/**
 * Where something waits for a program that works in the background: one question for all areas, in place of one or more in each of them again and again.
 *
 * Every list has the condition under which whoever takes the next entry of it in an area would find one. It may be true when nothing can be taken, for example
 * while another program does it. It must never be false when something could, because then it waits until each area is looked at without this question.
 */
import type { FragmentTag, SqlFragment } from '@nexgile/db/src/sql-tag.ts'
import { awayMark } from './away.ts'
import { type AdminTx, partOf, sqlOf } from './internal.ts'
import { hasNewAddresses } from './reached.ts'

type Condition = (part: FragmentTag, now: Date) => SqlFragment
/** `a.id` is the area. */
const LISTS = {
  // --- Knowledge bases ---------------------------------------------------------------------------------------------------------------------------
  items: (part, now) => part`exists (select 1 from knowledge_items w where w.area_id = a.id and w.state = 'waiting' and (w.held_until is null or w.held_until <= ${now}))`,
  changes: (part) => part`exists (select 1 from knowledge_changes w where w.area_id = a.id and w.ended_at is null
    and not exists (select 1 from knowledge_items i where i.area_id = w.area_id and i.base_id = w.base_id and i.change = w.number and i.state = 'waiting'))`,
  rebuilds: (part) => part`exists (select 1 from knowledge_rebuilds w where w.area_id = a.id)`,
  newPictures: (part) => part`exists (select 1 from knowledge_bases b join search_documents w on w.area_id = b.area_id and w.shelf_id = b.shelf_id and w.reading < 0 where b.area_id = a.id)`,
  fromRuns: (part) => part`exists (select 1 from knowledge_from_runs w where w.area_id = a.id and w.signal_due and w.result is not null)`,
  measurements: (part, now) => part`exists (select 1 from knowledge_measurements w where w.area_id = a.id and w.state = 'open' and (w.held_until is null or w.held_until <= ${now}))`,
  groupMeasurements: (part, now) => part`exists (select 1 from knowledge_group_measurements w where w.area_id = a.id and w.state = 'open' and (w.held_until is null or w.held_until <= ${now}))`,
  draftings: (part) => part`exists (select 1 from knowledge_drafting w where w.area_id = a.id and w.ended_at is null)`,
  sources: (part, now) => part`exists (select 1 from knowledge_sources w where w.area_id = a.id and (w.next_at <= ${now} or w.there_next_at <= ${now}))`,
  readings: (part, now) => part`exists (select 1 from knowledge_readings w where w.area_id = a.id and w.state = 'open' and (w.held_until is null or w.held_until <= ${now}))`,
  oldRights: (part, now) => part`exists (select 1 from knowledge_sources w where w.area_id = a.id and w.settings->>'rights' = 'there' and w.paused_at is null and w.rights_from is not null
    and (w.rights_next_at is null or w.rights_next_at <= ${now}))`,
  news: (part, now) => part`(exists (select 1 from knowledge_source_news w where w.area_id = a.id and (w.tend_at <= ${now} or w.look_at <= ${now}))
    or exists (select 1 from knowledge_source_watches w where w.area_id = a.id and w.next_at <= ${now}))`,
  recordKinds: (part, now) => part`exists (select 1 from knowledge_record_kinds w join knowledge_bases b on b.area_id = w.area_id and b.id = w.base_id
    where w.area_id = a.id and (w.next_at <= ${now} or (w.version <> b.in_use and w.problem is null)))`,
  factMaps: (part) => part`exists (select 1 from knowledge_fact_maps w join knowledge_bases b on b.area_id = w.area_id and b.id = w.base_id where w.area_id = a.id and w.compared <> b.in_use)`,
  factReadings: (part) => part`exists (select 1 from knowledge_fact_readings w where w.area_id = a.id and w.state = 'open')`,
  factGraphs: (part) => part`exists (select 1 from fact_graphs w where w.area_id = a.id)`,
  // --- The search ----------------------------------------------------------------------------------------------------------------------------------
  searchWork: (part) => part`exists (select 1 from search_work w where w.area_id = a.id and not w.gave_up)`,
  ownIndexes: (part) => part`exists (select 1 from outside_indexes w where w.area_id = a.id)`,
  // --- The memory of agents ----------------------------------------------------------------------------------------------------------------------
  memoryLooks: (part, now) => part`exists (select 1 from agent_memory_looks w where w.area_id = a.id and (w.began_at is not null or w.next_at <= ${now}))`,
  memoryKindJobs: (part) => part`exists (select 1 from agent_memory_kind_jobs w where w.area_id = a.id and w.state = 'open')`,
  // another model is a change of the settings, and after it each area is looked at
  memoryToRead: (part) => part`(exists (select 1 from agent_memory_state w where w.area_id = a.id and w.read_by is null) or exists (select 1 from agent_memory_state w where w.area_id = a.id and w.read_by = ''))`,
  memoryServices: (part) => part`exists (select 1 from memory_services w where w.area_id = a.id and w.state <> 'over')`,
  memoryDeletions: (part) => part`exists (select 1 from agent_memory_deletions w where w.area_id = a.id and w.done_at is null)`,
  // --- People ------------------------------------------------------------------------------------------------------------------------------------
  inbox: (part, now) => part`(exists (select 1 from approvals w where w.area_id = a.id and w.next_at <= ${now}) or exists (select 1 from questions w where w.area_id = a.id and w.next_at <= ${now})
    or exists (select 1 from outside_people w where w.area_id = a.id and w.next_at <= ${now}))`,
  answered: (part) => part`(exists (select 1 from approvals w where w.area_id = a.id and w.signal_due) or exists (select 1 from questions w where w.area_id = a.id and w.signal_due))`,
  emails: (part, now) => part`(exists (select 1 from notices w where w.area_id = a.id and w.next_at <= ${now}) or exists (select 1 from outside_mails w where w.area_id = a.id and w.next_at <= ${now}) or ${hasNewAddresses(part, part`a.id`)})`,
  // those that nobody ends are few, and whoever stopped one ends it a moment later
  stoppedAnswers: (part, now) => part`exists (select 1 from conversation_events e join conversation_turns w on w.area_id = e.area_id and w.conversation_id = e.conversation_id and w.number = e.turn
    where e.area_id = a.id and e.type = 'turn.ended' and w.stopped_at < ${now} and w.over_at is null)`,
  // --- Work on runs ------------------------------------------------------------------------------------------------------------------------------
  qualityRounds: (part) => part`exists (select 1 from quality_rounds w where w.area_id = a.id and w.state = 'working')`,
  caseSets: (part) => part`exists (select 1 from case_sets w where w.area_id = a.id and w.state in ('making', 'agreed'))`,
  // one that waits for somebody is ended after a month
  startLists: (part, now) => part`exists (select 1 from start_lists w where w.area_id = a.id and ((w.state = 'going' and w.next_at <= ${now}) or (w.state = 'held' and w.since < ${now}::timestamptz - interval '30 days')))`,
  runFiles: (part) => part`exists (select 1 from run_files w where w.area_id = a.id and w.state in ('waiting', 'working'))`,
  runQuestions: (part, now) => part`exists (select 1 from run_questions w where w.area_id = a.id and w.state = 'works' and w.taken_until <= ${now})`,
  budgetRests: (part) => part`exists (select 1 from budget_rests w where w.area_id = a.id)`,
  // --- Pages that are pictures -------------------------------------------------------------------------------------------------------------------
  pages: (part, now) => part`(exists (select 1 from page_pieces w where w.area_id = a.id and w.state = 'waiting' and w.due_at <= ${now}) or exists (select 1 from page_pieces w where w.area_id = a.id and w.state = 'reading'))`,
  pageWaits: (part) => part`exists (select 1 from page_waits w where w.area_id = a.id)`,
  readingTests: (part) => part`exists (select 1 from page_reading_tests w where w.area_id = a.id and w.state = 'running')`,
  // --- What goes out and comes in ----------------------------------------------------------------------------------------------------------------
  alertMessages: (part, now) => part`exists (select 1 from alert_messages w where w.area_id = a.id and w.state = 'waits' and w.next_at <= ${now} and (w.taken_until is null or w.taken_until <= ${now}))`,
  publicAgents: (part) => part`exists (select 1 from public_agents w where w.area_id = a.id)`,
  useReports: (part, now) => part`(exists (select 1 from use_report_times w where w.area_id = a.id and w.next_at <= ${now})
    or exists (select 1 from use_report_sends w where w.area_id = a.id and w.state = 'waits' and w.next_at <= ${now} and (w.taken_until is null or w.taken_until <= ${now})))`,
  webhookCalls: (part, now) => part`exists (select 1 from webhook_calls w where w.area_id = a.id and w.state = 'waits' and w.next_at <= ${now})`,
  channelEvents: (part, now) => part`exists (select 1 from channel_events w where w.area_id = a.id and w.state <> 'done' and w.next_at <= ${now})`,
  channelMessages: (part, now) => part`exists (select 1 from channel_messages w where w.area_id = a.id and w.state in ('waits', 'sending') and w.next_at <= ${now})`,
  channelCards: (part, now) => part`exists (select 1 from channel_cards w where w.area_id = a.id and w.look_at <= ${now})`,
} satisfies Record<string, Condition>

export type WaitingList = keyof typeof LISTS
/** For tests. */
export const WAITING_LISTS = Object.keys(LISTS) as WaitingList[]

/** Those of `areas` in which one of these lists has something to do now. */
export async function areasWhereWaits(tx: AdminTx, { lists, areas, now }: { lists: readonly WaitingList[]; areas: readonly string[]; now: Date }): Promise<string[]> {
  const part = partOf(tx)
  const conditions = lists.map((name) => (LISTS[name] as Condition)(part, now)).reduce((before, next) => part`${before} or ${next}`)
  return (await sqlOf(tx)<{ id: string }>`select a.id from jsonb_array_elements_text(${JSON.stringify(areas)}::text::jsonb) a (id) where ${conditions}`).map(({ id }) => id)
}

/** What `rolesMark` says of each area that has people, asked once: as long as it is what it was at the last look, nobody has come, left or changed their job there. */
export async function rolesMarks(tx: AdminTx, now: Date): Promise<Map<string, string>> {
  const rows = await sqlOf(tx)<{ area: string; mark: string }>`
    select r.area_id as area, md5(string_agg(r.person_id || ' ' || r.role || ' ' || coalesce(p.email, '') || ${awayMark(tx, now)}, chr(10) order by r.person_id, r.role, r.source)) as mark
    from area_roles r join people p on p.id = r.person_id join areas a on a.id = r.area_id left join absences x on x.area_id = r.area_id and x.person_id = r.person_id where p.deactivated_at is null group by r.area_id`
  return new Map(rows.map(({ area, mark }) => [area, mark]))
}
