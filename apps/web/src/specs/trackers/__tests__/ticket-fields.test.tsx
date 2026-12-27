/** The fields that a tracker wants of a new ticket, rendered with `react-dom/server`; the browser runs them in `e2e/specs/specs-plan-tickets.e2e.ts`. */
import { describe, expect, test } from 'bun:test'
import type { TicketField } from '@nexgile/platform-client'
import { render as html } from '../../__tests__/fixtures'
import { TicketFieldsForm } from '../TicketFieldsForm'
import { missingOf, onlyFor, say, valueOf, valuesOf } from '../ticket-fields-model'
import type { TicketFieldsForm as Form } from '../use-ticket-fields'

const types = [{ id: '10', name: 'Epic' }, { id: '11', name: 'Story' }, { id: '13', name: 'Sub-task' }]
const field = (over: Partial<TicketField> & Pick<TicketField, 'id' | 'kind'>): TicketField => ({ name: over.id, required: true, types: ['10', '11', '13'], options: [], value: [], ...over })
const options = (...names: string[]) => names.map((name, at) => ({ id: String(at + 1), name }))
const cost = field({ id: 'cost', name: 'Cost centre', kind: 'choice', options: options('4100 Sales', '4200 Service') })
const labels = field({ id: 'labels', name: 'Labels', kind: 'words', types: ['11'] })
const parts = field({ id: 'components', name: 'Components', kind: 'choices', required: false, types: ['11'], options: options('Checkout', 'Search') })
const other = field({ id: 'sla', name: 'Service level', kind: 'other' })

describe('what a person says', () => {
  test('counts for every type that wants the field; single words go apart, and what is empty stays out', () => {
    let said = say([], cost, ['2'])
    said = say(said, labels, [' shop, , web '])
    expect(valuesOf([cost, labels, parts, other], said)).toEqual({ 10: { cost: ['2'] }, 11: { cost: ['2'], labels: ['shop', 'web'] }, 13: { cost: ['2'] } })
    // a type with no value is there, so that the server forgets what was said before
    expect(valuesOf([parts], [])).toEqual({ 11: {} })
  })

  test('what was said the last time stands until it is changed or cleared', () => {
    const before = { ...cost, value: ['1'] }
    expect(valueOf(before, [])).toEqual(['1'])
    expect(valueOf(before, say([], before, []))).toEqual([])
    expect(missingOf([before, labels, other], [])).toEqual([labels])
    expect(missingOf([before, labels], [...say([], before, []), ...say([], labels, [' , '])])).toEqual([before, labels])
  })

  test('it stays when another type is chosen, as far as the field has it there', () => {
    const said = say([], cost, ['2'])
    expect(valueOf({ ...cost, types: ['10', '12'] }, said)).toEqual(['2'])
    expect(valueOf({ ...cost, types: ['12'], options: options('4100 Sales') }, said)).toEqual([])
    // the same field asks for something else for another type: each keeps its own
    const story = { ...cost, types: ['11'], options: options('A', 'B') }
    const both = say(say([], { ...cost, types: ['10'] }, ['1']), story, ['2'])
    expect([valueOf({ ...cost, types: ['10'] }, both), valueOf(story, both)]).toEqual([['1'], ['2']])
  })

  test('a field is named with its types where not all have it', () => {
    expect([onlyFor(cost, types), onlyFor(labels, types), onlyFor({ types: ['10', '11'] }, types)]).toEqual([[], ['Story'], ['Epic', 'Story']])
  })
})

describe('the form', () => {
  const form = (over: Partial<Form> = {}): Form => ({ state: 'there', fields: [], value: one => one.value, say: () => {}, isMissing: () => false, refused: 0, check: () => ({}), again: () => {}, ...over })
  const show = (over: Partial<Form>) => html(<TicketFieldsForm kind="jira" form={form(over)} types={types} disabled={false} />)

  test('the wanted ones are open; the others stand behind their names, and open when they had a value', () => {
    const out = show({ fields: [cost, labels, parts, other] })
    expect(out).toContain('Required in Jira')
    expect(out).toContain('4200 Service')
    expect(out).toContain('Only for: Story. Put a comma between two of them.')
    expect(out).toContain('Jira also requires “Service level”, which cannot be filled in here. Ask whoever looks after the project to give it a default in Jira.')
    expect(out).toMatch(/<details data-ticket-fields-more="1"><summary>Optional: Components/)
    expect(show({ fields: [{ ...parts, value: ['1'] }] })).toMatch(/<details open="" data-ticket-fields-more="1">/)
  })

  test('each kind has its input, and a missing one says so', () => {
    const out = show({
      fields: [field({ id: 'day', kind: 'date', value: ['2027-01-31'] }), field({ id: 'n', kind: 'number' }), field({ id: 't', kind: 'text' }), field({ id: 'p', kind: 'person', options: options('Ada') }), { ...parts, required: true }, cost],
      isMissing: one => one.id === 'cost' || one.id === 'components',
    })
    expect(out).toMatch(/type="date"[^>]*value="2027-01-31"/)
    expect(out).toMatch(/type="number" step="any"/)
    expect(out.match(/type="checkbox"/g)).toHaveLength(2)
    expect(out.match(/Without this, no ticket is made\./g)).toHaveLength(2)
    expect(out.match(/aria-invalid="true"/g)).toHaveLength(1)
    // a filter only where there are many
    expect(out).not.toContain('type="search"')
    expect(show({ fields: [{ ...parts, options: options(...'abcdefghi') }] })).toContain('aria-label="Find in Components"')
  })

  test('a tracker that wants nothing takes no room, and one that does not answer keeps nobody waiting', () => {
    expect(show({})).toBe('<div class="ticket-fields" data-ticket-fields="there"><div role="status"></div></div>')
    expect(show({ state: 'reading' })).toContain('Looking up which fields Jira requires…')
    expect(show({ state: 'failed' })).toContain('You can go on all the same')
  })
})
