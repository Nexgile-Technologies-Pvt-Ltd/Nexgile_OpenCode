/**
 * ACR-3 (#2458), on PLT-15's internal listener under its credential, workspace and rate-limit rules (schemas: `@nexgile/platform-client` internal/data-across.ts):
 *
 * POST /internal/v1/runner/data/map         runner.dataMap       1,200 an hour per runner instance
 * POST /internal/v1/runner/data/ask-across  runner.dataAskAcross   600 an hour per runner instance
 * POST /internal/v1/runner/data/map-words   runner.dataMapWords  1,200 an hour per runner instance (#2465)
 *
 * The company map for the agents of a workspace, and one question with its names. The person comes from the turn, and has to be in this workspace and to have the right to ask at each call, as
 * for one database (data-connections/runner-routes.ts). What they get is what `askAcross` and `tellMap` give everybody: nothing of the map or of a source is decided here.
 *
 * What was sent to each source is not in the answer: an agent writes the names of the map and does not see the statements. The log has ids and numbers, never a question, a name or a row.
 */
import { aboutOf, type CheckedColumn, type Meaning, fold, meaningKey, meantBy } from '@nexgile/agent-spec/asked'
import { DATA_ACROSS_LIMITS, DATA_LIMITS, type ROUTES } from '@nexgile/platform-client'
import { DATA_LINES_TYPE, RUNNER_DATA_LIMITS, RUNNER_MAP_LIMITS, type RunnerDataAcrossLine, type RunnerDataMap, type RunnerDataMapWords } from '@nexgile/platform-client/internal'
import { type DataEnv, dataEnv } from '../../data-connections/env.ts'
import { isHeardOutside } from '../../data-connections/rows-of-person.ts'
import { inLines, isIn, isOfProgram, noteFor } from '../../data-connections/runner-routes.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import type { AppDeps } from '../../http/deps.ts'
import { runnerPrincipal, runnerRoute } from '../../modules/runners/control-handlers.ts'
import { type AskedAcross, askAcross, askerNow } from './ask.ts'
import { acrossView } from './asked.ts'
import { chosenWords, keepChoice } from './chosen.ts'
import { openMap } from './map.ts'
import { tellMap } from './told.ts'

type Routes = typeof ROUTES

const NO_MAP: RunnerDataMap = { tables: 0, rules: '', text: '', unknown: [], notes: { items: [], isMore: false }, away: [] }
const NO_WORDS: RunnerDataMapWords = { several: [], kept: false }
const oneLine = (text: string): string => text.trim().replace(/\s+/g, ' ')

export function acrossRunnerHandlers(deps: AppDeps, env: DataEnv = dataEnv(deps)): { [Id in 'runner.dataMap' | 'runner.dataMapWords' | 'runner.dataAskAcross']: HandlerDef<Routes[Id]> } {
  const isOn = (orgId: string): boolean => env.isOn(orgId) && env.mapIsOn(orgId)
  return {
    'runner.dataMap': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 1_200, windowSeconds: 3600 },
      audit: { none: 'it changes nothing: a session reads what of the company map its person may ask about' },
      async handle(ctx, { body }): Promise<RunnerDataMap> {
        const { orgId, homeWorkspaceId: workspaceId } = runnerPrincipal(ctx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        if (!isOn(orgId)) return NO_MAP
        return deps.db.withOrg(orgId, async (tx) => {
          const who = await askerNow(tx, { userId: body.personId, isHere: (now) => isIn(now, workspaceId, body.personId) })
          const told = who && (await tellMap(env, tx, who, body.what === 'search' ? { words: body.words } : { names: body.names }, { chosen: body.what === 'search' ? await chosenWords(tx, who.userId) : undefined }))
          if (!told) return NO_MAP
          const { notes, text, away, meant, names: _, formulas: _formulas, ...more } = told
          return {
            ...more, text: text.slice(0, RUNNER_MAP_LIMITS.textChars), away: away.slice(0, 50).map(({ tables, why }) => ({ tables: tables.slice(0, 200), why: why.slice(0, 1_000) })),
            notes: { items: notes.items.slice(0, RUNNER_DATA_LIMITS.notes).map((note) => noteFor({ ...note, fits: true })), isMore: notes.isMore },
            numbers: meant.numbers.slice(0, RUNNER_MAP_LIMITS.meanings).map(({ id, name, title }) => ({ id, name, title })),
          }
        }, { name: 'data_across.map_of_session' })
      },
    },
    'runner.dataMapWords': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 1_200, windowSeconds: 3600 },
      audit: { none: 'a person says what a word means for them: it changes nothing in the map and opens nothing, and nobody else sees it (company-map/across/chosen.ts)' },
      async handle(ctx, { body }): Promise<RunnerDataMapWords> {
        const { orgId, homeWorkspaceId: workspaceId } = runnerPrincipal(ctx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        if (!isOn(orgId)) return NO_WORDS
        return deps.db.withOrg(orgId, async (tx) => {
          const who = await askerNow(tx, { userId: body.personId, isHere: (now) => isIn(now, workspaceId, body.personId) })
          if (!who) return NO_WORDS
          const { askable } = await openMap(tx, who, env.now())
          if (body.what === 'keep') {
            // what was asked back: a word that has this meaning beside others today, and nothing else
            const means = meantBy(askable, [body.word]).several.find(({ word }) => fold(word) === fold(body.word))?.means.find((one) => meaningKey(one) === body.means)
            if (means) await keepChoice(tx, who.userId, { said: body.word, means: body.means }, new Date(env.now()))
            return { several: [], kept: means !== undefined }
          }
          const means = (one: Meaning) => ({ key: meaningKey(one), name: one.name, title: one.title.slice(0, 300), about: aboutOf(askable, one)?.slice(0, 300) ?? null, kind: one.field === null ? one.kind : 'field' })
          const { several } = meantBy(askable, [body.said], await chosenWords(tx, who.userId))
          return { several: several.flatMap(({ word, means: all }) => (all.length > RUNNER_MAP_LIMITS.wordMeans || word.length > RUNNER_MAP_LIMITS.wordChars ? [] : [{ word, means: all.map(means) }])).slice(0, RUNNER_MAP_LIMITS.words), kept: false }
        }, { name: 'data_across.words_of_session' })
      },
    },
    'runner.dataAskAcross': {
      authz: runnerRoute,
      rateLimit: { key: 'runner', limit: 600, windowSeconds: 3600 },
      audit: { none: 'the whole question and each question to a source are written there with what became of them, in the name of the person (data.asked_across, data.asked)' },
      async handle(ctx, { body }) {
        const { orgId, homeWorkspaceId: workspaceId, runnerInstanceId } = runnerPrincipal(ctx)
        ctx.responseHeaders.set('Cache-Control', 'no-store')
        const { personId, sessionId } = body
        const chatId = body.chatId ?? sessionId
        const run = async (signal: AbortSignal): Promise<RunnerDataAcrossLine> => {
          if (!isOn(orgId)) return { line: 'no', why: 'off' }
          const isHere = (tx: Parameters<typeof isIn>[0]) => isIn(tx, workspaceId, personId)
          const found = await deps.db.withOrg(orgId, async (tx) => {
            const who = await askerNow(tx, { userId: personId, isHere })
            return who && { who, isForOthers: await isHeardOutside(tx, { workspaceId, chatId, from: body.from ?? [] }) }
          }, { name: 'data_across.session_asks' })
          if (!found) return { line: 'no', why: 'no_right' }
          const asked = await askAcross(env, {
            orgId, id: body.id, userId: personId, workspaceId, sessionId, chatId, isHere, isForOthers: found.isForOthers, isProgram: isOfProgram(body.from), title: body.title ?? oneLine(body.question).slice(0, DATA_LIMITS.titleChars), question: body.question,
          }, signal)
          const { question } = asked
          ctx.log.info('A session asked with the company map', { event: 'data.session_asked_across', org_id: orgId, workspace_id: workspaceId, runner_instance_id: runnerInstanceId, question_id: body.id, state: question.state, reason: question.reason, parts: question.parts.length, rows: question.rows, ms: question.ms })
          return { line: 'answer', answer: answerFor(asked, found.who) }
        }
        return { contentType: DATA_LINES_TYPE, body: inLines(run, { signal: ctx.signal, log: ctx.log }) }
      },
    },
  }
}

/** What a column has, in the words that the answer of one database has for it. A month or a week is a text, such as `2026-12`. A day of the week keeps its own word, so that a card can write its name. */
const KINDS: Readonly<Partial<Record<CheckedColumn['kind'], string>>> = { number: 'decimal', whole: 'integer', flag: 'boolean', time: 'moment', day: 'date', quarter_of_year: 'quarter_of_year', month_of_year: 'month_of_year', weekday: 'weekday', day_of_month: 'integer' }

/** The answer without what was sent to a source, and with the sums of each part as the person sees them on the page. */
export function answerFor({ question, answer }: AskedAcross, { userId, manages }: { userId: string; manages: boolean }): Extract<RunnerDataAcrossLine, { line: 'answer' }>['answer'] {
  const { id, state, reason, message, ms, at, parts, map } = acrossView(question, { userId, manages, open: new Set(question.parts.map(({ connectionId }) => connectionId)) })
  return {
    id, state, reason, message, ms, at, mapAt: map.version?.at ?? null, uses: map.uses.slice(0, DATA_ACROSS_LIMITS.uses),
    // what was asked beside the answer is nothing that an agent has to read
    parts: parts.filter(({ isExtra }) => !isExtra).slice(0, DATA_ACROSS_LIMITS.parts).map(({ connection, title, state: of, rows, bytes, usd, ms: took }) => ({ source: connection?.name ?? null, about: title, state: of, rows, bytes, usd, ms: took })),
    plan: answer?.plan ?? [],
    rows: answer && {
      columns: answer.columns.map(({ title, kind, unit, number }) => ({ name: title, kind: KINDS[kind] ?? 'text', unit, number })), rows: answer.rows, isCut: answer.isCut, facts: answer.facts, notes: [...answer.differs.map((one) => one.slice(0, 2_000)), ...answer.notes].slice(0, 100), ...(answer.differs.length > 0 && { differs: answer.differs.map((one) => one.slice(0, 2_000)).slice(0, 20) }),
      from: answer.from, ...(answer.partners.missing.length > 0 && { missing: answer.partners.missing }), ...(answer.partners.notCounted.length > 0 && { notCounted: answer.partners.notCounted }),
    },
  }
}
