/**
 * PAS-3: work that was finished before a project was planned here (`past-work/taking-over.ts`) is history, not work of today. The one condition that
 * keeps it out of whatever is counted: progress, charts, speed, forecasts, limits, home, the weekly report. A person who opens such an item again
 * makes it work of today: the database takes the mark away with the first status that is not done (migration 0599).
 *
 * `__tests__/today.test.ts` reads every query of the API that counts work items: it has to say `ofToday`, or to stand in {@link COUNTS_WITHOUT_IT} with
 * the reason.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'

/** The names that queries give the rows of `work_items`. */
export type WorkItemRows = 'w' | 'i' | 'c' | 'work_items'

/** `… and ${ofToday(tx, 'i')}`: the row is no work from before the project was planned here. */
export function ofToday(tx: Pick<OrgTx, 'fragment'>, rows: WorkItemRows = 'w'): SqlFragment {
  switch (rows) {
    case 'w':
      return tx.fragment`not w.from_past`
    case 'i':
      return tx.fragment`not i.from_past`
    case 'c':
      return tx.fragment`not c.from_past`
    case 'work_items':
      return tx.fragment`not work_items.from_past`
  }
}

/** Of `agent_jobs j`: not the reading of the past (`READ_PAST_WORK_KIND`), which made no item of today. What it cost is on its own page, and in the usage. */
export const notTheReading = (tx: Pick<OrgTx, 'fragment'>): SqlFragment => tx.fragment`j.kind <> 'read_past_work'`

/** Counts that read work items and need no {@link ofToday}, each with why: by the name of the query. */
export const COUNTS_WITHOUT_IT: Readonly<Record<string, string>> = {
  'label_starts.newest': 'It counts starts of automations; an item only lends its name.',
  'drift.contracts': 'It counts contracts; the items only say which come first.',
  'specs.agents_at_work.cloud_runs': 'It counts runs of agents, which work of today only has.',
  'specs.design_map.work': 'It gathers the runs of items that somebody works on now.',
  'specs.holds.waits': 'It gathers rules on hold; its items are neither done nor canceled.',
  'specs.home.urgent_fixes': 'It counts urgent fixes; an item only lends its key.',
  'specs.home.waits.urgent_fixes': 'It counts urgent fixes; an item only lends its key.',
  'specs.home.status_proposals': 'It counts what agents propose for the status of work that is open.',
  'specs.home.waits.status_proposals': 'It counts what agents propose for the status of work that is open.',
  'specs.home.waits.wrong_code': 'It counts decisions about wrong code; its items wait for somebody to begin.',
  'specs/home-waits/wrong-code.ts#wrongCode': 'It gathers decisions about wrong code; its items wait for somebody to begin.',
  'specs/past-work/reads.ts#SEEN_ITEMS': 'It reads the work of the past itself.',
  'specs.past_work.item_numbers': 'It reads the work of the past itself.',
  'specs.past_work.phase_numbers': 'It reads the work of the past itself.',
  'specs.past_work.feature_years': 'It reads the work of the past itself, for the chart of its features by year.',
  'specs.past_work.items_there': 'It counts what was taken over, against the room that the past has of its own.',
  'specs.past_work.changed_since': 'It counts what was taken over and changed since, before it is taken back.',
  'specs.search.work_item': 'It gathers the labels of one item for the search, which finds the past too.',
  'specs.one_page.join.counts': 'It counts what goes along when a feature takes over a page, and an item of the past that hangs on the page goes too.',
  'specs.one_page.join.reasons': 'It looks for items that somebody works on now.',
  'specs.page_takes.in_use': 'It looks whether anything hangs on a page before the page is taken back, and an item of the past does so too.',
  'specs.feature_rules.code_wrong': 'It looks whether places of a difference are gone; an item only lends its key.',
  'specs.urgent_fixes.read': 'It counts urgent fixes; an item only lends its key.',
  'specs.work_items.rules_named': 'It gathers the criteria of the rules that given items name.',
  'specs.work_items.count': 'It counts what a list shows, and the list has a filter for them (`fromPast`).',
  'specs.work_items.plan_items': 'It reads single items, each with those it waits for, and counts none.',
  'specs.work_items.plan_view': 'It reads single items of specs, each with those it waits for, and counts none.',
  'specs.program_work.there': 'It looks which of given items are still there.',
  'specs.work_items.from_past': 'It is the number of the items from the past.',
  'trackers.sending.count': 'It counts pairs with tickets, and the past has none.',
}
