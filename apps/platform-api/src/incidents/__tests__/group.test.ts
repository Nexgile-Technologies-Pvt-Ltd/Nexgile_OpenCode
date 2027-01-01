import { describe, expect, test } from 'bun:test'
import { INCIDENT_TIMES } from '../env.ts'
import { hears } from '../gather.ts'
import { groupAlarms, type NewAlarm, type OpenIncident } from '../group.ts'

const NOW = Date.parse('2026-12-28T03:02:00Z')
const MINUTE = 60_000
const alarm = (itemId: string, service: string | null = 'checkout', more: Partial<NewAlarm> = {}): NewAlarm => ({ itemId, service, environment: 'production', isMany: false, beganAt: NOW, ...more })
const incident = (id: string, service: string | null = 'checkout', more: Partial<OpenIncident> = {}): OpenIncident => ({ id, service, environment: 'production', isStorm: false, createdAt: NOW - 30 * MINUTE, lastAlarmAt: NOW - 20 * MINUTE, overAt: null, ...more })
const group = (alarms: NewAlarm[], incidents: OpenIncident[] = []) => groupAlarms(alarms, incidents, NOW, INCIDENT_TIMES)

describe('one incident is one thread', () => {
  test('one alarm is one incident', () => expect(group([alarm('a')])).toEqual({ joins: [], begins: [{ itemIds: ['a'], isStorm: false }] }))
  test('alarms of one service in one environment are one, however its name is written', () =>
    expect(group([alarm('a', 'Payment service'), alarm('b', 'payment-service'), alarm('c', 'PAYMENT_SERVICE', { environment: ' Production' })]).begins).toEqual([{ itemIds: ['a', 'b', 'c'], isStorm: false }]))
  test('two services are two; the same one in two environments too', () => {
    expect(group([alarm('a'), alarm('b', 'search')]).begins).toHaveLength(2)
    expect(group([alarm('a'), alarm('b', 'checkout', { environment: 'staging' })]).begins).toHaveLength(2)
  })
  test('sixty services at once are one storm, in the order in which they began', () => {
    const many = Array.from({ length: 60 }, (_, n) => alarm(`i${String(n).padStart(2, '0')}`, `service-${n}`, { beganAt: NOW - n * 1_000 }))
    const { begins, joins } = group(many)
    expect([begins.length, joins.length, begins[0]!.isStorm, begins[0]!.itemIds.length, begins[0]!.itemIds[0]]).toEqual([1, 0, true, 60, 'i59'])
  })
  test('the third one within ten minutes makes a storm of the newest incident', () => {
    const open = [incident('old', 'a', { createdAt: NOW - 8 * MINUTE }), incident('new', 'b', { createdAt: NOW - 2 * MINUTE })]
    expect(group([alarm('x', 'c')], open)).toEqual({ joins: [{ incidentId: 'new', itemIds: ['x'], becomesStorm: true }], begins: [] })
    expect(group([alarm('x', 'c')], [incident('old', 'a'), incident('older', 'b')]).begins).toHaveLength(1)
  })
  test('"many alarms at once" is a storm by itself', () => expect(group([alarm('m', null, { isMany: true })]).begins).toEqual([{ itemIds: ['m'], isStorm: true }]))
  test('while a storm goes on everything belongs to it; ten minutes after its last alarm not any more', () => {
    const storm = (minutes: number) => incident('s', 'a', { isStorm: true, lastAlarmAt: NOW - minutes * MINUTE })
    expect(group([alarm('x', 'c'), alarm('y', 'd')], [storm(9)]).joins).toEqual([{ incidentId: 's', itemIds: ['x', 'y'], becomesStorm: false }])
    expect(group([alarm('x', 'c')], [storm(11)]).begins).toHaveLength(1)
  })
})

describe('what comes later', () => {
  test('the same service joins what goes on, or was over less than an hour ago', () => {
    expect(group([alarm('x')], [incident('i')]).joins).toEqual([{ incidentId: 'i', itemIds: ['x'], becomesStorm: false }])
    expect(group([alarm('x')], [incident('i', 'checkout', { overAt: NOW - 59 * MINUTE })]).joins).toHaveLength(1)
    expect(group([alarm('x')], [incident('i', 'checkout', { overAt: NOW - 61 * MINUTE })])).toEqual({ joins: [], begins: [{ itemIds: ['x'], isStorm: false }] })
  })
  test('of two it could join it takes the newer one', () =>
    expect(group([alarm('x')], [incident('older', 'checkout', { createdAt: NOW - 50 * MINUTE }), incident('newer')]).joins[0]!.incidentId).toBe('newer'))
  test('one without a service joins no incident of a service, but one of its kind that has just begun', () => {
    expect(group([alarm('x', null)], [incident('i')]).begins).toHaveLength(1)
    expect(group([alarm('x', null)], [incident('i', null, { createdAt: NOW - MINUTE })]).joins).toEqual([{ incidentId: 'i', itemIds: ['x'], becomesStorm: false }])
    expect(group([alarm('x', null)], [incident('i', null)]).begins).toHaveLength(1)
  })
  test('nothing is nothing', () => expect(group([], [incident('i')])).toEqual({ joins: [], begins: [] }))
})

describe('which alarms an agent hears', () => {
  const since = new Date('2027-01-01T03:00:00Z')
  const agent = { isOn: true, onSince: since, projectIds: ['shop'], tools: ['grafana'], severities: ['Critical'], services: ['payment-service'], environments: ['production'] } as Parameters<typeof hears>[0]
  const seen = { tool: 'grafana', severity: 'critical ', service: 'Payment Service', environment: 'Production', isMany: false, lastAt: since } as Parameters<typeof hears>[2]
  test('the one that fits all that was chosen, however it is written', () => expect(hears(agent, 'shop', seen)).toBe(true))
  test.each([
    ['another project', 'billing', {}, {}], ['another tool', 'shop', {}, { tool: 'datadog' }], ['another severity', 'shop', {}, { severity: 'warning' }], ['another service', 'shop', {}, { service: 'search' }],
    ['another environment', 'shop', {}, { environment: 'staging' }], ['no severity', 'shop', {}, { severity: null }], ['no service', 'shop', {}, { service: null }], ['no environment', 'shop', {}, { environment: null }],
    ['the last time was before it was turned on', 'shop', {}, { lastAt: new Date(since.getTime() - 1) }], ['it is turned off', 'shop', { isOn: false }, {}],
  ])('not: %s', (_, project, ofAgent, ofAlarm) => expect(hears({ ...agent, ...ofAgent }, project, { ...seen, ...ofAlarm } as typeof seen)).toBe(false))
  test('"many alarms at once" is about all of them: every agent of its project that is on hears it', () => {
    const many = { ...seen, isMany: true, severity: null, service: null, environment: null }
    expect([hears(agent, 'shop', many), hears(agent, 'billing', many), hears({ ...agent, isOn: false }, 'shop', many)]).toEqual([true, false, false])
  })
  test('nothing chosen: every alarm of its projects', () => expect(hears({ ...agent, tools: [], severities: [], services: [], environments: [] }, 'shop', { ...seen, tool: 'sentry', severity: null, service: null, environment: null })).toBe(true))
})
