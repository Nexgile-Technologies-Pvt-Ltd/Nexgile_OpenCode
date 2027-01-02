/**
 * DBR-6 (#1017): the exports of schedulers as jobs: Control-M (the XML of `exportdeftable`/`exportdeffolder`, and the JSON of
 * its Automation API) and Windows Task Scheduler (`schtasks /query /xml`, or a task saved as a file). By the names of elements
 * and fields that their documentation has. Pure: text in, jobs out.
 *
 * Who made a job and under which user it runs is never kept, and of a command only the name of its program (`programOf`).
 */
import { clockCell, clockOf } from '@nexgile/spec-model/job-plan'
import { attributesOf, childOf, childrenOf, readXml, textOf, withoutEntities, type XmlElement } from '@nexgile/shared/codebase-index/xml-elements'
import { MONTH_NAMES, newJob, programOf, rangesOf, weekdays, type SaidJob } from './jobs-cron.ts'

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type JsonObject = { [key: string]: Json }
const isObject = (value: Json | undefined): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)
const textIn = (of: JsonObject, ...names: string[]): string => {
  for (const name of names) if (typeof of[name] === 'string' || typeof of[name] === 'number') return String(of[name]).trim()
  return ''
}
const wordsIn = (value: Json | undefined): string[] => (Array.isArray(value) ? value.map((v) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '')).filter((v) => v !== '') : typeof value === 'string' ? value.split(',').map((v) => v.trim()) : [])

export interface SchedulerJobs {
  jobs: SaidJob[]
}

/** `2200` and `22:00` as `22:00`; null for `>`, for nothing, and for anything else. */
const clockText = (text: string): string | null => {
  const found = /^(\d{2}):?(\d{2})(?::?\d{2})?$/.exec(text.trim())
  const clock = found && `${found[1]}:${found[2]}`
  return clock !== null && clockOf(clock) !== null ? clock : null
}

// ── what waits for what ──────────────────────────────────────────────────────

/** A job, or a folder that says something for all of its jobs, while the file is read. */
interface Entry {
  job: SaidJob
  /** `FOLDER/SUBFOLDER`. */
  folder: string
  /** Conditions, or events, that it waits for and that it sets. */
  waits: string[]
  sets: string[]
  /** Those of the day before: they give the jobs of one night no order. */
  earlier: string[]
  /** Not all of its waits are needed. */
  isEither: boolean
}

type Folder = Omit<Entry, 'job'> & { starts: string[]; calendar: string }

/** The date of a condition is that of an earlier run. */
const isEarlier = (date: string): boolean => /^(?:prev|-\d)/i.test(date.trim())

/**
 * Jobs that know each other by conditions: a job waits for those that set the condition it waits for. One that no job of the
 * file sets stays as it is called: it is a wait for something that the plan does not have.
 */
function linked(entries: readonly Entry[], folders: ReadonlyMap<string, Folder>): SaidJob[] {
  const times = new Map<string, number>()
  for (const { job } of entries) times.set(job.name, (times.get(job.name) ?? 0) + 1)
  // the same name in two folders is two jobs
  const nameOf = (entry: Entry) => (times.get(entry.job.name)! > 1 && entry.folder !== '' ? `${entry.folder}/${entry.job.name}` : entry.job.name)
  const setBy = new Map<string, Entry[]>()
  const add = (condition: string, by: readonly Entry[]) => setBy.set(condition, [...(setBy.get(condition) ?? []), ...by])
  for (const entry of entries) for (const condition of entry.sets) add(condition, [entry])
  const inside = (folder: string) => entries.filter((e) => e.folder === folder || e.folder.startsWith(`${folder}/`))
  for (const { folder, sets } of folders.values()) {
    // a folder has done its work when all of its jobs have: the last ones are those that no other one of it waits for
    const own = inside(folder)
    const waited = new Set(own.flatMap((e) => e.waits))
    const last = own.filter((e) => !e.sets.some((condition) => waited.has(condition)))
    for (const condition of sets) add(condition, last.length > 0 ? last : own)
  }
  return entries.map((entry) => {
    const { job } = entry
    const above = [...folders.values()].filter((f) => entry.folder === f.folder || entry.folder.startsWith(`${f.folder}/`))
    const ownBefore = new Set(entry.waits.flatMap((condition) => setBy.get(condition) ?? []))
    // what the folder waits for, its first jobs wait for
    const isFirst = (folder: string) => ![...ownBefore].some((e) => e.folder === folder || e.folder.startsWith(`${folder}/`))
    const waits = [...entry.waits, ...above.filter((f) => isFirst(f.folder)).flatMap((f) => f.waits)]
    const names = waits.flatMap((condition) => setBy.get(condition)?.filter((e) => e !== entry).map(nameOf) ?? [condition])
    const firstOf = above.filter((f) => isFirst(f.folder)).flatMap((f) => f.starts)
    const isEither = entry.isEither || above.some((f) => f.isEither && isFirst(f.folder) && f.waits.length > 1)
    return {
      ...job,
      name: nameOf(entry),
      starts: job.starts.length > 0 ? job.starts : firstOf.slice(0, 1),
      calendar: job.calendar || above.map((f) => f.calendar).find((calendar) => calendar !== '') || '',
      waitsForJobs: [...new Set(names)],
      group: entry.folder,
      remarks: [...(isEither ? ['Not all of its waits are needed'] : []), ...entry.earlier.map((condition) => `Waits for ${(setBy.get(condition) ?? []).map(nameOf).join(', ') || condition} of the day before`), ...job.remarks],
    }
  })
}

// ── Control-M, XML ───────────────────────────────────────────────────────────

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
const FOLDERS = new Set(['FOLDER', 'SMART_FOLDER', 'SUB_FOLDER', 'TABLE', 'SMART_TABLE', 'SUB_TABLE', 'SCHED_TABLE', 'SCHED_GROUP'])

/**
 * `*` and `USE PARENT` are no calendar: the job runs on the days of its folder, which `linked` gives to a job that says
 * none.
 */
const isCalendar = (name: string): boolean => name !== '' && !/^(?:\*|USE PARENT)$/i.test(name.trim())

/**
 * The days as the file says them. Which day of the week `1` is, each installation decides for itself, so the numbers stay
 * numbers.
 */
function controlMDays(of: ReadonlyMap<string, string>, element: XmlElement): string {
  const at = (name: string) => of.get(name) ?? ''
  const months = MONTHS.flatMap((month, i) => (/^(?:1|Y|YES)$/i.test(at(month)) ? [i + 1] : []))
  const days = at('DAYS')
  const every = /^0*(\d+)([MHDS])?$/i.exec(at('INTERVAL'))
  const unit = { M: 'minutes', H: 'hours', D: 'days', S: 'seconds' }[(every?.[2] ?? 'M').toUpperCase()]
  const rules = childrenOf(element, 'RULE_BASED_CALENDARS').map((rule) => attributesOf(rule).get('NAME') ?? '').filter(isCalendar)
  return [
    ...(days === 'ALL' ? ['daily'] : days ? [`days ${days}`] : []),
    ...(at('WEEKDAYS') ? [at('WEEKDAYS') === 'ALL' ? 'daily' : `weekdays ${at('WEEKDAYS')}`] : []),
    ...(at('DAYSCAL') ? [`calendar ${at('DAYSCAL')}`] : []),
    ...(at('WEEKSCAL') ? [`calendar ${at('WEEKSCAL')}`] : []),
    ...(rules.length > 0 ? [`calendar ${rules.join(', ')}`] : []),
    ...(at('CONFCAL') ? [`only on days of ${at('CONFCAL')}`] : []),
    ...(months.length > 0 && months.length < 12 ? [`in ${rangesOf(months, (m) => MONTH_NAMES[m - 1]!)}`] : []),
    ...(/^(?:1|Y|YES)$/i.test(at('CYCLIC')) && every ? [`every ${every[1]} ${unit}`] : []),
  ].filter((text, i, all) => all.indexOf(text) === i).join(', ')
}

export const isControlM = (root: XmlElement): boolean => /^DEF(?:TABLE|FOLDER|CAL)?$/i.test(root.name) || FOLDERS.has(root.name.toUpperCase())

export function jobsOfControlMXml(root: XmlElement): SchedulerJobs {
  const entries: Entry[] = []
  const folders = new Map<string, Folder>()
  const conditions = (element: XmlElement) => {
    const all = childrenOf(element, 'INCOND').map(attributesOf).filter((of) => (of.get('NAME') ?? '') !== '')
    const waits = all.filter((of) => !isEarlier(of.get('ODATE') ?? ''))
    // also what it sets when it ends in another way than well
    const ends = [...childrenOf(element, 'OUTCOND'), ...childrenOf(element, 'ON').flatMap((on) => [...childrenOf(on, 'DOCOND'), ...childrenOf(on, 'DO').flatMap((d) => childrenOf(d, 'DOCOND'))])]
    return {
      waits: waits.map((of) => of.get('NAME')!),
      earlier: all.filter((of) => !waits.includes(of)).map((of) => of.get('NAME')!),
      isEither: waits.length > 1 && waits.some((of) => /^O/i.test(of.get('AND_OR') ?? '')),
      // `-` takes a condition away
      sets: ends.map(attributesOf).filter((of) => !/^(?:-|DEL)/i.test(of.get('SIGN') ?? '+')).map((of) => of.get('NAME') ?? '').filter((name) => name !== ''),
    }
  }
  const walk = (element: XmlElement, folder: string) => {
    for (const child of element.children) {
      const name = child.name.toUpperCase()
      const of = attributesOf(child)
      const at = (key: string) => of.get(key) ?? ''
      if (FOLDERS.has(name)) {
        const own = at('FOLDER_NAME') || at('TABLE_NAME') || at('JOBNAME') || at('NAME')
        const path = [folder, own].filter((part) => part !== '').join('/')
        const start = clockText(at('TIMEFROM'))
        folders.set(path, { folder: path, ...conditions(child), starts: start ? [start] : [], calendar: controlMDays(of, child) })
        walk(child, path)
        continue
      }
      if (name !== 'JOB') {
        if (child.children.length > 0) walk(child, folder)
        continue
      }
      const job = newJob(child.line, at('JOBNAME') || at('MEMNAME'))
      const start = clockText(at('TIMEFROM'))
      const command = at('CMDLINE')
      const watched = /\bctmfw\s+(?:"([^"]+)"|'([^']+)'|(\S+))/.exec(command)
      const late = childrenOf(child, 'SHOUT').map(attributesOf).find((shout) => /^LATE_?TIME$/i.test(shout.get('WHEN') ?? ''))
      const file = at('FILE_NAME') || at('FILENAME')
      entries.push({
        job: {
          ...job,
          starts: start ? [start] : [],
          waitsForFiles: watched ? [(watched[1] ?? watched[2] ?? watched[3])!] : [],
          calendar: controlMDays(of, child),
          latestEnd: clockText(at('DUE_OUT')) ?? clockText(at('DUEOUT')) ?? clockText(late?.get('TIME') ?? ''),
          runs: /^dummy$/i.test(at('TASKTYPE')) ? '-' : command ? programOf(command) : file || at('MEMNAME'),
          remarks: at('DESCRIPTION') ? [at('DESCRIPTION')] : [],
        },
        folder,
        ...conditions(child),
      })
    }
  }
  walk({ name: '', line: 1, end: 1, children: [root], text: '', tag: '' }, '')
  return { jobs: linked(entries, folders) }
}

// ── Control-M, JSON ──────────────────────────────────────────────────────────

const typeOf = (value: Json | undefined): string => (isObject(value) ? textIn(value, 'Type') : '')
export const isControlMJson = (json: Json): boolean => {
  const values = isObject(json) ? Object.values(json) : []
  const isFolder = (value: Json | undefined) => /^(?:Simple)?Folder$|^SubFolder$|^Job(?::|$)/.test(typeOf(value))
  return values.some(isFolder) || values.some((value) => Array.isArray(value) && value.some(isFolder))
}

export function jobsOfControlMJson(json: Json): SchedulerJobs {
  const entries: Entry[] = []
  const folders = new Map<string, Folder>()
  const sequences: Array<{ folder: string; names: string[] }> = []
  let number = 0

  const timesOf = (of: JsonObject) => {
    const when = isObject(of.When) ? of.When : {}
    const start = clockText(textIn(when, 'FromTime'))
    const day = { SUN: 0, MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6 } as Record<string, number>
    const week = wordsIn(when.WeekDays).map((name) => day[name.toUpperCase()])
    const isEvery = (value: Json | undefined) => wordsIn(value).some((word) => /^all$/i.test(word))
    const month = wordsIn(when.MonthDays).filter((word) => !/^(?:all|none)$/i.test(word))
    const months = wordsIn(when.Months).map((name) => MONTHS.indexOf(name.toUpperCase()) + 1).filter((m) => m > 0).sort((a, b) => a - b)
    const rerun = isObject(of.Rerun) ? of.Rerun : null
    const calendars = [...wordsIn(when.RuleBasedCalendars), ...wordsIn(isObject(when.RuleBasedCalendars) ? when.RuleBasedCalendars.Included : undefined), ...wordsIn(when.MonthDaysCalendar), ...wordsIn(when.WeekDaysCalendar)].filter(isCalendar)
    const calendar = [
      ...(isEvery(when.WeekDays) || isEvery(when.MonthDays) || /^Everyday$/i.test(textIn(when, 'Schedule')) ? ['daily'] : []),
      ...(month.length > 0 ? [`monthly on ${month.join(', ')}`] : []),
      ...(week.length > 0 && week.every((d) => d !== undefined) ? [weekdays(week as number[])] : []),
      ...(calendars.length > 0 ? [`calendar ${calendars.join(', ')}`] : []),
      ...(months.length > 0 && months.length < 12 ? [`in ${rangesOf(months, (m) => MONTH_NAMES[m - 1]!)}`] : []),
      ...(rerun && textIn(rerun, 'Every') ? [`every ${textIn(rerun, 'Every')} ${(textIn(rerun, 'Units') || 'Minutes').toLowerCase()}`] : []),
    ].filter((text, i, all) => all.indexOf(text) === i).join(', ')
    return { starts: start ? [start] : [], calendar }
  }
  /** What it waits for and sets, wherever it says it: the fields are called as somebody liked. */
  const eventsOf = (of: JsonObject, depth = 0): Pick<Entry, 'waits' | 'sets' | 'earlier' | 'isEither'> & { end: string | null } => {
    const out = { waits: [] as string[], sets: [] as string[], earlier: [] as string[], isEither: false, end: null as string | null }
    for (const value of Object.values(of)) {
      const type = typeOf(value)
      if (!isObject(value) || /^(?:SubFolder|Folder|SimpleFolder|Job(?::.*)?|Flow)$/.test(type)) continue
      const events = Array.isArray(value.Events) ? value.Events : []
      const named = events.filter(isObject).filter((event) => textIn(event, 'Event') !== '')
      const names = named.map((event) => textIn(event, 'Event'))
      if (type === 'WaitForEvents') {
        for (const event of named) (isEarlier(textIn(event, 'Date')) ? out.earlier : out.waits).push(textIn(event, 'Event'))
        out.isEither ||= events.some((event) => typeof event === 'string' && /^or$/i.test(event))
      } else if (type === 'AddEvents') out.sets.push(...names)
      else if (type === 'Event:Add') out.sets.push(...[textIn(value, 'Event')].filter((name) => name !== ''))
      else if (/^Notify:DoesNotEnd$/.test(type)) out.end ??= clockText(textIn(value, 'By'))
      else if (/^If/.test(type) && depth < 4) {
        const inside = eventsOf(value, depth + 1)
        out.sets.push(...inside.sets)
      }
    }
    return out
  }
  const walk = (name: string, value: Json, folder: string) => {
    if (!isObject(value)) return
    const type = typeOf(value)
    if (/^(?:Simple)?Folder$|^SubFolder$/.test(type)) {
      const path = [folder, name].filter((part) => part !== '').join('/')
      const { end: _, ...events } = eventsOf(value)
      folders.set(path, { folder: path, ...events, ...timesOf(value) })
      inside(value, path)
    } else if (type === 'Flow') sequences.push({ folder, names: wordsIn(value.Sequence) })
    else if (/^Job(?::|$)/.test(type)) {
      const { end, ...events } = eventsOf(value)
      const command = textIn(value, 'Command')
      const job = newJob(++number, name)
      entries.push({
        job: {
          ...job,
          ...timesOf(value),
          waitsForFiles: /^Job:FileWatcher/.test(type) && textIn(value, 'Path') ? [textIn(value, 'Path')] : [],
          latestEnd: end,
          runs: type === 'Job:Dummy' ? '-' : command ? programOf(command) : textIn(value, 'MemberName', 'FileName'),
          remarks: textIn(value, 'Description') ? [textIn(value, 'Description')] : [],
        },
        folder,
        ...events,
      })
    }
  }
  const inside = (of: JsonObject, folder: string) => {
    for (const [key, value] of Object.entries(of)) {
      // `"Jobs": [{ "Name": …, "Type": … }]`, as the JSON of a deployed folder has them
      if (Array.isArray(value)) for (const one of value) if (isObject(one) && textIn(one, 'Name')) walk(textIn(one, 'Name'), one, folder)
      if (isObject(value)) walk(key, value, folder)
    }
  }
  if (isObject(json)) inside(json, '')

  // one after another: each waits for the one before it
  for (const { folder, names } of sequences) {
    const find = (name: string): Entry[] => {
      const parts = name.split(':')
      const own = parts.at(-1)!
      const path = parts.length > 1 ? parts.slice(0, -1).join('/') : folder
      const job = entries.find((e) => e.job.name === own && (e.folder === path || e.folder.endsWith(`/${path}`)))
      if (job) return [job]
      const sub = [folder, ...parts].filter((part) => part !== '').join('/')
      return folders.has(sub) ? entries.filter((e) => e.folder === sub || e.folder.startsWith(`${sub}/`)) : []
    }
    names.forEach((name, i) => {
      if (i === 0) return
      const [before, after] = [find(names[i - 1]!), find(name)]
      const condition = `${folder}\u0000${names[i - 1]}\u0000${name}`
      // of a folder in the sequence: what comes last in it, and what comes first
      const isWaited = (e: Entry) => before.some((other) => other !== e && other.waits.some((w) => e.sets.includes(w)))
      const waitsInside = (e: Entry) => after.some((other) => other !== e && e.waits.some((w) => other.sets.includes(w)))
      const last = before.filter((e) => !isWaited(e))
      const first = after.filter((e) => !waitsInside(e))
      if (last.length === 0 || first.length === 0) return
      for (const e of last) e.sets.push(condition)
      for (const e of first) e.waits.push(condition)
    })
  }
  return { jobs: linked(entries, folders) }
}

// ── Windows Task Scheduler ───────────────────────────────────────────────────

/** The export holds a comment with the path before each task, and one export of all has a declaration before each too. */
export const isTaskScheduler = (text: string): boolean => /<Tasks?\b[^>]*>/.test(text.slice(0, 20_000)) && /<(?:Triggers|Actions|RegistrationInfo|Principals)\b/.test(text)

export const taskSchedulerRoot = (text: string, tell: Parameters<typeof readXml>[1]): XmlElement | null =>
  readXml(
    `<all>${text
      .replace(/<\?xml[^<>]*\?>/g, '')
      .replace(/<!--\s*(\\[^<>]*)-->\s*<Task\b/g, (_, path: string) => `<Task path="${path.trimEnd().replace(/"/g, '&quot;')}"`)}</all>`,
    tell,
  )

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

const lengthOf = (text: string): string | null => {
  const found = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(text)
  if (!found) return null
  const said = [[found[1], 'day'], [found[2], 'hour'], [found[3], 'minute'], [found[4], 'second']].flatMap(([n, unit]) => (n && Number(n) > 0 ? [`${Number(n)} ${unit}${Number(n) === 1 ? '' : 's'}`] : []))
  return said.length > 0 ? said.join(' ') : null
}

function triggerOf(trigger: XmlElement): { starts: string[]; calendar: string; waits: string[]; isUtc: boolean } {
  const boundary = /T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z)?/.exec(textOf(trigger, 'StartBoundary'))
  const starts = boundary && clockOf(boundary[1]!) !== null ? [clockCell(clockOf(boundary[1]!)!)] : []
  const again = lengthOf(textOf(trigger, 'Repetition', 'Interval'))
  const months = (of: XmlElement | undefined) => {
    const all = (childOf(of, 'Months')?.children ?? []).map((m) => MONTHS_LONG.indexOf(m.name) + 1).filter((m) => m > 0)
    return all.length > 0 && all.length < 12 ? ` in ${rangesOf(all, (m) => MONTH_NAMES[m - 1]!)}` : ''
  }
  const week = (of: XmlElement | undefined) => (childOf(of, 'DaysOfWeek')?.children ?? []).map((d) => DAY_NAMES.indexOf(d.name)).filter((d) => d >= 0)
  const by = (name: string) => childOf(trigger, name)
  let calendar = ''
  let waits: string[] = []
  if (by('ScheduleByDay')) {
    const n = Number(textOf(trigger, 'ScheduleByDay', 'DaysInterval') || 1)
    calendar = n > 1 ? `every ${n} days` : 'daily'
  } else if (by('ScheduleByWeek')) {
    const n = Number(textOf(trigger, 'ScheduleByWeek', 'WeeksInterval') || 1)
    calendar = `${weekdays(week(by('ScheduleByWeek')))}${n > 1 ? ` every ${n} weeks` : ''}`
  } else if (by('ScheduleByMonth')) {
    calendar = `monthly on ${childrenOf(childOf(by('ScheduleByMonth'), 'DaysOfMonth'), 'Day').map((d) => d.text.toLowerCase()).join(', ')}${months(by('ScheduleByMonth'))}`
  } else if (by('ScheduleByMonthDayOfWeek')) {
    const of = by('ScheduleByMonthDayOfWeek')
    calendar = `monthly on ${weekdays(week(of))} of week ${childrenOf(childOf(of, 'Weeks'), 'Week').map((w) => w.text.toLowerCase()).join(', ')}${months(of)}`
  } else if (trigger.name === 'TimeTrigger') calendar = again ? '' : 'once'
  else if (trigger.name === 'BootTrigger') calendar = 'at the start of the machine'
  else if (trigger.name === 'LogonTrigger') calendar = 'when somebody signs in'
  else if (trigger.name === 'IdleTrigger') calendar = 'when the machine is idle'
  else if (trigger.name === 'EventTrigger') {
    // when another task ended: its path stands in the query
    const query = withoutEntities(textOf(trigger, 'Subscription'))
    const isEnd = /EventID\s*=\s*(?:102|201)\b/.test(query) || !/EventID/.test(query)
    waits = isEnd ? [...query.matchAll(/@Name\s*=\s*['"]TaskName['"]\]\s*=\s*['"]([^'"]+)['"]/g)].map((m) => m[1]!) : []
    calendar = waits.length > 0 ? '' : 'when something is written to the log of the machine'
  }
  return { starts, calendar: [calendar, ...(again ? [`every ${again}`] : [])].filter((text) => text !== '').join(', '), waits, isUtc: boundary?.[2] === 'Z' }
}

export function jobsOfTaskScheduler(root: XmlElement, fileName: string): SchedulerJobs {
  const tasks: XmlElement[] = []
  const collect = (of: XmlElement) => {
    for (const child of of.children) {
      if (child.name === 'Task') tasks.push(child)
      else collect(child)
    }
  }
  collect(root)
  const partsOf = (path: string) => path.split('\\').map((part) => part.trim()).filter((part) => part !== '')
  const paths = tasks.map((task) => {
    const parts = partsOf(attributesOf(task).get('path') || textOf(task, 'RegistrationInfo', 'URI'))
    // a task that was saved as a file is called like the file
    return parts.length > 0 ? parts : [fileName.replace(/\.xml$/i, '')]
  })
  const times = new Map<string, number>()
  for (const parts of paths) times.set(parts.at(-1)!, (times.get(parts.at(-1)!) ?? 0) + 1)
  const nameOf = (parts: readonly string[]) => (times.get(parts.at(-1)!)! > 1 ? parts.join('/') : parts.at(-1)!)
  const byPath = new Map(paths.map((parts) => [parts.join('\\').toLowerCase(), nameOf(parts)]))
  return {
    jobs: tasks.map((task, i) => {
      const parts = paths[i]!
      const triggers = (childOf(task, 'Triggers')?.children ?? []).filter((t) => textOf(t, 'Enabled') !== 'false').map(triggerOf)
      const exec = childrenOf(childOf(task, 'Actions'), 'Exec')[0]
      const command = `"${textOf(exec, 'Command').replace(/"/g, '')}" ${textOf(exec, 'Arguments')}`
      const more = childrenOf(childOf(task, 'Actions'), 'Exec').length - 1
      return {
        ...newJob(task.line, nameOf(parts)),
        starts: [...new Set(triggers.flatMap((t) => (t.waits.length > 0 ? [] : t.starts)))],
        waitsForJobs: [...new Set(triggers.flatMap((t) => t.waits))].map((path) => byPath.get(partsOf(path).join('\\').toLowerCase()) ?? partsOf(path).join('/')),
        calendar: [...new Set(triggers.map((t) => t.calendar).filter((text) => text !== ''))].join(', or '),
        runs: exec ? programOf(command) : '',
        group: parts.slice(0, -1).join('/'),
        remarks: [
          ...(textOf(task, 'Settings', 'Enabled') === 'false' ? ['Switched off'] : []),
          ...(triggers.some((t) => t.isUtc) ? ['Its time is one of UTC'] : []),
          ...(more > 0 ? [`Runs ${more} more ${more === 1 ? 'program' : 'programs'} after it`] : []),
          ...(textOf(task, 'RegistrationInfo', 'Description') ? [textOf(task, 'RegistrationInfo', 'Description')] : []),
        ],
      }
    }),
  }
}
