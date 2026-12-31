/**
 * Who reads everything on the pages of an area that are pictures (BLD-4), what that costs, and how well it goes: the measurement with made-up pages, and one
 * page as a trial before somebody chooses a reader. What an administrator chooses is a setting (`pageReading`, `pageServices`). docs/agents/files.md is the page.
 */
import type { SettingNow } from '@nexgile/agent-runtime/area-settings'
import type { Json } from '@nexgile/agent-runtime/contracts'
import { dayOf } from '@nexgile/agent-runtime/ledger'
import {
  findsOf, LEAST_PAGES, PAGE_EXTRAS, PAGE_SERVICE_NAMES, PAGE_SERVICES, type PageServiceKind, pageServiceKind, PAGES_OF_TEST, pageServiceSchema, PIECE_KINDS,
} from '@nexgile/agent-runtime/recognition'
import { listSettingProposals, pageMoneyOf } from '@nexgile/agent-runtime/store'
import { READING_LEVELS } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import { whyNotPageService } from '../area-settings/page-services.ts'
import { hasFeature } from '../features.ts'
import { HttpError } from '../http/errors.ts'
import { Id, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { modelOf, PageReaderView, readerView, ReadingScore, scoreView, sumOf, WhyNoReader } from '../inbox/page-found.ts'
import type { Runtime } from '../runtime.ts'
import { settingRefusal } from './area-settings.ts'
import { ChangedBy, namesIn, personOf } from './people.ts'

const PATH = '/api/v1/areas/:area/page-reading'
const FEATURE = ['files', 'knowledge'] as const
const SEES = { kind: 'roles', roles: ['builder', 'operator', 'auditor', 'administrator'] } as const
const CHANGES = { kind: 'roles', roles: ['administrator'], people: true } as const

const Test = z.object({
  id: Id,
  state: z.enum(['running', 'done', 'stopped', 'failed']),
  /** Why it has failed. `away`: no answer. `no_money`: the money of the day is spent. `reader`: the area has another reader since, or none. */
  why: z.enum(['away', 'no_money', 'reader']).nullable(),
  reader: PageReaderView,
  /** Whether that one reads the pages of the area today. */
  isNow: z.boolean(),
  /** So many made-up pages, and so many of them are read. */
  pages: z.int(),
  done: z.int(),
  score: ReadingScore,
  /** How long a page took. Null: none is read. */
  msOfPage: z.int().nullable(),
  costUsd: z.string(),
  /** What all of its pages can cost at the most. Null: nothing. */
  mostUsd: z.string().nullable(),
  begunBy: ChangedBy,
  begunAt: Time,
  endedAt: Time.nullable(),
})

const PlaceName = z.enum(['region', 'project', 'processor', 'version', 'client'])
const SignIn = z.enum(['machine', 'workload', 'key'])
/** Where the key is: the name of a secret of the area, or a place in a key service. Never the key. */
const KeyLies = z.object({ in: z.enum(['named', 'vault', 'aws', 'azure', 'google']), at: z.string() })
const Service = z.object({
  id: z.enum(PAGE_SERVICE_NAMES),
  title: z.string(),
  /** The company behind it. */
  vendor: z.string(),
  addressExample: z.string(),
  /** Everybody has another address, so an administrator writes it. */
  needsAddress: z.boolean(),
  /** What an administrator says beside the address. `onlyWith`: with these ways of signing in alone. */
  fields: z.array(z.object({ name: PlaceName, example: z.string(), choices: z.array(z.string()), isOptional: z.boolean(), onlyWith: z.array(SignIn).nullable() })),
  /** The ways to sign in, the usual one first. */
  signIn: z.array(SignIn),
  keyAt: z.string(),
  keyForm: z.enum(['aws', 'service_account']).nullable(),
  pricesAt: z.string(),
  /** What it finds always. For the rest, the models of this machine look, when they are there. */
  finds: z.array(z.enum(PIECE_KINDS)),
  extras: z.array(z.enum(PAGE_EXTRAS)),
  usualExtras: z.array(z.enum(PAGE_EXTRAS)),
  /** So many of them at a time. */
  mostExtras: z.int(),
  /** Why this area may not use it. Null: it may. */
  whyNot: z.string().nullable(),
  /** How it is connected. Null: it is not. */
  now: z.object({
    address: z.string(), place: z.partialRecord(PlaceName, z.string()), signIn: SignIn, key: KeyLies.nullable(), extras: z.array(z.enum(PAGE_EXTRAS)), priceOf1000: z.string(),
  }).nullable(),
  /** The number of the newest change of its setting, which the next one names. Null: there was none. */
  change: z.int().nullable(),
})
type Service = z.input<typeof Service>

/** The number that the next change of the setting names. */
const numberOf = ({ change }: SettingNow): number | null => change?.row.number ?? null

function serviceNow(runtime: Runtime, area: string, id: (typeof PAGE_SERVICE_NAMES)[number]): Service {
  const kind: PageServiceKind = PAGE_SERVICES[id]
  const settings = runtime.areaSettings.of(area, 'pageServices')[id]
  const { title, vendor, addressExample, needsAddress, fields, signIn, keyAt, keyForm = null, pricesAt, extras, usualExtras, mostExtras } = kind
  const [lies] = Object.entries(settings?.key ?? {}) as Array<[z.input<typeof KeyLies>['in'], string]>
  return {
    id, title, vendor, addressExample, needsAddress, keyAt, keyForm, pricesAt, mostExtras,
    fields: fields.map(({ name, example, choices = [], isOptional = false, onlyWith = null }) => ({ name, example, choices: [...choices], isOptional, onlyWith: onlyWith && [...onlyWith] })),
    signIn: [...signIn], finds: findsOf(kind, []), extras: [...extras], usualExtras: [...usualExtras],
    whyNot: whyNotPageService(runtime.settings.areas.find((one) => one.id === area)!, id),
    now: settings ? {
      address: kind.addressOf(settings), place: settings.place ?? {}, signIn: settings.signIn, key: lies ? { in: lies[0], at: lies[1] } : null, extras: settings.extras, priceOf1000: settings.priceOf1000,
    } : null,
    change: numberOf(runtime.settingsDesk.one(area, `pageServices.${id}`)),
  }
}

export const pageReadingRoutes = [
  route({
    id: 'page_reading.get',
    method: 'GET',
    path: PATH,
    who: SEES,
    feature: FEATURE,
    summary: 'How much is read on the pages of the area that are pictures, who reads it and where that is, what it costs and may cost, who else could read them, and how well it went with made-up pages.',
    answer: z.object({
      setting: z.object({
        level: z.enum(READING_LEVELS), by: z.string(), sends: z.enum(['checked', 'all']), moneyOfDay: z.string(), moneyOfFile: z.string(), pagesOfFile: z.int(), atOnce: z.int(),
        /** The number of its newest change, which the next one names. Null: there was none. */
        change: z.int().nullable(),
      }),
      /** Null: nobody can read more than the words, and `why` says what is missing. */
      reader: PageReaderView.nullable(),
      why: WhyNoReader.nullable(),
      /** What one page can cost at the most. Null: nothing. */
      usdOfPage: z.string().nullable(),
      /** What was spent today, and what is set aside for pages that are read now. */
      today: z.object({ usd: z.string(), pages: z.int() }),
      /** All that could read the pages, with what one costs there. `why`: what is missing. */
      choices: z.array(z.object({ by: z.string(), reader: PageReaderView, usdOfPage: z.string().nullable(), why: WhyNoReader.nullable() })),
      services: z.array(Service),
      /** Changes of these settings that wait for a second administrator. */
      waits: z.array(z.object({ name: z.string(), by: ChangedBy, at: Time })),
      /** The newest first. */
      tests: z.array(Test),
      /** So many made-up pages there are, and one test reads at least so many. */
      pagesOfTest: z.object({ least: z.int(), most: z.int() }),
      /** Whether pages change settings in this area at all (the part `settings`). */
      canChange: z.boolean(),
      timeZone: z.string(),
    }),
    async handle({ runtime, area }) {
      const { store, pageReaders, readingTests, settingsDesk, areaSettings, clock } = runtime
      await areaSettings.look()
      const { timeZone } = runtime.settings.areas.find(({ id }) => id === area)!
      const [{ setting, reader, why }, choices, tests, { today, proposals }] = await Promise.all([
        pageReaders.of(area), pageReaders.choices(area), readingTests.tests.list(area),
        store.inArea(area, async (tx) => ({ today: await pageMoneyOf(tx, dayOf(clock.now(), timeZone)), proposals: await listSettingProposals(tx) }), 'page_reading.get'),
      ])
      const waits = proposals.filter(({ name }) => name === 'pageReading' || name.startsWith('pageServices.'))
      const names = await namesIn(runtime, area, [...new Set([...tests.map(({ begunBy }) => begunBy), ...waits.map(({ by }) => by)])])
      const person = (id: string) => ({ id, name: names.get(id) ?? null })
      const price = (one: typeof reader): string | null => (one === null || one.kind === 'here' ? null : sumOf([one.ofPage]))
      return {
        setting: { ...setting, change: numberOf(settingsDesk.one(area, 'pageReading')) },
        reader: reader && readerView(runtime, area, setting.by, modelOf(reader)), why, usdOfPage: price(reader),
        today: { usd: sumOf([today.usd]), pages: today.pages },
        choices: choices.map((one) => ({ by: one.by, reader: readerView(runtime, area, one.by, modelOf(one.reader)), usdOfPage: price(one.reader), why: one.why })),
        services: PAGE_SERVICE_NAMES.map((id) => serviceNow(runtime, area, id)),
        waits: waits.map(({ name, by, at }) => ({ name, by: person(by), at })),
        tests: tests.map(({ id, state, why: reason, reader: by, model: of, pages, done, score, ms, costUsd, mostUsd, begunBy, begunAt, endedAt }) => ({
          id, state, why: reason, reader: readerView(runtime, area, by, of), isNow: reader !== null && by === setting.by && of === modelOf(reader), pages, done, score: scoreView(score),
          msOfPage: done === 0 ? null : Math.round(ms / done), costUsd: sumOf([costUsd]), mostUsd: mostUsd && sumOf([mostUsd]), begunBy: person(begunBy), begunAt, endedAt,
        })),
        pagesOfTest: { least: LEAST_PAGES, most: PAGES_OF_TEST },
        canChange: hasFeature(runtime.settings, area, 'settings'),
        timeZone,
      }
    },
  }),
  route({
    id: 'page_reading.try',
    method: 'POST',
    path: `${PATH}/try`,
    who: CHANGES,
    feature: FEATURE,
    summary: 'Has one made-up page read by somebody whom the area could choose, and says how much of it was found: a delivery note with a table, a note by hand, a stamp, a formula, a chart, a tick box and a line for a signature. Nothing of the area is sent, and nothing is changed.',
    body: z.strictObject({
      /** `here`, the role of a model, or a service. */
      by: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'is "here", the name of a role in "models", or that of a service'),
      /** Of a service, as the setting `pageServices.<service>` has them. Left out: as it is connected. */
      settings: z.record(z.string(), z.unknown()).optional(),
    }),
    errors: ['conflict', 'unavailable'],
    answer: z.object({
      /** Null: the page was read. `later`: it is away, busy, or does not take the key. `message` says it in words. */
      problem: z.object({ why: z.enum(['later', 'too_much', 'broken', 'not_allowed', 'no_money', 'no_room']), message: z.string() }).nullable(),
      score: ReadingScore.nullable(),
      ms: z.int().nullable(),
      costUsd: z.string(),
    }),
    async handle({ runtime, area, caller, request, body: { by, settings } }) {
      const { pageReaders, readingTests, settingsDesk, log } = runtime
      const kind = pageServiceKind(by)
      if (settings && kind === null) throw new HttpError('bad_request', 'Only a service has settings of its own.', { fields: [{ field: 'settings', message: 'is only there for a service' }] })
      if (settings) {
        const refused = settingsDesk.problemOf(area, `pageServices.${by}`, settings as Json)
        if (refused) throw settingRefusal(refused)
      }
      const plan = await pageReaders.planToTry(area, by, settings && kind ? pageServiceSchema(kind).parse(settings) : null)
      if (typeof plan === 'string') throw new HttpError('conflict', 'Nobody with this name can read the pages of this area.', { reason: plan })
      const tried = await readingTests.tests.tryOnce(area, plan, request.signal)
      log.info('page_reader_tried', { area, reader: by, by: personOf(caller).id, problem: tried.ok ? null : tried.why })
      return tried.ok
        ? { problem: null, score: scoreView(tried.score), ms: Math.round(tried.ms), costUsd: sumOf([tried.costUsd]) }
        : { problem: { why: tried.why, message: tried.message }, score: null, ms: null, costUsd: sumOf([tried.costUsd]) }
    },
  }),
  route({
    id: 'page_reading.begin_test',
    method: 'POST',
    path: `${PATH}/tests`,
    who: CHANGES,
    feature: FEATURE,
    summary: 'Begins to measure how well the pages of the area are read: whoever reads them gets made-up pages whose right answers are known. It goes on in the background, and its money counts to that of the day.',
    body: z.strictObject({ pages: z.int().min(LEAST_PAGES).max(PAGES_OF_TEST) }),
    errors: ['conflict'],
    answer: z.object({ id: Id }),
    async handle({ runtime, area, caller, body: { pages } }) {
      const by = personOf(caller).id
      const { tests, ring } = runtime.readingTests
      const test = await tests.begin(area, { pages, by })
      if (test === 'running') throw new HttpError('conflict', 'A test is running in this area already.', { reason: 'running' })
      if (test === 'no_reader') throw new HttpError('conflict', 'Nobody is set up in this area who could read more than the words of a page.', { reason: 'no_reader' })
      ring(area)
      runtime.log.info('reading_test_begun', { area, test: test.id, pages, by })
      return { id: test.id }
    },
  }),
  route({
    id: 'page_reading.stop_test',
    method: 'POST',
    path: `${PATH}/tests/:test/stop`,
    who: CHANGES,
    feature: FEATURE,
    summary: 'Ends a test. What it has measured until then stays, and the pages that are on their way are not waited for.',
    params: z.object({ area: z.string(), test: Id }),
    body: z.strictObject({}),
    answer: z.object({ state: z.enum(['done', 'stopped', 'failed']) }),
    async handle({ runtime, area, caller, params: { test: id } }) {
      const by = personOf(caller).id
      const test = await runtime.readingTests.tests.stop(area, id, by)
      if (test === null) throw new HttpError('not_found', 'There is no such test in this area.')
      runtime.log.info('reading_test_stopped', { area, test: id, by })
      return { state: test.state as 'done' | 'stopped' | 'failed' }
    },
  }),
]
