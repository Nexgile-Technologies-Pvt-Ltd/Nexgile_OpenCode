/**
 * SPC-16 step 7: the sentences of the recent activity. An entry holds ids only (SPC-01), so people and specs are named
 * from what the page loaded; who is not in the organisation any more is "a former member", an account that is gone "Someone",
 * an unknown spec "a spec"; agents, automations and GitHub are
 * named as such; a verb this page does not know is a plain "made a change".
 */
import { describe, expect, test } from 'bun:test'
import type { SpecActivityEntry } from '@nexgile/platform-client'
import { activityRows, activityWords, placesTogether, type ActivityLookup } from '../components/ActivityList'
import { en } from './fixtures'

const ALICE = '00000000-0000-4000-8000-0000000000e1'
const BOB = '00000000-0000-4000-8000-0000000000e2'
const SPEC = '00000000-0000-4000-8000-0000000000e3'
const lookup: ActivityLookup = {
  person: id => ({ [ALICE]: 'Alice', [BOB]: 'Bob' } as Record<string, string>)[id] ?? null,
  spec: id => (id === SPEC ? 'Dark mode toggle' : null),
}

function entry(overrides: Partial<SpecActivityEntry>): SpecActivityEntry {
  return { id: '1', verb: 'specs.project.created', objectType: 'spec_project', objectId: 'p', source: 'person', sourceRef: null, chainDepth: 0, actorUserId: ALICE, data: {}, at: '2026-12-01T10:00:00.000Z', ...overrides }
}

const say = (e: SpecActivityEntry) => {
  const words = activityWords(e, lookup, (key, values) => en(key, values))
  return en(words.key, words.values)
}

describe('activityWords', () => {
  test('comments, work items, test cases and the exchange with a repository say what happened, with the key and never the title', () => {
    const words = (verb: string, data: Record<string, unknown> = {}, over: Partial<SpecActivityEntry> = {}) => say(entry({ verb: `specs.${verb}`, objectType: 'other', data, ...over }))
    expect(words('comment.thread_created', { mentions: 1 })).toBe('Alice commented on a document')
    expect(words('work_item.created', { item: 'CIV-1' })).toBe('Alice added the work item CIV-1')
    expect(words('work_item.updated', { item: 'CIV-1', fields: ['status'] }, { source: 'agent' })).toBe("Alice's agent changed the work item CIV-1")
    expect(words('test_bug.created', { bug: 'BUG-3' })).toBe('Alice reported the bug BUG-3')
    expect(words('test_execution.recorded', { case: 'TC-7' })).toBe('Alice recorded the result of the test case TC-7')
    expect(words('repo.exported', { files: 4 })).toBe('Alice exported documents to a repository')
    expect(words('repo.imported', { files: 7 })).toBe('Alice imported documents from a repository')
    expect(words('phase.created', { phaseId: 'p' })).toBe('Alice added a phase to the plan')
    expect(words('rule_change.created', { spec_id: SPEC })).toBe('Alice noted that Dark mode toggle changes a rule')
    // a key that is no key is not shown, and a rule linked to a test case needs none
    expect(words('work_item.created', { item: '<b>' })).toBe('Alice made a change')
    expect(words('test_case.rule_linked')).toBe('Alice linked a test case to a rule')
  })

  test('BIG-2: a page that arrived with the text of the agent says who took it over; one that a person made says so as before', () => {
    const made = (verb: string, data: Record<string, unknown>, over: Partial<SpecActivityEntry> = {}) => say(entry({ verb, objectType: 'spec_document', data, ...over }))
    expect(made('specs.project_document.created', { kind: 'feature', by_agent: true })).toBe('Alice took over a feature that the agent wrote')
    expect(made('specs.design_document.created', { by_agent: true })).toBe('Alice took over a design document that the agent wrote')
    expect(made('specs.spec.created', { by_agent: true }, { objectType: 'spec', objectId: SPEC })).toBe('Alice took over Dark mode toggle, which the agent wrote')
    expect(made('specs.project_document.created', { kind: 'feature' })).toBe('Alice added a feature')
    expect(made('specs.design_document.created', { by_agent: 'x' })).toBe('Alice added a design document')
    expect(made('specs.spec.created', {}, { objectType: 'spec', objectId: SPEC })).toBe('Alice created Dark mode toggle')
  })

  test('WLK-1: a run over the whole product says what happened, and what the agent reads for it is one line of the agent, not of an automation', () => {
    const run = (change: string, over: Partial<SpecActivityEntry> = {}) => entry({ verb: 'specs.recovery_run.changed', objectType: 'recovery_run', data: { change }, ...over })
    const service = { source: 'system', actorUserId: null } as const
    expect(['created', 'tree_question_answered', 'tree_approved', 'stopped', 'budget'].map((change) => say(run(change)))).toEqual([
      "Alice started an agent's run over the whole product",
      'Alice changed the tree of the whole product',
      'Alice approved the tree of the whole product',
      "Alice stopped the agent's run over the whole product",
      "Alice changed the agent's run over the whole product",
    ])
    expect(['planned', 'paused', 'continued', 'done', 'plan_failed'].map((change) => say(run(change, service)))).toEqual([
      'What the agent wants to write for the whole product is ready to look at',
      "The agent's run over the whole product paused",
      "The agent's run over the whole product goes on",
      "The agent's run over the whole product is finished",
      'The agent could not find out what to write for the whole product',
    ])
    expect(say(run('tree_changed', { source: 'agent' }))).toBe("Alice's agent changed the tree of the whole product")
    const job = (verb: string, kind: string, source: SpecActivityEntry['source'] = 'automation') => entry({ verb: `specs.agent_job.${verb}`, objectType: 'agent_job', source, data: { kind } })
    const rows = activityRows([job('finished', 'read_product'), job('requested', 'read_product'), job('finished', 'product_tree'), job('requested', 'product_tree'), job('requested', 'draft')], lookup, (key, values) => en(key, values))
    expect(rows.map((r) => [en(r.words.key, r.words.values), r.count])).toEqual([['The agent read what you have, for the whole product', 4], ['An automation gave the agent something to write', 1]])
    expect(say(job('requested', 'change_feature_tree', 'person'))).toBe('Alice changed the tree of the whole product')
  })

  test('PAS-2: the work that is already done: who corrected it, made work items of it or took them back, and how many', () => {
    const did = (data: Record<string, unknown>) => say(entry({ verb: 'specs.past_work.changed', objectType: 'past_work', data }))
    expect(did({ change: 'corrected' })).toBe('Alice corrected the work that is already done')
    expect(did({ change: 'taken_over', items: 1_140, phases: 7 })).toBe('Alice made work items of the work that is already done: 1,140')
    expect(did({ change: 'taken_back', items: 96, phases: 7 })).toBe('Alice took back work items of the work that is already done: 96')
    expect(did({ change: 'started' })).toBe('Alice worked on reading the work that is already done from the history of the code')
    expect(did({ change: 'toString' })).toBe(did({ change: 'started' }))
  })

  test('SOU-5: the reasons of the requirements: who had them compared, and of how many somebody said something', () => {
    const did = (data: Record<string, unknown>) => say(entry({ verb: 'specs.rule_reasons.changed', objectType: 'rule_reasons', data }))
    expect(did({ change: 'started' })).toBe('Alice started to compare tickets and change requests with the requirements')
    expect(did({ change: 'kept', rules: 1_200 })).toBe('Alice kept the reasons of requirements: 1,200')
    expect(did({ change: 'refused', rules: 2 })).toBe('Alice said that tickets or change requests do not fit requirements: 2')
    expect(did({ change: 'taken_back', rules: 1 })).toBe('Alice took back what was said about the reasons of requirements: 1')
    expect(did({ change: 'done', rules: 161 })).toBe('Tickets and change requests are compared with the requirements')
    expect(did({ change: 'paused', reason: 'budget' })).toBe('Alice worked on comparing tickets and change requests with the requirements')
    expect(did({ change: 'toString' })).toBe(did({ change: 'paused' }))
  })

  test('a suggestion names the spec of its document; entries that follow each other and say the same are one row with their number', () => {
    const accepted = (id: string, over: Partial<SpecActivityEntry> = {}) => entry({ id, verb: 'specs.suggestion.accepted', objectType: 'spec_suggestion', objectId: id, ...over })
    expect(say(accepted('1', { specId: SPEC }))).toBe('Alice accepted a suggested change in Dark mode toggle')
    expect(say(accepted('1', { specId: SPEC, verb: 'specs.suggestion.created' }))).toBe('Alice suggested a change to Dark mode toggle')
    expect(say(accepted('1', { specId: '00000000-0000-4000-8000-0000000000e7' }))).toBe('Alice accepted a suggested change in a spec')
    expect(say(accepted('1'))).toBe('Alice accepted a suggested change')
    const rows = activityRows([accepted('9', { specId: SPEC }), accepted('8', { specId: SPEC }), accepted('7', { specId: SPEC }), accepted('6', { specId: SPEC, actorUserId: BOB }), accepted('5', { specId: SPEC }), accepted('4')], lookup, (key, values) => en(key, values))
    expect(rows.map(row => [row.entry.id, en(row.words.key, row.words.values), row.count])).toEqual([
      ['9', 'Alice accepted a suggested change in Dark mode toggle', 3],
      ['6', 'Bob accepted a suggested change in Dark mode toggle', 1],
      ['5', 'Alice accepted a suggested change in Dark mode toggle', 1],
      ['4', 'Alice accepted a suggested change', 1],
    ])
  })

  test('QAL-1: what an agent does in turn is a line for each kind, with its number; somebody else, or a later hour, begins new lines', () => {
    const minutes = (n: number) => new Date(Date.parse('2026-12-01T10:00:00.000Z') + n * 60_000).toISOString()
    const suggested = (id: string, at: number, over: Partial<SpecActivityEntry> = {}) => entry({ id, verb: 'specs.suggestion.created', objectType: 'suggestion', specId: SPEC, source: 'agent', at: minutes(at), ...over })
    const accepted = (id: string, at: number, over: Partial<SpecActivityEntry> = {}) => suggested(id, at, { verb: 'specs.suggestion.accepted', ...over })
    const rowsOf = (entries: SpecActivityEntry[]) => activityRows(entries, lookup, (key, values) => en(key, values)).map((row) => [row.entry.id, row.count])
    expect(rowsOf([suggested('8', 3), accepted('7', 3), suggested('6', 2), accepted('5', 2), suggested('4', 1), accepted('3', 1)])).toEqual([['8', 3], ['7', 3]])
    // each is soon after the one before, however long the work takes
    expect(rowsOf([suggested('8', 24), accepted('7', 16), suggested('6', 15), accepted('5', 8), suggested('4', 7)])).toEqual([['8', 3], ['7', 2]])
    // what somebody else did stands between them, and so does the person's own work between an agent's
    expect(rowsOf([suggested('8', 3), accepted('7', 3, { actorUserId: BOB }), suggested('6', 2)])).toEqual([['8', 1], ['7', 1], ['6', 1]])
    expect(rowsOf([suggested('8', 3), accepted('7', 3, { source: 'person' }), suggested('6', 2)])).toEqual([['8', 1], ['7', 1], ['6', 1]])
    // ten minutes later it is another piece of work; without anything between them it is still one line
    expect(rowsOf([suggested('8', 30), accepted('7', 29), suggested('6', 18)])).toEqual([['8', 1], ['7', 1], ['6', 1]])
    expect(rowsOf([suggested('8', 90), suggested('6', 1)])).toEqual([['8', 2]])
  })

  test('a long name is cut, and the whole one can be asked for: it is the tip of the sentence', () => {
    const long = 'Refunds for customers who send a parcel back from abroad and wait for their money since the end of the holidays'
    const names: ActivityLookup = { ...lookup, spec: () => long, person: () => `${long} (Alice)` }
    const words = (cut?: (name: string) => string) => activityWords(entry({ verb: 'specs.suggestion.created', objectType: 'spec_suggestion', specId: SPEC }), names, (key, values) => en(key, values), cut)
    expect(en(words().key, words().values)).toBe(`${long.slice(0, 79)}… suggested a change to ${long.slice(0, 79)}…`)
    const whole = words((name) => name)
    expect(en(whole.key, whole.values)).toBe(`${long} (Alice) suggested a change to ${long}`)
  })

  test('DPH-3: the list of cases and how requirements stand with it, without the words of either', () => {
    const words = (verb: string, over: Partial<SpecActivityEntry> = {}) => say(entry({ verb: `specs.${verb}`, objectType: 'spec_project', ...over }))
    expect(words('requirement_cases.updated')).toBe('Alice changed the list of cases')
    expect(words('requirement_cases.reset')).toBe("Alice gave up the project's own list of cases")
    expect(words('requirement_case.said', { data: { case: 'no_right', state: 'not_needed' } })).toBe('Alice said how a requirement stands with a case')
    expect(words('requirement_case.checked', { source: 'agent' })).toBe("Alice's agent checked which cases the requirements answer")
  })

  test('SGN-2: somebody in no list of the project (a guest, a person who left) reads by the name in the entry; a guest as one', () => {
    const approved = { verb: 'specs.phase.approval_added', objectType: 'spec', objectId: SPEC, data: { phase: 'requirements' }, actorUserId: '00000000-0000-4000-8000-0000000000e9' }
    expect(say(entry({ ...approved, actorName: 'Cora Customer', guest: { domain: 'client.test' } }))).toBe('Cora Customer (guest, client.test) approved requirements.md of Dark mode toggle')
    // the list of the project's people knows a guest with the domain, or by it alone: it is said once
    const people = (name: string) => ({ ...lookup, person: () => name })
    const guest = (name: string, over: Partial<SpecActivityEntry>) => activityWords(entry({ ...approved, guest: { domain: 'client.test' }, ...over }), people(name), (key, values) => en(key, values)).values.actor
    expect(guest('Cora Customer (client.test)', { actorName: 'Cora Customer' })).toBe('Cora Customer (guest, client.test)')
    expect(guest('client.test', {})).toBe('Guest from client.test')
    expect(say(entry({ ...approved, actorName: 'Lena Left' }))).toBe('Lena Left approved requirements.md of Dark mode toggle')
    expect(say(entry(approved))).toBe('A former member approved requirements.md of Dark mode toggle')
  })

  test('SGN-8: what a deputy did reads with both names', () => {
    const approved = { verb: 'specs.phase.approval_added', objectType: 'spec', objectId: SPEC }
    expect(say(entry({ ...approved, data: { phase: 'requirements', forUserId: BOB } }))).toBe('Alice for Bob approved requirements.md of Dark mode toggle')
    expect(say(entry({ ...approved, data: { phase: 'requirements', forUserId: '00000000-0000-4000-8000-0000000000e8' } }))).toBe('Alice for a former member approved requirements.md of Dark mode toggle')
  })

  test("RPL-4: an area's next step dismissed and brought back (no name in the entry)", () => {
    expect(say(entry({ verb: 'specs.area_step.dismissed', data: { answer: 'replaced' } }))).toBe('Alice dismissed the next step of an area')
    expect(say(entry({ verb: 'specs.area_step.restored', actorUserId: null, data: { answer: 'replaced' } }))).toBe('Someone brought back the next step of an area')
  })

  test('REG-1: what happened to an open point, by its key and nothing of its words', () => {
    const point = { point: 'OP-12' }
    const words = (verb: string, data: Record<string, unknown> = point) => say(entry({ verb, objectType: 'open_point', data }))
    expect(words('specs.open_point.created')).toBe('Alice added the open point OP-12')
    expect(words('specs.open_point.updated')).toBe('Alice changed the open point OP-12')
    expect(words('specs.open_point.decided')).toBe('Alice settled or reopened the open point OP-12')
    expect(words('specs.open_point.commented')).toBe('Alice commented on the open point OP-12')
    expect(words('specs.open_point.linked')).toBe('Alice linked the open point OP-12 to what it concerns')
    expect(words('specs.open_point.unlinked')).toBe('Alice removed a link of the open point OP-12')
    expect(words('specs.open_point.created', { point: '<b>' })).not.toContain('<b>')
  })

  test('SCP-12: what happened to the topics of a project, without the topic', () => {
    const words = (verb: string, over: Partial<SpecActivityEntry> = {}) => say(entry({ verb, data: { project_id: 'p', topic: 'undo' }, ...over }))
    expect(['specs.topics.systems_set', 'specs.topic.excluded', 'specs.topic.included', 'specs.topic.point_set'].map((verb) => words(verb))).toEqual([
      'Alice chose the kinds of system the project is',
      'Alice said that a topic does not matter in this project',
      'Alice said that a topic matters after all',
      'Alice changed which open point belongs to a topic',
    ])
    expect(words('specs.topics.checked', { source: 'agent' })).toBe("Alice's agent checked the documents for missing topics")
  })

  test('SCP-14: the goals of a project, without a goal, a reason or a requirement', () => {
    const words = (verb: string, over: Partial<SpecActivityEntry> = {}) => say(entry({ verb: `specs.goals.${verb}`, objectType: 'spec_project', data: { project_id: 'p' }, ...over }))
    expect(['changed', 'explained', 'decided', 'work_decided'].map((verb) => words(verb))).toEqual([
      'Alice changed the goals of the project',
      'Alice wrote why a goal changed, or took the reason away',
      'Alice decided which goals requirements serve',
      'Alice decided about the work of dropped requirements',
    ])
    expect(words('proposed', { source: 'agent' })).toBe("Alice's agent proposed which goals requirements serve")
  })

  test('SCP-11: the Scope board, without the requirement', () => {
    const words = (verb: string) => say(entry({ verb: `specs.scope.${verb}`, objectType: 'spec_project', data: { project_id: 'p' } }))
    expect(['changed', 'plan_set', 'cut_taken', 'cut_undone', 'settings_changed'].map(words)).toEqual([
      'Alice changed what a requirement is worth or takes',
      'Alice changed the days or the date on the Scope board',
      'Alice took the cut that the Scope board proposed',
      'Alice took a cut of the Scope board back',
      'Alice changed the settings of the Scope board',
    ])
  })

  test('RUL-5: questions to people who know the work, without a question, an answer or a name', () => {
    const words = (verb: string, by: object = {}) => say(entry({ verb: `specs.expert_interview.${verb}`, objectType: 'expert_interview', data: { project_id: 'p', questions: 3 }, ...by }))
    expect(['started', 'sent', 'stopped', 'answered', 'passed_on', 'decided'].map((v) => words(v))).toEqual([
      'Alice had the agent write questions to an expert',
      'Alice sent questions to an expert',
      'Alice stopped the questions to an expert',
      'Alice answered a question',
      'Alice passed a question on to someone else',
      'Alice read a sentence made from an answer',
    ])
    expect(words('done', { actorUserId: null, source: 'system' as const })).toBe('All questions to an expert are answered')
  })

  test('RUL-3: rules sent to people who know them, without a rule, a number or a name', () => {
    const words = (verb: string) => say(entry({ verb: `specs.rule_check.${verb}`, objectType: 'spec_project', data: { project_id: 'p', rules: 3 } }))
    expect(['sent', 'answered', 'passed_on', 'taken_back'].map(words)).toEqual([
      'Alice sent rules to people to check',
      'Alice checked a rule',
      'Alice passed rules to check on to someone else',
      'Alice took back rules that waited to be checked',
    ])
  })

  test('each verb SPC-01 records', () => {
    expect(say(entry({}))).toBe('Alice created the project')
    expect(say(entry({ verb: 'specs.project.updated' }))).toBe("Alice changed the project's settings")
    expect(say(entry({ verb: 'specs.member.added', objectType: 'user', objectId: BOB, data: { role: 'editor' } }))).toBe('Alice added Bob as Editor')
    // Bob accepted an invitation: he did not add himself (QAL-1)
    const joined = { verb: 'specs.member.added', objectType: 'user', objectId: BOB, actorUserId: BOB, data: { role: 'editor' } }
    expect(say(entry(joined))).toBe('Bob joined as Editor')
    expect(say(entry({ ...joined, source: 'agent' }))).not.toContain('joined')
    expect(say(entry({ ...joined, data: { role: 'superuser' } }))).toBe('Bob made a change')
    expect(say(entry({ verb: 'specs.member.role_changed', objectType: 'user', objectId: BOB, data: { from: 'editor', to: 'commenter' } }))).toBe('Alice made Bob Commenter')
    expect(say(entry({ verb: 'specs.member.removed', objectType: 'user', objectId: BOB }))).toBe('Alice removed Bob')
    expect(say(entry({ verb: 'specs.repository.connected', objectType: 'spec_project_repository' }))).toBe('Alice connected a repository')
    expect(say(entry({ verb: 'specs.parity.decided', objectType: 'parity_plan' }))).toBe('Alice decided what the new system keeps from the old one')
    expect(say(entry({ verb: 'specs.repository.creation_started', objectType: 'repository_creation' }))).toBe('Alice started a new repository from a template')
    expect(say(entry({ verb: 'specs.repository.created_from_template', objectType: 'spec_project_repository' }))).toBe('Alice connected a new repository started from a template')
    expect(say(entry({ verb: 'specs.repository.disconnected', objectType: 'spec_project_repository' }))).toBe('Alice disconnected a repository')
    expect(say(entry({ verb: 'specs.repository.code_areas_changed', objectType: 'spec_project_repository', data: { folders: 3 } }))).toBe("Alice changed which of a repository's folders are indexed first")
    expect(say(entry({ verb: 'specs.repository.code_rules_changed', objectType: 'spec_project_repository', data: { choice: 'count' } }))).toBe("Alice changed which of a repository's folders count")
    expect(say(entry({ verb: 'specs.repository.code_page_changed', objectType: 'spec_project_repository', data: { codePage: 'ibm1141' } }))).toBe("Alice changed the code page of a repository's mainframe files")
    expect(say(entry({ verb: 'specs.code_owner.people_changed', data: { people: 2 } }))).toBe('Alice changed who a code owner is in this project')
    expect(say(entry({ verb: 'specs.pr_sync.settings_changed' }))).toBe('Alice changed the pull request settings')
    expect(say(entry({ verb: 'specs.run_videos.settings_changed' }))).toBe('Alice changed the settings of the videos of runs')
    expect(say(entry({ verb: 'specs.pr_sync.rescanned', objectType: 'spec_project_repository' }))).toBe("Alice re-scanned a repository's pull requests")
    expect(say(entry({ verb: 'specs.spec.created', objectType: 'spec', objectId: SPEC }))).toBe('Alice created Dark mode toggle')
    expect(say(entry({ verb: 'specs.spec.updated', objectType: 'spec', objectId: SPEC }))).toBe('Alice renamed Dark mode toggle')
    expect(say(entry({ verb: 'specs.spec.deleted', objectType: 'spec', objectId: SPEC }))).toBe('Alice deleted Dark mode toggle')
    expect(say(entry({ verb: 'specs.spec.restored', objectType: 'spec', objectId: SPEC }))).toBe('Alice restored Dark mode toggle')
    expect(say(entry({ verb: 'specs.document.changed', objectType: 'spec_document', specId: SPEC }))).toBe('Alice changed a document of Dark mode toggle')
  })

  test('imported databases (DBR-1.2): neither the database nor a file is named', () => {
    expect(say(entry({ verb: 'specs.code_import.version_added', objectType: 'code_import', data: { version: 2 } }))).toBe('Alice imported the definitions of a database')
    expect(say(entry({ verb: 'specs.code_import.deleted', objectType: 'code_import' }))).toBe('Alice deleted the imported definitions of a database')
    expect(say(entry({ verb: 'specs.code_upload.version_added', objectType: 'code_import', data: { version: 2 } }))).toBe('Alice uploaded a version of code')
    expect(say(entry({ verb: 'specs.code_upload.deleted', objectType: 'code_import' }))).toBe('Alice deleted uploaded code')
  })

  test('configuration tables (DBR-2): the table is not named', () => {
    expect(say(entry({ verb: 'specs.config_table.imported', objectType: 'config_table', data: { version: 2, rows: 3 } }))).toBe('Alice imported a configuration table')
    expect(say(entry({ verb: 'specs.config_table.removed', objectType: 'config_table' }))).toBe('Alice removed a configuration table')
    expect(say(entry({ verb: 'specs.config_table.map_written', objectType: 'config_table', data: { created: true, suggestions: 0 } }))).toBe('Alice wrote the map of a plan of batch jobs')
  })

  test('unused code (DBR-8): neither a list nor the code is named', () => {
    expect(say(entry({ verb: 'specs.usage_list.imported', objectType: 'usage_list', data: { kind: 'programs', names: 12, called: 9 } }))).toBe('Alice imported a list of what production called')
    expect(say(entry({ verb: 'specs.usage_list.removed', objectType: 'usage_list' }))).toBe('Alice removed a list of what production called')
    expect(say(entry({ verb: 'specs.unused_code.marked', objectType: 'spec_project', data: { kept: true } }))).toBe('Alice changed which unused code a run leaves out')
  })

  test('test cases of another tool (DBR-7): neither a case nor the tool is named', () => {
    expect(say(entry({ verb: 'specs.test_cases.imported', objectType: 'spec_project', data: { tool: 'other', created: 12, updated: 3, leftOut: 1 } }))).toBe('Alice imported test cases from another tool')
  })

  test('who calls an API (IMP-4), without a caller, a route or a file', () => {
    const about = (verb: string, over: Partial<SpecActivityEntry> = {}) => say(entry({ verb: `specs.api_callers.${verb}`, objectType: 'spec_document', data: { project_id: 'p' }, ...over }))
    const spec = /of an API of .+$/
    const said = ['asked', 'log_imported', 'log_removed', 'caller_added', 'caller_changed', 'caller_removed', 'plan_set', 'plan_removed'].map((verb) => about(verb))
    expect(said.map((words) => words.replace(spec, 'of an API'))).toEqual([
      'Alice had the code searched for callers of an API',
      'Alice imported a log with callers of an API',
      'Alice removed a log with callers of an API',
      'Alice added a caller of an API',
      'Alice changed a caller of an API',
      'Alice removed a caller of an API',
      'Alice wrote the plan for the breaking changes of an API',
      'Alice removed the plan for the breaking changes of an API',
    ])
    expect(about('found', { actorUserId: null })).toStartWith('The code was searched for callers of an API')
  })

  test('urgent fixes (IMP-5), by a person and by the label of a pull request', () => {
    const fix = (verb: string, over: Partial<SpecActivityEntry> = {}) => say(entry({ verb: `specs.urgent_fix.${verb}`, objectType: 'urgent_fix', objectId: 'f', data: { project_id: 'p' }, ...over }))
    expect(['recorded', 'updated', 'draft_started', 'closed', 'reopened', 'settings_changed', 'exported'].map(v => fix(v))).toEqual([
      'Alice recorded an urgent fix',
      'Alice changed an urgent fix',
      'Alice started to write the spec of an urgent fix',
      'Alice closed an urgent fix',
      'Alice opened an urgent fix again',
      'Alice changed the settings of urgent fixes',
      'Alice exported the urgent fixes of a quarter',
    ])
    expect(fix('recorded', { actorUserId: null, source: 'github' })).not.toContain('Alice')
  })

  test('SCP-2: who can open a list, and marks of what stands outside the contract; no name and no title', () => {
    expect(say(entry({ verb: 'specs.demand_list.people_changed', objectType: 'demand_list', data: { is_limited: true, people: 2, added: 2, removed: 0 } }))).toBe('Alice changed who can open a list of demands')
    expect(say(entry({ verb: 'specs.contract_scope.marked', data: { mark: 'goodwill', features: 0, specs: 2, work_items: 1 } }))).toBe('Alice marked what stands outside the contract')
  })

  test('change requests (SCP-3), by their key and never by a title', () => {
    const about = (verb: string, over: Partial<SpecActivityEntry> = {}) => say(entry({ verb: `specs.change_request.${verb}`, objectType: 'change_request', objectId: 'r', data: { project_id: 'p', request: 'CR-4' }, ...over }))
    expect(['created', 'updated', 'deleted', 'sent', 'taken_back', 'approval_given', 'decided', 'done'].map(v => about(v))).toEqual([
      'Alice wrote the change request CR-4',
      'Alice changed the change request CR-4',
      'Alice deleted the draft of the change request CR-4',
      'Alice sent the change request CR-4 for decision',
      'Alice took back the change request CR-4',
      'Alice accepted the change request CR-4, which waits for others',
      'Alice decided the change request CR-4',
      'Alice finished the change request CR-4',
    ])
    const ofProject = { objectType: 'spec_project', objectId: 'p', data: { project_id: 'p' } } as const
    expect([about('exported', ofProject), about('settings_changed', ofProject)]).toEqual(['Alice exported the change requests', 'Alice changed the settings of change requests'])
    // an entry without a usable key names nothing
    expect(about('sent', { data: { project_id: 'p', request: 'Pay later' } })).not.toContain('Pay later')
  })

  test('new code without a document (RPO-8), without the folder', () => {
    const about = (verb: string) => say(entry({ verb: `specs.new_code.${verb}`, objectType: 'project', objectId: 'p', data: { project_id: 'p' } }))
    expect(['left_out', 'put_back', 'settings_changed'].map(about)).toEqual([
      'Alice left a folder of new code out of the list',
      'Alice put a folder of new code back on the list',
      'Alice changed the notices about new code',
    ])
  })

  test('differences between code and documents (DFT-1), without what the sides say', () => {
    const data = { project_id: 'p', difference_id: 'd', number: 214 }
    const about = (verb: string) => say(entry({ verb: `specs.difference.${verb}`, objectType: 'drift_difference', objectId: 'd', data }))
    expect(['decided', 'asked', 'handed_over', 'reopened'].map(about)).toEqual([
      'Alice decided a difference between code and documents',
      'Alice asked somebody which side of a difference is right',
      'Alice changed who looks after a difference between code and documents',
      'Alice opened a difference between code and documents again',
    ])
    const byItself = (verb: string) => say(entry({ verb: `specs.difference.${verb}`, source: 'system', actorUserId: null, objectType: 'drift_difference', objectId: 'd', data }))
    expect(['found', 'merged', 'asked_too', 'gone', 'reopened'].map(byItself)).toEqual([
      'Nexgile found a difference between code and documents',
      'Nexgile found that a pull request with a difference between code and documents was merged',
      'Nexgile asked others about a difference between code and documents too, because nobody answered',
      'Nexgile ended a difference between code and documents',
      'Nexgile opened a difference between code and documents again',
    ])
    // DFT-5: of a page, whose name is another entry's
    expect(say(entry({ verb: 'specs.looked_after.changed', objectType: 'spec_document', objectId: 'x', data: { project_id: 'p', document_id: 'x', of: 'spec', from: null, to: 'u' } }))).toBe('Alice changed who looks after a page')
  })

  test('fixes on release branches (RPO-14), without the commit or the reason', () => {
    const about = (verb: string) => say(entry({ verb: `specs.release_fixes.${verb}`, objectType: 'project', objectId: 'p', data: { project_id: 'p' } }))
    expect(['item_made', 'not_needed', 'opened'].map(about)).toEqual([
      'Alice made a work item of a fix on a release branch',
      'Alice said that the default branch does not need a fix',
      'Alice opened a fix on a release branch again',
    ])
    // what a push did to the list
    const pushed = (verb: string) => say(entry({ verb: `specs.release_fixes.${verb}`, source: 'system', actorUserId: null, objectType: 'spec_project_repository', objectId: 'r', data: { project_id: 'p' } }))
    expect(['found', 'on_main', 'taken_back'].map(pushed)).toEqual([
      'Nexgile found a fix on a release branch that the default branch does not have',
      'Nexgile found that the default branch has a fix of a release branch now',
      'Nexgile found that a fix was taken back on its release branch',
    ])
  })

  test('requests between projects (SGN-5), without a name of the other side', () => {
    const about = (verb: string, over: Partial<SpecActivityEntry> = {}) => say(entry({ verb: `specs.project_request.${verb}`, objectType: 'project_request', objectId: 'r', data: { project_id: 'p' }, ...over }))
    expect(['sent', 'edited', 'withdrawn', 'accepted', 'refused', 'moved', 'done', 'reopened', 'settings_changed'].map(v => about(v))).toEqual([
      'Alice asked another project for something',
      'Alice changed a request to another project',
      'Alice withdrew a request to another project',
      'Alice accepted a request of another project',
      'Alice refused a request of another project',
      'Alice changed the date promised to another project',
      'Alice finished a request of another project',
      'Alice opened a finished request of another project again',
      'Alice changed the settings for requests from other projects',
    ])
  })

  test('programmes (SGN-4): each side reads its own sentence, and never the other\'s name', () => {
    const about = (verb: string, side: 'programme' | 'project', data = {}, over: Partial<SpecActivityEntry> = {}) => say(entry({ verb: `specs.programme.${verb}`, objectType: 'project', objectId: 'g', data: { project_id: 'p', other_project_id: 'q', side, ...data }, ...over }))
    const other = { actorUserId: null, source: 'system' as const }
    expect([about('project_added', 'programme'), about('project_added', 'project', {}, other)]).toEqual(['Alice added a project to this programme', 'This project was added to a programme'])
    expect([about('project_removed', 'programme'), about('project_removed', 'project', {}, other)]).toEqual(['Alice took a project out of this programme', 'This project was taken out of a programme'])
    expect([about('project_removed', 'project'), about('project_removed', 'programme', {}, other)]).toEqual(['Alice took this project out of a programme', 'A project left this programme'])
    expect([about('publishing_changed', 'project', { publishes: true }), about('publishing_changed', 'programme', { publishes: true }, other)]).toEqual(['Alice let a programme read the numbers of this project', 'A project now publishes its numbers here'])
    expect([about('publishing_changed', 'project', { publishes: false }), about('publishing_changed', 'programme', { publishes: false }, other)]).toEqual(['Alice no longer lets a programme read the numbers of this project', 'A project no longer publishes its numbers here'])
  })

  test('the releases and weekly states of a programme (SGN-4.2), never by name', () => {
    const own = (verb: string) => say(entry({ verb: `specs.programme_${verb}`, objectType: 'programme_release', objectId: 'g', data: { project_id: 'p' } }))
    expect(['release.created', 'release.updated', 'release.deleted', 'release.frozen', 'week.written', 'week.sent', 'week.deleted'].map(own)).toEqual([
      'Alice planned a release of this programme',
      'Alice changed a planned release of this programme',
      'Alice deleted a planned release of this programme',
      'Alice froze a release of this programme, with the releases of its projects',
      'Alice wrote the weekly state of this programme',
      'Alice sent the weekly state of this programme',
      'Alice deleted a weekly state of this programme that was not sent',
    ])
    const about = (verb: string, side: 'programme' | 'project', data: Record<string, unknown>) =>
      say(entry({ verb: `specs.programme_release.${verb}`, objectType: 'programme_release', objectId: 'g', data: { project_id: 'p', other_project_id: 'q', side, ...data }, ...(side === (verb === 'named' ? 'project' : 'programme') ? {} : { actorUserId: null, source: 'system' as const }) }))
    expect([true, false].flatMap(left_out => [about('left_out', 'programme', { left_out }), about('left_out', 'project', { left_out })])).toEqual([
      'Alice left a project out of a release of this programme',
      'This project was left out of a release of a programme',
      'Alice took a project into a release of this programme again',
      'This project is in a release of a programme again',
    ])
    expect(['none', 'named', 'ready', 'frozen'].map(readiness => about('named', 'project', { readiness }))).toEqual([
      'Alice took back which release of this project belongs to a release of a programme',
      'Alice named the release of this project for a release of a programme',
      'Alice said that the release of this project is ready for a release of a programme',
      'Alice said that the release of this project is ready for a release of a programme',
    ])
    expect(['none', 'named', 'ready'].map(readiness => about('named', 'programme', { readiness }))).toEqual(['A project took back its release for a release of this programme', 'A project named its release for a release of this programme', 'A project is ready for a release of this programme'])
  })

  test('a role on a part of the project (SGN-7), without the names of its features', () => {
    const about = (verb: string, data: Record<string, unknown>) => say(entry({ verb: `specs.area_member.${verb}`, objectType: 'user', objectId: BOB, data: { project_id: 'p', ...data } }))
    expect(about('changed', { role: 'editor', areas: 2, added: true })).toBe('Alice gave Bob a part of the project as Editor')
    expect(about('changed', { role: 'editor', areas: 1, added: false })).toBe('Alice changed the part of the project Bob works on')
    expect(about('removed', {})).toBe('Alice took away the part of the project Bob worked on')
  })

  test('guests (SGN-2), without an address', () => {
    const about = (verb: string, over: Partial<SpecActivityEntry> = {}) => say(entry({ verb: `specs.guest.${verb}`, objectType: 'guest', objectId: 'g', data: { project_id: 'p', role: 'commenter' }, ...over }))
    expect(['invited', 'invitation_resent', 'invitation_revoked', 'access_changed', 'access_ended'].map(v => about(v))).toEqual([
      'Alice invited a guest',
      'Alice sent the invitation of a guest again',
      'Alice withdrew the invitation of a guest',
      'Alice changed what a guest may do',
      "Alice ended a guest's access",
    ])
    expect(about('access_ended', { actorUserId: null, source: 'system', data: { project_id: 'p', reason: 'expired' } })).toBe("A guest's access was over")
    // SGN-10: a role on the whole project, a later last day (an earlier one is a change), and the review
    expect(about('invited', { data: { project_id: 'p', role: 'editor', whole_project: true } })).toBe('Alice invited a guest to the whole project')
    expect(about('access_changed', { data: { project_id: 'p', role: 'editor', ends_on: '2027-03-01', ended_on_before: '2027-01-01' } })).toBe("Alice extended a guest's access")
    expect(about('access_changed', { data: { project_id: 'p', role: 'editor', ends_on: '2026-12-31', ended_on_before: '2027-01-01' } })).toBe('Alice changed what a guest may do')
    expect(about('access_confirmed')).toBe('Alice confirmed that guests still need their access')
    expect(about('access_paused', { actorUserId: null, source: 'system' })).toBe("A guest's access is paused, because nobody confirmed it")
  })

  test('SGN-9: what somebody looked after, passed on: by name while they are known, never what it is', () => {
    const passed = (from: unknown) => say(entry({ verb: 'specs.handover.passed_on', objectType: 'spec_project', objectId: 'p', data: { project_id: 'p', from_user_id: from, groups: [{ kind: 'work_item', to_user_id: 'u2', outcome: 'passed', count: 3 }] } }))
    expect(passed(BOB)).toBe('Alice passed on what Bob looked after')
    for (const unknown of ['u-gone', null, undefined, 7]) expect(passed(unknown)).toBe('Alice passed on what somebody who left looked after')
  })

  test('product, steering and feature documents (SPC-08, DOC-1), named by kind', () => {
    const doc = (verb: string, kind: unknown) => say(entry({ verb, objectType: 'spec_document', objectId: 'd', data: { project_id: 'p', kind } }))
    expect(doc('specs.document.changed', 'steering')).toBe('Alice changed a document of the project')
    expect(doc('specs.project_document.created', 'skill')).toBe('Alice added a skill')
    expect(doc('specs.project_document.created', 'steering')).toBe('Alice added a steering document')
    expect(doc('specs.project_document.created', 'product')).toBe('Alice added a product document')
    expect(doc('specs.project_document.renamed', 'product')).toBe('Alice renamed a product document')
    expect(doc('specs.project_document.deleted', 'steering')).toBe('Alice deleted a steering document')
    expect(doc('specs.steering.front_matter_changed', 'steering')).toBe('Alice changed when agents read a steering document')
    // DOC-1 and DOC-2.1: features, and a move in the feature tree
    expect(doc('specs.project_document.created', 'feature')).toBe('Alice added a feature')
    expect(doc('specs.project_document.moved', 'feature')).toBe('Alice moved a feature')
    expect(doc('specs.project_document.moved', undefined)).toBe('Alice made a change')
    expect(say(entry({ verb: 'specs.feature.placed', objectType: 'spec_document', objectId: 'd', data: { project_id: 'p', added: 1, removed: 0 } }))).toBe('Alice said where a feature lives on the map')
    // a kind that is not one is a plain change
    expect(doc('specs.project_document.created', 'system_design')).toBe('Alice made a change')
    expect(doc('specs.project_document.created', 'toString')).toBe('Alice made a change')
  })

  test('SGN-3: a file made from documents, by its type (no name in the entry)', () => {
    expect(say(entry({ verb: 'specs.document_file.made', objectType: 'spec_document', objectId: 'd', data: { format: 'docx', documents: 1 } }))).toBe('Alice made a Word file')
    expect(say(entry({ verb: 'specs.document_file.made', objectType: 'spec_project', objectId: 'p', data: { format: 'pdf', documents: 7 } }))).toBe('Alice made a PDF')
  })

  test('SSK-2: the writing-rules skills, added by the system', () => {
    expect(say(entry({ verb: 'specs.project.writing_rules_added', source: 'system', actorUserId: null, data: { project_id: 'p', count: 3 } }))).toBe("Nexgile added the project's writing rules")
  })

  test('the built-in skills brought up to date in one step: how many took the newer text, how many are new', () => {
    const brought = (updated: number, added: number) => say(entry({ verb: 'specs.project.builtin_skills_updated', objectType: 'spec_project', objectId: 'p', data: { project_id: 'p', updated, added } }))
    expect(brought(19, 16)).toBe("Alice updated the project's built-in skills (19) and added new ones (16)")
    expect(brought(3, 0)).toBe("Alice updated the project's built-in skills (3)")
    expect(brought(0, 1)).toBe('Alice added new built-in skills (1)')
  })

  test('unknown people and specs, agents and GitHub', () => {
    expect(say(entry({ actorUserId: null }))).toBe('Someone created the project')
    expect(say(entry({ actorUserId: '00000000-0000-4000-8000-0000000000ff' }))).toBe('A former member created the project')
    // whom somebody took off the project is in no list, and is named by the entry; by nobody once they left the organisation
    const removed = { verb: 'specs.member.removed', objectType: 'user', objectId: '00000000-0000-4000-8000-0000000000ff', data: { project_id: 'p', role: 'editor' } }
    expect(say(entry({ ...removed, personName: 'Kim Example' }))).toBe('Alice removed Kim Example')
    expect(say(entry(removed))).toBe('Alice removed a former member')
    // a guest does not get everybody's name, so nobody "left" for them
    const asGuest = activityWords(entry(removed), { ...lookup, isGuest: true }, (key, values) => en(key, values))
    expect(en(asGuest.key, asGuest.values)).toBe('Alice removed Someone')
    expect(say(entry({ verb: 'specs.spec.deleted', objectType: 'spec', objectId: 'gone' }))).toBe('Alice deleted a spec')
    expect(say(entry({ source: 'agent', verb: 'specs.spec.created', objectType: 'spec', objectId: SPEC }))).toBe("Alice's agent created Dark mode toggle")
    expect(say(entry({ source: 'automation' }))).toBe('An automation created the project')
    // a deleted spec is in no list, and has the name that comes with the entry
    expect(say(entry({ verb: 'specs.spec.deleted', objectType: 'spec', objectId: 'gone', about: { name: 'Checkout', isGone: true } }))).toBe('Alice deleted Checkout')
    expect(say(entry({ source: 'github', verb: 'specs.document.changed', objectType: 'spec_document', specId: '00000000-0000-4000-8000-0000000000fe', data: {} }))).toBe('GitHub changed a document of a spec')
  })

  test('whose agent it was, which automation, and what somebody sent through a program of theirs', () => {
    const by = (over: Partial<SpecActivityEntry>, who: ActivityLookup = lookup) => {
      const words = activityWords(entry({ verb: 'specs.project.updated', ...over }), who, (key, values) => en(key, values))
      return en(words.key, words.values).replace(/ changed .*$/, '')
    }
    expect(by({ source: 'agent' })).toBe("Alice's agent")
    expect(by({ source: 'agent', actorUserId: 'left', actorName: 'Kim Example' })).toBe("Kim Example's agent")
    // nobody is named who left the organisation, or whom a guest may not know
    expect(by({ source: 'agent', actorUserId: '00000000-0000-4000-8000-0000000000ff' })).toBe('An agent')
    expect(by({ source: 'agent', actorUserId: null })).toBe('An agent')
    expect(by({ source: 'automation', automationName: 'Tell the team' })).toBe('The automation “Tell the team”')
    expect(by({ source: 'automation', automationName: 'x'.repeat(200) })).toBe(`The automation “${'x'.repeat(79)}…”`)
    expect(by({ source: 'automation' })).toBe('An automation')
    expect(by({ source: 'mcp' })).toBe('Alice (MCP client)')
    expect(by({ source: 'api', actorUserId: BOB })).toBe('Bob (API)')
    expect(by({ source: 'api', actorUserId: '00000000-0000-4000-8000-0000000000ff' })).toBe('A former member (API)')
    expect(by({ source: 'system', actorUserId: null })).toBe('Nexgile')
  })

  test('files of Knowledge, trackers and published pages: what is said by the data of the entry', () => {
    const words = (verb: string, data: Record<string, unknown> = {}, over: Partial<SpecActivityEntry> = {}) => say(entry({ verb: `specs.${verb}`, objectType: 'other', data, ...over }))
    expect(words('knowledge.withdrawal_set', { withdrawn: true })).toBe('Alice withdrew a file of Knowledge')
    expect(words('knowledge.withdrawal_set', { withdrawn: false })).toBe('Alice took back that a file of Knowledge was withdrawn')
    expect(words('systems.changed', { on: true })).toBe('Alice lets the agent look into a connected system')
    expect(words('systems.changed', { on: false })).toBe('Alice no longer lets the agent look into a connected system')
    expect(words('tracker.ticket_made', { item: 'CIV-1' })).toBe('Alice made a ticket of the work item CIV-1')
    expect(words('tracker.ticket_made')).toBe('Alice made a change')
    expect(words('tracker.spec_tickets_made', { spec_id: SPEC })).toBe('Alice made tickets of Dark mode toggle')
    expect(words('publishing.published', {}, { objectType: 'spec', objectId: SPEC, source: 'system', actorUserId: null })).toBe('Dark mode toggle was published')
    expect(words('publishing.stopped', {}, { objectType: 'spec', objectId: 'gone' })).toBe('Alice stopped publishing a spec')
  })

  test('approvals (SPC-07), named by the phase\'s file and the spec', () => {
    const phase = (verb: string, data: Record<string, unknown>, source: SpecActivityEntry['source'] = 'person') =>
      say(entry({ verb, objectType: 'approval', objectId: SPEC, source, data: { specId: SPEC, ...data } }))
    expect(phase('specs.phase.approval_added', { phase: 'requirements', count: 1, required: 2 })).toBe('Alice approved requirements.md of Dark mode toggle')
    expect(phase('specs.phase.approved', { phase: 'design' })).toBe('design.md of Dark mode toggle was approved')
    expect(phase('specs.phase.approval_withdrawn', { phase: 'requirements', reason: 'withdrawn' })).toBe('Alice withdrew an approval of requirements.md of Dark mode toggle')
    expect(phase('specs.phase.approval_withdrawn', { phase: 'requirements', reason: 'approver_removed' }, 'system')).toBe('Nexgile withdrew an approval of requirements.md of Dark mode toggle')
    expect(phase('specs.phase.reopened', { phase: 'bugfix', cause: 'person' })).toBe('Alice reopened bugfix.md of Dark mode toggle')
    expect(phase('specs.phase.sent_back', { phase: 'design', stepId: 'security', withdrawn: 0 })).toBe('Alice sent design.md of Dark mode toggle back')
    expect(phase('specs.phase.review_requested', { phase: 'tasks', recipients: 2 })).toBe('Alice asked for review of tasks.md of Dark mode toggle')
    expect(phase('specs.approval_policy.changed', { fields: ['required'] })).toBe('Alice changed who approves Dark mode toggle')
    // a phase that is not one, or a spec the page does not know
    expect(phase('specs.phase.reopened', { phase: 'toString' })).toBe('Alice made a change')
    expect(say(entry({ verb: 'specs.phase.reopened', objectType: 'approval', objectId: 'gone', data: { specId: 'gone', phase: 'requirements' } }))).toBe('Alice reopened requirements.md of a spec')
  })

  test('an unknown verb, or a role that is not one, is a plain change', () => {
    expect(say(entry({ verb: 'specs.something.new' }))).toBe('Alice made a change')
    expect(say(entry({ verb: 'specs.member.added', objectType: 'user', objectId: BOB, data: { role: 'superuser' } }))).toBe('Alice made a change')
  })

  test('names are cut, and kept as text', () => {
    const long = { person: () => `<b>${'x'.repeat(200)}</b>`, spec: () => null }
    const words = activityWords(entry({}), long, key => en(key))
    expect(words.values.actor.length).toBeLessThanOrEqual(81)
    expect(words.values.actor.startsWith('<b>')).toBe(true)
  })
})

describe('placesTogether', () => {
  const words = (key: string, values?: Record<string, string>) => en(key, values)
  const second = (n: number) => new Date(Date.parse('2026-12-01T10:00:00.000Z') - n * 1000).toISOString()
  const file = (n: number, over: Partial<SpecActivityEntry> = {}) => entry({ id: `f${n}`, verb: 'specs.knowledge.file_added', objectType: 'knowledge_file', objectId: `file-${n}`, at: second(n), ...over })
  const rowsOf = (entries: SpecActivityEntry[]) => placesTogether(activityRows(entries, lookup, words, (one) => one.objectId), entries, words).map((row) => [row.entry.id, row.count, row.others])
  const files = (from: number, to: number, over?: Partial<SpecActivityEntry>) => Array.from({ length: to - from + 1 }, (_, i) => file(from + i, over))

  test('EAS-4: many files of one person that came in at once are one row, with the newest and how many more', () => {
    expect(rowsOf(files(1, 90))).toEqual([['f1', 90, 89]])
    // the same file twice in it counts twice, and is one place
    expect(rowsOf([file(1), file(1, { id: 'again' }), ...files(2, 5)])).toEqual([['f1', 6, 4]])
  })

  test('three places keep a row each, and so do places of another person, of the agent, and of another hour', () => {
    expect(rowsOf(files(1, 3))).toEqual([['f1', 1, 0], ['f2', 1, 0], ['f3', 1, 0]])
    expect(rowsOf([...files(1, 2), ...files(3, 4, { actorUserId: BOB }), ...files(5, 6, { source: 'agent' })])).toHaveLength(6)
    expect(rowsOf([...files(1, 2), ...files(4001, 4002)])).toHaveLength(4)
  })

  test('what else happened between them keeps its place in the list', () => {
    const other = entry({ id: 'other', at: second(3) })
    const last = entry({ id: 'last', at: second(5000) })
    expect(rowsOf([...files(1, 2), other, ...files(4, 8), last])).toEqual([['f1', 7, 6], ['other', 1, 0], ['last', 1, 0]])
    expect(rowsOf([file(1), other, file(4), last])).toEqual([['f1', 1, 0], ['other', 1, 0], ['f4', 1, 0], ['last', 1, 0]])
    expect(rowsOf([])).toEqual([])
  })
})
