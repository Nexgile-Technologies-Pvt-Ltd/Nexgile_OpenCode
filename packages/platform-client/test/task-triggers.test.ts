/** AUT-2: the one list of triggers of Specs and Cowork, and what a task may be asked to listen to. */
import { describe, expect, test } from 'bun:test'
import {
  AutomationTrigger, isRepositoryEventType, COWORK_ONLY_TRIGGER_TYPES, LEFT_OUT, TASK_TRIGGER_LIMITS, TASK_TRIGGER_TYPES, TRIGGER_CATALOGUE, TRIGGER_GROUPS, TRIGGER_SYSTEMS, TRIGGER_TYPES, TaskTrigger, triggerFields, triggersInGroup,
  triggersOf, type TriggerType,
} from '../src/index.ts'

const PROJECT = '0197a1b2-0000-7000-8000-000000000001'
const specsTypes = AutomationTrigger.options.map((option) => option.shape.type.value as TriggerType)
const problems = (trigger: unknown) => {
  const parsed = TaskTrigger.safeParse(trigger)
  return parsed.success ? [] : parsed.error.issues.map((i) => `${i.path.join('.') || '(all)'}: ${i.code}`)
}

/** The least that each trigger needs. */
const LEAST: Record<string, Record<string, unknown>> = {
  work_item_labeled: { labels: ['error'] }, work_item_status: { to: ['ready'] }, ticket_labeled: { labels: ['error'] }, ticket_status: { to: ['Done'] },
  chat_message: { words: ['error'] }, chat_marked: { marks: ['bug'] },
}
const least = (type: string) => {
  const place = isRepositoryEventType(type) ? { repositoryId: PROJECT, filters: [], requireWriteAccess: true } : type === 'code_push' ? { repositoryId: PROJECT } : type.startsWith('ticket_') ? { trackerId: PROJECT } : type.startsWith('chat_') ? { roomId: PROJECT } : type === 'number_watched' ? { watchId: PROJECT } : { projectId: PROJECT }
  return { type, ...place, ...LEAST[type] }
}

describe('the catalogue', () => {
  test('has every trigger of Specs, and what only Cowork has', () => {
    expect([...TRIGGER_TYPES].sort()).toEqual([...new Set([...specsTypes, ...COWORK_ONLY_TRIGGER_TYPES])].sort())
    expect(triggersOf('specs').sort()).toEqual([...specsTypes].sort())
  })

  test('a trigger that a product does not have has its reason there, and no other', () => {
    const missing = TRIGGER_TYPES.filter((type) => TRIGGER_CATALOGUE[type].products.length < 2)
    expect(Object.keys(LEFT_OUT).sort()).toEqual([...missing].sort())
    // nothing of Specs is missing in Cowork: this is the gap that AUT-2 closes
    expect(triggersOf('specs').filter((type) => !TRIGGER_CATALOGUE[type].products.includes('cowork'))).toEqual([])
  })

  test('everything of it that is not set on the task itself can be a trigger of a task', () => {
    const onTheTask: TriggerType[] = ['schedule', 'once', 'address', 'github_event']
    expect<TriggerType[]>([...TASK_TRIGGER_TYPES].sort()).toEqual(triggersOf('cowork').filter((type) => !onTheTask.includes(type)).sort())
  })

  test('each stands in one group, names known systems and says what happened in a few words', () => {
    expect(TRIGGER_GROUPS.flatMap((group) => triggersInGroup('cowork', group)).sort()).toEqual(triggersOf('cowork').sort())
    for (const type of TRIGGER_TYPES) {
      const entry = TRIGGER_CATALOGUE[type]
      expect([type, entry.systems.filter((system) => !TRIGGER_SYSTEMS.includes(system))]).toEqual([type, []])
      expect(entry.words.length).toBeGreaterThan(5)
      expect(entry.words).not.toMatch(/[A-Z].*[A-Z]{3}|_/)
      if (type !== 'schedule' && type !== 'once') expect([type, typeof entry.example.title]).toEqual([type, 'string'])
      expect(triggerFields(type)).toEqual(Object.keys(entry.example))
      for (const name of triggerFields(type)) expect(name).toMatch(/^[a-z][A-Za-z]*$/)
    }
  })

  test('names the filters by which the form and "Try" know them: each is a setting of the trigger', () => {
    const settings: Partial<Record<string, unknown>> = {
      kinds: ['requirements'], quietMinutes: 30, specId: PROJECT, labels: ['error'], phaseId: PROJECT, itemTypes: ['bug'], to: ['ready'], from: ['backlog'], themeId: PROJECT, failedOnly: true,
      phases: ['requirements'], branches: ['main'], releaseBranches: { ofReleases: false, patterns: ['release/*'] }, linkedFilesOnly: true, tools: ['grafana'], severities: ['critical'], services: ['checkout'],
      environments: ['production'], words: ['checkout'], onlyNew: true, types: ['Bug'], people: ['Mia Member'],
      marks: ['bug'], programs: true, replies: true, filters: [{ field: 'author', op: 'equals', value: 'mia' }], requireWriteAccess: false,
    }
    for (const type of TASK_TRIGGER_TYPES) {
      for (const filter of TRIGGER_CATALOGUE[type].filters) {
        const whole = { ...least(type), ...(type === 'code_push' ? { projectId: PROJECT } : {}), [filter]: settings[filter] }
        expect([type, filter, problems(whole)]).toEqual([type, filter, []])
      }
    }
  })
})

describe('a trigger of a task', () => {
  test('each kind with the least it needs, and never without where it listens', () => {
    for (const type of TASK_TRIGGER_TYPES) {
      const whole = least(type)
      expect([type, problems(whole)]).toEqual([type, []])
      const { projectId: _p, repositoryId: _r, trackerId: _t, roomId: _c, watchId: _w, ...without } = whole as Record<string, unknown>
      expect([type, problems(without).length > 0]).toEqual([type, true])
      expect([type, problems({ ...whole, more: 1 })]).toEqual([type, ['(all): unrecognized_keys']])
    }
  })

  test('has the settings of Specs, as Specs reads them', () => {
    expect(TaskTrigger.parse(least('code_push'))).toEqual({ type: 'code_push', repositoryId: PROJECT, branches: [] })
    expect(TaskTrigger.parse(least('document_edited'))).toMatchObject(AutomationTrigger.parse({ type: 'document_edited' }))
    // who may put a label on is asked by an automation; a run of a task has the rights of whoever made the trigger
    expect(problems({ ...least('work_item_labeled'), startedBy: 'anyone' })).toEqual(['(all): unrecognized_keys'])
  })

  test('what belongs to the task itself is none', () => {
    for (const trigger of [{ type: 'schedule', cron: '0 8 * * 1', timezone: 'Europe/Berlin' }, { type: 'once', runAt: '2027-01-01T08:00:00Z' }, { type: 'address' }, { type: 'github_event' }, { type: 'nothing' }, {}, null, 'alarm', []]) {
      expect(problems(trigger).length).toBeGreaterThan(0)
    }
  })

  test('linked files and the branches of releases need the project that knows them', () => {
    const push = least('code_push')
    for (const more of [{ linkedFilesOnly: true }, { releaseBranches: { ofReleases: true, patterns: [] } }]) {
      expect(problems({ ...push, ...more })).toEqual(['projectId: custom'])
      expect(problems({ ...push, ...more, projectId: PROJECT })).toEqual([])
    }
    expect(problems({ ...push, releaseBranches: { ofReleases: false, patterns: ['release/*'] } })).toEqual([])
  })

  test('filters are short lists of short words, each once, none empty', () => {
    const labels = (list: unknown) => problems({ ...least('ticket_labeled'), labels: list })
    const many = Array.from({ length: TASK_TRIGGER_LIMITS.values + 1 }, (_, i) => `l${i}`)
    expect(labels(many)).toEqual(['labels: too_big'])
    expect(labels(many.slice(1))).toEqual([])
    expect(labels(['x'.repeat(TASK_TRIGGER_LIMITS.valueChars + 1)])).toEqual(['labels.0: too_big'])
    for (const list of [[], [''], ['   '], 'error', null, [1]]) expect(labels(list).length).toBeGreaterThan(0)
    expect(TaskTrigger.parse({ ...least('ticket_labeled'), labels: ['  <b>Fehler</b> 🙂  '] })).toMatchObject({ labels: ['<b>Fehler</b> 🙂'] })
    expect(problems({ ...least('alarm'), tools: ['another'] })).toEqual(['tools.0: invalid_value'])
  })
})

test('the guide has every trigger of a task in its table, with what a run gets of it', async () => {
  const guide = await Bun.file(new URL('../../../docs/cloud/start-a-task.md', import.meta.url)).text()
  const rows = guide.slice(guide.indexOf('## Triggers\n'), guide.indexOf('## Only when\n')).split('\n').filter((line) => line.startsWith('| **'))
  const fields = rows.map((row) => [...row.split('|')[4]!.matchAll(/`(\w+)`/g)].map((found) => found[1]!))
  // in the order of the catalogue
  expect(fields).toEqual(triggersOf('cowork').filter((type) => (TASK_TRIGGER_TYPES as string[]).includes(type)).map(triggerFields))
})
