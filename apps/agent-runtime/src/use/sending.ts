/**
 * The reports of the use that go out by themselves, in the program (SEE-4, #2197): every copy of it looks each half minute whether one is due, and the
 * database says which copy sends it. docs/agents/usage.md is the page.
 */
import { pause } from '@nexgile/agent-runtime/clock'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import type { OpenNetwork } from '@nexgile/agent-runtime/http'
import type { Mailer } from '@nexgile/agent-runtime/people'
import type { AreaSecrets } from '@nexgile/agent-runtime/secrets'
import type { Store } from '@nexgile/agent-runtime/store'
import { keyOfSecret } from '@nexgile/agent-runtime/triggers'
import { type MadeForSending, type PlannedReport, type PlannedReports, ReportSender, useCsv, USUAL_USE_COLUMNS } from '@nexgile/agent-runtime/usage'
import { whereWaits } from '@nexgile/agent-runtime/waiting'
import { hostsInside } from '../alert-problems.ts'
import type { AreaSettingsNow } from '../area-settings/kinds.ts'
import { hasFeature } from '../features.ts'
import { HttpError } from '../http/errors.ts'
import { errorWords, type Log } from '../log.ts'
import { workWhereOn } from '../new-parts/where-on.ts'
import type { Part } from '../parts.ts'
import type { Runtime } from '../runtime.ts'
import type { Settings } from '../settings.ts'
import { CSV, fileName, tableOf, XLSX } from './files.ts'
import { ALL_COLUMNS, type UseReports } from './reports.ts'
import { reportSheet } from './sheet.ts'
import { titlesOfUse } from './titles.ts'

export interface SendingTimes {
  roundMs: number
  cleanMs: number
}
const TIMES: SendingTimes = { roundMs: 30_000, cleanMs: 24 * 3_600_000 }

export interface SendingBase {
  settings: Pick<Settings, 'address' | 'areas' | 'development' | 'network'>
  areaSettings: AreaSettingsNow
  store: Store
  useReports: UseReports
  secrets: Pick<AreaSecrets, 'readBoth'>
  mailer: Pick<Mailer, 'send'> | null
  network: Pick<OpenNetwork, 'fetch' | 'isOverProxy'>
  /** The tests of a package, and a run that is played back: nobody gets a report of what is made up. */
  isMadeUp: boolean
  clock: Clock
  log: Log
  /** There as soon as one is made. */
  runtime(): Runtime
}

export function createSending({ settings, areaSettings, store, useReports, secrets, mailer, network, isMadeUp, clock, log, runtime }: SendingBase, times: Partial<SendingTimes> = {}): { reportSender: ReportSender; part: Part } {
  const { roundMs, cleanMs } = { ...TIMES, ...times }
  const NONE: PlannedReports = {}
  const isOn = (area: string): boolean => !isMadeUp && hasFeature(settings, area, 'usage')
  const address = `${settings.address.origin}${settings.address.path}`.replace(/\/+$/, '')

  async function make(area: string, { what, to }: PlannedReport, at: Date): Promise<MadeForSending | 'counting'> {
    const { time, beside = null, by, then = null } = what
    const language = to.by === 'webhook' ? null : to.language
    const columns = language === null ? ALL_COLUMNS : (what.columns ?? USUAL_USE_COLUMNS)
    const ask = { about: { time }, beside: language === null ? null : beside, by, then, columns }
    const known = await useReports.about(area, ask, { mayCut: true, at }).catch((error: unknown) => {
      // the area got its reports a moment ago, and the first look at its record is still to come
      if (error instanceof HttpError && error.code === 'unavailable') return null
      throw error
    })
    if (!known?.isComplete) return 'counting'
    const report = await useReports.makeNow(area, ask, known)
    const titles = await titlesOfUse(runtime(), area)
    const table = () => tableOf(report, { by, then, columns, language, titles })
    const csv = (): MadeForSending['file'] => ({ name: fileName(area, report.days, ask, 'csv'), type: CSV, as: 'csv', bytes: new TextEncoder().encode(useCsv(table(), language).toArray().join('')) })
    let file: MadeForSending['file']
    if (to.by === 'email' && to.as === 'xlsx') {
      try {
        file = { name: fileName(area, report.days, ask, 'xlsx'), type: XLSX, as: 'xlsx', bytes: reportSheet(table(), { language: to.language, timeZone: known.timeZone }) }
      } catch (error) {
        // more lines than Excel takes: a file with commas has them all
        if (!(error instanceof HttpError)) throw error
        file = csv()
      }
    } else file = csv()
    const days = { from: report.days.from, to: report.days.to }
    const about = { by, ...(then !== null && { then }) }
    const page = { time: 'days', ...days, beside: beside ?? 'none', ...about, ...(what.columns && { columns: what.columns.join() }) }
    const place = `areas/${encodeURIComponent(area)}`
    return {
      days, total: report.total, file, beside: report.beside?.isKnown ? report.beside.days : null,
      link: `${address}/${place}/cost?${new URLSearchParams(page).toString().replaceAll('%2C', ',')}`,
      route: `${address}/api/v1/${place}/usage/report?${new URLSearchParams({ ...days, ...about, format: 'csv' })}`,
    }
  }

  const reportSender = new ReportSender({
    store, clock, mailer, log, make,
    rulesOf: (area) => (isOn(area) ? areaSettings.of(area, 'reports') : NONE),
    keysOf: async (area, secret) => (await secrets.readBoth(area, `reports ${secret}`, { source: 'named', reference: secret }, 'the reports that are signed with it are not sent')).flatMap((value) => keyOfSecret(value) ?? []),
    sending: { fetch: network.fetch, inside: { insideHosts: hostsInside(settings), isOverProxy: network.isOverProxy } },
  })

  /** Does it again and again. What goes wrong once is done the next time. */
  const loop = async (area: string, signal: AbortSignal, everyMs: number, what: string, work: () => Promise<unknown>): Promise<void> => {
    while (!signal.aborted) {
      await work().catch((err: unknown) => signal.aborted || log.warn('reports_failed', { area, what, ...errorWords(err) }))
      await pause(clock, everyMs, signal).catch(() => {})
    }
  }
  const where = whereWaits({ store, clock }, 'reports.where', ['useReports'])
  /** The reports of an area as the last round has planned them. */
  const planned = new Map<string, string>()
  const work = workWhereOn({
    areas: settings.areas, isOn, areaSettings,
    work: (area, signal) => Promise.all([
      loop(area, signal, roundMs, 'round', async () => {
        // the settings say what is not planned yet, and the tables what is due. What waits is sent also when the last report was taken away: it is left out then
        const line = JSON.stringify(areaSettings.of(area, 'reports'))
        if (line === planned.get(area) && !(await where.isIn(area))) return
        await reportSender.round(area)
        planned.set(area, line)
        while (!signal.aborted && (await reportSender.send(area, signal)) > 0);
      }),
      loop(area, signal, cleanMs, 'clean', () => reportSender.clean(area)),
    ]),
  })
  return { reportSender, part: { name: 'reports', start: async () => work.start(), stop: () => work.stop() } }
}
