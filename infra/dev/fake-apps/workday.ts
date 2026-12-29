/**
 * A made-up Workday (CNX-9, #2017): the people and the units of one company, their absences with whoever has to approve them, and its reports.
 *
 * What goes wrong with people's time goes wrong here too. A request for time off is a business process, and it is made as often as it is asked for as
 * long as the day has room: two half days fit into one. A day on which nobody works is taken as well, when somebody asks for it. The state shows each
 * request and each entry, so a test can count them. The birth date comes along with a person, and what somebody earns is refused.
 *
 * Sources: `guide` at the end of this file. Where a document leaves something open, the code says `Not documented` and takes the stricter way.
 */
import { createPublicKey, generateKeyPairSync, type KeyObject } from 'node:crypto'
import { BadCommand, formOf, isRecord, jsonOf, mediaType, onlyFields, partsOf, personOf, textIn, uuidOf, type Answer, type AppCall, type AppService, type Around, type Input, type Person } from './core.ts'
import { DeskSignIn, maybeText, plainText } from './desk.ts'
import { readJwt, signedBy } from './oauth.ts'

export const DEV_WORKDAY = { clientId: 'made-up-workday-client', clientSecret: 'made-up-workday-secret', tenant: 'acme_dpt1', host: 'wd2-impl-services1.workday.com', pages: 'impl.workday.com', account: 'ISU_Nexgile_Agents' } as const
/** The functional areas with which a program is registered ("Scope (Functional Areas)"). */
export const WORKDAY_AREAS = ['Staffing', 'Organizations and Roles', 'Time Off and Leave', 'System'] as const
type Area = (typeof WORKDAY_AREAS)[number]

const COMMUNITY = 'https://community.workday.com/sites/default/files/file-hosting/restapi/index.html'
const RAAS = 'https://doc.workday.com/admin-guide/en-us/reporting-and-analytics/custom-reports-and-analytics/reports-as-a-service-raas-'
const JWT_GRANT = 'urn:ietf:params:oauth:grant-type:jwt-bearer'
const DAY = 86_400_000
/** The company lives by the clock of California. */
const BEHIND_UTC = 7 * 3_600_000

/** A Workday ID (WID), which is the same after each start. */
export const wid = (of: string): string => uuidOf(`workday/${of}`).replaceAll('-', '')
export const workdayPerson = (key: string): string => wid(`worker/${key}`)

interface Ref { id: string; descriptor: string }
const ref = (id: string, descriptor: string): Ref => ({ id, descriptor })
interface Worker { key: string; id: string; name: string; mail: string; title: string; unit: string; phone: string; born: string; since: string; positions: Ref[]; vacation: number }
interface Unit { key: string; id: string; name: string; code: string; leader: string | null }
interface Kind { key: string; id: string; name: string; category: Ref; unit: 'Days' | 'Hours'; daily: number; plan: Ref | null; reasons: Ref[]; byPosition?: true }
interface Entry { person: string; kind: Kind; date: string; quantity: number; status: string; comment: string | null; event: string | null }
interface Leave { id: string; person: string; first: string; last: string | null; status: string }
interface Event { id: string; type: Ref; about: string; by: Ref; at: number; done: number | null; status: string; from: string; comments: Array<{ person: Ref; comment: string; at: number }>; part: string | null }

/** Numbers that Workday has given, the same in every company. */
const CATEGORY = { timeOff: ref('17bd6531c90c100016d4b06f2b8a07ce', 'Time Off'), leave: ref('17bd6531c90c100016d74f8dfae007d0', 'Leave of Absence') } as const
const SUBMIT = 'd9e4223e446c11de98360015c5e6daf6'
const reasons = (...names: string[]): Ref[] => names.map((name) => ref(wid(`reason/${name}`), name))
const KINDS: readonly Kind[] = [
  { key: 'vacation', name: 'Vacation', category: CATEGORY.timeOff, unit: 'Days', daily: 1, plan: ref(wid('plan/vacation'), 'Vacation Plan'), reasons: [], byPosition: true },
  { key: 'sick', name: 'Sick', category: CATEGORY.timeOff, unit: 'Days', daily: 1, plan: null, reasons: [] },
  { key: 'special', name: 'Special Leave', category: CATEGORY.timeOff, unit: 'Days', daily: 1, plan: null, reasons: reasons('Wedding', 'Moving house') },
  { key: 'overtime', name: 'Overtime Reduction', category: CATEGORY.timeOff, unit: 'Hours', daily: 8, plan: ref(wid('plan/overtime'), 'Overtime Account'), reasons: [] },
  { key: 'parental', name: 'Parental Leave', category: CATEGORY.leave, unit: 'Days', daily: 1, plan: null, reasons: [] },
].map((one) => ({ ...one, id: wid(`kind/${one.key}`) }) as Kind)
const REQUEST = ref(wid('type/request-time-off'), 'Request Time Off')
const TYPES: readonly Ref[] = [REQUEST, ...['Hire', 'Change Job', 'Termination', 'Propose Compensation Change'].map((name) => ref(wid(`type/${name}`), name))]

/** An error in the shape of the API: `{ "error": "…", "errors": [{ "error": "…", "code": "S22" }] }`. */
class No extends Error {
  constructor(readonly status: number, readonly code: string | null, message: string, readonly headers: Record<string, string> = {}) {
    super(message)
  }
}
const invalid = (code: string, message: string) => new No(400, code, message)
const notThere = () => new No(404, 'S21', 'resource not found')
const noRight = () => new No(403, 'S22', 'permission denied')

const dayOf = (at: number): string => new Date(at).toISOString().slice(0, 10)
const isDay = (text: string): boolean => /^\d{4}-\d\d-\d\d$/.test(text) && !Number.isNaN(Date.parse(text)) && dayOf(Date.parse(text)) === text
const isFree = (day: string): boolean => [0, 6].includes(new Date(day).getUTCDay())
const daysBetween = (from: string, to: string): string[] => { const all = []; for (let at = Date.parse(from); at <= Date.parse(to); at += DAY) all.push(dayOf(at)); return all }
/** With the clock of the company: "2027-03-31T02:00:00.000-07:00". */
const stamp = (at: number): string => new Date(at - BEHIND_UTC).toISOString().replace('Z', '-07:00')

/** The program itself, for which an administrator has made an integration system user. It works nowhere. */
const ISU: Person = { key: 'isu', name: DEV_WORKDAY.account, email: 'isu@acme.test', outside: false }

export function createWorkday(around: Around): AppService {
  const { now, limits } = around
  const signIn = new DeskSignIn(now, { system: 'workday', title: 'Workday', clientId: DEV_WORKDAY.clientId, clientSecret: DEV_WORKDAY.clientSecret, scopes: ['all'], between: ' ', lasts: 14_400, itself: null })
  let workers: Worker[] = []
  let units: Unit[] = []
  let entries: Entry[] = []
  let leaves: Leave[] = []
  let events: Event[] = []
  let areas = new Set<Area>(WORKDAY_AREAS)
  let certificates: KeyObject[] = []
  let overtime = 12.5
  let late = 0
  let rows: number | null = null
  let others = 130
  let count = 0

  const time = () => now().getTime()
  const today = () => dayOf(time())
  const newId = (of: string) => wid(`${of}/${++count}`)
  const workerRef = ({ id, name }: Worker): Ref => ref(id, name)
  const unitOf = (key: string): Unit => units.find((one) => one.key === key)!
  const worker = (id: string): Worker => { const one = workers.find((each) => each.id === id); if (!one) throw notThere(); return one }
  const workerMeant = (value: unknown): Worker => {
    const text = String(value).toLowerCase()
    const found = workers.find((one) => one.key === text || one.id === text || one.name.toLowerCase() === text)
    if (!found) throw new BadCommand(`person is one of ${workers.map(({ key }) => key).join(', ')}`)
    return found
  }
  const leaderOf = (one: Worker): Worker | null => { const { leader } = unitOf(one.unit); return leader === null || leader === one.key ? null : workers.find(({ key }) => key === leader)! }

  function hired(key: string, name: string, mail: string, title: string, unit: string, more: Partial<Worker> = {}): Worker {
    const one: Worker = { key, id: workdayPerson(key), name, mail, title, unit, phone: `+49 221 5550${String(100 + workers.length)}`, born: '1988-04-12', since: '2023-04-01', positions: [ref(wid(`position/${key}`), title)], vacation: 30, ...more }
    workers.push(one)
    return one
  }
  function begin(type: Ref, about: Worker, by: Ref, more: Partial<Event> = {}): Event {
    const event: Event = { id: newId('event'), type, about: about.id, by, at: time(), done: null, status: 'In Progress', from: today(), comments: [], part: null, ...more }
    events.push(event)
    return event
  }
  function ends(event: Event, status: string): void {
    Object.assign(event, { status, done: time() })
    const mine = entries.filter((one) => one.event === event.id)
    if (status === 'Successfully Completed') for (const one of mine) one.status = 'Approved'
    else entries = entries.filter((one) => one.event !== event.id)
  }

  function reset(): void {
    signIn.reset()
    ;[workers, units, entries, leaves, events, certificates] = [[], [], [], [], [], []]
    ;[areas, overtime, late, rows, others, count] = [new Set(WORKDAY_AREAS), 12.5, 0, null, 130, 0]
    units = [['company', 'Acme', 'SUP-1', 'olivia'], ['repairs', 'Repairs', 'SUP-2', 'adam'], ['office', 'Office and Finance', 'SUP-3', 'olivia'], ['night', 'Night Shift', 'SUP-4', null]].map(([key, name, code, leader]) => ({ key: key!, id: wid(`unit/${key}`), name: name!, code: code!, leader: leader! }))
    const known = (key: string, title: string, unit: string, more: Partial<Worker> = {}) => { const { name, email } = personOf(key); return hired(key, name, email, title, unit, more) }
    known('olivia', 'Managing Director', 'company')
    known('adam', 'Head of Repairs', 'company')
    known('eddie', 'Technician', 'repairs')
    known('mia', 'Technician', 'repairs')
    known('victor', 'Accountant', 'office')
    known('nora', 'Assistant', 'office', { positions: [ref(wid('position/nora/1'), 'Assistant'), ref(wid('position/nora/2'), 'Night Porter')] })
    hired('mia2', 'Mia Muster', 'mia.muster@acme.test', 'Accountant', 'office')
    hired('jose', 'José Müller (On Leave)', 'jose.mueller@acme.test', 'Technician', 'repairs')
    const tomorrow = dayOf(time() + DAY)
    entered(workers.find(({ key }) => key === 'eddie')!, KINDS[0]!, [dayOf(time() + 20 * DAY)].filter((day) => !isFree(day)), 'Approved')
    leaves.push({ id: newId('leave'), person: workdayPerson('jose'), first: dayOf(time() - 60 * DAY), last: tomorrow, status: 'Approved' })
    const hire = begin(TYPES[1]!, workers.find(({ key }) => key === 'mia2')!, workerRef(workers[0]!), { at: time() - 3 * DAY, from: dayOf(time() - 3 * DAY) })
    Object.assign(hire, { status: 'Successfully Completed', done: time() - 2 * DAY })
  }
  function entered(one: Worker, kind: Kind, days: readonly string[], status: string, more: Partial<Entry> = {}): void {
    entries.push(...days.map((date): Entry => ({ person: one.id, kind, date, quantity: kind.daily, status, comment: null, event: null, ...more })))
  }
  const left = (one: Worker, kind: Kind): number => (kind.key === 'overtime' ? overtime : one.vacation) - entries.filter((each) => each.person === one.id && each.kind === kind).reduce((sum, { quantity }) => sum + quantity, 0)

  // ── What the API shows ───────────────────────────────────────────────────────────────

  const href = (path: string): string => `https://${DEV_WORKDAY.host}/ccx/api/${path}`
  const workerShown = (one: Worker) => {
    const unit = unitOf(one.unit)
    return {
      id: one.id, descriptor: one.name, href: href(`common/v1/${DEV_WORKDAY.tenant}/workers/${one.id}`), businessTitle: one.title, primaryWorkEmail: one.mail, primaryWorkPhone: one.phone, isManager: units.some(({ leader }) => leader === one.key),
      primarySupervisoryOrganization: { ...ref(unit.id, unit.name), href: href(`common/v1/${DEV_WORKDAY.tenant}/supervisoryOrganizations/${unit.id}`) },
    }
  }
  const profileShown = (one: Worker) => ({ ...workerShown(one), location: ref(wid('location/cologne'), 'Cologne'), primaryWorkAddressText: 'Hafenstraße 4, 50667 Köln, Germany', yearsOfService: 4, dateOfBirth: one.born })
  const unitShown = (one: Unit) => {
    const leader = workers.find(({ key }) => key === one.leader)
    return { ...ref(one.id, one.name), href: href(`common/v1/${DEV_WORKDAY.tenant}/supervisoryOrganizations/${one.id}`), name: one.name, code: one.code, workers: href(`common/v1/${DEV_WORKDAY.tenant}/supervisoryOrganizations/${one.id}/workers`), ...(leader && { manager: workerRef(leader) }) }
  }
  const eventShown = (one: Event) => ({
    ...ref(one.id, `${one.type.descriptor}: ${worker(one.about).name}`), for: workerRef(worker(one.about)), initiator: one.by, status: ref(wid(`status/${one.status}`), one.status), creationDate: stamp(one.at), effectiveDate: one.from,
    ...(one.done !== null && { completedDate: stamp(one.done) }), overallBusinessProcess: ref(one.part ?? one.id, one.type.descriptor), subBusinessProcesses: events.filter(({ part }) => part === one.id).map((each) => ref(each.id, each.type.descriptor)),
  })
  const entryShown = (one: Entry) => ({
    date: one.date, quantity: one.quantity, unit: ref(wid(`unit/${one.kind.unit}`), one.kind.unit), status: ref(wid(`entry/${one.status}`), one.status), timeOffType: ref(one.kind.id, one.kind.name), worker: workerRef(worker(one.person)), ...(one.comment !== null && { comment: one.comment }),
  })

  /** "The maximum is 100", and 20 without a word. */
  function listed({ query, pageSize }: AppCall, all: readonly unknown[]): Answer {
    const [limit, offset] = [Number(query.get('limit') ?? 20), Number(query.get('offset') ?? 0)]
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw invalid('S25', 'invalid limit')
    if (!Number.isInteger(offset) || offset < 0) throw invalid('S25', 'invalid offset')
    return { status: 200, body: { total: all.length, data: all.slice(offset, offset + Math.min(limit, pageSize ?? limit)) } }
  }
  function dayFrom({ query }: AppCall, name: string): string | null {
    const text = query.get(name)
    if (text !== null && !isDay(text)) throw invalid('S25', `invalid date for ${name}`)
    return text
  }

  // ── Who may do what ─────────────────────────────────────────────────────────────────

  const needs = (area: Area): void => { if (!areas.has(area)) throw noRight() }
  const self = (person: Person): Worker | null => workers.find(({ key }) => key === person.key) ?? null
  /** The person, whoever leads them, the administrators of the company, and the program. */
  function maySeeTime(person: Person, one: Worker): void {
    if (person !== ISU && !['olivia', 'adam'].includes(person.key) && person.key !== one.key && leaderOf(one)?.key !== person.key) throw noRight()
  }
  function whoIn(person: Person, id: string): Worker {
    if (id !== 'me') return worker(id)
    const one = self(person)
    // an integration system user has no work of its own
    if (!one) throw notThere()
    return one
  }

  // ── Absences ──────────────────────────────────────────────────────────────────

  const kindShown = (one: Worker, kind: Kind) => ({
    ...ref(kind.id, kind.name), category: kind.category, unitOfTime: ref(wid(`unit/${kind.unit}`), kind.unit), dailyDefaultQuantity: kind.daily, reasonRequired: kind.reasons.length > 0, absenceReasons: kind.reasons,
    positionBased: kind.byPosition === true, position: kind.byPosition ? one.positions : [], startAndEndTimeRequired: false, displayStartAndEndTime: false, additionalFields: [],
  })
  function asked(call: AppCall, person: Person, one: Worker): Answer {
    const body = bodyOf(call)
    const { businessProcessParameters: about, days } = body
    if (!isRecord(about) || !isRecord(about.action) || about.action.id !== SUBMIT) throw invalid('A1001', 'action is required, and submit is the one that is taken here')
    if (!Array.isArray(days) || days.length === 0) throw invalid('A1009', 'days is required')
    const wanted = days.map((day): Entry => {
      if (!isRecord(day) || typeof day.date !== 'string' || !isDay(day.date)) throw invalid('A1009', 'Enter a date for each day.')
      if (typeof day.dailyQuantity !== 'number' || !(day.dailyQuantity > 0)) throw invalid('A1012', 'Enter a quantity for each day.')
      const kind = KINDS.find(({ id }) => isRecord(day.timeOffType) && id === day.timeOffType.id)
      if (!kind || kind.category === CATEGORY.leave) throw invalid('A1026', 'The worker is not eligible for this time off type.')
      if (kind.reasons.length > 0 && !kind.reasons.some(({ id }) => isRecord(day.reason) && id === day.reason.id)) throw invalid('A1013', 'Enter a reason for this time off type.')
      if (kind.byPosition && one.positions.length > 1 && !one.positions.some(({ id }) => isRecord(day.position) && id === day.position.id)) throw invalid('A1014', 'Enter a position for this time off type.')
      return { person: one.id, kind, date: day.date, quantity: day.dailyQuantity, status: 'Submitted', comment: typeof day.comment === 'string' ? day.comment : null, event: null }
    })
    for (const { date, kind } of wanted) {
      const sum = [...entries.filter((each) => each.person === one.id), ...wanted].filter((each) => each.date === date).reduce((all, each) => all + each.quantity / each.kind.daily, 0)
      if (sum > 1) throw invalid('A1008', `The time off for ${date} overlaps another request (${kind.name}).`)
    }
    for (const kind of new Set(wanted.map((each) => each.kind))) {
      const sum = wanted.filter((each) => each.kind === kind).reduce((all, { quantity }) => all + quantity, 0)
      if (kind.plan !== null && sum > left(one, kind)) throw invalid('A1011', `The balance of ${kind.plan.descriptor} is not enough.`)
    }
    // Not documented: how a warning of the company comes back when nobody has said that it does not matter
    const isSoon = wanted.some(({ kind, date }) => kind.key === 'overtime' && Date.parse(date) - time() < 3 * DAY)
    if (isSoon && call.headers['wd-warning-action'] !== 'updateonwarning') throw invalid('A1090', 'Warning: Overtime is taken off with three days of notice.')
    const by = self(person)
    const comment = typeof about.comment === 'string' && about.comment !== '' ? about.comment : null
    const event = begin(REQUEST, one, by ? workerRef(by) : ref(wid('isu'), ISU.name), { from: wanted.map(({ date }) => date).sort()[0]! })
    if (comment !== null) event.comments.push({ person: event.by, comment, at: event.at })
    entries.push(...wanted.map((each) => ({ ...each, event: event.id })))
    const leader = leaderOf(one)
    // whoever leads the person has agreed by asking, and above the first one there is nobody
    if (leader === null || leader.key === person.key) ends(event, 'Successfully Completed')
    return changed({ status: 201, body: { businessProcessParameters: { action: about.action, overallBusinessProcess: ref(event.id, `${REQUEST.descriptor}: ${one.name}`), overallStatus: event.status, for: workerRef(one), ...(comment !== null && { comment }) }, days: wanted.map((each) => ({ id: newId('entry'), date: each.date, dailyQuantity: each.quantity, timeOffType: ref(each.kind.id, each.kind.name) })) } })
  }
  /** "S38: the update succeeded, but the answer timed out". */
  function changed(answer: Answer): Answer {
    if (late === 0) return answer
    late--
    throw new No(504, 'S38', 'The request timed out after the update was completed. Verify it before you retry.')
  }
  function absences(call: AppCall, person: Person, path: string): Answer {
    needs('Time Off and Leave')
    if (path === '/balances' && call.method === 'GET') {
      const one = worker(call.query.get('worker') ?? '')
      maySeeTime(person, one)
      const on = dayFrom(call, 'effective') ?? today()
      return listed(call, KINDS.filter(({ category }) => category !== CATEGORY.leave && on >= one.since).map((kind) => ({
        worker: workerRef(one), effectiveDate: on, category: kind.category, unit: ref(wid(`unit/${kind.unit}`), kind.unit), quantity: kind.plan === null ? 0 : left(one, kind), ...(kind.plan !== null && { absencePlan: kind.plan }),
      })))
    }
    const { id, what } = partsOf(path, '/workers/{id}/{what}') ?? {}
    if (id === undefined) throw notThere()
    const one = whoIn(person, id)
    maySeeTime(person, one)
    const [from, to] = [dayFrom(call, 'fromDate') ?? '0000-01-01', dayFrom(call, 'toDate') ?? '9999-12-31']
    switch (`${call.method} ${what}`) {
      // before the first day of work there is nothing to take off
      case 'GET eligibleAbsenceTypes': return listed(call, (dayFrom(call, 'effective') ?? today()) < one.since ? [] : KINDS.map((kind) => kindShown(one, kind)))
      case 'GET validTimeOffDates': {
        const kind = KINDS.find((each) => each.id === call.query.get('timeOff'))
        const days = call.query.getAll('date')
        if (!kind || days.length === 0 || !days.every(isDay)) throw invalid('S25', 'timeOff and date are required')
        return listed(call, days.map((date) => ({ date, dailyDefaultQuantity: isFree(date) ? 0 : kind.daily, unit: ref(wid(`unit/${kind.unit}`), kind.unit) })))
      }
      case 'GET timeOffDetails': return listed(call, entries.filter((each) => each.person === one.id && each.date >= from && each.date <= to).map(entryShown))
      case 'GET leavesOfAbsence': return listed(call, leaves.filter((each) => each.person === one.id && each.first <= to && (each.last ?? '9999-12-31') >= from).map((each) => ({
        ...ref(each.id, 'Parental Leave'), worker: workerRef(one), leaveType: ref(KINDS[4]!.id, KINDS[4]!.name), status: ref(wid(`entry/${each.status}`), each.status), firstDayOfLeave: each.first, lastDayOfWork: dayOf(Date.parse(each.first) - DAY), ...(each.last !== null && { estimatedLastDayOfLeave: each.last }),
      })))
      case 'POST requestTimeOff': return asked(call, person, one)
      default: throw notThere()
    }
  }

  // ── Business processes ────────────────────────────────────────────────────────

  const bodyOf = (call: AppCall): Record<string, unknown> => {
    const given = mediaType(call.headers) === 'application/json' ? jsonOf(call.body) : undefined
    if (!isRecord(given)) throw invalid('S5', 'The body is not valid JSON.')
    return given
  }
  function processes(call: AppCall, person: Person, path: string): Answer {
    needs('System')
    const { query, method } = call
    if (method === 'GET' && path === '/types') return listed(call, [...TYPES, ...Array.from({ length: others }, (_, at) => ref(wid(`type/${at}`), `Made-up Process ${at + 1}`))])
    const mayAct = (one: Event) => person === ISU || ['olivia', 'adam'].includes(person.key) || one.about === self(person)?.id
    if (method === 'GET' && path === '/events') {
      const [begun, finished] = [dayFrom(call, 'initiatedOnOrAfter'), dayFrom(call, 'completedOnOrAfter')]
      const local = (at: number) => dayOf(at - BEHIND_UTC)
      const among = (name: string, id: string) => query.getAll(name).length === 0 || query.getAll(name).includes(id)
      return listed(call, events.filter((one) => mayAct(one) && among('worker', one.about) && among('initiator', one.by.id) && among('businessProcess', one.type.id) && (begun === null || local(one.at) >= begun) && (finished === null || (one.done !== null && local(one.done) >= finished))).map(eventShown))
    }
    const { id, what = '' } = partsOf(path, '/events/{id}') ?? partsOf(path, '/events/{id}/{what}') ?? {}
    const event = events.find((one) => one.id === id)
    if (!event || !mayAct(event)) throw notThere()
    switch (`${method} ${what}`) {
      case 'GET ': return { status: 200, body: eventShown(event) }
      case 'GET comments': return listed(call, event.comments.map(({ person: by, comment, at }) => ({ person: by, comment, commentDate: stamp(at) })))
      case 'GET inProgressSteps': {
        const leader = leaderOf(worker(event.about))
        return listed(call, event.done !== null ? [] : [{ ...ref(wid(`step/${event.id}`), 'Approval by Manager'), businessProcessStep: ref(wid('step/approval'), 'Approval by Manager'), creationDate: stamp(event.at), awaitingPersons: leader ? [workerRef(leader)] : [] }])
      }
      case 'POST cancel':
      case 'POST rescind': {
        const { comment } = bodyOf(call)
        if (typeof comment !== 'string' || comment === '') throw invalid('S25', 'comment is required')
        // Not documented: which code comes when a business process is not in the state for it
        if (what === 'cancel' ? event.done !== null : event.done === null || event.status !== 'Successfully Completed') throw invalid('A1060', `This business process cannot be ${what === 'cancel' ? 'canceled' : 'rescinded'}: ${event.status}.`)
        ends(event, what === 'cancel' ? 'Canceled' : 'Rescinded')
        event.comments.push({ person: ref(self(person)?.id ?? wid('isu'), person.name), comment, at: time() })
        return changed({ status: 201, body: { ...ref(event.id, eventShown(event).descriptor), comment, status: event.status } })
      }
      default: throw notThere()
    }
  }

  // ── People, units and reports ─────────────────────────────────────────────────────

  function common(call: AppCall, person: Person, path: string): Answer {
    if (call.method !== 'GET') throw new No(405, null, 'method not allowed')
    const { query } = call
    if (path === '/workers') {
      needs('Staffing')
      // "searches ~workers~ by name", and one of the words is enough
      const words = plainText(query.get('search') ?? '').split(/\s+/).filter((one) => one !== '')
      return listed(call, workers.filter(({ name }) => words.length === 0 || words.some((one) => plainText(name).includes(one))).map(workerShown))
    }
    if (path === '/supervisoryOrganizations') { needs('Organizations and Roles'); return listed(call, units.map(unitShown)) }
    const unitAt = partsOf(path, '/supervisoryOrganizations/{id}') ?? partsOf(path, '/supervisoryOrganizations/{id}/{what}')
    if (unitAt) {
      needs('Organizations and Roles')
      const unit = units.find(({ id }) => id === unitAt.id)
      if (!unit || (unitAt.what !== undefined && unitAt.what !== 'workers')) throw notThere()
      return unitAt.what === undefined ? { status: 200, body: unitShown(unit) } : listed(call, workers.filter((one) => one.unit === unit.key).map(workerShown))
    }
    const at = partsOf(path, '/workers/{id}') ?? partsOf(path, '/workers/{id}/{what}')
    if (!at) throw notThere()
    needs('Staffing')
    const one = whoIn(person, at.id!)
    if (at.what === undefined) return { status: 200, body: profileShown(one) }
    if (at.what === 'directReports') return listed(call, workers.filter((each) => leaderOf(each) === one).map(workerShown))
    throw notThere()
  }

  /** A report leaves out what is empty, writes everything as a text, and a yes as "1". */
  const headcount = () => [
    ...workers.map((one, at) => ({
      Worker: one.name, Employee_ID: String(21_001 + at), Workday_ID: one.id, Unit: unitOf(one.unit).name, Hire_Date: one.since, FTE: one.key === 'nora' ? '0.5' : '1', Is_Manager: units.some(({ leader }) => leader === one.key) ? '1' : '0',
      ...(one.title === 'Technician' && { Skills: 'Soldering; Compressors', Cost_Center: 'CC-200' }), Positions_group: one.positions.map(({ descriptor }) => ({ Position: descriptor })),
    })),
  ]
  function report(call: AppCall, person: Person, path: string): Answer {
    needs('System')
    const { owner = '', name = '' } = partsOf(path, '/{owner}/{name}') ?? {}
    // Not documented: in which shape a report refuses. Each has the shape of the services here
    if (call.method !== 'GET') throw new No(405, null, 'method not allowed')
    if (call.query.get('format') !== 'json') throw invalid('S25', 'Only JSON is made up here.')
    if (owner !== 'oowner') throw notThere()
    if (name === 'Salaries_by_Unit') throw noRight()
    if (name === 'Headcount_by_Unit') {
      const all = headcount()
      return { status: 200, body: { Report_Entry: rows === null ? all : Array.from({ length: rows }, (_, at) => ({ ...all[at % all.length], Employee_ID: String(100_000 + at) })) } }
    }
    if (name !== 'People_of_a_Unit') throw notThere()
    const unit = units.find(({ id }) => id === call.query.get('Unit!WID'))
    if (!unit) throw invalid('S25', 'The prompt Unit is required.')
    return { status: 200, body: { Report_Entry: workers.filter((one) => one.unit === unit.key).map((one) => ({ Worker: one.name, Employee_ID: String(21_001 + workers.indexOf(one)) })) } }
  }

  // ── Signing in ─────────────────────────────────────────────────────────────────────

  function withStatement(assertion: string): Answer {
    const no = (why: string): Answer => ({ status: 400, headers: { 'cache-control': 'no-store' }, body: { error: 'invalid_grant', error_description: why } })
    const jwt = readJwt(assertion)
    if (!jwt || jwt.header.alg !== 'RS256' || !certificates.some((key) => signedBy(jwt, key))) return no('The assertion is not signed with the certificate of the client.')
    if (jwt.claims.iss !== DEV_WORKDAY.clientId) return no('The issuer is not a client of this tenant.')
    if (jwt.claims.aud !== 'wd') return no('The audience is not valid.')
    const ends = Number(jwt.claims.exp)
    if (!(ends > time() / 1_000) || ends > time() / 1_000 + 3_600) return no('The assertion has expired, or it ends too late.')
    if (jwt.claims.sub !== DEV_WORKDAY.account) return no('There is no such integration system user.')
    const { refresh_token: _, ...given } = signIn.account(ISU)
    return { status: 200, headers: { 'cache-control': 'no-store' }, body: given }
  }
  /** Which rights a token has, nobody is told: they are the functional areas of the client. */
  const withoutScope = ({ body, ...answer }: Answer): Answer => { if (!isRecord(body)) return { ...answer, body }; const { scope: _, ...others } = body; return { ...answer, body: others } }

  const refusal = ({ status, code, message, headers }: No): Answer => ({ status, headers, body: { error: message, errors: [{ error: message, ...(code !== null && { code }) }] } })
  const CCX = '/ccx/'
  const at = (path: string, begin: string): string | null => (path.startsWith(`${begin}/${DEV_WORKDAY.tenant}/`) ? path.slice(begin.length + DEV_WORKDAY.tenant.length + 1) : null)

  reset()
  return {
    name: 'workday',
    label: 'Workday: people, units, absences, business processes and reports of one tenant, and its sign-in',
    hosts: [DEV_WORKDAY.host, DEV_WORKDAY.pages],
    async handle(call) {
      const { method, path } = call
      if (path === `/${DEV_WORKDAY.tenant}/authorize`) {
        if (method !== 'GET') return { status: 405, body: '' }
        const query = new URLSearchParams(call.query)
        // the areas belong to the client, so nobody asks for them
        query.set('scope', 'all')
        return signIn.authorize({ ...call, query })
      }
      if (path === `/ccx/oauth2/${DEV_WORKDAY.tenant}/token`) {
        if (method !== 'POST') return { status: 405, body: '' }
        const form = await formOf(call)
        return withoutScope(form?.get('grant_type') === JWT_GRANT ? withStatement(String(form.get('assertion') ?? '')) : await signIn.token(call))
      }
      if (!path.startsWith(CCX)) return { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body: '<!doctype html><title>Workday</title><h1>Workday</h1><p>A made-up page: people work here.</p>' }
      try {
        const who = signIn.who(call)
        if (typeof who === 'string') throw new No(401, 'S19', 'invalid authorization header or access token')
        const wait = limits.take('workday', 10, 10)
        if (wait !== null) throw new No(429, null, 'too many requests', { 'retry-after': String(wait) })
        const { person } = who
        const [people, time_, processed, reported] = [at(path, '/ccx/api/common/v1'), at(path, '/ccx/api/absenceManagement/v5'), at(path, '/ccx/api/businessProcess/v1'), at(path, '/ccx/service/customreport2')]
        if (people !== null) return common(call, person, people)
        if (time_ !== null) return absences(call, person, time_)
        if (processed !== null) return processes(call, person, processed)
        if (reported !== null) return report(call, person, reported)
        // what somebody earns is in an area that this program was never given
        if (at(path, '/ccx/api/compensation/v2') !== null || at(path, '/ccx/api/payroll/v2') !== null) throw noRight()
        throw notThere()
      } catch (error) {
        if (error instanceof No) return refusal(error)
        throw error
      }
    },
    failure(kind, call, retryAfter) {
      if (kind === 'token_ended') {
        signIn.end(call)
        return refusal(new No(401, 'S19', 'invalid authorization header or access token'))
      }
      return refusal(kind === 'error_500' ? new No(500, 'S20', 'internal server error (ordered)') : new No(429, null, 'too many requests', { 'retry-after': String(retryAfter) }))
    },
    state: () => structuredClone({
      requests: events.map((one) => ({ request: one.id, type: one.type.descriptor, person: worker(one.about).name, by: one.by.descriptor, status: one.status, comments: one.comments.map(({ comment }) => comment) })),
      entries: entries.map(({ person, kind, date, quantity, status, comment }) => ({ person: worker(person).name, kind: kind.name, date, quantity, status, comment })),
      people: Object.fromEntries(workers.map(({ key, id }) => [key, id])), units: Object.fromEntries(units.map(({ key, id }) => [key, id])), kinds: Object.fromEntries(KINDS.map(({ key, id }) => [key, id])),
    }),
    signIns: () => ({ tenant: DEV_WORKDAY.tenant, ...signIn.signIns(), personal_tokens: undefined, 'with a certificate': `POST /_dev/workday/certificate gives its key; user: ${DEV_WORKDAY.account}` }),
    guide: {
      follows: [COMMUNITY, `${RAAS}/dan1370797813643.html`, `${RAAS}/dan1370796320263.html`, 'https://doc.workday.com/admin-guide/en-us/authentication-and-security/authentication/api-clients/dan1370797831010.html'],
      read: '2026-12-29',
      notPlayed: ['who may see which person: here everybody sees all of them, and the absences only of themselves and of those whom they lead', 'steps of approval that a company adds: here the manager approves, and nobody else', 'corrections of a request, delegation, and times of a day', 'reports in another form than JSON'],
      refusals: [
        { what: 'A token that ended or that nobody gave', answer: '401 with the code S19', document: COMMUNITY },
        { what: 'A functional area that the program does not have, such as what somebody earns', answer: '403 with the code S22', document: COMMUNITY },
        { what: 'Somebody or something that is not there, and the work of an integration system user', answer: '404 with the code S21', document: COMMUNITY },
        { what: 'A page of more than 100, or a day that is none', answer: '400 with the code S25', document: COMMUNITY },
        { what: 'Time off on a day that is taken already', answer: '400 with the code A1008', document: COMMUNITY },
        { what: 'More days than are left', answer: '400 with the code A1011', document: COMMUNITY },
        { what: 'A kind that the person cannot have, or a leave', answer: '400 with the code A1026', document: COMMUNITY },
        { what: 'Something that the company warns of, unless the header wd-warning-action says updateonwarning', answer: '400 with the warning', document: COMMUNITY },
        { what: 'Cancelling what is finished, or rescinding what is not', answer: '400', document: COMMUNITY },
        { what: 'A change that took too long: it is made, and the answer is a failure', answer: '504 with the code S38', document: COMMUNITY },
        { what: 'A signed statement for another audience, that ended, or for somebody who is not there', answer: '400 invalid_grant', document: 'https://doc.workday.com/admin-guide/en-us/authentication-and-security/authentication/api-clients/dan1370797831010.html' },
      ],
    },
    commands: {
      decide: {
        takes: '{ "request": "<number, or a person>", "answer": "approve" | "deny" | "send_back" }: whoever leads the person answers in Workday',
        run(input) {
          onlyFields(input, 'request', 'answer')
          const text = textIn(input, 'request')
          const about = workers.find(({ key }) => key === text)?.id
          const event = events.findLast((one) => one.done === null && (one.id === text || one.about === about))
          if (!event) throw new BadCommand('no such request waits for somebody')
          const answer = textIn(input, 'answer')
          if (answer === 'send_back') event.status = 'Sent Back'
          else if (answer === 'approve' || answer === 'deny') ends(event, answer === 'approve' ? 'Successfully Completed' : 'Denied')
          else throw new BadCommand('answer is approve, deny or send_back')
          return { request: event.id }
        },
      },
      enter: {
        takes: '{ "person": "mia", "kind"?: "vacation", "from": "2027-04-05", "to"?: "2027-04-09" }: somebody enters time off in Workday itself, and it is approved',
        run(input) {
          onlyFields(input, 'person', 'kind', 'from', 'to')
          const [one, from] = [workerMeant(input.person), textIn(input, 'from')]
          const [to, kind] = [textIn(input, 'to', from), KINDS.find(({ key }) => key === textIn(input, 'kind', 'vacation'))]
          if (!isDay(from) || !isDay(to) || !kind || kind.category === CATEGORY.leave) throw new BadCommand('from and to are days, and kind is vacation, sick, special or overtime')
          const event = begin(REQUEST, one, workerRef(one), { from })
          entered(one, kind, daysBetween(from, to).filter((day) => !isFree(day)), 'Submitted', { event: event.id })
          ends(event, 'Successfully Completed')
          return { request: event.id }
        },
      },
      hire: {
        takes: '{ "name": "Nina Neu", "unit"?: "repairs" }: somebody new begins. The business process is finished at once',
        run(input) {
          onlyFields(input, 'name', 'unit')
          const [name, unit] = [textIn(input, 'name'), units.find(({ key }) => key === textIn(input, 'unit', 'repairs'))]
          if (!unit) throw new BadCommand(`unit is one of ${units.map(({ key }) => key).join(', ')}`)
          const key = plainText(name).replaceAll(/\W+/g, '-')
          if (workers.some((one) => one.key === key)) throw new BadCommand('somebody with this name works here already')
          const one = hired(key, name, `${plainText(name).replaceAll(/\W+/g, '.')}@acme.test`, 'Technician', unit.key, { since: today() })
          const event = begin(TYPES[1]!, one, workerRef(workers[0]!))
          const pay = begin(TYPES[4]!, one, workerRef(workers[0]!), { part: event.id })
          for (const each of [pay, event]) ends(each, 'Successfully Completed')
          return { person: one.id, request: event.id }
        },
      },
      areas: {
        takes: `{ "areas": ["Staffing"] }: with which functional areas the program is registered: ${WORKDAY_AREAS.join(', ')}`,
        run(input) {
          onlyFields(input, 'areas')
          if (!Array.isArray(input.areas) || input.areas.some((one) => !WORKDAY_AREAS.includes(one as Area))) throw new BadCommand(`areas is a list of ${WORKDAY_AREAS.join(', ')}`)
          areas = new Set(input.areas as Area[])
        },
      },
      processes: {
        takes: '{ "more": 130 }: how many kinds of business process the company has beside the ones that happen here',
        run(input) {
          onlyFields(input, 'more')
          if (typeof input.more !== 'number' || !Number.isInteger(input.more) || input.more < 0 || input.more > 1_000) throw new BadCommand('more is a whole number from 0 to 1000')
          others = input.more
        },
      },
      late: {
        takes: '{ "times": 1 }: so many changes are made and answered with "S38, timed out after the update"',
        run(input: Input) {
          onlyFields(input, 'times')
          if (typeof input.times !== 'number' || !Number.isInteger(input.times) || input.times < 0 || input.times > 100) throw new BadCommand('times is a whole number from 0 to 100')
          late = input.times
        },
      },
      long_report: {
        takes: '{ "rows": 5000 }: the report Headcount_by_Unit has so many rows',
        run(input) {
          onlyFields(input, 'rows')
          if (typeof input.rows !== 'number' || !Number.isInteger(input.rows) || input.rows < 0 || input.rows > 100_000) throw new BadCommand('rows is a whole number from 0 to 100000')
          rows = input.rows
        },
      },
      vacation: {
        takes: '{ "person": "mia", "days": 5 }: how many days of vacation the person has in the year',
        run(input) {
          onlyFields(input, 'person', 'days')
          if (typeof input.days !== 'number' || !(input.days >= 0)) throw new BadCommand('days is a number')
          workerMeant(input.person).vacation = input.days
        },
      },
      comment: {
        takes: '{ "request": "<number>", "text": "…" }: somebody writes a comment to a request',
        run(input) {
          onlyFields(input, 'request', 'text')
          const event = events.find(({ id }) => id === input.request)
          if (!event) throw new BadCommand('there is no such request')
          event.comments.push({ person: workerRef(workers[0]!), comment: maybeText(input, 'text') ?? '', at: time() })
        },
      },
      certificate: {
        takes: 'nothing: an administrator registers the program with a certificate, and the answer has its private key',
        run() {
          const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
          certificates.push(createPublicKey(publicKey.export({ type: 'spki', format: 'pem' })))
          return { client_id: DEV_WORKDAY.clientId, private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }), user: DEV_WORKDAY.account, audience: 'wd' }
        },
      },
      ...signIn.commands,
    },
    account: (person) => signIn.account(person),
    reset,
  }
}
