/**
 * DBR-6 (#1017): the jobs of a crontab, and which program a command line runs. Pure: text in, jobs out.
 *
 * **Of a command only the name of its program is kept**, never the rest: arguments, variables and addresses of a crontab hold
 * passwords and names more often than not.
 */
import { clockCell } from '@nexgile/spec-model/job-plan'

/** A job as a file says it; what it does not say is empty. */
export interface SaidJob {
  /** The line or the entry of the file. */
  number: number
  name: string
  starts: string[]
  waitsForJobs: string[]
  waitsForFiles: string[]
  calendar: string
  minutes: number | null
  latestEnd: string | null
  owner: string
  runs: string
  group: string
  remarks: string[]
}

export const newJob = (number: number, name: string): SaidJob => ({ number, name, starts: [], waitsForJobs: [], waitsForFiles: [], calendar: '', minutes: null, latestEnd: null, owner: '', runs: '', group: '', remarks: [] })

// ── what a command runs ─────────────────────────────────────────────────────

/** The words of a command line, quotes taken off. What a shell would put in is left as it stands. */
function wordsOf(line: string): string[] {
  const words: string[] = []
  let word: string | null = null
  let quote: string | null = null
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!
    if (quote) {
      if (c === quote) quote = null
      else word = (word ?? '') + c
    } else if (c === '"' || c === "'") {
      quote = c
      word ??= ''
    } else if (/\s/.test(c)) {
      if (word !== null) words.push(word)
      word = null
    } else if (/[;&|]/.test(c)) {
      if (word !== null) words.push(word)
      word = null
      if (words.at(-1) !== ';') words.push(';')
    } else word = (word ?? '') + c
  }
  if (word !== null) words.push(word)
  return words
}

/** `/opt/batch/export.sh` and `C:\batch\export.cmd` as their last part. */
const baseName = (path: string): string => path.split(/[\\/]/).filter((part) => part !== '').at(-1) ?? ''
const plainName = (word: string): string => baseName(word).toLowerCase().replace(/\.exe$/, '')

/** They prepare the work of another command, or say something. */
const PREPARES = new Set(['cd', 'export', 'set', 'source', '.', 'test', '[', '[[', 'echo', 'printf', 'sleep', 'umask', 'ulimit', 'mkdir', 'true', 'fi', 'done', 'pushd', 'popd', 'chcp'])
/** Words around a command. */
const AROUND = new Set(['if', 'then', 'else', 'do', '!', '(', '{', '@', 'call'])
/** They run another command. The number: how many words of their own come before it, options left out. */
const WRAPS = new Map([['flock', 1], ['nice', 0], ['ionice', 0], ['timeout', 1], ['env', 0], ['sudo', 0], ['su', 0], ['time', 0], ['chronic', 0], ['nohup', 0], ['setsid', 0], ['run-one', 0], ['exec', 0], ['command', 0], ['chrt', 1], ['taskset', 1], ['start', 0], ['stdbuf', 0], ['cronic', 0], ['systemd-cat', 0]])
/** Options of these that take a word of their own. */
const WITH_WORD = /^-(?:n|c|p|u|g|k|s|w|E|t|l|user|group)$/
/** They run the script that they are given. */
const RUNS_SCRIPT = /^(?:python[\d.]*|pythonw|py|perl|ruby|node|php[\d.]*|bash|sh|ksh|zsh|dash|java|rscript|lua|groovy|pwsh|powershell|cmd|cscript|wscript|bun|deno|sqlplus|dotnet)$/

/** The program or the script that a command line runs, by its name alone; empty when that cannot be said. */
export function programOf(line: string, depth = 0): string {
  // a redirection names a file and no program
  const all = wordsOf(line.replace(/\d?>>?\s*(?:&\d|"[^"]*"|\S+)|<\s*\S+/g, ' '))
  const commands: string[][] = [[]]
  for (const word of all) {
    if (word === ';') commands.push([])
    else commands.at(-1)!.push(word)
  }
  for (const words of commands) {
    const name = commandName(words, depth)
    if (name !== '') return name
  }
  // nothing but `echo` or the like: that is what it runs then
  const first = commands.flat().find((word) => !/^\w+=/.test(word) && !AROUND.has(word)) ?? ''
  return /[$`%]/.test(first) ? '' : baseName(first)
}

function commandName(words: readonly string[], depth: number): string {
  let i = 0
  const skipOptions = () => {
    while (i < words.length && /^-/.test(words[i]!)) i += WITH_WORD.test(words[i]!) ? 2 : 1
  }
  while (i < words.length) {
    const word = words[i]!
    if (/^\w+=/.test(word) || AROUND.has(word)) {
      i++
      continue
    }
    const name = plainName(word)
    if (PREPARES.has(name)) return ''
    const own = WRAPS.get(name)
    if (own !== undefined) {
      const inside = words.findIndex((w, at) => at > i && /^--?c(?:ommand)?$/.test(w))
      // `su - batch -c '…'` and `flock lock -c '…'`; of `ionice` it is a class
      if (inside > 0 && (name === 'su' || name === 'flock') && depth < 3) return programOf(words[inside + 1] ?? '', depth + 1)
      i++
      skipOptions()
      i += own
      continue
    }
    if (RUNS_SCRIPT.test(name)) {
      const rest = words.slice(i + 1)
      const file = rest[rest.findIndex((w) => /^-file$/i.test(w)) + 1]
      if (file !== undefined && rest.some((w) => /^-file$/i.test(w))) return baseName(file)
      const inline = rest.findIndex((w) => /^(?:-l?i?c|\/c|\/k|-command|-e)$/i.test(w))
      if (/^(?:bash|sh|ksh|zsh|dash|cmd|pwsh|powershell)$/.test(name) && inline >= 0) {
        // `bash -c 'cd x && ./run.sh'` as one word, `cmd /c run.bat` as many
        const command = rest.slice(inline + 1)
        return depth >= 3 ? '' : name === 'cmd' ? commandName(command, depth + 1) : programOf(command[0] ?? '', depth + 1)
      }
      const script = rest.find((w, at) => !/^[-/]\w*$/.test(w) && !w.startsWith('-') && !/^-(?:cp|classpath|W|m|[eE]xecution[pP]olicy|[wW]indow[sS]tyle)$/.test(rest[at - 1] ?? ''))
      const module = rest[rest.indexOf('-m') + 1]
      if (rest.includes('-m') && module) return module
      if (script === undefined) return baseName(word)
      // `sqlplus user/password @load.sql` has the password first
      if (name === 'sqlplus') return baseName(rest.find((w) => w.startsWith('@'))?.slice(1) ?? word)
      return baseName(script)
    }
    // a variable of the shell is no name
    return /[$`%]/.test(baseName(word)) ? '' : baseName(word)
  }
  return ''
}

// ── when it starts ──────────────────────────────────────────────────────────

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** The values of a field of a crontab: `1-5`, `*\/15`, `MON,WED`; null when it does not read. */
function valuesOf(field: string, from: number, to: number, names: readonly string[] = [], first = 0): number[] | null {
  const out = new Set<number>()
  const one = (text: string): number => {
    const at = names.findIndex((name) => name.toLowerCase() === text.toLowerCase())
    return at >= 0 ? at + first : /^\d{1,2}$/.test(text) ? Number(text) : NaN
  }
  for (const part of field.split(',')) {
    const found = /^(\*|\w+)(?:-(\w+))?(?:\/(\d{1,2}))?$/.exec(part)
    if (!found) return null
    const step = found[3] === undefined ? 1 : Number(found[3])
    const begin = found[1] === '*' ? from : one(found[1]!)
    const end = found[2] !== undefined ? one(found[2]) : found[1] === '*' || found[3] !== undefined ? to : begin
    if (!(begin >= from && end <= to && begin <= end && step >= 1)) return null
    for (let value = begin; value <= end; value += step) out.add(value)
  }
  return [...out].sort((a, b) => a - b)
}

/** `1,2,3,5` of names as `Mon-Wed, Fri`. */
export function rangesOf(values: readonly number[], nameOf: (value: number) => string): string {
  const out: string[] = []
  for (let i = 0; i < values.length; ) {
    let end = i
    while (values[end + 1] === values[end]! + 1) end++
    if (end - i >= 2) out.push(`${nameOf(values[i]!)}-${nameOf(values[end]!)}`)
    else for (let at = i; at <= end; at++) out.push(nameOf(values[at]!))
    i = end + 1
  }
  return out.join(', ')
}

/** Days of the week, Monday first: `Mon-Fri`. */
export function weekdays(days: readonly number[]): string {
  const sorted = [...new Set(days.map((day) => (day % 7 === 0 ? 7 : day)))].sort((a, b) => a - b)
  return sorted.length === 7 ? 'daily' : rangesOf(sorted, (day) => DAYS[day % 7]!)
}

/** Several starts of a day are listed; more than these are a rhythm. */
const STARTS = 6

export interface CronTimes {
  starts: string[]
  calendar: string
}

/** The five fields of a crontab as times of a day and as days; null when they do not read. */
export function cronTimes(fields: readonly string[]): CronTimes | null {
  const read = readCron(fields)
  return read && { starts: read.starts, calendar: [read.days, read.rhythm].filter((text) => text !== '').join(', ') || 'daily' }
}

/** The same with its parts: the days, empty for every day, and the rhythm of a job that starts too often to name each time. */
export function readCron(fields: readonly string[]): { starts: string[]; days: string; rhythm: string } | null {
  const [minute, hour, day, month, weekday] = fields as [string, string, string, string, string]
  const minutes = valuesOf(minute, 0, 59)
  const hours = valuesOf(hour, 0, 23)
  const days = valuesOf(day, 1, 31)
  const months = valuesOf(month, 1, 12, MONTH_NAMES, 1)
  const week = valuesOf(weekday, 0, 7, DAYS)
  if (!minutes || !hours || !days || !months || !week) return null
  const isEveryDay = day.startsWith('*') && days.length === 31
  const isEveryWeekday = new Set(week.map((d) => d % 7)).size === 7
  // with both named, cron runs on each of them
  const which = [...(isEveryDay ? [] : [`monthly on ${rangesOf(days, String)}`]), ...(isEveryWeekday ? [] : [weekdays(week)])].join(', and ')
  const inMonths = months.length === 12 ? '' : `in ${rangesOf(months, (m) => MONTH_NAMES[m - 1]!)}`
  const on = [which, inMonths].filter((text) => text !== '').join(' ')
  const often = (rhythm: string) => ({ starts: hours.length === 24 ? [] : [clockCell(hours[0]! * 60 + minutes[0]!)], days: on, rhythm })
  if (minutes.length * hours.length <= STARTS) return { starts: hours.flatMap((h) => minutes.map((m) => clockCell(h * 60 + m))), days: on, rhythm: '' }
  const step = minutes.length > 1 ? minutes[1]! - minutes[0]! : 60
  const isEven = minutes.every((m, i) => m === i * step) && minutes.length * step === 60
  const between = hours.length === 24 ? '' : ` in the hours ${rangesOf(hours, (h) => String(h).padStart(2, '0'))}`
  if (minutes.length === 60) return often(`every minute${between}`)
  if (minutes.length === 1) return often(`every hour at minute ${minutes[0]}${between}`)
  return often(isEven ? `every ${step} minutes${between}` : `at the minutes ${rangesOf(minutes, String)}${between || ' of every hour'}`)
}

const NAMED: Record<string, CronTimes> = {
  '@reboot': { starts: [], calendar: 'at the start of the machine' },
  '@yearly': { starts: ['00:00'], calendar: 'monthly on 1 in Jan' },
  '@annually': { starts: ['00:00'], calendar: 'monthly on 1 in Jan' },
  '@monthly': { starts: ['00:00'], calendar: 'monthly on 1' },
  '@weekly': { starts: ['00:00'], calendar: 'Sun' },
  '@daily': { starts: ['00:00'], calendar: 'daily' },
  '@midnight': { starts: ['00:00'], calendar: 'daily' },
  '@hourly': { starts: [], calendar: 'every hour at minute 0' },
}

// ── the file ─────────────────────────────────────────────────────────────────

const ENTRY = /^\s*(?:((?:[\d*][\d*,/-]*|\*)\s+(?:[\d*][\d*,/-]*)\s+(?:[\d*][\d*,/-]*)\s+[\dA-Za-z*][\dA-Za-z*,/-]*\s+[\dA-Za-z*][\dA-Za-z*,/-]*)|(@[a-z]+))\s+(\S.*)$/
const SETS = /^\s*["']?\w+["']?\s*=/

/** Whether each line is one of a crontab, and at least one starts something. */
export function isCrontab(text: string): boolean {
  let entries = 0
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(?:#|$)/.test(line) || SETS.test(line)) continue
    if (!ENTRY.test(line)) return false
    entries++
  }
  return entries > 0
}

/** The jobs of a crontab. `unread`: lines whose times do not read. */
export function jobsOfCrontab(text: string): { jobs: SaidJob[]; unread: number[] } {
  const lines = text.split(/\r?\n/)
  const entries = lines.flatMap((line, i) => {
    const found = /^\s*#/.test(line) || SETS.test(line) ? null : ENTRY.exec(line)
    return found ? [{ number: i + 1, fields: found[1]?.trim().split(/\s+/) ?? null, named: found[2] ?? null, command: found[3]! }] : []
  })
  // the crontab of the system has a column more: who runs it
  const isUser = (command: string) => /^[a-z_][\w-]*\s+\S/.test(command)
  const hasUser = entries.every((e) => isUser(e.command)) && (entries.some((e) => /^root\s/.test(e.command)) || lines.some((line) => /^\s*#.*\buser(?:-?name)?\s+command\b/i.test(line)))
  const jobs: SaidJob[] = []
  const unread: number[] = []
  const names = new Map<string, number>()
  for (const { number, fields, named, command } of entries) {
    const times = named ? (NAMED[named] ?? null) : cronTimes(fields!)
    // what stands after a percent sign is given to the program, and is none of its name
    const program = programOf((hasUser ? command.replace(/^\S+\s+/, '') : command).split(/(?<!\\)%/)[0]!)
    if (!times || program === '') {
      unread.push(number)
      continue
    }
    const twice = (names.get(program) ?? 0) + 1
    names.set(program, twice)
    const above = /^\s*#+\s*(\S.*)$/.exec(lines[number - 2] ?? '')?.[1]
    // a line that was taken out is no remark
    const remark = above && !ENTRY.test(above) && !SETS.test(above) && !/\b(?:command|min(?:ute)?|hour|dom|dow)\b.*\b(?:command|dow|hour)\b/i.test(above) ? [above.trim()] : []
    jobs.push({ ...newJob(number, twice === 1 ? program : `${program} (${twice})`), ...times, runs: program, remarks: remark })
  }
  return { jobs, unread }
}
