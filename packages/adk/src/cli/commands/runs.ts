import type { Command } from '../command.ts'
import { EXIT, wrongUse } from '../exit.ts'
import { connect, limitFrom, MOST_LISTED, RUNTIME_EXITS, RUNTIME_OPTIONS, type Runtime } from '../runtime.ts'
import { columns, time } from '../text.ts'

export interface WaitsFor {
  about: string
  /** Of an event and a time, the step. */
  id: string
  role: string | null
  people: string[]
  name?: string | null
  key?: string | null
  since: string
  until: string | null
}

/** What this command reads of a run. A newer Runtime can say more, and other states. */
interface Run {
  id: string
  caseKey: string
  /** Of a run that another one has started: what it is about. An older Runtime does not say it. */
  subject?: string | null
  package: string
  workflow: string
  state: string
  startedBy: { kind: string; id: string; name: string | null }
  isTest: boolean
  createdAt: string
  endedAt: string | null
  costUsd: string
  waitsFor: WaitsFor[]
}
interface OneRun extends Run {
  release: { version: string; digest: string; state: string }
  error: { code: string; step: string | null } | null
}
interface RunEventLine {
  number: number
  at: string
  event: { type: string; [field: string]: unknown }
}

/** Without the key of an event, which is a value of the case: the list goes into logs, and the case stands beside it. */
const waits = ({ waitsFor }: Run): string[] => waitsFor.map(({ about, role, people, name, key, until }) => {
  const end = until === null ? '' : ` until ${time(until)}`
  // with a code, a call is made again then: the system is busy, or somebody has open what it changes
  if (about === 'time') return `the time ${time(until!)}${key === null ? '' : ` (${key})`}`
  if (about === 'event') return `event ${name}${end}`
  if (about === 'worker') return `a worker for ${name}/${key}${end}`
  return `${about} by ${[...(role ? [role] : []), ...people].join(' or ')}${end}`
})

/** The fields that name something. What came in, what went out and what people wrote stay out of a terminal and of a log: `--json` has them. */
const NAMES = ['workflow', 'step', 'kind', 'rule', 'row', 'role', 'model', 'tool', 'requestKey', 'attemptId', 'receipt', 'approvalId', 'questionId', 'result', 'verdict', 'form', 'failure', 'problem', 'costUsd']
function eventText({ event }: RunEventLine): string {
  const words = NAMES.flatMap((name) => {
    const value = event[name] as string | number | null | undefined | { code?: string; model?: string; kind?: string; id?: string }
    if (value === null || value === undefined) return []
    // a problem has a code, a model its name, and a tool a kind and an id
    const text = typeof value === 'object' ? (value.code ?? value.model ?? [value.kind, value.id].filter(Boolean).join(' ')) : String(value)
    return text === '' ? [] : [`${name}=${/[\s"]/.test(text) ? JSON.stringify(text) : text}`]
  })
  return [event.type, ...words].join(' ')
}

async function everyEvent(runtime: Runtime, run: string): Promise<RunEventLine[]> {
  const events: RunEventLine[] = []
  for (;;) {
    const page = await runtime.call<{ events: RunEventLine[]; more: boolean }>('/api/v1/areas/:area/runs/:run/events', { params: { run }, query: { after: String(events.at(-1)?.number ?? 0) } })
    events.push(...page.events)
    if (!page.more || page.events.length === 0) return events
  }
}

export const runs: Command = {
  name: 'runs',
  summary: 'List the runs of an area, or show one of them with everything that happened',
  words: '[run]',
  options: {
    ...RUNTIME_OPTIONS,
    search: { value: '<text>', says: 'Only those of a case whose key begins so, with this receipt, or with this id.' },
    state: { value: '<states>', says: 'Only those in these states, such as waiting,overdue.' },
    package: { value: '<name>', says: 'Only those of this package.' },
    limit: { value: '<number>', says: `At most so many, the newest first: 20, up to ${MOST_LISTED}.` },
  },
  more: 'The area is that of the access key. A line has the id of the run, its state, its case, its package and workflow, when it began and for\nwhom or what it waits. For one run come its events, without what came in and went out: --json has that, when the role of the key may see it.',
  examples: [
    { line: 'nexgile-agents runs --state waiting', says: 'What waits now, and for whom or for what.' },
    { line: 'nexgile-agents runs 0199d2c4-7a51-7c3e-9b7e-2f6d1a5b8c90 --json', says: 'One run with every event, for a program.' },
  ],
  exits: { 0: 'The runs are printed, also when there are none.', 1: 'There is no such run, or the Runtime has another version that does not know this.', 2: 'Wrong use, or no address or access key.', ...RUNTIME_EXITS },
  async run(call, around) {
    const [id] = call.words
    const { search, state, package: pack } = call.options
    if (id !== undefined && ['search', 'state', 'package', 'limit'].some((name) => Object.hasOwn(call.options, name))) throw wrongUse('--search, --state, --package and --limit are for the list, and not for one run.')
    const limit = limitFrom(call)
    const runtime = await connect(call, around)
    if (id === undefined) {
      const { runs: found, next } = await runtime.call<{ runs: Run[]; next: string | null }>('/api/v1/areas/:area/runs', { query: { search, state, package: pack, limit } })
      const rows = found.map((run) => [run.id, run.state, run.subject ?? run.caseKey, `${run.package}/${run.workflow}`, time(run.createdAt), [...(run.isTest ? ['test'] : []), ...waits(run)].join('; ')])
      return {
        exit: EXIT.ok,
        json: { area: runtime.area.id, runs: found, more: next !== null },
        lines: columns(rows),
        notes: [found.length === 0 ? `No runs in ${runtime.area.name}${Object.keys(call.options).some((name) => ['search', 'state', 'package'].includes(name)) ? ' that fit' : ''}.` : next === null ? `${found.length} in ${runtime.area.name}.` : `The newest ${found.length} in ${runtime.area.name}. There are more: --limit, --search and --state find them.`],
      }
    }
    const run = await runtime.call<OneRun>('/api/v1/areas/:area/runs/:run', { params: { run: id } })
    const events = await everyEvent(runtime, id)
    const { release, startedBy, error } = run
    return {
      exit: EXIT.ok,
      json: { area: runtime.area.id, run, events },
      lines: [
        ...columns([
          ['run', run.id],
          ...(run.subject ? [['about', run.subject]] : []),
          ['case', run.caseKey],
          ['release', `${run.package} ${release.version}, ${release.digest}`],
          ['workflow', run.workflow],
          ['state', `${run.state}${run.isTest ? ', a test' : ''}`],
          ['began', `${time(run.createdAt)}, by ${startedBy.kind} ${startedBy.name ?? startedBy.id}`],
          ...(run.endedAt ? [['ended', time(run.endedAt)]] : []),
          ...waits(run).map((text) => ['waits for', text]),
          ...(error ? [['error', `${error.code}${error.step ? ` in step ${error.step}` : ''}`]] : []),
          ['cost', `${run.costUsd} USD`],
        ]),
        '',
        ...columns(events.map((line) => [String(line.number).padStart(String(events.at(-1)!.number).length), time(line.at), eventText(line)])),
      ],
    }
  },
}
