/**
 * A project's page **What happened** promises everything that was done in it. Each action of the audit log that holds a project is told there with a
 * sentence of its own, or stands in `NOT_TOLD` with the reason: whoever adds an action decides it here.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { AUDIT_ACTIONS, type AuditActionSpec } from '../catalogue.ts'
import { TOLD_IN_PROJECT, toldInProject, VERBS_TOLD_IN_PROJECT, writeProjectFeed, type AuditedChange } from '../project-feed.ts'

const PROJECT = '01a2273d-97a2-7000-9e62-918f72541c90'
const OTHER = '01a2273d-97a2-7000-9e62-918f72541c91'

/** The sentences of the page. */
const SENTENCES = new Set([...readFileSync(join(import.meta.dir, '../../../../web/src/specs/components/ActivityList.tsx'), 'utf8').matchAll(/^ {2}'(specs\.[a-z_]+\.[a-z_]+)':/gm)].map((m) => m[1]!))

/** Said by `programmeKey` of that file, which reads the entry's data. */
const BY_DATA = /^specs\.programme(?:_release)?\./

const PRIVATE = 'it is about something that a person keeps for themselves, or shows to few'
const TAKEN_OUT = 'nothing changed: somebody took a file out, which the audit log of the organisation holds'
const ON_ITS_WAY = 'a step of the service, or a question that is not answered yet: what comes of it is told'
const ON_ITS_PAGE = 'a detail that its own page tells, and too many of them for the history'
const OWN_LINE = 'the change that it makes has a line of its own'

const NOT_TOLD: Readonly<Record<string, string>> = {
  'specs.private_area.handed_over': PRIVATE,
  'specs.agent_chat.turn_finished': PRIVATE,
  'specs.agent_chat.proposal_applied': OWN_LINE,
  'specs.agent_chat.proposal_taken_back': OWN_LINE,
  'specs.agent_chat.pages_sent': PRIVATE,
  'specs.agent_chat.deleted': PRIVATE,
  'specs.agent_chat.shared': PRIVATE,
  'specs.agent_chat.unshared': PRIVATE,
  'specs.knowledge.file_kept_private': PRIVATE,
  'specs.knowledge.private_copy_made': PRIVATE,
  'specs.knowledge.meetings_chosen': PRIVATE,
  'specs.knowledge.meeting_arrived': PRIVATE,
  'specs.restricted.text_decided': PRIVATE,
  'specs.finding.reported': PRIVATE,
  'specs.findings.listed': PRIVATE,
  'specs.finding.viewed': PRIVATE,
  'specs.finding.updated': PRIVATE,
  'specs.finding.person_added': PRIVATE,
  'specs.finding.person_removed': PRIVATE,
  'specs.finding.work_item_made': PRIVATE,
  'specs.test_data.downloaded': TAKEN_OUT,
  'specs.test_run.exported': TAKEN_OUT,
  'specs.spec.purged': 'the history of the spec goes with it',
  'specs.search.reindexed': ON_ITS_WAY,
  'specs.knowledge.source_counted': ON_ITS_WAY,
  'specs.tracker.read_asked': ON_ITS_WAY,
  'specs.tracker.sending_refused': ON_ITS_WAY,
  'specs.tracker.sending_retried': ON_ITS_WAY,
  'specs.tracker.spec_tickets_asked': ON_ITS_WAY,
  'specs.tracker.webhook_made': ON_ITS_WAY,
  'specs.tracker.webhook_removed': ON_ITS_WAY,
  'automations.run_requested': ON_ITS_WAY,
  'automations.run_as_requested': ON_ITS_WAY,
  'specs.skill_proposal.made': ON_ITS_WAY,
  'specs.skill_proposal.recommended': ON_ITS_WAY,
  'specs.skill_proposal.sent': ON_ITS_WAY,
  'specs.skill_proposal.tried': ON_ITS_WAY,
  'automations.notes_changed': 'an automation writes its own notes after each run, and its page has them',
  'specs.knowledge.file_described': ON_ITS_PAGE,
  'specs.knowledge.picture_described': ON_ITS_PAGE,
  'specs.knowledge.picture_description_removed': ON_ITS_PAGE,
  'specs.knowledge.note_document_created': OWN_LINE,
  'specs.outside_actions.approved': OWN_LINE,
  'specs.outside_actions.done': OWN_LINE,
  'specs.outside_actions.not_done': OWN_LINE,
  'specs.outside_actions.taken_back': OWN_LINE,
  'feedback.item_created': OWN_LINE,
  'feedback.proposals_accepted': OWN_LINE,
  'feedback.proposal_rejected': ON_ITS_PAGE,
  'feedback.attachment_added': ON_ITS_PAGE,
  'feedback.link_added': ON_ITS_PAGE,
  'feedback.link_removed': ON_ITS_PAGE,
  'feedback.quote_added': ON_ITS_PAGE,
  'feedback.quote_removed': ON_ITS_PAGE,
  'feedback.sender_forgotten': 'it is about a person who asked to be forgotten',
}

const holdsProject = (spec: AuditActionSpec): boolean => {
  const { shape } = spec.details as unknown as { shape?: Record<string, unknown> }
  return shape !== undefined && ['project_id', 'projectId', 'from_project_id', 'to_project_id'].some((key) => key in shape)
}
const specsActions = Object.entries(AUDIT_ACTIONS).filter(([action]) => /^(?:specs|feedback|automations)\./.test(action)) as Array<[string, AuditActionSpec]>

describe('what a project is told of the audit log', () => {
  test('each action of a project has a sentence in its history, or a reason why not', () => {
    expect(SENTENCES.size).toBeGreaterThan(300)
    const undecided = specsActions.filter(([action, spec]) => holdsProject(spec) && !(action in TOLD_IN_PROJECT) && !SENTENCES.has(action) && !BY_DATA.test(action) && !(action in NOT_TOLD)).map(([action]) => action)
    expect(undecided, 'add it to TOLD_IN_PROJECT with a sentence in ActivityList.tsx, or to NOT_TOLD with the reason').toEqual([])
  })

  test('each verb that the sink writes has a sentence, and a form that the table takes', () => {
    expect(VERBS_TOLD_IN_PROJECT.filter((verb) => !SENTENCES.has(verb))).toEqual([])
    expect(VERBS_TOLD_IN_PROJECT.filter((verb) => !/^specs\.[a-z_]+\.[a-z_]+$/.test(verb))).toEqual([])
    expect(new Set(VERBS_TOLD_IN_PROJECT).size).toBe(VERBS_TOLD_IN_PROJECT.length)
  })

  test('each field that a told change can name has its word: "Changed: the owner, the due date"', () => {
    const words = new Set([...readFileSync(join(import.meta.dir, '../../../../web/src/specs/components/activity-changes.ts'), 'utf8').matchAll(/^ {2}'?([A-Za-z_.:]+)'?: 'specs\.project\.activity\.field\./gm)].map((m) => m[1]!))
    // what is made or deleted, and what is copied with a project, is not a change of a field
    const isChange = /(?:updated|changed|edited|renamed)$/
    const options = (schema: unknown): string[] => {
      const { def, element, options: codes } = schema as { def?: { innerType?: unknown }; element?: unknown; options?: string[] }
      return def?.innerType ? options(def.innerType) : element ? options(element) : (codes ?? [])
    }
    const without = [...SENTENCES].filter((verb) => isChange.test(verb) && Object.hasOwn(AUDIT_ACTIONS, verb)).flatMap((verb) => {
      const { fields, changed } = (AUDIT_ACTIONS[verb as keyof typeof AUDIT_ACTIONS].details as unknown as { shape: Record<string, unknown> }).shape
      return [fields, changed].flatMap((schema) => (schema ? options(schema) : [])).filter((code) => !['created', 'deleted'].includes(code) && !words.has(code)).map((code) => `${verb} ${code}`)
    })
    expect(words.size).toBeGreaterThan(130)
    expect(without, 'add its word to FIELD_KEYS in activity-changes.ts').toEqual([])
  })

  test('no action is in both lists, and none that is gone', () => {
    const known = new Set<string>(Object.keys(AUDIT_ACTIONS))
    expect(Object.keys(NOT_TOLD).filter((action) => !known.has(action) || action in TOLD_IN_PROJECT || SENTENCES.has(action))).toEqual([])
  })

  test('the sample of each one that is told names a project', () => {
    for (const [action, spec] of specsActions) {
      if (!(action in TOLD_IN_PROJECT)) continue
      expect([action, toldInProject(action, spec.sample, PROJECT).length > 0]).toEqual([action, true])
    }
  })

  test('a move is told in both projects, and a file that comes from the organisation in one', () => {
    const verbs = (details: Record<string, unknown>) => toldInProject('specs.knowledge.file_moved', details, 'file').map((one) => [one.projectId, one.verb])
    expect(verbs({ from_project_id: PROJECT, to_project_id: OTHER })).toEqual([[PROJECT, 'specs.knowledge.file_moved_out'], [OTHER, 'specs.knowledge.file_moved_in']])
    expect(verbs({ from_project_id: null, to_project_id: OTHER })).toEqual([[OTHER, 'specs.knowledge.file_moved_in']])
    expect(verbs({ from_project_id: 'x', to_project_id: undefined })).toEqual([])
  })

  test("nothing is told of the organisation's own files, nor of an action that no project hears of", () => {
    expect(toldInProject('specs.knowledge.file_renamed', { project_id: null }, 'file')).toEqual([])
    expect(toldInProject('org.name_changed', { project_id: PROJECT }, null)).toEqual([])
    expect(toldInProject('constructor', { project_id: PROJECT }, null)).toEqual([])
  })
})

describe('who the line names', () => {
  /** What the row would hold: the values of the insert, by their order in the statement. */
  async function written(change: Partial<AuditedChange>): Promise<unknown[]> {
    const queries: unknown[][] = []
    const tx = { named: () => (_: TemplateStringsArray, ...values: unknown[]) => { queries.push(values); return Promise.resolve([]) } }
    await writeProjectFeed(tx as never, OTHER, { projectId: PROJECT, verb: 'specs.knowledge.file_renamed' }, { actor: { type: 'user', id: OTHER }, target: { type: 'knowledge_file', id: PROJECT }, details: {}, ...change })
    // a project that is gone gives no row, and nobody is told
    expect(queries).toHaveLength(1)
    return queries[0]!
  }
  const who = async (change: Partial<AuditedChange>) => (await written(change)).slice(0, 5)

  test('a person, a token with its person, the service, and the host of a pull request', async () => {
    expect(await who({})).toEqual([OTHER, OTHER, 'person', null, 0])
    expect(await who({ actor: { type: 'api_token', id: OTHER } })).toEqual([OTHER, OTHER, 'api', null, 0])
    expect(await who({ actor: { type: 'system', id: 'knowledge.sync' } })).toEqual([null, null, 'system', null, 0])
    expect(await who({ actor: { type: 'webhook', id: 'gitlab' } })).toEqual([null, null, 'gitlab', null, 0])
    // support is no colleague of the project: the audit log of the organisation names who it was
    expect(await who({ actor: { type: 'operator', id: 'sam' } })).toEqual([null, null, 'system', null, 0])
  })

  test('the program that did it for the person', async () => {
    expect(await who({ feed: { source: 'automation', sourceRef: `automation:${PROJECT}`, chainDepth: 2 } })).toEqual([OTHER, OTHER, 'automation', `automation:${PROJECT}`, 2])
  })

  test('the spec and the document that the change is about, from its target or its details', async () => {
    expect((await written({ target: { type: 'spec', id: OTHER } })).slice(8, 10)).toEqual([OTHER, null])
    expect((await written({ target: { type: 'spec_document', id: OTHER } })).slice(8, 10)).toEqual([null, OTHER])
    expect((await written({ details: { spec_id: OTHER, document_id: PROJECT } })).slice(8, 10)).toEqual([OTHER, PROJECT])
  })
})
