/** What the page Alerts and incidents says and asks (AUT-6): its address, a sentence for each thing that can happen, and why something was refused. */
import { describe, expect, test } from 'bun:test'
import { INCIDENT_CAUSES, INCIDENT_EVENTS, INCIDENT_REPAIR_STATES, INCIDENT_STATES, INCIDENT_WHYS, type IncidentAgent, type IncidentRow, type IncidentTime } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { askedOf, incidentPath, incidentsPath, placeOf, setUpPath } from '../address'
import { FIELD_KEYS, incidentProblem, type IncidentField } from '../problems'
import { alarmsWord, CAUSE_KEYS, eventWords, isAtWork, minutesAfter, repairWord, rowWords, setUpRows, STATE_KEYS, timeWord, toolWord, whyWord } from '../words'

const t = i18n.t.bind(i18n)
setupI18n()
const id = (n: number) => `01890000-0000-7000-8000-${String(n).padStart(12, '0')}`
const AT = '2026-12-01T03:02:00.000Z'
/** No key and no empty place shows. */
const isSentence = (words: string) => words !== '' && !words.includes('web.') && !words.includes('{{') && !/ {2}| \.$/.test(words)
const refused = (status: number, code: string, details: Record<string, unknown> = {}) => Object.assign(new Error(code), { status, code, details, requestId: 'req_1' })

describe('the address', () => {
  test('has what is searched, one incident or the form, and gives it back', () => {
    expect(incidentsPath('acme dev', { state: 'open', query: 'a & b=ü' })).toBe('/o/acme%20dev/agents/incidents?state=open&query=a+%26+b%3D%C3%BC')
    expect(askedOf('?state=open&query=a+%26+b%3D%C3%BC')).toEqual({ state: 'open', query: 'a & b=ü' })
    expect([incidentsPath('acme'), incidentPath('acme', id(1)), setUpPath('acme'), setUpPath('acme', id(2))]).toEqual([
      '/o/acme/agents/incidents', `/o/acme/agents/incidents/${id(1)}`, '/o/acme/agents/incidents/set-up', `/o/acme/agents/incidents/set-up/${id(2)}`,
    ])
    expect([placeOf(''), placeOf(id(1).toUpperCase()), placeOf('set-up'), placeOf(`set-up/${id(2)}/`)]).toEqual([{ kind: 'list' }, { kind: 'incident', id: id(1) }, { kind: 'add' }, { kind: 'change', id: id(2) }])
  })
  test('what nobody could have chosen leads nowhere, or is as if it did not stand there', () => {
    for (const rest of ['x', '12', `${id(1)}/x`, 'set-up/x', `set-up/${id(2)}/x`, '../settings', 'Set-Up']) expect(placeOf(rest), rest).toEqual({ kind: 'nothing' })
    expect(askedOf('?state=broken')).toEqual({ state: 'all', query: '' })
    expect(askedOf(`?query=${'x'.repeat(500)}`).query).toHaveLength(200)
  })
})

describe('the words', () => {
  test('each state, cause, reason, step of a repair and event has a sentence of its own', () => {
    const entry = (over: Partial<IncidentTime>): IncidentTime => ({ at: AT, kind: 'alarm', text: 'High 5xx rate', source: null, by: { userId: id(5), displayName: 'Olivia Owner' }, why: null, ...over })
    const groups = [
      INCIDENT_STATES.map((one) => t(STATE_KEYS[one])), INCIDENT_CAUSES.map((one) => t(CAUSE_KEYS[one])), INCIDENT_WHYS.map((one) => whyWord(t, one)), INCIDENT_REPAIR_STATES.map((one) => repairWord(t, one)),
      INCIDENT_EVENTS.map((kind) => eventWords(t, entry({ kind, why: kind === 'repair_ended' ? 'closed' : null }))),
    ]
    for (const group of groups) {
      expect(group.filter((words) => !isSentence(words))).toEqual([])
      expect(new Set(group).size).toBe(group.length)
    }
    for (const why of INCIDENT_WHYS) for (const kind of ['not_looked', 'failed'] as const) expect(eventWords(t, entry({ kind, why, text: null }))).toContain(whyWord(t, why))
    for (const why of INCIDENT_REPAIR_STATES) expect(isSentence(eventWords(t, entry({ kind: 'repair_ended', why })))).toBe(true)
  })
  test('an account that is gone has a word, and nobody who writes a log turns the line around', () => {
    expect(eventWords(t, { kind: 'said', text: null, by: { userId: id(5), displayName: null }, why: null })).toMatch(/^Somebody /)
    expect(eventWords(t, { kind: 'found', text: 'one\u202Etwo', by: null, why: null })).not.toContain('\u202E')
    expect(eventWords(t, { kind: 'found', text: '{{name}} $t(web.incidents.title)', by: null, why: null })).toBe('{{name}} $t(web.incidents.title)')
    expect(eventWords(t, { kind: 'alarm', text: 'down\u202E', by: null, why: null })).not.toContain('\u202E')
    expect(rowWords(t, { state: 'reported', why: null, found: true, cause: 'a\u202Eb' })).not.toContain('\u202E')
  })
  test('a row says the cause, that it is not known, why nobody looked, or how far the agent is', () => {
    const says = (over: Partial<IncidentRow>) => rowWords(t, { state: 'reported', why: null, found: null, cause: null, ...over })
    expect(says({ found: true, cause: '#209 opens a connection for each request' })).toBe('Most likely: #209 opens a connection for each request')
    expect(says({ found: false, cause: 'perhaps the network' })).not.toContain('perhaps')
    expect(says({ state: 'not_looked', why: 'budget' })).toBe(whyWord(t, 'budget'))
    expect(says({ state: 'failed', why: null, found: true, cause: 'x' })).toBe(whyWord(t, 'thread_failed'))
    // an older report stands while the agent looks at something new
    expect(says({ state: 'looking', found: true, cause: 'x' })).toBe('Most likely: x')
    expect(says({ state: 'looking' })).toBe(t(STATE_KEYS.looking))
  })
  test('how many alarms, one and more, in one thread', () => {
    expect([1, 2, 1_200].map((times) => alarmsWord(t, { times, state: 'reported' }))).toEqual(['1 alarm, one thread', '2 alarms, one thread', '1,200 alarms, one thread'])
    expect(alarmsWord(t, { times: 3, state: 'not_looked' })).toBe('3 alarms')
  })
  test('the time, with its day when that is not today', () => {
    const now = Date.parse('2026-12-01T09:00:00.000Z')
    expect(timeWord(AT, now, 'en-US', 'UTC')).toMatch(/^3:02\sAM$/)
    expect(timeWord(AT, now + 86_400_000, 'en-US', 'UTC')).toMatch(/^Dec 1, 2026, 3:02\sAM$/)
    // the same moment is yesterday somewhere else
    expect(timeWord(AT, now, 'en-US', 'America/Los_Angeles')).toMatch(/^Nov 30, 2026, 7:02\sPM$/)
    const after = (seconds: number) => minutesAfter(t, new Date(Date.parse(AT) + seconds * 1_000).toISOString(), AT)
    expect([after(0), after(20), after(60), after(240), after(181 * 60), after(-60), minutesAfter(t, 'x', AT)]).toEqual([
      t('web.incidents.withinAMinute'), t('web.incidents.withinAMinute'), '1 minute after the alarm', '4 minutes after the alarm', null, null, null,
    ])
  })
  test('the page looks again soon only while something moves', () => {
    expect(INCIDENT_STATES.filter((state) => isAtWork({ state, repair: null }))).toEqual(['waiting', 'looking'])
    expect(INCIDENT_REPAIR_STATES.filter((repair) => isAtWork({ state: 'reported', repair }))).toEqual(['asked', 'working'])
  })
})

describe('the card of an agent', () => {
  const agent: IncidentAgent = {
    id: id(1), version: 3, name: 'Night watch', isOn: true, projects: [{ id: id(2), key: 'SHOP', name: 'Web shop' }], otherProjects: 0, tools: ['grafana', 'own'], severities: ['critical'], services: [], environments: ['production'], workspace: null,
    repositories: [{ id: id(3), name: 'shop/web' }], sources: ['grafana'], readCommands: ['kubectl logs', 'kubectl get'], secrets: ['KUBE'], note: null, tell: 'channel', tells: '#incidents', roomId: id(4), mayRepair: true, budgetUsd: 3, perDay: 20,
    timeZone: 'Europe/Berlin', actsFor: null, problem: null, problemAt: null, today: 0, mayManage: true,
  }
  const says = (over: Partial<IncidentAgent> = {}) => Object.fromEntries(setUpRows(t, { ...agent, ...over }).map((row) => [row.name, row.says]))
  test('says from where alarms come, what it reads and whom it tells', () => {
    const rows = says()
    for (const words of Object.values(rows)) expect(isSentence(words), words).toBe(true)
    expect(rows.alarms).toContain('Grafana')
    expect(rows.alarms).toContain(toolWord(t, 'own'))
    expect(rows.alarms).toContain('critical')
    expect([rows.projects, rows.code]).toEqual(['Web shop', 'shop/web'])
    expect(rows.reads).toContain('grafana and 2 commands')
    expect(rows.tells).toContain('#incidents')
  })
  test('has words for whatever is missing', () => {
    const rows = says({ tools: [], severities: [], environments: [], repositories: [], sources: [], readCommands: [], projects: [], otherProjects: 2, tells: null, mayRepair: false })
    for (const words of Object.values(rows)) expect(isSentence(words), words).toBe(true)
    expect(rows.projects).toContain('2')
    expect(rows.tells).toBe(whyWord(t, 'channel_gone'))
    expect(says({ tell: 'nobody', tells: null, roomId: null }).tells).toBe(t('web.incidents.setUp.nobody'))
    // the signs that turn a line around are shown and turn nothing
    const turned = says({ severities: ['a\u202Eb'], sources: ['c\u202Ed'], repositories: [{ id: id(3), name: 'e\u202Ef' }], projects: [{ id: id(2), key: 'S', name: 'g\u202Eh' }] })
    expect(Object.values(turned).join(' ')).not.toContain('\u202E')
    expect(says({ tell: 'webhook', tells: 'hooks.example.test', roomId: null }).tells).toContain('hooks.example.test')
  })
})

describe('why something was refused', () => {
  const words = (error: unknown) => {
    const { key, values } = incidentProblem(error)
    return t(key, values ?? {})
  }
  test('each has a sentence', () => {
    const reasons = ['changed', 'name_taken', 'looks', 'asks', 'agent_gone', 'no_thread', 'draft_changed', 'no_draft', 'repair_there', 'no_repair', 'tells_nobody', 'one_nobody_knows']
    const all = [
      ...reasons.map((reason) => refused(409, 'conflict', { reason })), refused(403, 'feature_disabled', { flag: 'cloud.incident_agent' }), refused(403, 'feature_disabled', { flag: 'cloud.start_outside' }), refused(402, 'quota_exceeded'),
      refused(422, 'limit_reached', { limit: 'incident_agents', max: 20 }), refused(422, 'limit_reached', { limit: 'threads' }), refused(400, 'validation_failed'), refused(413, 'payload_too_large'), refused(403, 'forbidden'),
      refused(404, 'not_found'), refused(429, 'rate_limited'), refused(503, 'unavailable'), refused(500, 'internal'), new Error('x'), null,
    ]
    for (const error of all) expect(isSentence(words(error)), `${words(error)} ${JSON.stringify(error)}`).toBe(true)
    expect(words(refused(422, 'limit_reached', { limit: 'incident_agents', max: 20 }))).toContain('20')
  })
  test('the switch that went off, and what is old, are told apart', () => {
    expect(incidentProblem(refused(403, 'feature_disabled', { flag: 'cloud.incident_agent' })).isOff).toBe(true)
    expect(incidentProblem(refused(403, 'feature_disabled', { flag: 'cloud.start_outside' })).isOff).toBeUndefined()
    expect(incidentProblem(refused(409, 'conflict', { reason: 'draft_changed' })).isOld).toBe(true)
    expect(incidentProblem(refused(429, 'rate_limited')).isOld).toBeUndefined()
  })
  test('a field of the form is named', () => {
    const at = (path: string) => incidentProblem(refused(400, 'validation_failed', { errors: [{ path, message: 'x' }] })).field
    expect(['body.name', 'body.projectIds.0', 'tell.address', 'body.tell.roomId', 'severities.2', 'body.readCommands.1', 'budgetUsd', 'somewhere', 'names'].map(at)).toEqual([
      'name', 'projectIds', 'address', 'roomId', 'words', 'readCommands', 'budgetUsd', undefined, undefined,
    ])
    for (const field of Object.keys(FIELD_KEYS) as IncidentField[]) expect(isSentence(t(FIELD_KEYS[field])), field).toBe(true)
  })
})
