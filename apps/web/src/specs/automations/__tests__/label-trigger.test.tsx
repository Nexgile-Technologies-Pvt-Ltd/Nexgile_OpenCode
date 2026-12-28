/**
 * CWK-6: the trigger "A label is added to a work item" in the editor: its filters, who may start the agent with the label, the
 * limits of a day, items at once and the hours; what is sent, what is refused before it is sent, and the trigger in words.
 */
import { describe, expect, test } from 'bun:test'
import { AUTOMATION_LABEL_STARTER_ROLES, AUTOMATION_LIMITS, DEFAULT_AUTOMATION_RESTRICTIONS, type Automation, type AutomationTrigger } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { AutomationForm, type AutomationFormProps } from '../AutomationForm'
import { bodyOf, draftBuildsLabeledItems, draftOf, fieldOfPath, hasTriggerWorkItem, stillWrong, triggerDraftOf, triggerWords, type AutomationDraft } from '../model'

const ANN = '00000000-0000-4000-8000-0000000000b1'
const BOB = '00000000-0000-4000-8000-0000000000b2'
const SPEC = '00000000-0000-4000-8000-0000000000d1'
const PHASE = '00000000-0000-4000-8000-0000000000f1'

const build = (over: Partial<AutomationDraft> = {}): AutomationDraft => ({
  ...draftOf(null, ANN, 'Europe/London'),
  name: 'Build it',
  triggerType: 'work_item_labeled',
  labels: 'build it',
  actionType: 'cloud_task',
  prompt: 'Build the item.',
  useTriggerWorkItem: true,
  ...over,
})
const sent = (d: AutomationDraft) => {
  const checked = bodyOf(d)
  return checked.ok ? checked.body : checked.fields
}
const trigger = (d: AutomationDraft) => {
  const body = sent(d)
  return Array.isArray(body) ? body : body.trigger
}
const limits = (d: AutomationDraft) => {
  const body = sent(d)
  if (Array.isArray(body)) return body
  const { maxCostUsdPerDay, maxAtOnce, hours } = body.restrictions
  return { maxCostUsdPerDay, maxAtOnce, hours }
}
const form = (draft: AutomationDraft, over: Partial<AutomationFormProps> = {}) => {
  const none = () => undefined
  return render(
    <AutomationForm
      draft={draft}
      onChange={none}
      onAddTrigger={none}
      onRemoveTrigger={none}
      fields={[]}
      canManage
      canSetRisky
      runAsName={null}
      members={[{ userId: ANN, name: 'Ann Editor' }, { userId: BOB, name: 'Bob Admin' }]}
      specs={[{ id: SPEC, title: 'Checkout' }]}
      phases={[{ id: PHASE, name: 'Phase 1' }]}
      repositories={[]}
      busy={false}
      isNew
      onSubmit={none}
      onCancel={none}
      {...over}
    />,
  )
}

describe('what the draft sends', () => {
  test('labels, one per line, with or without filters; without a label nothing is sent', () => {
    expect(trigger(build())).toEqual({ type: 'work_item_labeled', labels: ['build it'] })
    expect(trigger(build({ labels: 'build it\n  small fix ', specId: SPEC, phaseId: PHASE, itemTypes: ['bug', 'chore'] }))).toEqual({ type: 'work_item_labeled', labels: ['build it', 'small fix'], specId: SPEC, phaseId: PHASE, itemTypes: ['bug', 'chore'] })
    expect(trigger(build({ labels: ' \n ' }))).toEqual(['labels'])
  })
  test('the label of an item that is being built cannot start it, however it is written', () => {
    for (const labels of ['agent works', 'build it\nAgent  Works', 'AGENT WORKS']) expect([labels, trigger(build({ labels }))]).toEqual([labels, ['labels']])
    // with another action it is a label like any other
    expect(trigger(build({ labels: 'agent works', actionType: 'webhook', url: 'https://hooks.example.com/x', webhookAllowedHosts: 'hooks.example.com' }))).toEqual({ type: 'work_item_labeled', labels: ['agent works'] })
  })
  test('who may start it: nothing for everybody who edits, else the roles and the people; nobody is no choice', () => {
    expect(build().starterRoles).toEqual([...AUTOMATION_LABEL_STARTER_ROLES])
    expect(trigger(build({ starterRoles: ['admin', 'owner'], starterPeople: [ANN] }))).toMatchObject({ startedBy: { roles: ['owner', 'admin'], people: [ANN] } })
    expect(trigger(build({ starterRoles: [], starterPeople: [ANN] }))).toMatchObject({ startedBy: { roles: [], people: [ANN] } })
    // somebody by name beside every role: a guest
    expect(trigger(build({ starterPeople: [BOB] }))).toMatchObject({ startedBy: { roles: ['owner', 'admin', 'editor'], people: [BOB] } })
    expect(trigger(build({ starterRoles: [], starterPeople: [] }))).toEqual(['starterRoles'])
  })
  test('the limits of a day, items at once and the hours: left out, or in their ranges', () => {
    expect(limits(build())).toEqual({ maxCostUsdPerDay: undefined, maxAtOnce: undefined, hours: undefined })
    expect(limits(build({ maxCostUsdPerRun: '5', maxCostUsdPerDay: '25', maxAtOnce: '3', hoursOn: true, hoursFrom: '20:00', hoursTo: '06:00', hoursTimezone: ' Europe/London ' }))).toEqual({ maxCostUsdPerDay: 25, maxAtOnce: 3, hours: { from: '20:00', to: '06:00', timezone: 'Europe/London' } })
    // a day that holds no whole item would start none
    expect(limits(build({ maxCostUsdPerRun: '5', maxCostUsdPerDay: '4.99' }))).toEqual(['maxCostUsdPerDay'])
    // with another mistake in the same part: both are said at once
    expect(limits(build({ maxCostUsdPerRun: '5', maxCostUsdPerDay: '4', maxCostUsdPerMonth: '3', hoursOn: true, hoursFrom: '08:00', hoursTo: '08:00' }))).toEqual(['maxCostUsdPerDay', 'maxCostUsdPerMonth', 'hoursTo'])
    expect(limits(build({ maxCostUsdPerRun: '5', maxCostUsdPerDay: '5' }))).toMatchObject({ maxCostUsdPerDay: 5 })
    for (const bad of ['0', '-1', '1.5', String(AUTOMATION_LIMITS.maxAtOnce + 1), 'many']) expect([bad, limits(build({ maxAtOnce: bad }))]).toEqual([bad, ['maxAtOnce']])
    expect(limits(build({ hoursOn: true, hoursFrom: '08:00', hoursTo: '08:00' }))).toEqual(['hoursTo'])
    expect(limits(build({ hoursOn: true, hoursFrom: '' }))).toEqual(['hoursFrom'])
    expect(limits(build({ hoursOn: true, hoursTimezone: 'Mars/Olympus' }))).toEqual(['hoursTimezone'])
    // what stands in the fields of a switch that is off is not looked at
    expect(limits(build({ hoursOn: false, hoursFrom: '', hoursTimezone: 'Mars/Olympus' }))).toMatchObject({ hours: undefined })
  })
  test('an automation that does not build the item sends neither those limits nor who may start it, which the service refuses there', () => {
    const over: Partial<AutomationDraft> = { starterRoles: ['owner'], maxCostUsdPerDay: '25', maxAtOnce: '3', hoursOn: true }
    for (const other of [{ useTriggerWorkItem: false }, { triggerType: 'work_item_created' as const }, { actionType: 'agent_prompt' as const, agentInstructions: 'Read it.' }]) {
      const d = build({ ...over, ...other })
      expect(draftBuildsLabeledItems(d)).toBe(false)
      expect(limits(d)).toEqual({ maxCostUsdPerDay: undefined, maxAtOnce: undefined, hours: undefined })
      expect(trigger(d)).not.toHaveProperty('startedBy')
    }
  })
  test('one that was saved opens as it is, and saving something else keeps all of it', () => {
    const saved = {
      name: 'Build it',
      trigger: { type: 'work_item_labeled', labels: ['build it'], phaseId: PHASE, itemTypes: ['bug'], startedBy: { roles: ['owner'], people: [ANN, BOB] } },
      action: { type: 'cloud_task', prompt: 'Build the item.', useTriggerWorkItem: true },
      restrictions: { ...DEFAULT_AUTOMATION_RESTRICTIONS, maxCostUsdPerRun: 5, maxCostUsdPerDay: 25, maxAtOnce: 2, hours: { from: '08:00', to: '18:00', timezone: 'Asia/Kolkata' } },
    } as unknown as Automation
    const again = sent({ ...draftOf(saved, ANN, 'UTC'), name: 'Build it now' })
    expect(again).toMatchObject({ name: 'Build it now', trigger: saved.trigger, restrictions: saved.restrictions })
  })
  test('as the second trigger, its fields have its number', () => {
    const d = build({ triggerType: 'work_item_created', labels: '' })
    d.moreTriggers = [{ ...triggerDraftOf({ type: 'work_item_labeled', labels: ['x'] }, 'UTC'), labels: '', starterRoles: [] }]
    expect(draftBuildsLabeledItems(d)).toBe(true)
    expect(sent(d)).toEqual(['triggers.1.labels', 'triggers.1.starterRoles'])
  })
  test('what the service refuses is shown at its field', () => {
    expect(fieldOfPath(['body', 'triggers', '0', 'startedBy', 'people', '1'])).toBe('starterRoles')
    expect(fieldOfPath(['body', 'triggers', '1', 'labels', '0'])).toBe('triggers.1.labels')
    expect(fieldOfPath(['body', 'restrictions', 'maxCostUsdPerDay'])).toBe('maxCostUsdPerDay')
    expect(fieldOfPath(['body', 'restrictions', 'maxAtOnce'])).toBe('maxAtOnce')
    expect(['from', 'to', 'timezone'].map((f) => fieldOfPath(['body', 'restrictions', 'hours', f]))).toEqual(['hoursFrom', 'hoursTo', 'hoursTimezone'])
  })
})

describe('the form', () => {
  test('the filters, who may start it and the limits are there for an automation that builds the item', () => {
    const html = form(build({ hoursOn: true }))
    for (const field of ['labels', 'specId', 'phaseId', 'itemTypes', 'starterRoles', 'maxCostUsdPerDay', 'maxAtOnce', 'hoursOn', 'hoursFrom', 'hoursTo', 'hoursTimezone']) expect([field, html.includes(`data-automation-field="${field}"`)]).toEqual([field, true])
    expect(textOf(html)).toContain('Phase 1')
    // with the hours off, their fields are away; without phases, so is their list
    const plain = form(build(), { phases: [] })
    for (const field of ['hoursFrom', 'phaseId']) expect([field, plain.includes(`data-automation-field="${field}"`)]).toEqual([field, false])
  })
  test('for one that does not build it, only the filters', () => {
    const html = form(build({ useTriggerWorkItem: false }))
    expect(html).toContain('data-automation-field="labels"')
    for (const field of ['starterRoles', 'maxCostUsdPerDay', 'maxAtOnce', 'hoursOn']) expect([field, html.includes(`data-automation-field="${field}"`)]).toEqual([field, false])
  })
  test('the people by name, each with a button of its own; whoever is chosen is not offered again, and one who left has no id shown', () => {
    const gone = '00000000-0000-4000-8000-0000000000b9'
    const html = form(build({ starterPeople: [BOB, gone] }))
    expect(html).toContain('aria-label="Remove Bob Admin"')
    expect(textOf(html)).toContain(en('specs.automations.editor.startedByGone'))
    expect(textOf(html)).not.toContain(gone)
    const offered = /<select[^>]*data-automation-add-starter[^>]*>.*?<\/select>/s.exec(html)![0]
    expect(offered).toContain('Ann Editor')
    expect(offered).not.toContain('Bob Admin')
  })
  test('only owners and admins change who may start it', () => {
    const part = (html: string) => /<fieldset[^>]*data-automation-field="starterRoles".*?<\/fieldset>/s.exec(html)![0]
    expect(part(form(build())).match(/disabled=""/g)).toBeNull()
    expect(part(form(build(), { canSetRisky: false })).match(/disabled=""/g)).toHaveLength(AUTOMATION_LABEL_STARTER_ROLES.length)
    // an editor still sets the limits
    expect(form(build(), { canSetRisky: false })).toMatch(/<input[^>]*data-automation-field="maxAtOnce"/)
    expect(form(build(), { canSetRisky: false })).not.toMatch(/<input[^>]*disabled=""[^>]*data-automation-field="maxAtOnce"/)
  })
  test('each problem says what to do', () => {
    const said = (over: Partial<AutomationDraft>, field: string) => textOf(form(build(over), { fields: [field as never] }))
    expect(said({ labels: '' }, 'labels')).toContain(en('specs.automations.editor.empty'))
    expect(said({ labels: 'agent works' }, 'labels')).toContain('“agent works” is the label an item has while the agent works on it')
    expect(said({ starterRoles: [] }, 'starterRoles')).toContain('Choose a role or a person.')
    expect(said({ maxCostUsdPerRun: '5', maxCostUsdPerDay: '1' }, 'maxCostUsdPerDay')).toContain('Write an amount from 5, which one run may cost, up to 100,000.')
    expect(said({ maxAtOnce: '99' }, 'maxAtOnce')).toContain('Write a whole number from 1 to 20.')
    expect(said({ hoursOn: true, hoursTo: '08:00' }, 'hoursTo')).toContain('The hours begin and end at the same time.')
    expect(said({ hoursOn: true, hoursTimezone: 'Mars/Olympus' }, 'hoursTimezone')).toContain('Mars/Olympus')
  })
})

describe('the trigger in words', () => {
  const t = (key: string, values?: Record<string, string | number>): string => en(key, values)
  const words = (trigger: AutomationTrigger) => {
    const w = triggerWords(trigger, 'en', t)
    return t(w.key, w.values)
  }
  test('one label, several, and the kinds of item', () => {
    expect(words({ type: 'work_item_labeled', labels: ['build it'] })).toBe('A work item gets the label “build it”')
    expect(words({ type: 'work_item_labeled', labels: ['build it', 'small fix'] })).toBe('A work item gets one of the labels “build it”, “small fix”')
    expect(words({ type: 'work_item_labeled', labels: ['build it'], itemTypes: ['bug', 'chore'] })).toBe('A work item gets the label “build it” (Bug, Chore)')
    expect(hasTriggerWorkItem('work_item_labeled')).toBe(true)
  })
})

describe('the marks of a form that could not be saved', () => {
  const wrong = build({ labels: 'agent works', starterRoles: [], hoursOn: true, hoursFrom: '08:00', hoursTo: '08:00' })
  const marked = sent(wrong)

  test('a field that is right again loses its mark at once, the others keep theirs', () => {
    expect(marked).toEqual(['labels', 'starterRoles', 'hoursTo'])
    if (!Array.isArray(marked)) return
    const labels = { ...wrong, labels: 'build it' }
    expect(stillWrong(marked, wrong, labels)).toEqual(['starterRoles', 'hoursTo'])
    // wrong in another way is still wrong
    expect(stillWrong(marked, wrong, { ...wrong, labels: '' })).toEqual(marked)
    const hours = { ...labels, hoursTo: '18:00' }
    expect(stillWrong(['starterRoles', 'hoursTo'], labels, hours)).toEqual(['starterRoles'])
    expect(stillWrong(['starterRoles'], hours, { ...hours, starterPeople: [ANN] })).toEqual([])
    // the hours switched off: there is nothing to repair any more
    expect(stillWrong(['hoursTo'], labels, { ...labels, hoursOn: false })).toEqual([])
  })

  test('what only the server found keeps its mark until the next save, and nothing new is marked while a person writes', () => {
    const right = build()
    expect(stillWrong(['name'], right, { ...right, prompt: 'Build it well.' })).toEqual(['name'])
    expect(stillWrong([], right, wrong)).toEqual([])
    expect(stillWrong(['name'], right, wrong)).toEqual(['name'])
  })
})
