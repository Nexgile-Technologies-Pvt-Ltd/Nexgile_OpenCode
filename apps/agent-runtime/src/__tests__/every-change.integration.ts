/**
 * Whatever a person changes in an area leaves a line in the record with their name (END-3, #2213): in that of the area or of the run. Every changing route is called here
 * once. For those whose request here changes nothing, because there is nothing to change yet, the line stands beside them; and what has no line has its reason.
 *
 * A new route of the kind needs nothing here when its request in `route-fixtures.ts` does something: this test finds the line.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROLES } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { ROUTES } from '../routes/index.ts'
import { addPerson, call } from './callers.ts'
import { madeUpChannels } from './made-up-channels.ts'
import { PARTS_IN_FILE, ROUTE_FIXTURES, withPeopleInMemory } from './route-fixtures.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { workerConnection } from './worker-calls.ts'

setDefaultTimeout(120_000)

/** The request in `route-fixtures.ts` meets something that is not there, or that is so already. This is the line when there is something. */
const LINE_WHEN_THERE_IS_SOMETHING: Record<string, string> = {
  'approvals.translate': 'text.translated',
  'asked.change': 'asked.changed',
  'asked.switch': 'asked.switched_on',
  'case_tests.withdraw': 'case.kept_back',
  'changes.see': 'look.seen',
  'changes.unsee': 'look.unseen',
  'channels.agree': 'channel.agreed',
  'channels.save': 'channel.secret_stored',
  'class_changes.decide': 'case.class_decided',
  'connections.check.begin': 'connection.check_started',
  'connections.check.stop': 'connection.check_stopped',
  'connections.connect': 'connection.account_connected',
  'connections.put_secret': 'connection.secret_stored',
  'connections.set_secret_end': 'setting.changed',
  'connections.take_over': 'setting.changed',
  'connections.tries.start': 'run.started',
  'conversations.again': 'step.retried',
  'conversations.send': 'run.started',
  'event_addresses.end_old_secrets': 'event_address.old_secret_ended',
  'events.tell': 'event.told',
  'files.open': 'file.unlocked',
  'files.read_page': 'file.reading_asked',
  'help_doors.close': 'help.refused',
  'help_doors.open': 'help.opened',
  'knowledge_bases.bring_questions': 'base.questions_changed',
  'knowledge_bases.read_again': 'base.search_changed',
  'knowledge_bases.resume_source': 'base.source_resumed',
  'knowledge_bases.save_index': 'connection.secret_stored',
  'knowledge_bases.stop_measuring': 'base.measuring_stopped',
  'knowledge_bases.stop_rebuild': 'base.search_changed',
  'knowledge_bases.take_index_away': 'setting.changed',
  'knowledge_facts.decide_pair': 'base.things_joined',
  'knowledge_facts.save_graph': 'connection.secret_stored',
  'knowledge_facts.settle_differences': 'base.graph_put_back',
  'knowledge_facts.take_graph_away': 'setting.changed',
  'knowledge_groups.set_choosing': 'bases.choosing_changed',
  'knowledge_facts.records': 'base.records_seen',
  'knowledge_facts.records_list': 'base.records_seen',
  'knowledge_records.add': 'base.records_added',
  'knowledge_records.compare': 'base.records_compared_again',
  'knowledge_records.decide': 'base.records_decided',
  'knowledge_records.remove': 'base.records_removed',
  'danger_reports.decide': 'danger.decided',
  'danger_reports.read_package': 'danger.not_read',
  'mail_designs.choose': 'mail_design.chosen',
  'mail_designs.forbid_front': 'mail_front.forbidden',
  'mail_designs.remove': 'mail_design.removed',
  'mail_designs.take': 'mail_design.taken',
  'mcp_servers.save': 'setting.changed',
  'memory.connect_service': 'memory.service_key_stored',
  'memory.delete_found': 'memory.deleted_together',
  'memory.delete_unused': 'memory.deleted_together',
  'memory.give_service_key': 'memory.service_key_stored',
  'memory.give_up_service': 'memory.service_given_up',
  'memory.move': 'memory.brought_over',
  'memory.settle_differences': 'memory.sent_again',
  'my_channel_links.claim': 'channel.linked',
  'my_channel_links.undo': 'channel.unlinked',
  'my_connections.connect': 'connection.account_connected',
  'organization_rules.take': 'organization_rules.taken',
  'other_agents.save': 'connection.secret_stored',
  'outside_rules.forbid_domain': 'outside.domain_forbidden',
  'page_reading.begin_test': 'page_reading.test_begun',
  'page_reading.stop_test': 'page_reading.test_stopped',
  'person_asks.decide': 'request.none',
  'person_requests.decide': 'request.decided',
  'promises.decide': 'promise.none',
  'came_back.decide': 'letter.seen_to',
  'proofs.begin': 'connection.check_started',
  'proofs.stop': 'connection.check_stopped',
  'public_agents.change': 'public_agent.changed',
  'public_agents.close': 'public_agent.closed',
  'public_agents.open': 'public_agent.opened',
  'quality_rounds.stop': 'quality.round_stopped',
  'questions.add_file': 'file.refused',
  'questions.translate': 'text.translated',
  'releases.activate': 'release.activated',
  'rechecks.again': 'recheck.opened_again',
  'rechecks.change': 'recheck.changed',
  'rechecks.decide': 'recheck.decided',
  'rechecks.end': 'recheck.ended',
  'rechecks.take_more': 'recheck.more',
  'runs.ask_lower_class': 'case.class_asked',
  'runs.give_computer_back': 'computer.given_back',
  'runs.give_workbench_back': 'workbench.given_back',
  'runs.let_out': 'action.let_out',
  'runs.program_again': 'code.run_again',
  'runs.raise_class': 'case.class_decided',
  'runs.read_came_again': 'case.looked_at',
  'runs.retry_step': 'step.retried',
  'runs.settle': 'run.settled',
  'runs.stop_tries': 'tries.stopped',
  'runs.stop_worker': 'job.stopped',
  'runs.take_computer': 'computer.taken',
  'runs.take_workbench': 'workbench.taken',
  'runs.tell_plan': 'plan.told',
  'runs.try_now': 'tries.begun',
  'runs.use_computer': 'computer.acted',
  'runs.use_workbench': 'workbench.did',
  'secrets.test': 'secret.new_tested',
  'start_lists.hold': 'start_list.held',
  'starts.sender_cancel': 'start.sender_canceled',
  'starts.sender_goes_on': 'start.sender_goes_on',
  'stops.cases_by_hand': 'stop.cases_by_hand',
  'stops.cases_go': 'stop.cases_go_on',
  'studio.agree_key': 'studio.key_trusted',
  'studio.ask_key': 'studio.key_asked',
  'studio.connect': 'studio.connected',
  'studio.end_key': 'studio.key_ended',
  'studio.install': 'release.installed',
  'studio.leave': 'studio.left',
  'studio.refuse_key': 'studio.key_refused',
  'telemetry.hide_content': 'telemetry.content_off',
  'telemetry.show_content': 'telemetry.content_on',
  'webhook_calls.send_again': 'webhook.sent_again',
}
/** No line of its own, and the row itself says who it was: nobody changes that, or it goes together with what it is about. */
const STANDS_IN_THE_ROW: Record<string, `${string}.${string}`> = {
  'approvals.ask_back': 'decisions.person_id',
  'approvals.hand_over': 'approvals.handed_over_by',
  'case_sets.change': 'case_sets.made_by',
  'case_sets.leave_out': 'case_sets.made_by',
  'case_sets.open': 'case_set_looks.person_id',
  'case_sets.replace': 'case_sets.made_by',
  'case_tests.ask': 'case_tests.asked_by',
  'case_tests.make': 'case_tests.made_by',
  'case_tests.replace': 'case_tests.made_by',
  'case_tests.return': 'case_tests.returned_by',
  'connections.check.answer': 'connection_checks.asked_by',
  'connections.check.clean_up': 'connection_checks.asked_by',
  'connections.tries.answer': 'runs.started_by',
  'files.begin': 'files.given_by',
  'files.drop': 'files.given_by',
  'files.go_on': 'files.given_by',
  'files.link': 'files.given_by',
  'guard.ask': 'guard_calls.by_id',
  'guard.restore': 'guard_calls.by_id',
  'knowledge_bases.measure': 'knowledge_measurements.made_by',
  'knowledge_bases.read_source': 'knowledge_readings.asked_by',
  'knowledge_bases.stop_drafting': 'knowledge_drafting.made_by',
  'knowledge_bases.take_page_again': 'knowledge_readings.asked_by',
  'knowledge_groups.measure': 'knowledge_group_measurements.made_by',
  'proofs.clean_up': 'connection_proofs.asked_by',
  'quality.mark': 'run_marks.person_id',
  'quality.unmark': 'run_marks.person_id',
  'quality_rounds.change': 'quality_rounds.made_by',
  'rechecks.next': 'recheck_runs.held_by',
  'runs.tag': 'run_tags.person_id',
  'sign_in.end': 'sign_ins.person_id',
  'kept_otherwise.end': 'kept_otherwise.over_by',
  'troubles.note': 'troubles.noted_by',
  'unknown_results.note': 'action_attempts.noted_by',
}
/** A person arranges what only they see. */
const THEIR_OWN: Record<string, string[]> = {
  'when they are away: others see it while it holds, and afterwards nobody can count how often somebody was away. What it brought to the stand-in says so (`passed_on`)': ['me.set_absence', 'me.end_absence'],
  'their own conversation': ['conversations.stop', 'conversations.end', 'conversations.rename'],
  'how the lists look to them': ['run_look.choose', 'run_views.add', 'run_views.change', 'run_views.delete', 'my_tours.keep'],
  'what they asked about runs, and the tables that they had made': ['run_questions.forget', 'run_files.delete'],
}
/** Something small on the way to a change that has its line. */
const ON_THE_WAY: Record<string, string[]> = {
  'an upload that is no document yet: the line comes with the document': ['knowledge_bases.begin_file', 'knowledge_bases.go_on_with_file', 'knowledge_bases.drop_file'],
  'the name of a file that could not be read goes from a list': ['knowledge_bases.forget_unreadable'],
  'with which other settings the next measurement compares: nothing answers by them': ['knowledge_bases.compare_settings', 'knowledge_bases.compare_no_more'],
  'the same address asks for the notices again that somebody has set up': ['knowledge_bases.ask_for_notices'],
  'the one reminder that goes out by itself goes out now': ['outside_people.remind'],
  'counts what a rule would have found in the last days, and changes no rule': ['rule_measures.go'],
  'the browser says that a page broke: it stands in the log, and nothing is changed': ['broken_pages.tell'],
}
/** A question, a look or a try: afterwards everything is as it was. What it costs stands in the costs of the area. A page that broke in a browser stands in the log. */
const ONLY_ASKS = new Set([
  'actions.look', 'case_sets.look', 'changes.check_seal', 'channels.test', 'checks.compare', 'checks.test', 'connections.check.account',
  'connections.questions.draft', 'connections.questions.look', 'connections.test', 'connections.try', 'event_addresses.look', 'kept.look',
  'knowledge_bases.list_indexes', 'knowledge_bases.search', 'knowledge_bases.test_index', 'knowledge_facts.ask', 'knowledge_facts.look_at_graph',
  'knowledge_facts.test_graph', 'knowledge_groups.search', 'mcp_servers.for_package', 'mcp_servers.look', 'mcp_servers.look_again', 'memory.look',
  'memory.service_talks', 'memory.service_tools', 'memory.try', 'memory.try_service', 'models.look_again', 'models.look_at_maker', 'models.run_tests',
  'models.test', 'models.test_search', 'models.try_model', 'other_agents.for_package', 'other_agents.look', 'other_agents.look_again',
  'outside_places.try', 'page_reading.try', 'pages.find', 'quality_rounds.look', 'ready_tool.agent', 'ready_tool.workflow', 'rechecks.look', 'schedules.look',
  'start_lists.check', 'start_lists.read',
])

const REASONS = [...[LINE_WHEN_THERE_IS_SOMETHING, STANDS_IN_THE_ROW].flatMap((list) => Object.keys(list)), ...[THEIR_OWN, ON_THE_WAY].flatMap((list) => Object.values(list).flat()), ...ONLY_ASKS]
/** By people alone: programs, agents and workers have the record of their run, and a stranger has their invitation or talk. */
const CHANGES = ROUTES.filter(({ id, method }) => method !== 'GET' && !['worker', 'memory', 'outside_agent', 'anyone'].includes(String(ROUTE_FIXTURES[id]!.who)))

let t: TestInstallation
let program: Program
beforeAll(async () => {
  t = await createInstallation((text) => withPeopleInMemory(withFeatures(...PARTS_IN_FILE)(text)).replace(/^( {2}finance:\n)/m, '$1    connectionHosts: [127.0.0.1]\n') + 'proxies: 1\n', undefined, { off: 'as-written' })
  program = await t.start({ connectionsIn: 'database', channels: madeUpChannels() })
  await workerConnection(program, 'finance')
})
afterAll(() => t?.drop())

/** Lines with this person in them, of an area or of a run. */
const linesOf = async (person: string): Promise<string[]> =>
  [...(await t.owner`select type from area_events where actor_id = ${person} or details::text like ${`%${person}%`} union all select type from run_events where to_jsonb(run_events)::text like ${`%${person}%`}`)].map(({ type }) => type as string)

describe('every changing route', () => {
  const PIECES = 6
  const called = CHANGES.filter(({ id }) => !REASONS.includes(id))
  for (let piece = 0; piece < PIECES; piece++)
    test(`leaves a line in the record with the person, part ${piece + 1} of ${PIECES}`, async () => {
      const without: string[] = []
      for (const { id, method } of called.slice(Math.floor((called.length * piece) / PIECES), Math.floor((called.length * (piece + 1)) / PIECES))) {
        const who = await addPerson(program, 'all', { finance: [...ROLES], sales: [...ROLES] })
        const { path, body, headers } = await ROUTE_FIXTURES[id]!.request(program, ROLES, who)
        // what the request itself needs can have a line of the same person already
        const before = (await linesOf(who.id)).length
        const { status } = await call(program, who, method, path, body, headers)
        let lines: string[] = []
        for (const until = Date.now() + 10_000; lines.length <= before && Date.now() < until; await Bun.sleep(50)) lines = await linesOf(who.id)
        if (status >= 400 || lines.length <= before) without.push(`${id} answered ${status}, and left no line`)
      }
      expect(without).toEqual([])
    })

  test('without a line has its reason here once, and is a route', () => {
    expect(REASONS.filter((id, at) => REASONS.indexOf(id) !== at)).toEqual([])
    const ids = new Set(CHANGES.map(({ id }) => id))
    expect(REASONS.filter((id) => !ids.has(id))).toEqual([])
  })

  test('whose line comes when there is something to change: the program writes such a line', () => {
    const root = join(import.meta.dir, '../../../..')
    const sources = ['packages/agent-runtime/src', 'apps/agent-runtime/src'].flatMap((folder) =>
      (readdirSync(join(root, folder), { recursive: true }) as string[]).filter((path) => path.endsWith('.ts') && !path.includes('__tests__')).map((path) => readFileSync(join(root, folder, path), 'utf8')))
    // `studio.${row.kind}`: the last word stands alone there
    const isWritten = (type: string) => sources.some((text) => text.includes(`'${type}'`) || (text.includes(`\`${type.split('.')[0]}.\${`) && text.includes(`'${type.split('.')[1]}'`)))
    expect([...new Set(Object.values(LINE_WHEN_THERE_IS_SOMETHING))].filter((type) => !isWritten(type))).toEqual([])
  })

  test('that stands in its row alone: the row has the person', async () => {
    const columns = new Set((await t.owner`select table_name || '.' || column_name as name from information_schema.columns where table_schema = 'public'`).map(({ name }: { name: string }) => name))
    expect([...new Set(Object.values(STANDS_IN_THE_ROW))].filter((name) => !columns.has(name))).toEqual([])
  })
})
