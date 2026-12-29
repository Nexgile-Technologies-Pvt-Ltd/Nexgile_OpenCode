/**
 * QAL-2, for "Update from the code": the parts of a system on a mainframe. Nothing builds or starts it that the other rules
 * know (find.ts): what runs is a job of JCL, a program that puts a screen on a terminal, or a program that some job runs which
 * is not in the repository. By the same rule as there: what starts is a part, what two parts or more use is a piece, and what
 * the code does not show is left out.
 *
 * | In the code | On the map |
 * | --- | --- |
 * | a `JOB` of JCL | a job, with the programs that its steps run and what only these call |
 * | a program of CICS with a screen | the screens of its area, as one application; without one, a service |
 * | a main program that no job in the repository runs | a job that nothing in the repository starts, which its line says |
 * | what the head of a job or a program says that it is for | its line, before what it runs (header-words.ts) |
 * | a program that two of them call | a piece |
 * | `EXEC SQL`, IMS, MQ, and a file that two of them name | a store |
 * | a step that sends files | a system of others |
 *
 * A system with hundreds of jobs would be no picture: more than {@link ALONE} are one box for each area, which is the folder
 * they stand in.
 */
import type { DesignMapKind } from '@nexgile/platform-client'
import { languageIn, MAINFRAME_READERS } from '@nexgile/shared/codebase-index/mainframe-code'
import { nameKey } from '../build.ts'
import { LINE_CHARS } from '../facts.ts'
import type { FoundPart } from './find.ts'
import { HEAD_LINES, purposeOf } from './header-words.ts'
import { isMainframeSource } from './mainframe-files.ts'
import { nameOf, type RepositoryFiles } from './manifests.ts'

/** Jobs, and programs without one, that are a box each; of more, one box for an area. */
export const ALONE = 15
/** Pieces, and files that are stores: the ones that most parts use. */
const SHARED = 12
/** Files that a part names. */
const PLACES = 12
/** Programs that the line of a job names. */
const NAMED = 5

const PLAIN_FOLDER = /^(\w*(cobol|cbl|cob|jcl|cntl|proclib|pli|pl1|cics)|src|source|sources|main|asm|hlasm|jobs?|batch|procs?|online|bms|maps?|programs?|pgms?|copybooks?|cpy|mainframe|zos|z-os|host|apps?|code)$/i
/** What the folder of a file is about; '' where the names of its folders say only what kind of files they hold. */
const areaOf = (path: string): string =>
  path
    .split('/')
    .slice(0, -1)
    .reverse()
    .find((f) => !PLAIN_FOLDER.test(f)) ?? ''
const titled = (name: string): string => (/^[\p{Lu}\d@#$.]+$/u.test(name) ? name : `${name[0]!.toUpperCase()}${name.slice(1).replace(/[-_]+/g, ' ')}`)

const LIBRARY_DD = /^(STEPLIB|JOBLIB|SYSLIB|STEPCAT|JOBCAT|SYSEXEC|SYSPROC|SYSIN|SYSTSIN|DBRMLIB|SYSLMOD|SYSPRINT)$/i
const SENDS = /^(FTP|DMBATCH|XCOMJOB|SFTP|BPXBATSF)$/i
const STORES: ReadonlyArray<[name: string, uses: RegExp, line: string]> = [
  ['Db2', /\bEXEC\s+SQL\b/i, 'Database on the mainframe'],
  ['IMS', /\bEXEC\s+DLI\b|\bCALL\s+['"](CBLTDLI|AIBTDLI|PLITDLI|CEETDLI)['"]/i, 'Database on the mainframe'],
  ['IBM MQ', /\bCALL\s+['"]MQ(CONN|OPEN|PUT1?|GET)['"]/i, 'Messages between programs'],
]

interface Job {
  name: string
  /** What its head says that it is for. */
  purpose: string | null
  file: string
  runs: Set<string>
  files: Set<string>
  sends: boolean
}
type Steps = Pick<Job, 'runs' | 'files' | 'sends'>
interface Program {
  file: string
  purpose: string | null
  names: string[]
  calls: Set<string>
  stores: string[]
  /** Files that CICS opens, by the name it knows them under. */
  files: Set<string>
  isOnline: boolean
  hasScreen: boolean
  /** Nobody hands it anything: it is started, not called. */
  isMain: boolean
}

const upper = (s: string) => s.toUpperCase()
/** What it is for, then what is known of it besides. */
const withPurpose = (purpose: string | null, line: string): string => (purpose === null ? line : `${purpose}${/[.!?…]$/.test(purpose) ? '' : '.'} ${line}`)
const linesOf = (text: string): string[] => text.split(/\r\n|\r|\n/)

/** The jobs and catalogued procedures of a file of JCL. */
function jobsIn(file: string, lines: readonly string[]): { jobs: Job[]; procedures: Map<string, Steps> } {
  const jobs: Job[] = []
  const procedures = new Map<string, Steps>()
  const at = new Map<number, Steps>()
  for (const s of MAINFRAME_READERS.JCL!(lines)) {
    if (s.kind === 'job') {
      // its head begins with the comment above its card
      let from = s.line - 1
      while (from > 0 && lines[from - 1]!.startsWith('//*')) from--
      const job: Job = { name: upper(s.name), file, purpose: purposeOf('JCL', lines.slice(from, from + HEAD_LINES), [upper(s.name)]), runs: new Set(), files: new Set(), sends: false }
      jobs.push(job)
      at.set(s.line, job)
    } else if (s.kind === 'procedure') {
      const procedure = { runs: new Set<string>(), files: new Set<string>(), sends: false }
      procedures.set(upper(s.name), procedure)
      at.set(s.line, procedure)
    } else if (s.kind === 'step') {
      const into = (s.of && (jobs.findLast((j) => j.name === upper(s.of!)) ?? procedures.get(upper(s.of)))) || jobs.at(-1)
      for (const [, name] of (s.text ?? '').matchAll(/(?:PGM=|PROC=|RUN PROGRAM\()([A-Z0-9@#$]+)/gi)) into?.runs.add(upper(name!))
    }
  }
  let into: Steps | undefined
  let dd = ''
  for (const [i, line] of lines.entries()) {
    into = at.get(i + 1) ?? into
    if (!line.startsWith('//') || line.startsWith('//*') || into === undefined) continue
    dd = /^\/\/(\S+)\s+DD\b/i.exec(line)?.[1] ?? dd
    const [, named, member] = /\bDSN(?:AME)?=([A-Z0-9@#$.&-]+)(?:\(([^)]*)\))?/i.exec(line.slice(0, 72)) ?? []
    if (named === undefined || named.startsWith('&&') || LIBRARY_DD.test(dd.split('.').at(-1)!) || (member !== undefined && !/^[+-]?\d+$/.test(member))) continue
    // `&ENV..LIFE.POLICY`: the part that every environment has
    const name = upper(named.replace(/&[A-Z0-9@#$]+\.?/gi, '').replace(/^\.+|(?<!\.)\.+$/g, ''))
    if (name.includes('.')) into.files.add(name)
  }
  for (const j of [...jobs, ...procedures.values()]) j.sends = [...j.runs].some((p) => SENDS.test(p))
  return { jobs, procedures }
}

function programIn(file: string, language: string, lines: readonly string[]): Program | null {
  const names = MAINFRAME_READERS[language]!(lines).filter((s) => s.kind === 'program' || (language === 'PL/I' && s.kind === 'procedure')).map((s) => upper(s.name))
  const code = language === 'COBOL' ? lines.filter((l) => !/^.{6}[*/]/.test(l) && !/^\s*\*/.test(l)).join('\n') : lines.join('\n').replace(/\/\*[^]*?(?:\*\/|$)/g, ' ')
  if (language === 'COBOL' && !/\bPROCEDURE\s+DIVISION\b/i.test(code)) return null
  const calls = new Set([...code.matchAll(/\bCALL\s+(?:['"]([A-Z0-9@#$_-]{1,30})['"]|([A-Z@#$][A-Z0-9@#$_]{0,30})\s*[(;])/gi)].map((m) => upper(m[1] ?? m[2]!)))
  for (const [, how, name] of code.matchAll(/\bEXEC\s+CICS\s+(LINK|XCTL|START)\b[^.;]{0,300}?\bPROGRAM\s*\(\s*['"]([A-Z0-9@#$]{1,8})['"]/gi)) if (how) calls.add(upper(name!))
  const isOnline = /\bEXEC\s+CICS\b/i.test(code)
  const stem = upper(nameOf(file).replace(/\.[^.]*$/, ''))
  return {
    file,
    purpose: purposeOf(language === 'PL/I' ? 'PL/I' : 'COBOL', lines, [...names, stem]),
    names: [...new Set([...names, stem])],
    calls,
    stores: STORES.filter(([, uses]) => uses.test(code)).map(([name]) => name),
    files: new Set(isOnline ? [...code.matchAll(/\b(?:FILE|DATASET)\s*\(\s*['"]([A-Z0-9@#$]{1,8})['"]\s*\)/gi)].map((m) => upper(m[1]!)) : []),
    isOnline,
    hasScreen: /\b(SEND|RECEIVE)\s+MAP\b|\bSCREEN\s+SECTION\b/i.test(code),
    isMain: language === 'COBOL' ? !/\bPROCEDURE\s+DIVISION\s+(USING|CHAINING)\b/i.test(code) : /\bOPTIONS\s*\([^)]{0,200}?\bMAIN\b/i.test(code),
  }
}

interface Runs {
  name: string
  kind: DesignMapKind
  line: string | null
  seenIn: string[]
  programs: Set<Program>
  files: Set<string>
  sends: boolean
}

/** The parts of a repository that runs on a mainframe; none for any other. */
export function mainframeParts(repository: string, files: RepositoryFiles): FoundPart[] {
  const jobs: Job[] = []
  const procedures = new Map<string, Steps>()
  const programs: Program[] = []
  for (const path of [...files.texts.keys()].filter(isMainframeSource).sort()) {
    const lines = linesOf(files.texts.get(path)!)
    const language = languageIn(path, lines)
    if (language === 'JCL') {
      const found = jobsIn(path, lines)
      jobs.push(...found.jobs)
      for (const [name, p] of found.procedures) if (!procedures.has(name)) procedures.set(name, p)
    } else if (language === 'COBOL' || language === 'PL/I') {
      const program = programIn(path, language, lines)
      if (program) programs.push(program)
    }
  }
  const byName = new Map<string, Program>()
  for (const p of programs) for (const n of p.names) if (!byName.has(n)) byName.set(n, p)
  // assembler says what it calls in too many ways; that somebody calls it is enough
  for (const path of files.paths) {
    const stem = upper(nameOf(path).replace(/\.(asm|hlasm)$/i, ''))
    if (/\.(asm|hlasm)$/i.test(path) && !byName.has(stem)) byName.set(stem, { file: path, purpose: null, names: [stem], calls: new Set(), stores: [], files: new Set(), isOnline: false, hasScreen: false, isMain: false })
  }

  /** What a job runs, through the procedures that it names. */
  const everyRun = (job: Steps): Steps => {
    const all = { runs: new Set(job.runs), files: new Set(job.files), sends: job.sends }
    for (const name of all.runs) {
      const p = procedures.get(name)
      if (!p) continue
      for (const r of p.runs) all.runs.add(r)
      for (const f of p.files) all.files.add(f)
      all.sends ||= p.sends
    }
    return all
  }
  const programsOf = (names: Iterable<string>): Set<Program> => new Set([...names].flatMap((n) => byName.get(n) ?? []))
  const several = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

  const parts: Runs[] = []
  const inAreas = <T>(all: readonly T[], fileOf: (one: T) => string, make: (group: T[], area: string) => Runs) => {
    const areas = Map.groupBy(all, (one) => areaOf(fileOf(one)))
    for (const [area, group] of areas) parts.push(make(group, area))
  }
  const called = (area: string, what: string) => (area === '' ? what : `${titled(area)} ${what[0]!.toLowerCase()}${what.slice(1)}`)

  const allRuns = jobs.map((j) => ({ ...j, ...everyRun(j) }))
  const named = (own: ReadonlySet<Program>) => [...own].map((p) => p.names[0]!)
  const andMore = (names: readonly string[], all: number) => `${names.join(', ')}${all > names.length ? ` and ${all - names.length} more` : ''}`
  /** The programs that a job runs, each with what it is for while there is room, where the job does not say what it is for itself. */
  const runsWords = (job: (typeof allRuns)[number], own: ReadonlySet<Program>): string | null => {
    const others = [...job.runs].filter((name) => !procedures.has(name))
    if (own.size === 0) return others.length === 0 ? job.purpose : withPurpose(job.purpose, `Runs ${andMore(others.slice(0, NAMED), others.length)}, which ${others.length === 1 ? 'is' : 'are'} not in the repository`)
    const short = `Runs ${andMore(named(own).slice(0, NAMED), own.size)}`
    if (job.purpose !== null) return withPurpose(job.purpose, short)
    let room = LINE_CHARS - short.length
    const said = [...own].slice(0, NAMED).map((p) => {
      const words = p.purpose === null ? '' : ` (${/^\p{Lu}\p{Ll}/u.test(p.purpose) ? p.purpose[0]!.toLowerCase() + p.purpose.slice(1) : p.purpose})`
      room -= words.length
      return `${p.names[0]!}${room < 0 ? '' : words}`
    })
    return `Runs ${andMore(said, own.size)}`
  }
  const asOne = (group: typeof allRuns): Omit<Runs, 'name' | 'line'> => ({ kind: 'job', seenIn: [...new Set(group.map((j) => j.file))], programs: programsOf(group.flatMap((j) => [...j.runs])), files: new Set(group.flatMap((j) => [...j.files])), sends: group.some((j) => j.sends) })
  if (allRuns.length <= ALONE) for (const j of allRuns) parts.push({ ...asOne([j]), name: j.name, line: runsWords(j, programsOf(j.runs)) })
  else inAreas(allRuns, (j) => j.file, (group, area) => ({ ...asOne(group), name: called(area, 'Batch jobs'), line: several(group.length, 'job', 'jobs') }))

  const run = new Set(parts.flatMap((p) => [...p.programs]))
  const calledBy = programsOf(programs.flatMap((p) => [...p.calls]))
  const alone = programs.filter((p) => !run.has(p))
  const ofPrograms = (group: Program[]): Omit<Runs, 'name' | 'line' | 'kind'> => ({ seenIn: group.map((p) => p.file), programs: new Set(group), files: new Set(), sends: false })
  // a screen that another one calls is still one of the same screens
  inAreas(alone.filter((p) => p.hasScreen), (p) => p.file, (group, area) => ({
    ...ofPrograms(group),
    name: group.length === 1 ? group[0]!.names[0]! : called(area, 'Screens'),
    kind: 'application',
    line: group.length === 1 ? withPurpose(group[0]!.purpose, 'Screens at a terminal') : `${group.length} programs with screens at a terminal`,
  }))
  inAreas(alone.filter((p) => p.isOnline && !p.hasScreen && !calledBy.has(p)), (p) => p.file, (group, area) => ({
    ...ofPrograms(group),
    name: group.length === 1 ? group[0]!.names[0]! : called(area, 'Online programs'),
    kind: 'service',
    line: group.length === 1 ? withPurpose(group[0]!.purpose, 'A program of CICS without a screen') : `${group.length} programs of CICS without a screen`,
  }))
  const unstarted = alone.filter((p) => p.isMain && !p.isOnline && !p.hasScreen && !calledBy.has(p))
  if (unstarted.length <= ALONE) for (const p of unstarted) parts.push({ ...ofPrograms([p]), name: p.names[0]!, kind: 'job', line: withPurpose(p.purpose, 'Nothing in the repository starts it') })
  else inAreas(unstarted, (p) => p.file, (group, area) => ({ ...ofPrograms(group), name: called(area, 'Batch programs'), kind: 'job', line: `${group.length} programs that nothing in the repository starts` }))

  // what the programs of a part call, and what these call
  const usersOf = new Map<Program, Set<Runs>>()
  const starts = new Set(parts.flatMap((p) => [...p.programs]))
  for (const part of parts) {
    const reached = new Set(part.programs)
    for (const p of reached) for (const to of programsOf(p.calls)) if (!starts.has(to) || part.programs.has(to)) reached.add(to)
    for (const p of reached) usersOf.set(p, (usersOf.get(p) ?? new Set()).add(part))
  }
  const shared = [...usersOf]
    .filter(([, users]) => users.size > 1)
    .sort(([a, x], [b, y]) => y.size - x.size || (a.file < b.file ? -1 : 1))
    .slice(0, SHARED)
  const isPiece = new Set(shared.map(([p]) => p))

  const seen = (path: string) => `${repository}//${path}`
  const out: FoundPart[] = []
  const add = (name: string, kind: DesignMapKind, line: string | null, places: readonly string[], seenIn: readonly string[]): FoundPart => {
    const part: FoundPart = { name, key: nameKey(name), kind, line, code: [...new Set(places)].slice(0, PLACES).map((path) => ({ repository, path })), uses: [], seenIn: [...new Set(seenIn)].slice(0, PLACES).map(seen) }
    out.push(part)
    return part
  }
  const boxes = new Map(
    parts.map((p) => {
      const own = [...usersOf].filter(([program, users]) => users.has(p) && !isPiece.has(program)).map(([program]) => program)
      return [p, { part: add(p.name, p.kind, p.line, [...p.seenIn, ...own.map((o) => o.file)], p.seenIn), own }] as const
    }),
  )
  const pieces = new Map(shared.map(([p, users]) => [p, add(p.names[0]!, 'piece', withPurpose(p.purpose, `${users.size} parts call it`), [p.file], [p.file])] as const))
  for (const [p, users] of shared) for (const u of users) boxes.get(u)!.part.uses.push(pieces.get(p)!.key)
  for (const [p, piece] of pieces) for (const to of programsOf(p.calls)) if (to !== p && pieces.has(to)) piece.uses.push(pieces.get(to)!.key)

  // the stores: what the programs speak to, and the files that more than one part names
  const stores = new Map<string, FoundPart>()
  const lineOfStore = (name: string) => STORES.find(([known]) => known === name)![2]
  const store = (name: string, line: string | null, seenIn: string): FoundPart => stores.get(name) ?? stores.set(name, add(name, 'store', line, [], [seenIn])).get(name)!
  for (const { part, own } of boxes.values()) for (const p of own) for (const s of p.stores) part.uses.push(store(s, lineOfStore(s), p.file).key)
  for (const [p, piece] of pieces) for (const s of p.stores) piece.uses.push(store(s, lineOfStore(s), p.file).key)
  const namedBy = new Map<string, Set<Runs>>()
  for (const p of parts) for (const f of p.files) namedBy.set(f, (namedBy.get(f) ?? new Set()).add(p))
  // CICS knows a file by a name of its own, which is the last word of the file's
  for (const [p, { own }] of boxes) for (const o of own) for (const f of o.files) for (const [name, by] of namedBy) if (name.endsWith(`.${f}`)) by.add(p)
  const most = [...namedBy].filter(([, by]) => by.size > 1).sort(([a, x], [b, y]) => y.size - x.size || (a < b ? -1 : 1))
  for (const [name, by] of most.slice(0, SHARED)) for (const p of by) boxes.get(p)!.part.uses.push(store(name, 'A file that more than one part reads or writes', p.seenIn[0]!).key)
  const sending = parts.filter((p) => p.sends)
  if (sending.length > 0) {
    const to = add('File transfer', 'outside', 'Files go to others or come from them', [], sending.flatMap((p) => p.seenIn))
    for (const p of sending) boxes.get(p)!.part.uses.push(to.key)
  }
  return out
}
