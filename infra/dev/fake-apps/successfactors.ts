/**
 * A made-up SAP SuccessFactors (CNX-9, #2017): the people and the units of one company, their absences with whoever has to approve them, over the OData
 * services that SAP describes, and the sign-in with a signed SAML 2.0 statement.
 *
 * What goes wrong with people's time goes wrong here too. An upsert that did nothing answers with 200 and says so inside. The same external code again
 * changes the absence that is there and begins its approval anew. An account with "Admin Access to MDF OData API" is asked nothing: whatever it enters is
 * approved at once. A person comes with a birth date and a salary for everybody who does not say which columns are wanted. The state shows every
 * absence with its requests, so a test can count them.
 *
 * Sources: `guide` at the end of this file. Where a document leaves something open, the code says `Not documented` and takes the stricter way.
 */
import { createHash, createPublicKey, randomBytes, verify, X509Certificate } from 'node:crypto'
import { selfSignedClient } from '../certificates.ts'
import { BadCommand, bearerOf, formOf, isRecord, jsonOf, mediaType, onlyFields, personOf, textIn, type Answer, type AppCall, type AppService, type Around } from './core.ts'
import { maybeText, plainText } from './desk.ts'
import { dateIn, entryOf, filterOf, No, unknownField, wantedOf, type Entities, type Row, type Wanted } from './successfactors/odata.ts'

export const DEV_SUCCESSFACTORS = { host: 'api55.sapsf.eu', company: 'acmeT1', clientId: 'made-up-successfactors-key', user: 'NEXGILE_API' } as const
const HOST = DEV_SUCCESSFACTORS.host
const ODATA = '/odata/v2'
/** What an administrator can give to the account (Manage Permission Roles). */
export const SUCCESSFACTORS_RIGHTS = ['Employee Export', 'Employee Central HRIS OData API (read-only)', 'Employee Central Foundation OData API (read-only)', 'Time Management Object Permissions', 'Manage Workflow Requests'] as const
type Right = (typeof SUCCESSFACTORS_RIGHTS)[number]

const KB = 'https://userapps.support.sap.com/sap/support/knowledge/en'
const SAML_GRANT = 'urn:ietf:params:oauth:grant-type:saml2-bearer'
const DAY = 86_400_000
/** "$top" and a page have at most so many. */
const MOST_ROWS = 1_000

const NUMBERS: Readonly<Record<string, string>> = { olivia: '100001', adam: '100002', eddie: '100003', mia: '100004', victor: '100005', nora: '100006', mia2: '100007', jose: '100008', sean: '100009', gone: '100010', api: '900001' }
/** The user ID of a person, which is the same after each start. */
export const successfactorsPerson = (key: string): string => NUMBERS[key]!

interface Worker { key: string; id: string; username: string; first: string; last: string; mail: string; title: string; unit: string | null; phone: string; status: string; vacation: number; profile: string }
interface Unit { code: string; name: string; head: string | null; status: 'A' | 'I' }
interface Kind { code: string; name: string; german: string; unit: 'DAYS' | 'HOURS'; category: 'ABSENCE' | 'ATTENDANCE'; fractions: 'FULL_DAY' | 'HALF_DAY'; leave?: true; workflow: string | null; asksToCancel?: true; account: string | null; onlyForAdministrators?: true; once?: true }
type Status = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED' | 'PENDING_CANCELLATION'
interface Absence {
  code: string; person: string; kind: Kind; from: string; to: string; status: Status; days: number; fraction: number | null; back: string | null; comment: string | null
  by: string; at: number; changedBy: string; changed: number; workflow: string | null; cancelling: string | null
}
interface Workflow { id: string; status: 'PENDING' | 'COMPLETED' | 'REJECTED' | 'CANCELLED'; by: string; at: number; changed: number; owner: string | null; group: boolean }

const KINDS: readonly Kind[] = [
  { code: 'VACATION', name: 'Vacation', german: 'Urlaub', unit: 'DAYS', category: 'ABSENCE', fractions: 'HALF_DAY', workflow: 'TO_MANAGER', account: 'VACATION_ACC' },
  { code: 'SICK', name: 'Sick', german: 'Krank', unit: 'DAYS', category: 'ABSENCE', fractions: 'FULL_DAY', workflow: null, account: null },
  { code: 'SPECIAL', name: 'Special Leave', german: 'Sonderurlaub', unit: 'DAYS', category: 'ABSENCE', fractions: 'FULL_DAY', workflow: 'TO_MANAGER', asksToCancel: true, account: null },
  { code: 'OVERTIME', name: 'Overtime Reduction', german: 'Überstundenabbau', unit: 'HOURS', category: 'ABSENCE', fractions: 'HALF_DAY', workflow: 'TO_HR', account: 'OVERTIME_ACC' },
  { code: 'PARENTAL', name: 'Parental Leave', german: 'Elternzeit', unit: 'DAYS', category: 'ABSENCE', fractions: 'FULL_DAY', leave: true, workflow: 'TO_MANAGER', account: null },
  { code: 'SICK_CERTIFIED', name: 'Sick with Certificate', german: 'Krank mit Bescheinigung', unit: 'DAYS', category: 'ABSENCE', fractions: 'FULL_DAY', workflow: null, account: null, onlyForAdministrators: true },
  { code: 'SABBATICAL', name: 'Sabbatical', german: 'Sabbatical', unit: 'DAYS', category: 'ABSENCE', fractions: 'FULL_DAY', workflow: 'TO_MANAGER', account: null, once: true },
  { code: 'TRAINING', name: 'Training', german: 'Schulung', unit: 'HOURS', category: 'ATTENDANCE', fractions: 'HALF_DAY', workflow: null, account: null },
]
const ACCOUNTS: Readonly<Record<string, { name: string; unit: 'DAYS' | 'HOURS' }>> = { VACATION_ACC: { name: 'Vacation Account', unit: 'DAYS' }, OVERTIME_ACC: { name: 'Overtime Account', unit: 'HOURS' } }
/** What most people can be absent with. */
const PROFILE = 'DEU_FULL_TIME'
const PRIVATE = ['dateOfBirth', 'salary', 'homePhone']
const STANDS: readonly Status[] = ['PENDING', 'APPROVED', 'PENDING_CANCELLATION']

const dayOf = (at: number): string => new Date(at).toISOString().slice(0, 10)
const isDay = (text: string): boolean => /^\d{4}-\d\d-\d\d$/.test(text) && !Number.isNaN(Date.parse(text)) && dayOf(Date.parse(text)) === text
const isFree = (day: string): boolean => [0, 6].includes(new Date(day).getUTCDay())
const daysBetween = (from: string, to: string): string[] => { const all = []; for (let at = Date.parse(from); at <= Date.parse(to); at += DAY) all.push(dayOf(at)); return all }
const hoursOf = (one: Absence): number => (one.kind.unit === 'HOURS' && one.fraction !== null ? one.fraction : one.days * 8)
const newId = (): string => randomBytes(16).toString('hex')

export function createSuccessfactors(around: Around): AppService {
  const { now, limits } = around
  let workers: Worker[] = []
  let units: Unit[] = []
  let absences: Absence[] = []
  let workflows: Workflow[] = []
  let rights = new Set<Right>(SUCCESSFACTORS_RIGHTS)
  let isAdministrator = false
  let certificates: string[] = []
  let tokens = new Map<string, number>()
  let more = 0
  /** How many answers had something in them that is nobody's business: see `PRIVATE`. */
  let gaveAway = 0

  const time = () => now().getTime()
  const today = () => dayOf(time())
  const fullName = ({ first, last }: Worker): string => `${first} ${last}`.trim()
  const byId = (id: string): Worker | undefined => workers.find((one) => one.id === id)
  const workerMeant = (value: unknown): Worker => {
    const text = String(value).toLowerCase()
    const found = workers.find((one) => one.key === text || one.id === text || fullName(one).toLowerCase() === text)
    if (!found) throw new BadCommand(`person is one of ${workers.map(({ key }) => key).join(', ')}`)
    return found
  }
  const unitOf = (one: Worker): Unit | undefined => units.find(({ code }) => code === one.unit)
  const managerOf = (one: Worker): Worker | null => {
    const head = unitOf(one)?.head ?? null
    return (head === one.id ? (one.key === 'olivia' ? null : byId(NUMBERS.olivia!)) : head === null ? null : byId(head)) ?? null
  }

  function hired(key: string, id: string, [first, last]: [string, string], mail: string, title: string, unit: string | null, moreOf: Partial<Worker> = {}): Worker {
    const one: Worker = { key, id, username: key, first, last, mail, title, unit, phone: `+49 221 5550${String(100 + workers.length)}`, status: 't', vacation: 30, profile: PROFILE, ...moreOf }
    workers.push(one)
    return one
  }
  function reset(): void {
    ;[workers, units, absences, workflows, certificates, tokens] = [[], [], [], [], [], new Map()]
    ;[rights, isAdministrator, more, gaveAway] = [new Set(SUCCESSFACTORS_RIGHTS), false, 0, 0]
    units = [['ACME', 'Acme', 'olivia'], ['REP', 'Repairs', 'adam'], ['FIN', 'Office and Finance', 'olivia'], ['NIGHT', 'Night Shift', null]].map(([code, name, head]) => ({ code: code!, name: name!, head: head ? NUMBERS[head]! : null, status: 'A' as const }))
    units.push({ code: 'OLD', name: 'Repairs of Radios', head: null, status: 'I' })
    const known = (key: string, title: string, unit: string) => { const { name, email } = personOf(key); hired(key, NUMBERS[key]!, name.split(' ', 2) as [string, string], email, title, unit) }
    known('olivia', 'Managing Director', 'ACME')
    known('adam', 'Head of Repairs', 'ACME')
    known('eddie', 'Technician', 'REP')
    known('mia', 'Technician', 'REP')
    known('victor', 'Accountant', 'FIN')
    known('nora', 'Assistant', 'FIN')
    // nobody has said yet with what this one can be absent, and the porters have a profile in which nothing stands
    workers.at(-1)!.profile = ''
    hired('mia2', NUMBERS.mia2!, ['Mia', 'Muster'], 'mia.muster@acme.test', 'Accountant', 'FIN')
    hired('jose', NUMBERS.jose!, ['José', 'Müller'], 'jose.mueller@acme.test', 'Technician', 'REP')
    hired('sean', NUMBERS.sean!, ['Sean', "O'Neil"], 'sean.oneil@acme.test', 'Night Porter', 'NIGHT', { profile: 'PORTERS' })
    hired('gone', NUMBERS.gone!, ['Mia', 'Gone'], 'mia.gone@acme.test', 'Technician', 'REP', { status: 'f' })
    hired('api', NUMBERS.api!, ['Nexgile', 'API'], 'api@acme.test', '', null, { username: DEV_SUCCESSFACTORS.user, profile: '' })
    enter(byId(NUMBERS.eddie!)!, KINDS[0]!, [today(), dayOf(time() + DAY)].map((day) => dayOf(Date.parse(day) + 20 * DAY)) as [string, string], { status: 'APPROVED', at: time() - 3 * DAY })
    enter(byId(NUMBERS.jose!)!, KINDS[4]!, [dayOf(time() - 60 * DAY), dayOf(time() + DAY)], { status: 'APPROVED', at: time() - 70 * DAY, back: dayOf(time() + 2 * DAY) })
  }
  function enter(one: Worker, kind: Kind, [from, to]: [string, string], moreOf: Partial<Absence> = {}): Absence {
    const at = moreOf.at ?? time()
    const absence: Absence = { code: newId(), person: one.id, kind, from, to, status: 'APPROVED', days: 0, fraction: null, back: null, comment: null, by: one.id, at, changedBy: one.id, changed: at, workflow: null, cancelling: null, ...moreOf }
    absence.days = moreOf.days ?? daysBetween(from, to).filter((day) => !isFree(day)).length
    absences.push(absence)
    return absence
  }
  /** Somebody has to say yes: the manager, or a group in which nobody is named. Without a manager there is nobody to ask. */
  function begin(one: Worker, kind: Kind, by: string): Workflow | null {
    const owner = kind.workflow === 'TO_HR' ? null : managerOf(one)
    if (kind.workflow === null || (kind.workflow !== 'TO_HR' && owner === null)) return null
    const workflow: Workflow = { id: String(834 + workflows.length), status: 'PENDING', by, at: time(), changed: time(), owner: owner?.id ?? null, group: kind.workflow === 'TO_HR' }
    workflows.push(workflow)
    return workflow
  }
  const workflowOf = (id: string | null): Workflow | undefined => workflows.find((one) => one.id === id)
  const changes = (one: Absence, by: string, values: Partial<Absence>): void => void Object.assign(one, values, { changed: time(), changedBy: by })
  const closes = (id: string | null, status: Workflow['status']): void => { const one = workflowOf(id); if (one?.status === 'PENDING') Object.assign(one, { status, changed: time() }) }

  const leftOf = (one: Worker, account: string, on: string): number =>
    (account === 'OVERTIME_ACC' ? 12.5 : one.vacation) - absences.filter((each) => each.person === one.id && each.kind.account === account && STANDS.includes(each.status) && each.from <= on).reduce((sum, each) => sum + (each.kind.unit === 'HOURS' ? hoursOf(each) : each.days), 0)

  // ── What there is to read ──────────────────────────────────────────────────────────

  const inJob = () => workers.filter(({ unit }) => unit !== null)
  const entities: Entities = {
    User: {
      key: 'userId',
      fields: {
        userId: 'text', username: 'text', status: 'text', firstName: 'text', lastName: 'text', defaultFullName: 'text', email: 'text', businessPhone: 'text', title: 'text', department: 'text', division: 'text', location: 'text', hireDate: 'day',
        // it has these too, and nobody here asks for them
        dateOfBirth: 'day', salary: 'number', homePhone: 'text', lastModifiedDateTime: 'time',
      },
      links: { manager: { to: 'User', one: true, rows: ({ userId }) => { const one = managerOf(byId(String(userId))!); return one ? userRows([one]) : [] } } },
      rows: () => userRows(workers),
    },
    EmpJob: {
      key: 'userId',
      fields: { userId: 'text', seqNumber: 'id', startDate: 'day', endDate: 'day', department: 'text', jobTitle: 'text', managerId: 'text', timeTypeProfileCode: 'text', holidayCalendarCode: 'text', payGrade: 'text' },
      // Not documented: what stands in "managerId" for whoever has none. Here it is "NO_MANAGER", as in an import
      rows: () => inJob().map((one) => ({ userId: one.id, seqNumber: '1', startDate: '2023-04-01', endDate: '9999-12-31', department: one.unit, jobTitle: one.title, managerId: managerOf(one)?.id ?? 'NO_MANAGER', timeTypeProfileCode: one.profile === '' ? null : one.profile, holidayCalendarCode: 'DEU_NW', payGrade: 'GR-05' })),
    },
    FODepartment: {
      key: 'externalCode',
      fields: { externalCode: 'text', startDate: 'day', endDate: 'day', name: 'text', description: 'text', headOfUnit: 'text', parent: 'text', costCenter: 'text', status: 'text' },
      rows: () => [
        ...units.map(({ code, name, head, status }): Row => ({ externalCode: code, startDate: '2023-04-01', endDate: '9999-12-31', name, description: null, headOfUnit: head, parent: code === 'ACME' ? null : 'ACME', costCenter: null, status })),
        ...Array.from({ length: more }, (_, at): Row => ({ externalCode: `MORE_${at + 1}`, startDate: '2023-04-01', endDate: '9999-12-31', name: `Shop ${at + 1}`, description: null, headOfUnit: null, parent: 'ACME', costCenter: null, status: 'A' })),
      ],
    },
    TimeType: {
      key: 'externalCode',
      fields: { externalCode: 'text', externalName_localized: 'text', externalName_defaultValue: 'text', externalName_en_US: 'text', externalName_de_DE: 'text', unit: 'text', category: 'text', country: 'text', allowedFractionsUnitDay: 'text', loaStartEventReason: 'text', loaEndEventReason: 'text', workflowConfiguration: 'text', activateCancellationWorkflow: 'yes' },
      rows: () => KINDS.map(kindRow),
    },
    AvailableTimeType: {
      key: 'externalCode',
      fields: { externalCode: 'text', TimeTypeProfile_externalCode: 'text', TimeTypeProfile_mdfSystemEffectiveStartDate: 'day', timeType: 'text', enabledInEssScenario: 'yes', favoriteTimeType: 'yes', hideAccountBalance: 'yes' },
      links: { timeTypeNav: { to: 'TimeType', one: true, rows: ({ timeType }) => KINDS.filter(({ code }) => code === timeType).map(kindRow) } },
      // a profile has versions: one of before had another kind in it, and in one that is entered already for later that kind comes back
      rows: () => ['2020-01-01', '2023-04-01', '2030-01-01'].flatMap((start) => KINDS.filter(({ once }) => start !== '2023-04-01' || !once).map((one) => ({
        externalCode: `${start}-${one.code}`, TimeTypeProfile_externalCode: PROFILE, TimeTypeProfile_mdfSystemEffectiveStartDate: start, timeType: one.code, enabledInEssScenario: !one.onlyForAdministrators, favoriteTimeType: false, hideAccountBalance: false,
      }))),
    },
    TimeAccountType: { key: 'externalCode', fields: { externalCode: 'text', externalName_localized: 'text', externalName_defaultValue: 'text', unit: 'text' }, rows: () => Object.entries(ACCOUNTS).map(([code, { name, unit }]) => ({ externalCode: code, externalName_localized: name, externalName_defaultValue: name, unit })) },
    EmpTimeAccountBalance: { key: 'timeAccount', fields: { timeAccount: 'text', timeAccountType: 'text', userId: 'text', balance: 'number', timeUnit: 'text', accountClosed: 'yes' }, rows: () => [] },
    EmployeeTime: {
      key: 'externalCode',
      fields: {
        externalCode: 'text', userId: 'text', timeType: 'text', startDate: 'day', endDate: 'day', approvalStatus: 'text', quantityInDays: 'number', quantityInHours: 'number', deductionQuantity: 'number', fractionQuantity: 'number', comment: 'text', undeterminedEndDate: 'yes',
        loaExpectedReturnDate: 'day', workflowRequestId: 'id', cancellationWorkflowRequestId: 'id', createdBy: 'text', createdDateTime: 'time', lastModifiedBy: 'text', lastModifiedDateTime: 'time',
      },
      links: { timeTypeNav: { to: 'TimeType', one: true, rows: ({ timeType }) => KINDS.filter(({ code }) => code === timeType).map(kindRow) } },
      rows: () => absences.map((one) => ({
        externalCode: one.code, userId: one.person, timeType: one.kind.code, startDate: one.from, endDate: one.to, approvalStatus: one.status, quantityInDays: one.days, quantityInHours: hoursOf(one), deductionQuantity: one.kind.unit === 'HOURS' ? hoursOf(one) : one.days, fractionQuantity: one.fraction, comment: one.comment,
        undeterminedEndDate: false, loaExpectedReturnDate: one.back, workflowRequestId: one.workflow, cancellationWorkflowRequestId: one.cancelling, createdBy: one.by, createdDateTime: one.at, lastModifiedBy: one.changedBy, lastModifiedDateTime: one.changed,
      })),
    },
    WfRequest: {
      key: 'wfRequestId',
      fields: { wfRequestId: 'id', status: 'text', module: 'text', currentStepNum: 'id', totalSteps: 'id', createdBy: 'text', createdDateTime: 'time', lastModifiedBy: 'text', lastModifiedDateTime: 'time', url: 'text' },
      links: { wfRequestStepNav: { to: 'WfRequestStep', one: false, rows: ({ wfRequestId }) => stepRows().filter((one) => one.wfRequestId === wfRequestId) } },
      rows: () => workflows.map((one) => ({ wfRequestId: one.id, status: one.status, module: 'GENERIC_OBJECT', currentStepNum: '1', totalSteps: '1', createdBy: one.by, createdDateTime: one.at, lastModifiedBy: one.owner ?? one.by, lastModifiedDateTime: one.changed, url: null })),
    },
    WfRequestStep: {
      key: 'wfRequestStepId',
      fields: { wfRequestStepId: 'id', wfRequestId: 'id', stepNum: 'id', role: 'text', approverType: 'text', ownerId: 'text', processedBy: 'text', status: 'text', createdDateTime: 'time', lastModifiedDateTime: 'time' },
      rows: () => stepRows(),
    },
  }
  const userRows = (all: readonly Worker[]): Row[] => all.map((one) => ({
    userId: one.id, username: one.username, status: one.status, firstName: one.first, lastName: one.last, defaultFullName: fullName(one), email: one.mail, businessPhone: one.unit === null ? null : one.phone, title: one.title === '' ? null : one.title,
    department: one.unit === null ? null : `${unitOf(one)!.name} (${one.unit})`, division: null, location: one.unit === null ? null : 'Cologne (CGN)', hireDate: '2023-04-01', dateOfBirth: '1988-04-12', salary: 54_321, homePhone: '+49 221 99999', lastModifiedDateTime: time(),
  }))
  const kindRow = (one: Kind): Row => ({
    externalCode: one.code, externalName_localized: one.name, externalName_defaultValue: one.name, externalName_en_US: one.name, externalName_de_DE: one.german, unit: one.unit, category: one.category, country: 'DEU', allowedFractionsUnitDay: one.unit === 'DAYS' ? one.fractions : null,
    loaStartEventReason: one.leave ? 'PARLOA' : null, loaEndEventReason: one.leave ? 'RTW' : null, workflowConfiguration: one.workflow, activateCancellationWorkflow: one.asksToCancel === true,
  })
  const stepRows = (): Row[] => workflows.map((one) => ({
    wfRequestStepId: String(Number(one.id) + 5_000), wfRequestId: one.id, stepNum: '1', role: one.group ? 'HR Time' : 'Employee Manager', approverType: one.group ? 'DYNAMIC_GROUP' : 'ROLE', ownerId: one.owner, processedBy: one.status === 'PENDING' ? null : one.owner, status: one.status, createdDateTime: one.at, lastModifiedDateTime: one.changed,
  }))
  const NEEDS: Readonly<Record<string, Right>> = {
    User: 'Employee Export', EmpJob: 'Employee Central HRIS OData API (read-only)', FODepartment: 'Employee Central Foundation OData API (read-only)', WfRequest: 'Manage Workflow Requests', WfRequestStep: 'Manage Workflow Requests',
    ...Object.fromEntries(['TimeType', 'AvailableTimeType', 'TimeAccountType', 'EmpTimeAccountBalance', 'EmployeeTime'].map((name) => [name, 'Time Management Object Permissions'])),
  }
  // Not documented: with which code the services refuse a set of records
  const noRight = (set: string) => new No(403, 'COE_GENERAL_FORBIDDEN', `[COE0020]User ${DEV_SUCCESSFACTORS.user} does not have the permission to access ${set}.`)
  const notThere = () => new No(404, 'NotFoundException', 'Requested entity could not be found.')

  /** Whether a birth date, a salary or a private number comes along, also with somebody beside the record. */
  const givesAway = (set: string, { fields, open }: Wanted): boolean => (set === 'User' && (fields === null || PRIVATE.some((name) => fields.has(name)))) || [...open].some(([name, one]) => givesAway(entities[set]!.links![name]!.to, one))
  const OPTIONS = ['$filter', '$select', '$expand', '$orderby', '$top', '$skip', '$skiptoken', '$format', 'asOfDate']
  function read(call: AppCall, path: string): Answer {
    const { query, pageSize } = call
    const [, set = '', key] = /^\/(\w+)(?:\((?:'((?:[^']|'')*)'|\d+L)\))?$/.exec(path) ?? []
    // what somebody earns is there, and this account was never let in
    if (['EmpCompensation', 'EmpPayCompRecurring', 'EmpPayCompNonRecurring', 'PerPersonal'].includes(set)) throw noRight(set)
    if (!Object.hasOwn(entities, set)) throw new No(404, 'COE_ENTITY_NOT_FOUND', `[COE0009]Entity ${set || path.slice(1, 60)} is not found.`)
    if (!rights.has(NEEDS[set]!)) throw noRight(set)
    const wrong = [...query.keys()].find((name) => !OPTIONS.includes(name) && !(set === 'EmpTimeAccountBalance' && name === 'balanceAsOfDate'))
    if (wrong !== undefined) throw new No(400, 'COE_GENERAL_BAD_REQUEST', `[COE0024]Unknown query option ${wrong}.`)
    const wanted = wantedOf(entities, set, query.get('$select'), query.get('$expand'))
    if (givesAway(set, wanted)) gaveAway++
    const base = `${around.at(HOST)}${ODATA}`
    const shown = (row: Row) => entryOf(entities, set, row, wanted, base)
    const entity = entities[set]!
    const id = key?.replaceAll("''", "'") ?? /\((\d+)L\)$/.exec(path)?.[1]
    if (id !== undefined) {
      const row = entity.rows().find((one) => one[entity.key] === id)
      if (!row) throw notThere()
      return { status: 200, body: { d: shown(row) } }
    }
    // what has a history is asked for one day
    const day = query.get('asOfDate') ?? today()
    if (!isDay(day)) throw new No(400, 'COE_GENERAL_BAD_REQUEST', '[COE0024]asOfDate has to be a day.')
    const holds = (row: Row): boolean => !['EmpJob', 'FODepartment'].includes(set) || String(row.startDate) <= day
    const filter = query.get('$filter')
    const { fits, names } = filter === null ? { fits: () => true, names: new Set<string>() } : filterOf(entities, set, filter)
    let rows: Row[]
    if (set === 'EmpTimeAccountBalance') rows = balances(query, filter, names).filter(fits)
    // "a query without a $filter returns only active users". Not documented: what one with a filter that says nothing about the status returns. Here it is the same
    else rows = entity.rows().filter((row) => holds(row) && fits(row) && !(set === 'User' && !names.has('status') && row.status !== 't'))
    const order = query.get('$orderby')
    if (order !== null) {
      const [, name = '', way] = /^(\w+)(?: (asc|desc))?$/.exec(order) ?? []
      if (!Object.hasOwn(entity.fields, name)) throw unknownField(set, name)
      rows = rows.toSorted((a, b) => ((a[name] ?? '') < (b[name] ?? '') ? -1 : (a[name] ?? '') > (b[name] ?? '') ? 1 : 0) * (way === 'desc' ? -1 : 1))
    }
    const top = query.get('$top') === null ? Infinity : Number(query.get('$top'))
    // Not documented: what comes for more than one page. SAP says only that a page has 1,000 records at most
    if (!(top === Infinity || (Number.isInteger(top) && top >= 0 && top <= MOST_ROWS))) throw new No(400, 'COE_GENERAL_BAD_REQUEST', '[COE0024]Invalid value for $top.')
    const [from, size] = [Number(query.get('$skiptoken') ?? query.get('$skip') ?? 0), Math.min(MOST_ROWS, pageSize ?? MOST_ROWS)]
    rows = rows.slice(0, top)
    const again = new URLSearchParams(query)
    again.set('$skiptoken', String(from + size))
    return { status: 200, body: { d: { results: rows.slice(from, from + size).map(shown), ...(rows.length > from + size && { __next: `${base}${path}?${again}` }) } } }
  }
  /** It is worked out for some people on one day, so nobody gets it for everybody. */
  function balances(query: URLSearchParams, filter: string | null, names: Set<string>): Row[] {
    const on = query.get('balanceAsOfDate') ?? today()
    if (!isDay(on)) throw new No(400, 'COE_GENERAL_BAD_REQUEST', '[COE0024]balanceAsOfDate has to be a day.')
    if (filter === null || !names.has('userId') || [...names].some((one) => !['userId', 'timeAccountType'].includes(one))) throw new No(400, 'COE_UNSUPPORTED_FEATURE', 'Unsupported feature: filter EmpTimeAccountBalance by userId and timeAccountType, and by nothing else.')
    return workers.filter(({ profile }) => profile === PROFILE).flatMap((one) => Object.keys(ACCOUNTS).map((account): Row => ({ timeAccount: `${one.id}-${account}`, timeAccountType: account, userId: one.id, balance: leftOf(one, account, on), timeUnit: ACCOUNTS[account]!.unit, accountClosed: false }))
      .concat({ timeAccount: `${one.id}-LAST-YEAR`, timeAccountType: 'VACATION_ACC', userId: one.id, balance: 0, timeUnit: 'DAYS', accountClosed: true }))
  }

  // ── What an upsert does ──────────────────────────────────────────────────────────────

  const FIELDS = ['__metadata', 'externalCode', 'userId', 'timeType', 'startDate', 'endDate', 'approvalStatus', 'fractionQuantity', 'quantityInDays', 'quantityInHours', 'startTime', 'endTime', 'loaExpectedReturnDate', 'comment']
  /** Why it was not saved: it stands in an answer with 200. */
  class Unsaved extends Error {}
  const dayFrom = (value: unknown, name: string): string => {
    const at = Number(/^\/Date\((-?\d+)(?:[+-]\d{4})?\)\/$/.exec(typeof value === 'string' ? value : '')?.[1] ?? Number.NaN)
    if (Number.isNaN(at)) throw new Unsaved(`Save batch MDF object failed! 0:Property ${name} is required. with the index 0`)
    return dayOf(at)
  }
  function saved(given: unknown, isConfirmed: boolean): Absence {
    if (!isRecord(given) || !isRecord(given.__metadata) || !/^EmployeeTime(?:\('.*'\))?$/.test(String(given.__metadata.uri))) throw new Unsaved('Only EmployeeTime can be saved here.')
    const wrong = Object.keys(given).find((name) => !FIELDS.includes(name))
    if (wrong !== undefined) throw new Unsaved(`[COE0021]Invalid property names: EmployeeTime/${wrong}. Please check the property name and correct it.`)
    if (given.startTime !== undefined || given.endTime !== undefined) throw new Unsaved('Save batch MDF object failed! 0:The start time and end time should be empty. with the index 0')
    const by = NUMBERS.api!
    const code = typeof given.externalCode === 'string' && given.externalCode !== '' ? given.externalCode : newId()
    if (code.length > 128) throw new Unsaved('Save batch MDF object failed! 0:The external code is too long. with the index 0')
    const before = absences.find((one) => one.code === code)
    const status = given.approvalStatus
    if (status !== undefined && !['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'].includes(String(status))) throw new Unsaved(`Save batch MDF object failed! 0:"${String(status).slice(0, 40)}" is not a valid value for approvalStatus. with the index 0`)
    const one = byId(String(given.userId ?? ''))
    const kind = KINDS.find((each) => each.code === given.timeType)
    if (!one || one.status !== 't') throw new Unsaved(`Save batch MDF object failed! 0:"${String(given.userId ?? '').slice(0, 40)}" is not a valid value for userId. with the index 0`)
    if (!kind || kind.once || one.profile !== PROFILE) throw new Unsaved(`Save batch MDF object failed! 0:The time type "${String(given.timeType ?? '').slice(0, 40)}" is not available for the employee. with the index 0`)
    const [from, to] = [dayFrom(given.startDate, 'startDate'), dayFrom(given.endDate, 'endDate')]
    if (status === 'CANCELLED') {
      if (!before) throw new Unsaved('Save batch MDF object failed! 0:The absence does not exist. with the index 0')
      if (before.status !== 'PENDING' && before.status !== 'APPROVED') throw new Unsaved(`Save batch MDF object failed! 0:An absence in the status ${before.status} cannot be cancelled. with the index 0`)
      const asks = before.status === 'APPROVED' && kind.asksToCancel && !isAdministrator ? begin(one, kind, by) : null
      if (before.status === 'PENDING') closes(before.workflow, 'CANCELLED')
      changes(before, by, asks ? { status: 'PENDING_CANCELLATION', cancelling: asks.id } : { status: 'CANCELLED' })
      return before
    }
    if (to < from) throw new Unsaved('Save batch MDF object failed! 0:The end date must not be before the start date. with the index 0')
    if (kind.leave && (given.loaExpectedReturnDate === undefined || dayFrom(given.loaExpectedReturnDate, 'loaExpectedReturnDate') !== dayOf(Date.parse(to) + DAY))) throw new Unsaved('Save batch MDF object failed! 0:Expected return date must be one day later than end date. with the index 0')
    const fraction = given.fractionQuantity === undefined ? null : Number(given.fractionQuantity)
    if (fraction !== null && (!(fraction > 0) || from !== to || (kind.unit === 'DAYS' && (kind.fractions !== 'HALF_DAY' || ![0.5, 1].includes(fraction))))) throw new Unsaved('Save batch MDF object failed! 0:This fraction of a day is not allowed for the time type. with the index 0')
    const working = daysBetween(from, to).filter((day) => !isFree(day))
    if (working.length === 0) throw new Unsaved('Save batch MDF object failed! 0:The employee has no planned working time in this period. with the index 0')
    const days = fraction === null ? working.length : kind.unit === 'DAYS' ? fraction : fraction / 8
    const other = absences.find((each) => each !== before && each.person === one.id && STANDS.includes(each.status) && each.from <= to && each.to >= from && each.days + days > 1)
    if (other) throw new Unsaved(`Save batch MDF object failed! 0:The absence collides with "${other.kind.name}" from ${other.from} to ${other.to}. with the index 0`)
    if (kind.account !== null && (kind.unit === 'HOURS' ? days * 8 : days) > leftOf(one, kind.account, '9999-12-31')) throw new Unsaved('Save batch MDF object failed! 0:The balance of the time account is not sufficient. with the index 0')
    // Not documented: what comes when an approval would be needed and the parameter is missing
    if (kind.workflow !== null && !isAdministrator && !isConfirmed) throw new Unsaved('Save batch MDF object failed! 0:The change starts a workflow. Confirm it with workflowConfirmed=true. with the index 0')
    if (before) closes(before.workflow, 'CANCELLED')
    const workflow = isAdministrator ? null : begin(one, kind, by)
    const values = {
      person: one.id, kind, from, to, days, fraction, back: kind.leave ? dayOf(Date.parse(to) + DAY) : null, comment: typeof given.comment === 'string' && given.comment !== '' ? given.comment : null, workflow: workflow?.id ?? null,
      // what an administrator writes is written as it stands, and without a word it is approved
      status: (workflow ? 'PENDING' : isAdministrator ? (status ?? 'APPROVED') : 'APPROVED') as Status,
    }
    if (before) { changes(before, by, values); return before }
    return enter(one, kind, [from, to], { code, by, changedBy: by, ...values })
  }
  function upsert(call: AppCall): Answer {
    if (!rights.has('Time Management Object Permissions')) throw noRight('EmployeeTime')
    const body = mediaType(call.headers) === 'application/json' ? jsonOf(call.body) : undefined
    const all = Array.isArray(body) ? body : [body]
    if (all.length === 0 || !all.every(isRecord)) throw new No(400, 'COE_GENERAL_BAD_REQUEST', '[COE0030]The body is not valid JSON.')
    const isConfirmed = call.query.get('workflowConfirmed') === 'true'
    return {
      status: 200,
      body: {
        d: all.map((one, index) => {
          try {
            const { code } = saved(one, isConfirmed)
            return { key: `EmployeeTime/externalCode=${code}`, status: 'OK', editStatus: 'UPSERTED', message: null, index, httpCode: 200, inlineResults: [] }
          } catch (error) {
            if (!(error instanceof Unsaved)) throw error
            return { key: null, status: 'ERROR', editStatus: null, message: error.message, index, httpCode: 500, inlineResults: [] }
          }
        }),
      },
    }
  }

  // ── Signing in ───────────────────────────────────────────────────────────────────────

  /** It reads the one form of a statement for which the signature holds, and no other way to write the same XML. */
  function whyNot(statement: string): string | null {
    const xml = Buffer.from(statement, 'base64').toString('utf8')
    const all = (pattern: RegExp): string | undefined => pattern.exec(xml)?.[1]
    const signature = /<ds:Signature [\s\S]*<\/ds:Signature>/.exec(xml)?.[0]
    const signed = signature === undefined ? undefined : /<ds:SignedInfo>[\s\S]*<\/ds:SignedInfo>/.exec(signature)?.[0]
    if (signature === undefined || signed === undefined) return 'Unable to verify the signature of the SAML assertion.'
    const [certificate, value] = [all(/<ds:X509Certificate>([^<]+)</), all(/<ds:SignatureValue>([^<]+)</)]
    if (certificate === undefined || value === undefined || !certificates.includes(certificate)) return 'Unable to verify the signature of the SAML assertion: the certificate is not the one of the client.'
    const isWhole = signed.includes(`<ds:DigestValue>${createHash('sha256').update(xml.replace(signature, '')).digest('base64')}</ds:DigestValue>`)
    const key = createPublicKey(new X509Certificate(Buffer.from(certificate, 'base64')).publicKey.export({ type: 'spki', format: 'pem' }))
    if (!isWhole || !verify('sha256', Buffer.from(signed.replace('<ds:SignedInfo>', '<ds:SignedInfo xmlns:ds="http://www.w3.org/2000/09/xmldsig#">')), key, Buffer.from(value, 'base64'))) return 'Unable to verify the signature of the SAML assertion.'
    if (all(/<saml2:Issuer>([^<]*)</) !== 'www.successfactors.com') return 'The issuer of the SAML assertion is wrong.'
    if (all(/<saml2:Audience>([^<]*)</) !== 'www.successfactors.com') return 'The audience of the SAML assertion is wrong.'
    const recipient = all(/ Recipient="([^"]*)"/) ?? ''
    // the made-up host can lie behind any address of this machine, such as a line that is slow on purpose
    if (!/^https?:\/\//.test(recipient) || !recipient.endsWith(`/${HOST}/oauth/token`)) return 'The recipient of the SAML assertion is wrong.'
    const [from, to] = [Date.parse(all(/<saml2:Conditions NotBefore="([^"]*)"/) ?? ''), Date.parse(all(/<saml2:Conditions NotBefore="[^"]*" NotOnOrAfter="([^"]*)"/) ?? '')]
    if (!(from <= time() && to > time())) return 'The SAML assertion is expired or not valid yet.'
    const says = (name: string): string | undefined => new RegExp(`<saml2:Attribute Name="${name}"><saml2:AttributeValue>([^<]*)<`).exec(xml)?.[1]
    if (says('api_key') !== DEV_SUCCESSFACTORS.clientId) return 'The api_key of the SAML assertion is wrong.'
    const name = all(/<saml2:NameID[^>]*>([^<]*)</)
    const one = workers.find((each) => (says('use_username') === 'true' ? each.username : each.id) === name)
    // every other user would work here too. This made-up company lets its program in as one
    return one?.key === 'api' ? null : 'Unable to authenticate the client (Login failed - invalid user)'
  }
  async function token(call: AppCall): Promise<Answer> {
    const no = (status: number, why: string): Answer => ({ status, body: { errorHttpCode: String(status), errorMessage: why } })
    const form = await formOf(call)
    if (!form) return no(400, 'The body has to be a form.')
    const field = (name: string): string => String(form.get(name) ?? '')
    if (field('grant_type') !== SAML_GRANT) return no(400, 'Unsupported grant type.')
    if (field('company_id') !== DEV_SUCCESSFACTORS.company) return no(401, 'Unable to authenticate the client: the company ID is wrong.')
    if (field('client_id') !== DEV_SUCCESSFACTORS.clientId) return no(401, 'Unable to authenticate the client: the client ID is wrong.')
    const why = whyNot(field('assertion'))
    if (why !== null) return no(401, why)
    const access = randomBytes(48).toString('base64url')
    tokens.set(access, time() + 86_399_000)
    return { status: 200, body: { access_token: access, token_type: 'Bearer', expires_in: 86_399 } }
  }

  const refusal = ({ status, code, message, headers }: No): Answer => ({ status, headers, body: { error: { code, message: { lang: 'en-US', value: message } } } })
  const signedOut = () => new No(401, 'LGN0007', '[LGN0007]Invalid OAuth token')

  reset()
  return {
    name: 'successfactors',
    label: 'SAP SuccessFactors: people, units, absences and who approves them, and its sign-in with a signed statement',
    hosts: [HOST],
    async handle(call) {
      const { method, path } = call
      if (path === '/oauth/token') return method === 'POST' ? token(call) : { status: 405, body: '' }
      if (!path.startsWith(`${ODATA}/`)) return { status: 404, headers: { 'content-type': 'text/html' }, body: '<html><head><title>Not Found</title></head><body><h1>Not Found</h1></body></html>' }
      try {
        const ends = tokens.get(bearerOf(call.headers.authorization) ?? '')
        if (ends === undefined || ends <= time()) throw signedOut()
        // Not documented: SAP names 429 and no number
        const wait = limits.take('successfactors', 10, 10)
        if (wait !== null) throw new No(429, 'TOO_MANY_REQUESTS', 'Too many requests. Try again later.', { 'retry-after': String(wait) })
        const inner = decodeURIComponent(path.slice(ODATA.length))
        if (method === 'POST' && inner === '/upsert') return upsert(call)
        if (method !== 'GET') throw new No(405, 'COE_GENERAL_BAD_REQUEST', '[COE0031]This method is not made up here.')
        return read(call, inner)
      } catch (error) {
        if (error instanceof No) return refusal(error)
        throw error
      }
    },
    failure(kind, call, retryAfter) {
      if (kind === 'token_ended') {
        tokens.delete(bearerOf(call.headers.authorization) ?? '')
        return refusal(signedOut())
      }
      return refusal(kind === 'error_500' ? new No(500, 'COE_GENERAL_SERVER_ERROR', '[COE0001]Internal server error (ordered)') : new No(429, 'TOO_MANY_REQUESTS', 'Too many requests. Try again later.', { 'retry-after': String(retryAfter) }))
    },
    state: () => structuredClone({
      absences: absences.map((one) => ({ request: one.code, person: fullName(byId(one.person)!), kind: one.kind.name, from: one.from, to: one.to, quantity: one.days, status: one.status, by: byId(one.by)!.username, comment: one.comment })),
      entries: absences.filter(({ status }) => STANDS.includes(status)).flatMap((one) => daysBetween(one.from, one.to).filter((day) => !isFree(day)).map((date) => ({ person: fullName(byId(one.person)!), kind: one.kind.name, date, status: one.status }))),
      workflows: workflows.map(({ id, status, by }) => ({ workflow: id, status, by: byId(by)!.username })),
      people: Object.fromEntries(workers.map(({ key, id }) => [key, id])), rights: [...rights], administrator: isAdministrator, gave_away: gaveAway,
    }),
    signIns: () => ({ company: DEV_SUCCESSFACTORS.company, client_id: DEV_SUCCESSFACTORS.clientId, 'with a certificate': `POST /_dev/successfactors/certificate gives its key and its certificate; user: ${DEV_SUCCESSFACTORS.user}` }),
    guide: {
      follows: [`${KB}/3288045`, `${KB}/3708464`, `${KB}/2736579`, `${KB}/2772208`, `${KB}/3700589`, `${KB}/3755271`, 'https://api.sap.com/package/SuccessFactorsEmployeeCentral/overview'],
      read: '2026-12-29',
      notPlayed: ['who may see which person: the account sees everybody', 'more than one step of an approval, and somebody who sends a request back', 'records with a history: there is only what holds today', 'times of a day, recurring absences, and rules of a company of its own', 'every other object, such as a new employee'],
      refusals: [
        { what: 'A token that ended or that nobody gave', answer: '401 with [LGN0007]', document: `${KB}/3363304` },
        { what: 'A set of records for which the account has no permission, such as what somebody earns', answer: '403', document: `${KB}/2736579` },
        { what: 'Somebody or something that is not there', answer: '404', document: `${KB}/3363304` },
        { what: 'A property that does not exist, in a filter or among the columns', answer: '400 with [COE0021]', document: `${KB}/3363304` },
        { what: 'Balances without a filter on the person, or with a filter on something else', answer: '400 COE_UNSUPPORTED_FEATURE', document: `${KB}/3755271` },
        { what: 'An absence on days that are taken, without working time, over what is left, or of a kind that the person does not have', answer: '200, with status ERROR and httpCode 500 inside', document: `${KB}/3288045` },
        { what: 'A leave without the day after its last one as the expected return', answer: '200, with status ERROR and "Expected return date must be one day later than end date."', document: 'https://learning.sap.com/courses/sap-successfactors-time-management-academy/handling-leave-absences' },
        { what: 'Taking back what was refused or taken back already', answer: '200, with status ERROR inside', document: `${KB}/3288045` },
        { what: 'A signed statement with another key, for somebody else, for another client, or that ended', answer: '401 with errorHttpCode and errorMessage', document: 'https://www.npmjs.com/package/sf-oauth' },
      ],
    },
    commands: {
      decide: {
        takes: '{ "request": "<external code, or a person>", "answer": "approve" | "deny" }: whoever has to approve it answers in SuccessFactors, also whether an absence may be taken back',
        run(input) {
          onlyFields(input, 'request', 'answer')
          const text = textIn(input, 'request')
          const about = workers.find(({ key }) => key === text)?.id
          const one = absences.findLast((each) => (each.status === 'PENDING' || each.status === 'PENDING_CANCELLATION') && (each.code === text || each.person === about))
          if (!one) throw new BadCommand('no such request waits for somebody')
          const answer = textIn(input, 'answer')
          if (answer !== 'approve' && answer !== 'deny') throw new BadCommand('answer is approve or deny')
          const isBack = one.status === 'PENDING_CANCELLATION'
          const workflow = workflowOf(isBack ? one.cancelling : one.workflow)!
          closes(workflow.id, answer === 'approve' ? 'COMPLETED' : 'REJECTED')
          changes(one, workflow.owner ?? NUMBERS.olivia!, { status: isBack ? (answer === 'approve' ? 'CANCELLED' : 'APPROVED') : answer === 'approve' ? 'APPROVED' : 'REJECTED' })
          return { request: one.code }
        },
      },
      enter: {
        takes: '{ "person": "mia", "kind"?: "VACATION", "from": "2027-04-05", "to"?: "2027-04-09" }: somebody enters an absence in SuccessFactors itself, and it is approved',
        run(input) {
          onlyFields(input, 'person', 'kind', 'from', 'to')
          const [one, from] = [workerMeant(input.person), textIn(input, 'from')]
          const [to, kind] = [textIn(input, 'to', from), KINDS.find(({ code }) => code === textIn(input, 'kind', 'VACATION'))]
          if (!isDay(from) || !isDay(to) || !kind) throw new BadCommand(`from and to are days, and kind is one of ${KINDS.map(({ code }) => code).join(', ')}`)
          const workflow = begin(one, kind, one.id)
          closes(workflow?.id ?? null, 'COMPLETED')
          return { request: enter(one, kind, [from, to], { workflow: workflow?.id ?? null }).code }
        },
      },
      hire: {
        takes: '{ "name": "Nina Neu", "unit"?: "REP" }: somebody new begins, and takes a day off for a move, which is approved',
        run(input) {
          onlyFields(input, 'name', 'unit')
          const [name, unit] = [textIn(input, 'name'), units.find(({ code }) => code === textIn(input, 'unit', 'REP'))]
          if (!unit) throw new BadCommand(`unit is one of ${units.map(({ code }) => code).join(', ')}`)
          const key = plainText(name).replaceAll(/\W+/g, '-')
          if (workers.some((one) => one.key === key)) throw new BadCommand('somebody with this name works here already')
          const [first = '', ...last] = name.split(' ')
          const one = hired(key, String(200_001 + workers.length), [first, last.join(' ')], `${plainText(name).replaceAll(/\W+/g, '.')}@acme.test`, 'Technician', unit.code)
          const day = daysBetween(today(), dayOf(time() + 7 * DAY)).find((each) => !isFree(each))!
          return { person: one.id, request: enter(one, KINDS[1]!, [day, day]).code }
        },
      },
      touch: {
        takes: '{ "request": "<external code>" }: SuccessFactors works out the absence anew, as after a change of the calendar. Nothing about it is different',
        run(input) {
          onlyFields(input, 'request')
          const one = absences.find(({ code }) => code === input.request)
          if (!one) throw new BadCommand('there is no such request')
          changes(one, NUMBERS.api!, {})
        },
      },
      rights: {
        takes: `{ "rights": ["Employee Export"] }: which permissions the account has: ${SUCCESSFACTORS_RIGHTS.join(', ')}`,
        run(input) {
          onlyFields(input, 'rights')
          if (!Array.isArray(input.rights) || input.rights.some((one) => !SUCCESSFACTORS_RIGHTS.includes(one as Right))) throw new BadCommand(`rights is a list of ${SUCCESSFACTORS_RIGHTS.join(', ')}`)
          rights = new Set(input.rights as Right[])
        },
      },
      administrator: {
        takes: '{ "yes": true }: whether the account has "Admin Access to MDF OData API". What it enters is then approved without asking anybody',
        run(input) {
          onlyFields(input, 'yes')
          if (typeof input.yes !== 'boolean') throw new BadCommand('yes is true or false')
          isAdministrator = input.yes
        },
      },
      units: {
        takes: '{ "more": 1500 }: how many units the company has beside the five that are here',
        run(input) {
          onlyFields(input, 'more')
          if (typeof input.more !== 'number' || !Number.isInteger(input.more) || input.more < 0 || input.more > 20_000) throw new BadCommand('more is a whole number from 0 to 20000')
          more = input.more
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
      certificate: {
        takes: '{ "pem"?: "-----BEGIN CERTIFICATE-----…" }: an administrator registers the program with this certificate (never its private key), or with a new one. The answer has what a connection needs',
        run(input) {
          onlyFields(input, 'pem')
          const pem = maybeText(input, 'pem')
          const { certificate, key } = pem === undefined ? selfSignedClient(365) : { certificate: pem, key: null }
          let read: X509Certificate
          try {
            read = new X509Certificate(certificate)
          } catch {
            throw new BadCommand('pem is no certificate')
          }
          certificates.push(read.raw.toString('base64'))
          return { client_id: DEV_SUCCESSFACTORS.clientId, company: DEV_SUCCESSFACTORS.company, user: DEV_SUCCESSFACTORS.user, ...(key !== null && { private_key: key, certificate, secret: `${key.trim()}\n${certificate}` }) }
        },
      },
    },
    reset,
  }
}
