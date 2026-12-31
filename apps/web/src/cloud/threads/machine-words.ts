/** MCH-1: the words of the machine of a thread, without React. */
import { THREAD_MACHINE_HOURS_AFTER, THREAD_MACHINE_KEPT_DAYS, type ThreadMachine, type ThreadMachineLoad, type ThreadMachineProblem, type ThreadMachineState } from '@nexgile/platform-client'
import { dateTimeFormat, formatNumber, numberFormat } from '../../format'
import { formatMicroUsd } from '../../settings/usage-format'
import { placeWords, startWords, waitsAt, whyWords, type Translate } from '../line/line-words'

const GIB = 1024 ** 3

/** "2.9": a number of GB beside the most that there is. */
const gib = (bytes: number, locale: string): string => numberFormat(locale, { maximumFractionDigits: bytes < 10 * GIB ? 1 : 0 }).format(bytes / GIB)

/** "2 processors, 4 GB, 20 GB". */
export function sizeWords(machine: Pick<ThreadMachine, 'cpus' | 'memoryMiB' | 'diskGiB'>, t: Translate, locale: string): string {
  return t('cloud.threadMachine.size', {
    count: machine.cpus,
    processors: formatNumber(machine.cpus, { locale }),
    memory: gib(machine.memoryMiB * 1024 ** 2, locale),
    disk: formatNumber(machine.diskGiB, { locale }),
  })
}

export interface Meter {
  of: 'cpu' | 'memory' | 'disk'
  label: string
  /** What a screen reader says of the bar. */
  value: string
  /** 0 to 100. */
  percent: number
}

/** The bars of the card: only those that are known. A full disk or memory is marked. */
export function metersOf(load: ThreadMachineLoad, t: Translate, locale: string): Meter[] {
  const percent = (part: number, all: number) => Math.min(100, Math.max(0, (part / all) * 100))
  const words = (n: number) => numberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format(n / 100)
  const bar = (of: 'memory' | 'disk', key: string, used: number | null, max: number): Meter[] =>
    used === null || max === 0 ? [] : [{ of, label: t(key, { used: gib(used, locale), max: gib(max, locale) }), value: words(percent(used, max)), percent: percent(used, max) }]
  return [
    ...(load.cpuPercent === null ? [] : [{ of: 'cpu' as const, label: t('cloud.threadMachine.cpu'), value: words(load.cpuPercent), percent: load.cpuPercent }]),
    ...bar('memory', 'cloud.threadMachine.memory', load.memoryBytes, load.memoryMaxBytes),
    ...bar('disk', 'cloud.threadMachine.disk', load.diskBytes, load.diskMaxBytes),
  ]
}

const STATES: Readonly<Record<Exclude<ThreadMachineState, 'running' | 'waiting' | 'failed'>, string>> = {
  copying: 'cloud.threadMachine.state.copying',
  starting: 'cloud.threadMachine.state.starting',
  stopping: 'cloud.threadMachine.state.stopping',
  stopped: 'cloud.threadMachine.state.stopped',
  deleting: 'cloud.threadMachine.state.deleting',
}

const PROBLEMS: Readonly<Record<ThreadMachineProblem, string>> = {
  no_room: 'cloud.threadMachine.problem.noRoom',
  copy_failed: 'cloud.threadMachine.problem.copyFailed',
  no_disk: 'cloud.threadMachine.problem.noDisk',
  runner_outdated: 'cloud.threadMachine.problem.runnerOutdated',
  start_timeout: 'cloud.threadMachine.problem.startTimeout',
  crash_loop: 'cloud.threadMachine.problem.crashLoop',
  provider_error: 'cloud.threadMachine.problem.provider',
}

/** What the machine does while it does not simply run; null while it runs. */
export function stateWords(machine: ThreadMachine, t: Translate, locale: string): string | null {
  const problem = machine.problem && t(PROBLEMS[machine.problem])
  const again = machine.retryAt && t('cloud.threadMachine.again', { time: dateTimeFormat(locale, { timeStyle: 'short' }).format(new Date(machine.retryAt)) })
  if (machine.state === 'waiting') {
    const { line } = machine
    if (!line) return problem ?? t('cloud.threadMachine.state.waiting')
    const waits = waitsAt(line)
    return `${t('cloud.threadMachine.state.waitingPlace', { place: formatNumber(line.place, { locale }) })} ${whyWords({ ...waits, running: line.running, max: line.max }, t, locale)} ${startWords(waits, t, locale)}`
  }
  if (problem) return again ? `${problem} ${again}` : problem
  if (machine.state === 'running') return null
  return t(machine.state === 'failed' ? PROBLEMS.provider_error : STATES[machine.state])
}

export const spokenPlace = (machine: ThreadMachine, t: Translate, locale: string): string | null => (machine.line ? placeWords(waitsAt(machine.line), t, locale) : null)

/** "Ready in 21 s, with the files and packages of the workspace"; null before it was ready. */
export const readyWords = (machine: ThreadMachine, t: Translate, locale: string): string | null =>
  machine.readySeconds === null ? null : t('cloud.threadMachine.ready', { time: numberFormat(locale, { style: 'unit', unit: 'second', unitDisplay: 'narrow' }).format(machine.readySeconds) })

/** "$0.04 so far"; null where nobody said what a machine costs. */
export const costWords = (machine: Pick<ThreadMachine, 'costMicroUsd'>, t: Translate, locale: string): string | null =>
  machine.costMicroUsd === null ? null : t('cloud.threadMachine.cost', { amount: formatMicroUsd(machine.costMicroUsd, locale) })

/** What becomes of the machine and its disk. */
export function endWords(machine: ThreadMachine, t: Translate, locale: string): string {
  if (machine.overAt === null || machine.deleteAt === null) return machine.isKept ? t('cloud.threadMachine.end.kept', { count: THREAD_MACHINE_KEPT_DAYS }) : t('cloud.threadMachine.end.usual', { count: THREAD_MACHINE_HOURS_AFTER })
  const time = dateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(machine.deleteAt))
  return t(machine.isKept ? 'cloud.threadMachine.end.overKept' : 'cloud.threadMachine.end.over', { time })
}
