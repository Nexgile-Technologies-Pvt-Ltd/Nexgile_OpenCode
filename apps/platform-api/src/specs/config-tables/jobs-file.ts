/**
 * DBR-6 (#1017): the plan of a night batch out of a file, as rows of eleven columns (`JOB_COLUMNS`,
 * docs/specs/batch-jobs.md). From there it is a configuration table like any other (`service.ts`).
 *
 * - **A table** (CSV or Excel) or **JSON** with a row or an entry for each job, columns and fields known by their names. A job
 *   may have a row for each job that it waits for.
 * - **Exports of schedulers**: Control-M (XML and JSON), a crontab, Windows Task Scheduler (`jobs-scheduler.ts`, `jobs-cron.ts`).
 *
 * What does not read is left out and counted, with its row; nothing is guessed. A second file that says nothing of the order
 * (durations and owners, say) fills in the plan that is there ({@link filledIn}). Pure: bytes in, cells out.
 */
import { CONFIG_TABLE_LIMITS, type CheckedJobs, type ConfigJobsFormat } from '@nexgile/platform-client'
import { clockCell, clockOf, JOB_COLUMNS, jobFinder, jobRow, plannedJobs, planOf, type JobColumn, type PlannedJob } from '@nexgile/spec-model/job-plan'
import { decodeText } from '@nexgile/file-readers/encoding'
import { oneLine } from '@nexgile/file-readers/xlsx-workbook'
import { ConfigTableRefused, foldName, readTableFile, type ReadTable } from './file.ts'
import { isCrontab, jobsOfCrontab, newJob, programOf, readCron, type SaidJob } from './jobs-cron.ts'
import { isControlM, isControlMJson, isTaskScheduler, jobsOfControlMJson, jobsOfControlMXml, jobsOfTaskScheduler, taskSchedulerRoot } from './jobs-scheduler.ts'
import { readXml, type XmlProblem } from '@nexgile/shared/codebase-index/xml-elements'

const L = CONFIG_TABLE_LIMITS
/** Rows that a check names. */
const NAMED_ROWS = 10
/** Circles that a check names, and jobs of one. */
const NAMED_CIRCLES = 5
const NAMED_COLUMNS = 10
const JOBS_OF_CIRCLE = 20

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type JsonObject = { [key: string]: Json }
const isObject = (value: Json | undefined): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)

export interface JobFile {
  table: ReadTable
  facts: CheckedJobs
}

// ── columns ──────────────────────────────────────────────────────────────────

const plain = (name: string) => foldName(name.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** How a column or a field is called, beside its own name. */
const CALLED: Record<JobColumn, readonly string[]> = {
  job: ['job name', 'jobname', 'job id', 'name', 'task', 'task name', 'auftrag', 'auftragsname', 'aufgabe', 'name des jobs', 'tâche', 'travail', 'nom', 'nom du job'],
  starts: ['start', 'starts at', 'starts at or after', 'starts after', 'start time', 'start at', 'not before', 'from', 'from time', 'earliest start', 'beginn', 'startet', 'startet um', 'startzeit', 'début', 'démarre'],
  'waits for jobs': ['waits for', 'waits for job', 'waits', 'depends on', 'dependencies', 'dependency', 'predecessor', 'predecessors', 'after', 'after job', 'after jobs', 'runs after', 'wartet auf', 'wartet auf jobs', 'vorgänger', 'nach', 'attend', 'attend les jobs', 'prédécesseurs'],
  'waits for files': ['waits for file', 'files', 'file', 'trigger file', 'trigger files', 'wartet auf dateien', 'wartet auf datei', 'dateien', 'datei', 'attend les fichiers', 'fichiers'],
  calendar: ['days', 'schedule', 'runs on', 'frequency', 'kalender', 'tage', 'calendrier', 'jours'],
  'usual duration (min)': ['usual duration', 'duration', 'average duration', 'avg duration', 'run time', 'runtime', 'average run time', 'avg run time', 'elapsed', 'elapsed time', 'minutes', 'dauer', 'übliche dauer', 'laufzeit', 'durée', 'durée habituelle'],
  'latest end': ['latest end time', 'must end by', 'must be done by', 'must finish by', 'must be finished by', 'ends by', 'end by', 'finish by', 'done by', 'deadline', 'due', 'due out', 'due time', 'sla', 'spätestes ende', 'ende spätestens', 'muss fertig sein um', 'muss fertig sein bis', 'muss enden um', 'muss enden bis', 'fertig bis', 'frist', 'fin au plus tard', 'doit finir avant', 'heure limite', 'échéance'],
  owner: ['team', 'owned by', 'responsible', 'responsible team', 'zuständig', 'verantwortlich', 'besitzer', 'responsable', 'équipe'],
  runs: ['program', 'programme', 'script', 'command', 'member', 'jcl', 'jcl member', 'programm', 'startet programm', 'lance'],
  group: ['folder', 'application', 'box', 'gruppe', 'ordner', 'anwendung', 'groupe', 'dossier'],
  remarks: ['remark', 'comment', 'comments', 'note', 'notes', 'description', 'bemerkung', 'bemerkungen', 'kommentar', 'beschreibung', 'remarque', 'remarques'],
}
const COLUMN_OF = new Map(JOB_COLUMNS.flatMap((column) => [column, ...CALLED[column]].map((name) => [plain(name), column] as const)))

const UNIT = / (?:in )?(?:min|mins|minutes?|minuten|s|sec|secs|seconds?|sekunden|h|hrs?|hours?|std|stunden)$/

/** Which column of the file is which of a plan; the exact name before another one that means the same. */
function columnsOf(names: readonly string[]): Map<JobColumn, number> {
  const out = new Map<JobColumn, number>()
  names.forEach((name, at) => {
    // `run time (seconds)`: the unit is read by itself
    const column = COLUMN_OF.get(plain(name)) ?? COLUMN_OF.get(plain(name).replace(UNIT, ''))
    if (column && (!out.has(column) || plain(name) === plain(column))) out.set(column, at)
  })
  return out
}
/** The names of a file that say nothing here: a deadline under a heading that nobody knows must not vanish without a word. */
const passedOver = (names: readonly string[], at: ReadonlyMap<JobColumn, number>): string[] => {
  const read = new Set(at.values())
  return names.filter((_, i) => !read.has(i))
}

// ── cells ───────────────────────────────────────────────────────────────────

/** Names in one cell: with commas, semicolons, bars or lines between them. */
const namesOf = (text: string): string[] => text.split(/[;|,\n]/).map((name) => name.trim()).filter((name) => name !== '' && !/^(?:-|–|none|n\/a|keine?r?|aucun)$/i.test(name))

/** `22:00`, `22.00 Uhr`, `10 pm`, `2200`, `22h00`; null for a text that is no time. */
export function timeOf(text: string): string | null {
  const found = /^(\d{1,2})(?:[:.h](\d{2})(?::(\d{2})(?:\.\d+)?)?|(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.|uhr|h)?$/i.exec(text.trim())
  if (!found) return null
  const half = found[5]?.toLowerCase().replaceAll('.', '')
  const minutes = found[2] ?? found[4]
  // a number alone is an hour only with a word that says so
  if (minutes === undefined && !half) return null
  let hours = Number(found[1])
  if (half === 'am' || half === 'pm') {
    if (hours < 1 || hours > 12) return null
    hours = (hours % 12) + (half === 'pm' ? 12 : 0)
  }
  const clock = `${String(hours).padStart(2, '0')}:${minutes ?? '00'}`
  return clockOf(clock) === null ? null : clock
}

/** `35`, `35 min`, `1 h 20 min`, `1:20` (hours and minutes), `0:00:45`, `PT1H20M` as minutes; `unit`: of a number alone. */
export function durationOf(text: string, unit: 'min' | 's' | 'h' = 'min'): number | null {
  const said = text.trim().replace(/\s+/g, ' ').replace(/(\d),(\d)/g, '$1.$2')
  const whole = (minutes: number) => (Number.isFinite(minutes) && minutes >= 0 && minutes <= 60 * 24 * 7 ? Math.round(minutes * 100) / 100 : null)
  if (/^\d+(?:\.\d+)?$/.test(said)) return whole(Number(said) * { min: 1, s: 1 / 60, h: 60 }[unit])
  const clock = /^(\d{1,3}):(\d{2})(?::(\d{2}))?$/.exec(said)
  if (clock) return Number(clock[2]) < 60 && Number(clock[3] ?? 0) < 60 ? whole(Number(clock[1]) * 60 + Number(clock[2]) + Number(clock[3] ?? 0) / 60) : null
  const parts = /^(?:pt)? ?(?:(\d+(?:\.\d+)?) ?(?:h|hours?|hrs?|stunden?|std\.?|heures?))? ?(?:(\d+(?:\.\d+)?) ?(?:m|min|mins|minutes?|minuten?))? ?(?:(\d+(?:\.\d+)?) ?(?:s|sec|secs|seconds?|sekunden?|secondes?))?$/i.exec(said)
  return parts && parts.slice(1).some((part) => part !== undefined) ? whole(Number(parts[1] ?? 0) * 60 + Number(parts[2] ?? 0) + Number(parts[3] ?? 0) / 60) : null
}

interface Read {
  jobs: SaidJob[]
  format: ConfigJobsFormat
  /** The columns that the file has something for. */
  said: Set<JobColumn>
  /** Rows or lines with a time or a duration that does not read. */
  unread: Set<number>
  /** Columns or fields of a table or a list that are none of the plan's, by their own names. */
  passedOver: string[]
}

type Said = Partial<Record<JobColumn, string | string[]>>

/** One row or entry of a file in the neutral format. */
function oneJob(number: number, of: Said, unit: 'min' | 's' | 'h', unread: Set<number>): SaidJob {
  const text = (column: JobColumn) => {
    const value = of[column]
    return oneLine(Array.isArray(value) ? value.join(', ') : (value ?? ''))
  }
  const names = (column: JobColumn) => {
    const value = of[column]
    return (Array.isArray(value) ? value.map((name) => oneLine(name)) : namesOf(value ?? '')).filter((name) => name !== '')
  }
  const job = newJob(number, text('job'))
  const starts = text('starts')
  const cron = starts.split(' ').length === 5 ? readCron(starts.split(' ')) : null
  if (cron) job.starts = cron.starts
  else {
    for (const one of starts === '' ? [] : names('starts')) {
      const time = timeOf(one)
      if (time === null) unread.add(number)
      else job.starts.push(time)
    }
  }
  const duration = text('usual duration (min)')
  job.minutes = duration === '' ? null : durationOf(duration, unit)
  if (duration !== '' && job.minutes === null) unread.add(number)
  const latest = text('latest end')
  job.latestEnd = latest === '' ? null : timeOf(latest)
  if (latest !== '' && job.latestEnd === null) unread.add(number)
  return {
    ...job,
    waitsForJobs: names('waits for jobs'),
    waitsForFiles: names('waits for files'),
    // `*/5 * * * *` beside a calendar of its own is still every five minutes
    calendar: [text('calendar') || cron?.days, cron?.rhythm].filter(Boolean).join(', ') || (cron ? 'daily' : ''),
    owner: text('owner'),
    // a whole command line may hold a password: its program is enough
    runs: /[\s\\/]/.test(text('runs')) ? programOf(text('runs')) : text('runs'),
    group: text('group'),
    remarks: [text('remarks')].filter((remark) => remark !== ''),
  }
}

const unitOf = (name: string): 'min' | 's' | 'h' => (/\b(?:s|sec|secs|seconds?|sekunden)\b/i.test(plain(name)) ? 's' : /\b(?:h|hours?|std|stunden)\b/i.test(plain(name)) ? 'h' : 'min')

function fromTable(table: ReadTable): Read {
  const at = columnsOf(table.columns)
  if (!at.has('job')) throw new ConfigTableRefused('jobs_no_name')
  if (at.size < 2) throw new ConfigTableRefused('jobs_nothing_said')
  const unread = new Set<number>()
  const unit = at.has('usual duration (min)') ? unitOf(table.columns[at.get('usual duration (min)')!]!) : 'min'
  const jobs = table.rows.map(({ number, cells }) => oneJob(number, Object.fromEntries([...at].map(([column, i]) => [column, cells[i]!])), unit, unread))
  return { jobs, format: 'table', said: new Set([...at].filter(([, i]) => table.rows.some((row) => row.cells[i] !== '')).map(([column]) => column)), unread, passedOver: passedOver(table.columns, at) }
}

function fromJson(json: Json): Read {
  if (isControlMJson(json)) return ofScheduler('control_m_json', jobsOfControlMJson(json).jobs)
  const wrapped = isObject(json) ? Object.entries(json).find(([name, value]) => /^(?:jobs?|tasks?|plan|items|data|auftr\w+)$/i.test(name) && typeof value === 'object' && value !== null)?.[1] : null
  const all = wrapped ?? json
  // a list of jobs, or jobs by their names
  const entries: JsonObject[] = Array.isArray(all) ? all.filter(isObject) : isObject(all) ? Object.entries(all).flatMap(([job, value]) => (isObject(value) ? [{ job, ...value }] : [])) : []
  if (entries.length === 0) throw new ConfigTableRefused(Array.isArray(all) || isObject(all) ? 'jobs_no_name' : 'unreadable')
  const said = new Set<JobColumn>()
  const unread = new Set<number>()
  const over = new Set<string>()
  const valueOf = (value: Json): string | string[] => (Array.isArray(value) ? value.map((v) => (isObject(v) ? String(v.job ?? v.name ?? v.file ?? '') : v === null ? '' : String(v))) : value === null || isObject(value) ? '' : String(value))
  const jobs = entries.map((entry, i) => {
    const names = Object.keys(entry)
    const at = columnsOf(names)
    for (const name of passedOver(names, at)) over.add(name)
    const of: Said = {}
    for (const [column, field] of at) {
      const value = valueOf(entry[names[field]!]!)
      of[column] = value
      if (value.length > 0) said.add(column)
    }
    return oneJob(i + 1, of, at.has('usual duration (min)') ? unitOf(names[at.get('usual duration (min)')!]!) : 'min', unread)
  })
  if (!said.has('job')) throw new ConfigTableRefused('jobs_no_name')
  if (said.size < 2) throw new ConfigTableRefused('jobs_nothing_said')
  return { jobs, format: 'json', said, unread, passedOver: [...over] }
}

/** What the export of a scheduler has nothing of, the plan keeps from before. */
function ofScheduler(format: ConfigJobsFormat, jobs: SaidJob[], unread: readonly number[] = []): Read {
  const has: Record<JobColumn, boolean> = {
    job: true, starts: true, 'waits for jobs': true, 'waits for files': true, calendar: true, group: true, runs: true, remarks: true,
    'usual duration (min)': jobs.some((job) => job.minutes !== null),
    'latest end': jobs.some((job) => job.latestEnd !== null),
    owner: false,
  }
  return { jobs, format, said: new Set(JOB_COLUMNS.filter((column) => has[column])), unread: new Set(unread), passedOver: [] }
}

function readAny(bytes: Uint8Array, sheet: string | undefined, fileName: string): { read: Read; table: ReadTable | null } {
  let text = ''
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    try {
      text = decodeText(bytes).text.replace(/^\ufeff/, '').trimStart()
    } catch {
      // as `readTableFile` says it
    }
  }
  if (/^[[{]/.test(text)) {
    let json: Json
    try {
      json = JSON.parse(text) as Json
    } catch {
      throw new ConfigTableRefused('unreadable')
    }
    return { read: fromJson(json), table: null }
  }
  if (/^<[?!\p{L}]/u.test(text)) {
    const problems = new Set<XmlProblem>()
    const tell = (problem: XmlProblem) => problems.add(problem)
    if (isTaskScheduler(text)) {
      const root = taskSchedulerRoot(text, tell)
      if (!root || problems.size > 0) throw new ConfigTableRefused('unreadable')
      return { read: ofScheduler('task_scheduler', jobsOfTaskScheduler(root, fileName).jobs), table: null }
    }
    const root = readXml(text, tell)
    // an old export names its document type; nothing of one is ever read
    problems.delete('document_type')
    if (!root || problems.size > 0) throw new ConfigTableRefused('unreadable')
    if (!isControlM(root)) throw new ConfigTableRefused('jobs_unknown_xml')
    return { read: ofScheduler('control_m_xml', jobsOfControlMXml(root).jobs), table: null }
  }
  if (isCrontab(text)) {
    const { jobs, unread } = jobsOfCrontab(text)
    return { read: ofScheduler('cron', jobs, unread), table: null }
  }
  const table = readTableFile(bytes, sheet, L.longCellChars, (headings) => {
    const at = columnsOf(headings)
    return at.has('job') && at.size > 1
  })
  return { read: fromTable(table), table }
}

// ── the plan ────────────────────────────────────────────────────────────────

const joined = (a: readonly string[], b: readonly string[]) => [...new Set([...a, ...b])]

/** Several rows of one job are one job, as long as they do not say two things of it. */
function together(said: readonly SaidJob[]): { jobs: Array<PlannedJob & { number: number }>; twice: number[] } {
  const jobs = new Map<string, SaidJob>()
  const twice = new Set<number>()
  for (const one of said) {
    if (one.name === '') continue
    const held = jobs.get(one.name)
    if (!held) {
      jobs.set(one.name, one)
      continue
    }
    const merged = { ...held, waitsForJobs: joined(held.waitsForJobs, one.waitsForJobs), waitsForFiles: joined(held.waitsForFiles, one.waitsForFiles), starts: joined(held.starts, one.starts), remarks: joined(held.remarks, one.remarks) }
    for (const field of ['calendar', 'owner', 'runs', 'group'] as const) {
      if (held[field] !== '' && one[field] !== '' && held[field] !== one[field]) twice.add(held.number).add(one.number)
      merged[field] = held[field] || one[field]
    }
    for (const field of ['minutes', 'latestEnd'] as const) if (held[field] !== null && one[field] !== null && held[field] !== one[field]) twice.add(held.number).add(one.number)
    merged.minutes = held.minutes ?? one.minutes
    merged.latestEnd = held.latestEnd ?? one.latestEnd
    jobs.set(one.name, merged)
  }
  const inDay = (starts: readonly string[]) => [...starts].sort((a, b) => clockOf(a)! - clockOf(b)!)
  return { jobs: [...jobs.values()].map((job) => ({ ...job, starts: inDay(job.starts).map((time) => clockCell(clockOf(time)!)), remarks: job.remarks.join('. ') })), twice: [...twice].sort((a, b) => a - b) }
}

const ORDER: readonly JobColumn[] = ['starts', 'waits for jobs', 'waits for files', 'calendar']
const FIELD: Record<Exclude<JobColumn, 'job'>, keyof PlannedJob> = {
  starts: 'starts', 'waits for jobs': 'waitsForJobs', 'waits for files': 'waitsForFiles', calendar: 'calendar', 'usual duration (min)': 'minutes', 'latest end': 'latestEnd', owner: 'owner', runs: 'runs', group: 'group', remarks: 'remarks',
}
const isEmpty = (value: PlannedJob[keyof PlannedJob]) => value === null || value === '' || (Array.isArray(value) && value.length === 0)

/**
 * The plan of before with what a file adds to it. The file says something of the order: it is the plan now, and what it has no
 * column for at all stays with each job of before. It says nothing of the order: the plan stays, and what the file says is put
 * in. `unknown`: jobs of the file that the plan does not have.
 */
export function filledIn<T extends PlannedJob>(before: readonly PlannedJob[], file: readonly T[], said: ReadonlySet<JobColumn>): { jobs: Array<PlannedJob & Partial<T>>; fills: boolean; kept: JobColumn[]; unknown: string[] } {
  if (ORDER.some((column) => said.has(column))) {
    const were = new Map(before.map((job) => [job.name, job]))
    const kept = new Set<JobColumn>()
    const jobs = file.map((job) => {
      const was = were.get(job.name)
      const out: PlannedJob & Partial<T> = { ...job }
      for (const column of JOB_COLUMNS) {
        if (column === 'job' || said.has(column) || !was || isEmpty(was[FIELD[column]])) continue
        Object.assign(out, { [FIELD[column]]: was[FIELD[column]] })
        kept.add(column)
      }
      return out
    })
    return { jobs, fills: false, kept: JOB_COLUMNS.filter((column) => kept.has(column)), unknown: [] }
  }
  const find = jobFinder(before.map((job) => job.name))
  const jobs: Array<PlannedJob & Partial<T>> = before.map((job) => ({ ...job }) as PlannedJob & Partial<T>)
  const unknown: string[] = []
  for (const job of file) {
    const at = find(job.name)
    if (at === null) {
      unknown.push(job.name)
      continue
    }
    for (const column of said) if (column !== 'job' && !isEmpty(job[FIELD[column]])) Object.assign(jobs[at]!, { [FIELD[column]]: job[FIELD[column]] })
  }
  return { jobs, fills: true, kept: [], unknown }
}

/**
 * A plan calls a job that stands in several folders by its folder too, `NIGHT/CLOSE`. A table has the two in two columns, so its
 * row of `CLOSE` in the group `NIGHT` is that job, and not one that says something else of another `CLOSE`.
 */
function calledAsInThePlan(jobs: readonly SaidJob[], before: readonly PlannedJob[]): SaidJob[] {
  const inFolder = new Map(before.filter((job) => job.group !== '' && job.name.startsWith(`${job.group}/`)).map((job) => [job.name.toLowerCase(), job]))
  return jobs.map((job) => {
    const was = job.group === '' || job.name === '' ? undefined : inFolder.get(`${job.group}/${job.name}`.toLowerCase())
    return was ? { ...job, name: was.name, group: was.group } : job
  })
}

export interface JobFileOptions {
  sheet?: string | undefined
  /** What the file is called: a single task of Windows has no other name. */
  fileName: string
  /** The plan as it is stored, when it is imported again. */
  before?: { columns: readonly string[]; rows: ReadonlyArray<readonly string[]> } | undefined
}

/** Reads the plan of a batch; throws `ConfigTableRefused` for a file that is none. */
export function readJobFile(bytes: Uint8Array, { sheet, fileName, before }: JobFileOptions): JobFile {
  if (bytes.length > L.fileBytes) throw new ConfigTableRefused('too_large')
  const { read, table } = readAny(bytes, sheet, fileName)
  const planned = before ? plannedJobs(before.columns, before.rows) : null
  const { jobs, twice } = together(planned ? calledAsInThePlan(read.jobs, planned) : read.jobs)
  if (twice.length > 0) throw new ConfigTableRefused('key_not_unique', { rows: twice.slice(0, NAMED_ROWS) })
  if (jobs.length === 0) throw new ConfigTableRefused(read.jobs.length > 0 ? 'jobs_no_name' : 'no_rows')
  const plan = planned ? filledIn(planned, jobs, read.said) : { jobs, fills: false, kept: [], unknown: [] }
  if (plan.jobs.length > L.rows) throw new ConfigTableRefused('too_many_rows', { count: plan.jobs.length, max: L.rows })
  if (plan.fills && plan.unknown.length === jobs.length) throw new ConfigTableRefused('jobs_none_known')

  const rows = plan.jobs.map((job, i) => {
    const cells = jobRow(job)
    const number = 'number' in job && typeof job.number === 'number' ? job.number : i + 1
    const long = cells.findIndex((cell, at) => cell.length > (at === 0 ? L.jobChars : L.longCellChars))
    if (long >= 0) throw new ConfigTableRefused('cell_too_long', { row: number, column: JOB_COLUMNS[long]!, max: long === 0 ? L.jobChars : L.longCellChars })
    return { number, cells }
  })
  const made = planOf(plan.jobs)
  const some = (has: (job: PlannedJob) => boolean) => plan.jobs.filter(has).length
  return {
    table: { sheets: table?.sheets ?? [], sheet: table?.sheet ?? null, columns: [...JOB_COLUMNS], rows },
    facts: {
      format: read.format,
      jobs: plan.jobs.length,
      waits: plan.jobs.reduce((n, job) => n + job.waitsForJobs.length + job.waitsForFiles.length, 0),
      chains: made.chains.length,
      withDuration: some((job) => job.minutes !== null),
      withLatestEnd: some((job) => job.latestEnd !== null),
      circles: made.circles.slice(0, NAMED_CIRCLES).map((circle) => circle.slice(0, JOBS_OF_CIRCLE)),
      circlesTotal: made.circles.length,
      unknownWaits: [...new Set(made.jobs.flatMap((job) => job.unknownJobs))].length,
      fills: plan.fills,
      kept: plan.kept,
      unknownJobs: plan.unknown.length,
      unknownNames: plan.unknown.slice(0, NAMED_COLUMNS).map((name) => Array.from(name).slice(0, L.jobChars).join('')),
      unread: [...read.unread].sort((a, b) => a - b).slice(0, NAMED_ROWS),
      unreadTotal: read.unread.size,
      passedOver: read.passedOver.slice(0, NAMED_COLUMNS).map((name) => Array.from(name).slice(0, L.columnChars).join('')),
      passedOverTotal: read.passedOver.length,
    },
  }
}
