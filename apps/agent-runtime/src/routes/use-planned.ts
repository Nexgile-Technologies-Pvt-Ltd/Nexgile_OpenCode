/**
 * The reports of the use that go out by themselves (SEE-4, #2197): which there are, when each one is due next, and to whom it went the last time. A report is a
 * setting, `reports.<name>`: it is made, changed and taken away with the routes of the settings (area-settings.ts). docs/agents/usage.md is the page.
 */
import { getPersonInArea, listLastUseSends, listPeopleFor, listTroubles, listUseReportTimes } from '@nexgile/agent-runtime/store'
import { linesOf, nextOfPlanned, PLANNED_ID, type PlannedReport, plannedSchema, reasonOfReport, REPORT_NOT_SENT, whyNot, writePlanned } from '@nexgile/agent-runtime/usage'
import { z } from 'zod'
import { closedPlace, problemsOfPlanned } from '../alert-problems.ts'
import { hasFeature } from '../features.ts'
import { HttpError } from '../http/errors.ts'
import { Id, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { rolesOf } from '../runs/may-see.ts'
import { readValue } from '../settings.ts'
import { ChangedBy, personOf } from './people.ts'
import { READS_USE } from './usage.ts'

const AREA = '/api/v1/areas/:area'
const Name = z.string().regex(PLANNED_ID, 'is not a name: small letters, digits and "-", at most 64')
/** What it holds, when it is due and to whom it goes, as the settings file writes it. */
const Rule = z.record(z.string(), z.unknown())
/** Whoever sees people sees to whom a report goes, and everybody else how many they are. */
const SEES_NAMES = ['administrator', 'auditor']

const Sent = z.object({
  /** For which Monday or first of a month. */
  dueAt: Time,
  /** The days that stand in it. Null: it did not go out yet. */
  days: z.object({ from: z.string(), to: z.string() }).nullable(),
  sent: z.int(),
  /** They wait for the report, or for another try. */
  waits: z.int(),
  failed: z.int(),
  /** They could not see it on that day, so they did not get it. */
  leftOut: z.int(),
  /** For whoever may see people: all but those whom it reached. */
  others: z.array(z.object({ id: Id, /** Null: a program. */ person: ChangedBy.nullable(), state: z.enum(['waits', 'failed', 'left_out']), tries: z.int(), nextAt: Time.nullable(), /** What the program answered. */ status: z.int().nullable(), code: z.string().nullable(), problem: z.string().nullable() })),
})

/** The address of a program is for administrators: whoever sees it could call the program too. */
const shownRule = (planned: PlannedReport, seesNames: boolean): Record<string, unknown> => {
  const { to, ...rest } = writePlanned(planned) as { to: Record<string, unknown> }
  if (seesNames) return { ...rest, to }
  const { people: _people, address: _address, secret: _secret, ...left } = to
  return { ...rest, to: left }
}

export const usePlannedRoutes = [
  route({
    id: 'usage.planned',
    method: 'GET',
    path: `${AREA}/usage/planned`,
    feature: 'usage',
    who: READS_USE,
    summary: 'The reports of the use that go out by themselves, each Monday or on the first of a month: what stands in each one, when it is due next, to whom it goes, and what became of the last one. A report is a setting of the area, `reports.<name>`. An administrator or an auditor sees the people, everybody else how many they are.',
    answer: z.object({
      timeZone: z.string(),
      /** The installation has a mail server. Without one, a report goes only to the address of a program. */
      sendsMail: z.boolean(),
      canChange: z.boolean(),
      /** The settings file locks the reports, or no page changes a setting of this area. */
      locked: z.boolean(),
      twoPeople: z.boolean(),
      reports: z.array(z.object({
        report: z.string(),
        /** Without the people and the address for somebody who sees no people. */
        rule: Rule,
        /** How many people get it today. Null: a program gets it. */
        people: z.int().nullable(),
        /** Some whom it names may not see it now: they get nothing as long as that is so. */
        leftOut: z.int(),
        from: z.enum(['file', 'page']),
        /** The number of its newest change on a page. The next one names it. */
        change: z.int().nullable(),
        locked: z.boolean(),
        twoPeople: z.boolean(),
        /** Null: it is switched off. */
        nextAt: Time.nullable(),
        last: Sent.nullable(),
        /** It did not reach somebody the last time. The page Problems says why. */
        isFailing: z.boolean(),
      })),
    }),
    async handle({ runtime, area, caller }) {
      const { areaSettings, clock, settings, settingsDesk, store } = runtime
      // another copy of the Runtime may have changed one a moment ago
      await areaSettings.look()
      const rules = areaSettings.of(area, 'reports')
      const roles = rolesOf(caller, area)
      const seesNames = SEES_NAMES.some((role) => roles.has(role))
      const { timeZone } = settings.areas.find(({ id }) => id === area)!
      const now = clock.now()
      const { times, sends, failing, readers } = await store.inArea(area, async (tx) => ({
        times: await listUseReportTimes(tx),
        sends: Map.groupBy(await listLastUseSends(tx), ({ report }) => report),
        failing: new Set((await listTroubles(tx, { limit: 200 })).filter(({ code }) => code === REPORT_NOT_SENT).map(({ about }) => about.report)),
        readers: new Map(await Promise.all(Object.entries(rules).map(async ([name, { to }]) => [name, to.by === 'email' ? await listPeopleFor(tx, { roles: to.roles ?? [], people: to.people ?? [] }) : []] as const))),
      }), 'usage.planned')
      const hasPages = hasFeature(settings, area, 'settings')
      const fresh = settingsDesk.one(area, 'reports.new')
      return {
        timeZone, sendsMail: settings.mail !== null, canChange: hasPages && !fresh.isLocked && roles.has('administrator') && caller.kind === 'person', locked: fresh.isLocked || !hasPages, twoPeople: fresh.second !== 'never',
        reports: Object.entries(rules).map(([report, planned]) => {
          const { isLocked, second, change } = settingsDesk.one(area, `reports.${report}`)
          const planOf = times.find((one) => one.report === report && one.line === `${linesOf(planned)} ${timeZone}`)
          const named = readers.get(report)!
          const get = named.filter((person) => whyNot(person, planned.what) === null).length
          const known = new Set(named.map(({ email }) => email?.toLowerCase()))
          const unknown = planned.to.by === 'email' ? (planned.to.people ?? []).filter((address) => !known.has(address.toLowerCase())).length : 0
          const its = sends.get(report) ?? []
          const count = (state: (typeof its)[number]['state']): number => its.filter((one) => one.state === state).length
          return {
            report, rule: shownRule(planned, seesNames), people: planned.to.by === 'email' ? get : null, leftOut: named.length - get + unknown,
            from: change !== null && change.not === null && change.row.value !== null ? ('page' as const) : ('file' as const), change: change?.row.number ?? null, locked: isLocked || !hasPages, twoPeople: second !== 'never',
            // where the program has not looked at it since it was changed, it says itself when that is
            nextAt: planned.on ? (planOf?.nextAt ?? nextOfPlanned(planned, timeZone, now)) : null,
            last: its.length === 0 ? null : {
              dueAt: its[0]!.dueAt, days: its.find(({ days }) => days !== null)?.days ?? null, sent: count('sent'), waits: count('waits'), failed: count('failed'), leftOut: count('left_out'),
              others: !seesNames ? [] : its.flatMap(({ id, personId, personName, state, tries, nextAt, code, status }) =>
                state === 'sent' ? [] : [{ id, person: personId === null ? null : { id: personId, name: personName }, state, tries, nextAt, status, code, problem: code === null ? null : reasonOfReport({ status, code }) }]),
            },
            isFailing: failing.has(report),
          }
        }).toSorted((a, b) => a.report.localeCompare(b.report, 'en')),
      }
    },
  }),
  route({
    id: 'usage.send_planned',
    method: 'POST',
    path: `${AREA}/usage/planned/:report/send`,
    feature: 'usage',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    summary: 'Makes this report as it would be now, sends it and waits for the answer, also one that nobody has saved yet. By email it goes to whoever asks for it, and to nobody else. A program gets it with `isTest`.',
    params: z.object({ area: z.string(), report: Name }),
    body: z.strictObject({ rule: Rule }),
    errors: ['unavailable'],
    answer: z.object({
      ok: z.boolean(),
      /** What the program answered. */
      status: z.int().nullable(),
      /** Why it did not arrive, as one word for a program and in words. */
      code: z.string().nullable(),
      problem: z.string().nullable(),
    }),
    async handle({ runtime, area, caller, params: { report }, body: { rule } }) {
      const { settings, store, reportSender, log } = runtime
      const planned = await readRule(settings, rule)
      const by = await store.inArea(area, (tx) => getPersonInArea(tx, personOf(caller).id), 'usage.person')
      if (!by) throw new HttpError('forbidden', 'There is no such person here any more.')
      const { ok, status, code } = await reportSender.test(area, planned, { report, by })
      if (code === 'counting') throw new HttpError('unavailable', 'The record from before the area had these reports is still being counted, and half a report would look like a whole one. Ask again in some minutes.', { headers: { 'retry-after': '60' }, reason: 'still_counting' })
      log.info('report_tested', { area, report, by: by.id, ok })
      return { ok, status, code, problem: code === null ? null : reasonOfReport({ status, code }) }
    },
  }),
]

/** By the same rules as what is kept: no report goes out without encryption, or to a place inside that nobody has allowed. */
async function readRule(settings: Parameters<typeof closedPlace>[1], rule: unknown): Promise<PlannedReport> {
  const read = readValue<PlannedReport>(plannedSchema, rule)
  const problems = !read.ok ? read.problems : problemsOfPlanned(read.value, { plain: settings.development !== null })
  if (read.ok && problems.length === 0) {
    const { to } = read.value
    const closed = to.by === 'webhook' ? await closedPlace(to.address, settings) : null
    if (closed === null) return read.value
    problems.push({ path: ['to', 'address'], message: closed })
  }
  const fields = problems.map(({ path, message }) => ({ field: ['rule', ...path].join('.'), message }))
  throw new HttpError('bad_request', `The field "${fields[0]!.field}" ${fields[0]!.message}.`, { fields })
}
