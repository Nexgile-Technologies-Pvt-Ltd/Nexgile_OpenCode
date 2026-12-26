/**
 * JSY-1.2 (#1088): **What the tickets become**. The words and rules (`../mapping-model.ts`): what is sent, when there is
 * something to save, the numbers that add up, the sentences of what is refused. The form (`../MappingForm.tsx`) as a person
 * who manages the project sees it and as a reader does. Who gets **Import with the agent** (`../ImportButton.tsx`).
 * Saving, sets and the import itself need a page: `e2e/specs/specs-jira-mapping.e2e.ts` walks through them in Chromium.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, TRACKER_GROUPINGS, TRACKER_STATUS_TARGETS, TRACKER_TYPE_TARGETS, TrackerMapping, TrackerMappingView, type SpecsRole } from '@nexgile/platform-client'
import { ALLOWED, en, ORG_ID, PROJECT_ID, render, textOf } from '../../__tests__/fixtures'
import { ImportButton } from '../ImportButton'
import { byUse, canImport, differ, draftOf, FIELD_NAMES, GROUPING_KEYS, MAPPED_FIELD_KEYS, mappingAsked, mappingOf, mappingPath, mappingProblem, numberRows, STATUS_TARGET_KEYS, TYPE_TARGET_KEYS, type MappingDraft } from '../mapping-model'
import { MappingForm, type MappingFormProps } from '../MappingForm'

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const nothing = () => {}
const m = (key: string, values?: Record<string, unknown>) => en(`specs.trackers.mapping.${key}`, { tracker: 'Jira', ...values })

const view = (over: Partial<TrackerMappingView> = {}): TrackerMappingView =>
  TrackerMappingView.parse({
    tracker: { id: id(1), projectId: PROJECT_ID, kind: 'jira_cloud', key: 'SHOP', name: 'Shop', address: 'https://alpine.atlassian.net', state: 'active', tickets: 1240 },
    ready: null,
    savedAt: null,
    types: [
      { id: '1', name: 'Epic', level: 'epic', tickets: 40, to: 'feature', decided: false },
      { id: '2', name: 'Anforderung', level: 'item', tickets: 1199, to: 'story', decided: false },
      { id: '3', name: 'Spike 🧪 <b>', level: 'item', tickets: 1, to: 'left_out', decided: false },
      { id: '4', name: 'Never used', level: 'item', tickets: 0, to: 'task', decided: false },
    ],
    statuses: [
      { id: '10', name: 'Offen', category: 'todo', tickets: 200, to: 'backlog', decided: false },
      { id: '11', name: 'Erledigt', category: 'done', tickets: 1040, to: 'done', decided: false },
    ],
    resolutions: [{ name: "Won't do", tickets: 12, dropped: true, decided: false }, { name: 'Done', tickets: 1028, dropped: false, decided: false }],
    fields: { acceptance: { id: 'customfield_1', name: 'Abnahme' }, estimate: null, requirement: null },
    notChangedSince: null,
    groupBy: 'epic',
    copiedFields: [{ id: 'customfield_1', name: 'Abnahme', kind: 'text' }, { id: 'customfield_2', name: 'Punkte', kind: 'number' }],
    numbers: { read: 1240, propose: 180, imported: 5, done: 1002, features: 40, leftOut: { type: 1, old: 0, dropped: 12 } },
    sets: [],
    canManage: true,
    ...over,
  })
const form = (over: Partial<TrackerMappingView> = {}, props: Partial<MappingFormProps> = {}) => {
  const shown = view(over)
  return render(<MappingForm view={shown} draft={draftOf(shown)} changed={false} busy={false} locale="en" today="2026-12-23" onChange={nothing} {...props} />)
}
const section = (html: string, name: string) => new RegExp(`<section[^>]*data-mapping-section="${name}"[^>]*>([\\s\\S]*?)</section>`).exec(html)?.[1] ?? ''
const row = (html: string, name: string) => new RegExp(`<li[^>]*data-mapping-row="${name}"[^>]*>([\\s\\S]*?)</li>`).exec(html)?.[1] ?? ''
const rows = (html: string) => [...html.matchAll(/data-mapping-row="([^"]+)"/g)].map((match) => match[1])

describe('the words and rules', () => {
  test('the page has an address of its own on the tab, which names one Jira project', () => {
    const path = mappingPath('acme', 'SHOP', id(1))
    expect(path).toEndWith(`/settings/tickets?mapping=${id(1)}`)
    expect([mappingAsked(path.slice(path.indexOf('?'))), mappingAsked(''), mappingAsked('?mapping=')]).toEqual([id(1), null, ''])
  })

  test('what is sent has every type, status and resolution, and nothing that only the page needs', () => {
    const sent = mappingOf(draftOf(view()))
    expect(TrackerMapping.parse(sent)).toEqual(sent)
    expect(sent.types).toHaveLength(4)
    expect(sent.types[1]).toEqual({ id: '2', name: 'Anforderung', to: 'story' })
    expect(sent.statuses[1]).toEqual({ id: '11', name: 'Erledigt', to: 'done' })
    expect(sent.resolutions[0]).toEqual({ name: "Won't do", dropped: true })
  })

  test('there is something to save when a choice differs, and not when it was put back or only the counts moved', () => {
    const before = draftOf(view())
    const other: MappingDraft[] = [
      { ...before, types: before.types.map((type) => ({ ...type, to: 'bug' as const })) },
      { ...before, statuses: before.statuses.map((status) => ({ ...status, to: 'in_progress' as const })) },
      { ...before, resolutions: before.resolutions.map((resolution) => ({ ...resolution, dropped: true })) },
      { ...before, fields: { ...before.fields, estimate: { id: 'customfield_2', name: 'Punkte' } } },
      { ...before, notChangedSince: '2025-01-01' },
      { ...before, groupBy: 'component' },
    ]
    for (const draft of other) expect(differ(draft, before)).toBe(true)
    expect(differ(structuredClone(before), before)).toBe(false)
    expect(differ({ ...before, types: before.types.map((type) => ({ ...type, tickets: type.tickets + 1, decided: true })) }, before)).toBe(false)
  })

  test('each ticket is in one row of the numbers: the rows add up to the tickets that are copied', () => {
    const cases = [view().numbers, { read: 28, propose: 1, imported: 2, done: 3, features: 4, leftOut: { type: 5, old: 6, dropped: 7 } }, { read: 0, propose: 0, imported: 0, done: 0, features: 0, leftOut: { type: 0, old: 0, dropped: 0 } }]
    for (const numbers of cases) expect(numberRows(numbers).reduce((sum, one) => sum + one.count, 0)).toBe(numbers.read)
    expect(numberRows(cases[0]!).map((one) => one.name)).toEqual(['propose', 'imported', 'done', 'features', 'dropped', 'type'])
    expect(numberRows(cases[1]!).map((one) => one.name)).toEqual(['propose', 'imported', 'done', 'features', 'old', 'dropped', 'type'])
    // zero is said for the first four, so that an empty project does not look broken
    expect(numberRows(cases[2]!).map((one) => one.count)).toEqual([0, 0, 0, 0])
  })

  test('every choice has words of its own', () => {
    const lists = [TRACKER_TYPE_TARGETS.map((to) => TYPE_TARGET_KEYS[to]), TRACKER_STATUS_TARGETS.map((to) => STATUS_TARGET_KEYS[to]), TRACKER_GROUPINGS.map((by) => GROUPING_KEYS[by]), FIELD_NAMES.map((name) => MAPPED_FIELD_KEYS[name])]
    for (const keys of lists) {
      const words = keys.map((key) => en(key))
      expect(words.filter((word, index) => word === keys[index])).toEqual([])
      expect(new Set(words).size).toBe(words.length)
    }
  })

  test('what is refused has a sentence; those about the name of a set stand under its field', () => {
    const problem = (status: number, code: string, details: unknown = {}) => {
      const found = mappingProblem(new PlatformApiError({ status, code: code as never, message: 'no', details } as never))
      return [en(found.key, found.values), found.field ?? null]
    }
    expect(problem(409, 'conflict', { reason: 'name_taken' })).toEqual(['Somebody else made a set with this name. Choose another name.', 'name'])
    expect(problem(409, 'limit_reached', { limit: 'tracker_mapping_sets_per_org', max: 100 })).toEqual([expect.stringMatching(/^There are \d+ sets, which is the most\. Delete one first\.$/), 'name'])
    expect(problem(400, 'validation_failed', [{ path: 'mapping.fields.estimate', message: 'is not an own field that is copied' }])).toEqual(['One of these own fields is not copied any more. Load the page again and choose another.', null])
    expect(problem(409, 'version_conflict')).toEqual([expect.stringMatching(/^Somebody else saved this since you opened it, so nothing of yours is saved yet\./), null])
    expect(mappingProblem(new PlatformApiError({ status: 404, code: 'not_found', message: 'no' } as never)).gone).toBe(true)
    expect(mappingProblem(new PlatformApiError({ status: 403, code: 'forbidden', message: 'no' } as never)).notAllowed).toBe(true)
  })
})

describe('the form', () => {
  test('who manages the project gets a choice for each type, status and resolution, named for a screen reader', () => {
    const html = form()
    expect(rows(section(html, 'types'))).toEqual(['1', '2', '3'])
    expect(row(html, '2')).toContain(`aria-label="${m('becomesOf', { name: 'Anforderung' })}"`)
    expect(row(html, '2')).toContain('<option value="story" selected="">Work item: feature</option>')
    expect(row(html, '11')).toContain('<option value="done" selected="">Done: no work item</option>')
    expect(row(html, "Won&#x27;t do")).toContain(`<option value="dropped" selected="">${m('notBuilt')}</option>`)
    expect(textOf(row(html, '2'))).toContain('1,199 tickets')
    expect(textOf(row(html, '3'))).toContain('1 ticket ')
    expect(textOf(row(html, '11'))).toContain('In Jira: ')
    // a name from Jira stays text
    expect(html).toContain('Spike 🧪 &lt;b&gt;')
    // no heading of the resolutions when no ticket was closed with one
    expect(section(form({ resolutions: [] }), 'resolutions')).toBe('')
  })

  test('those that no ticket has are put away behind a button, unless nothing is counted yet', () => {
    expect(byUse(view().types).unused.map((type) => type.name)).toEqual(['Never used'])
    const html = form()
    expect(section(html, 'types')).toMatch(/<button[^>]*aria-expanded="false"[^>]*data-mapping-unused="1"[^>]*>Show 1 that no ticket has<\/button>/)
    expect(section(html, 'statuses')).not.toContain('data-mapping-unused')
    const early = form({ types: view().types.map((type) => ({ ...type, tickets: 0 })) })
    expect(rows(section(early, 'types'))).toEqual(['1', '2', '3', '4'])
    expect(section(early, 'types')).not.toContain('data-mapping-unused')
  })

  test('a type that Jira got after the mapping was saved is marked; before that nothing is', () => {
    expect(form()).not.toContain(m('new'))
    const types = view().types.map((type) => ({ ...type, decided: type.id !== '2' }))
    const decided = <T extends object>(list: readonly T[]) => list.map((one) => ({ ...one, decided: true }))
    const html = form({ savedAt: '2026-12-22T10:00:00.000Z', types, statuses: decided(view().statuses), resolutions: decided(view().resolutions) })
    expect(html.split(m('new'))).toHaveLength(2)
    expect(row(html, '2')).toContain(m('new'))
  })

  test('the own fields: a choice among those that are copied, or who can copy some', () => {
    const html = section(form(), 'fields')
    expect(rows(html)).toEqual([...FIELD_NAMES])
    expect(row(html, 'acceptance')).toContain('<option value="customfield_1" selected="">Abnahme</option>')
    expect(row(html, 'estimate')).toContain(`<option value="" selected="">${m('fields.empty')}</option>`)
    const none = section(form({ copiedFields: [], fields: { acceptance: null, estimate: null, requirement: null } }), 'fields')
    expect([rows(none), textOf(none).includes(m('fields.none'))]).toEqual([[], true])
  })

  test('the day cannot be in the future; the order is one of two', () => {
    const html = section(form({ notChangedSince: '2025-06-30', groupBy: 'component' }), 'which')
    expect(html).toMatch(/<input[^>]*type="date"[^>]*max="2026-12-23"[^>]*value="2025-06-30"|<input[^>]*type="date"[^>]*value="2025-06-30"[^>]*max="2026-12-23"/)
    expect([...html.matchAll(/<input[^>]*type="radio"[^>]*>/g)].map(([input]) => [/data-mapping-group="(\w+)"/.exec(input)![1], input.includes('checked=""')])).toEqual([['epic', false], ['component', true]])
  })

  test('the numbers are written as the language does, and say when they are of something that is not saved', () => {
    const html = section(form(), 'numbers')
    expect(textOf(html)).toStartWith(`${m('numbers.title')} 1,240 tickets are copied:`)
    expect([...html.matchAll(/data-count="(\d+)"/g)].reduce((sum, [, count]) => sum + Number(count), 0)).toBe(1240)
    expect(html).not.toContain('data-mapping-numbers-old')
    expect(textOf(form({}, { changed: true }))).toContain(m('numbers.saved'))
  })

  test('a reader gets the same rows as words, and nothing to press but what opens more rows', () => {
    const html = form({ canManage: false, notChangedSince: '2025-06-30' })
    expect(html).not.toMatch(/<select|<input|<fieldset/)
    expect([...html.matchAll(/<button/g)]).toHaveLength(1)
    expect(textOf(row(html, '2'))).toEndWith('Work item: feature')
    expect(textOf(row(html, 'estimate'))).toBe(`${m('fields.estimate')} ${m('fields.empty')}`)
    // the day that was chosen, in every time zone
    expect(textOf(section(html, 'which'))).toContain('Jun 30, 2025')
    expect(textOf(section(form({ canManage: false }), 'which'))).toContain(m('sinceNone'))
  })

  test('nothing can be changed while a request is on its way', () => {
    const html = form({}, { busy: true })
    const controls = [...html.matchAll(/<(?:select|input type="date"|input[^>]*type="date"|fieldset)[^>]*>/g)].map(([tag]) => tag)
    expect(controls.length).toBeGreaterThan(8)
    expect(controls.filter((tag) => !tag.includes('disabled=""'))).toEqual([])
  })
})

describe('Import with the agent', () => {
  const button = (role: SpecsRole, tickets = 1) => render(<ImportButton orgId={ORG_ID} project={{ id: PROJECT_ID, allowed: ALLOWED[role] }} tracker={{ ...view().tracker, tickets }} />)

  test('for people who may create work items, once tickets are copied', () => {
    expect((Object.keys(ALLOWED) as SpecsRole[]).filter((role) => button(role) !== '').sort()).toEqual((Object.keys(ALLOWED) as SpecsRole[]).filter((role) => ALLOWED[role].includes('workItem.write')).sort())
    expect(button('viewer')).toBe('')
    expect(button('editor')).toContain('aria-label="Import with the agent: the tickets of Shop"')
    expect([canImport({ tickets: 0 }), button('editor', 0)]).toEqual([false, ''])
  })
})
