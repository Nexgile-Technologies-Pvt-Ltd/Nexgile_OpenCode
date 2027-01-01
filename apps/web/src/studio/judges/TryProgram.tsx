/**
 * "Try it" beside a judge that is a program (EVA-5): one press lets it judge what the agents wrote in the last tests or the last tries, before anybody saves it. It runs in the sealed box of an area
 * for tests. A mistake stands at its line, with the way to it.
 */
import { useCallback, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioJudgeTry, StudioJudgeTryFrom, StudioJudgeTryNew, StudioRuntime } from '@nexgile/platform-client'
import { parseJson, rawJson } from '@nexgile/agent-spec/json-text'
import { written } from '@nexgile/agent-spec/signs'
import { formatDateTime, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { FOCUS, LINK, Problem, Reading, SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { useOnce } from '../once'
import { useStep } from '../release/parts'
import { nameOr } from '../release/words'
import { useKeptFresh } from '../tests/use-kept'
import { CodeAreaField, keyOfArea, NoCodePlace, useCodeAreas } from '../try/code-areas'
import { ranWords } from '../try/words'
import { isGroup, keepUnsent, unsentOf } from '../unsent'
import { cleaned } from './fields'
import { BADGE, Card, Refused, Segments } from './parts'
import { signOf, textNow, whole, type Program } from './program-draft'
import { judgesProblem } from './words'

interface TryProgramProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  /** Another one has other tests and tries. */
  version: number
  /** Of its file. A new one has the name that it would get. */
  name: string
  /** Under which its last try is kept in the tab. */
  place: string
  program: Program
  mayEdit: boolean
  isApart(runtime: StudioRuntime): boolean
  hrefOfTry(tryId: string): string
  /** What stands on the page now. Null: something in the form of the judge is wrong, and it says what. */
  programNow(): Program | null
  onLine(line: number): void
}

/** The last try of this tab, and what was tried. */
interface Kept {
  id: string
  is: string
}
const isKept = (kept: unknown): kept is Kept => isGroup(kept) && typeof kept.id === 'string' && typeof kept.is === 'string'
const LOOK_MS = 1_000
const isRunning = (one: StudioJudgeTry | null): boolean => one !== null && (one.state === 'waiting' || one.state === 'running')

export function TryProgram({ client, params, version, name, place, program, mayEdit, isApart, hrefOfTry, programNow, onLine }: TryProgramProps) {
  const { t } = useTranslation()
  const id = useId()
  const { orgId } = params
  // eslint-disable-next-line react-hooks/exhaustive-deps -- another version may have been tested meanwhile
  const askRuns = useCallback((signal: AbortSignal) => client.call('studio.judges.runs', { params }, { signal }), [client, params, version])
  const runs = useKeptFresh(askRuns)
  const places = useCodeAreas(client, orgId, isApart, true)
  const [chosen, setChosen] = useState('')
  const area = places.areas.find((one) => keyOfArea(one) === chosen) ?? places.areas[0]
  const [wanted, setWanted] = useState<StudioJudgeTryFrom | null>(null)
  const [tests, tries] = [runs.value?.tests?.runs ?? 0, runs.value?.tries ?? 0]
  // the tests come first, as long as there are any
  const from = wanted ?? (tests === 0 && tries > 0 ? 'tries' : 'tests')
  const has = from === 'tests' ? tests : tries

  const [kept, setKept] = useState<Kept | null>(() => unsentOf(place, isKept))
  const lastId = kept?.id ?? null
  const askLast = useCallback((signal: AbortSignal) => client.call('studio.judges.tried', { params: { ...params, id: lastId! } }, { signal }), [client, params, lastId])
  const last = useKeptFresh(lastId === null ? null : askLast)
  const tried = last.value?.id === lastId ? last.value : null
  const running = isRunning(tried)
  const { again } = last
  useEffect(() => {
    if (!running) return
    const timer = setInterval(again, LOOK_MS)
    return () => clearInterval(timer)
  }, [running, again])
  const once = useOnce()
  const { busy, error, run } = useStep(places.again, judgesProblem)
  const is = signOf(program)

  const start = () => {
    const now = area && programNow()
    if (!now) return
    void run('try', async () => {
      const body: StudioJudgeTryNew = {
        name, file: { ...cleaned(whole(now)), version: 1 } as unknown as Record<string, unknown>, code: { language: now.draft.code.language, text: textNow(now) }, from, runtimeId: area.runtimeId as StudioJudgeTryNew['runtimeId'], area: area.area,
      }
      const made = await once(body, (idempotencyKey) => client.call('studio.judges.try', { params, body }, { idempotencyKey }))
      const next = { id: made.id, is: signOf(now) }
      keepUnsent(place, next)
      setKept(next)
    })
  }
  const stop = () => void run('stop', async () => {
    await client.call('studio.judges.stopTry', { params: { ...params, id: lastId! } })
    again()
  })
  const title = t(from === 'tests' ? 'studio.judges.program.try.titleTests' : 'studio.judges.program.try.titleTries', { count: has, number: formatNumber(has) })
  const mayTry = mayEdit && area !== undefined && has > 0
  return (
    <Card
      name="try" title={runs.value && has > 0 ? title : t('studio.judges.program.try.title')}
      aside={running
        ? mayEdit && <SecondaryButton onClick={stop} disabled={busy !== null} data-stop-judge-try="">{t('studio.try.page.stop')}</SecondaryButton>
        : mayTry && <PrimaryButton onClick={start} disabled={busy !== null} data-try-judge="">{t(busy === 'try' ? 'studio.try.start.starting' : 'studio.judges.program.try.go')}</PrimaryButton>}
    >
      {runs.error !== null && <Problem error={runs.error} onRetry={runs.again} />}
      {places.error !== null && <Problem error={places.error} onRetry={places.again} />}
      {(runs.reading && !runs.value) || places.isReading ? <Reading text={t('studio.script.try.reading')} /> : null}
      {runs.value && tests > 0 && tries > 0 && (
        <Segments<StudioJudgeTryFrom>
          name="judge-runs" label={t('studio.judges.program.try.which')} value={from} disabled={busy !== null || running} onChange={setWanted}
          options={[['tests', t('studio.judges.program.try.tests')], ['tries', t('studio.judges.program.try.tries')]]}
        />
      )}
      {runs.value && has === 0 && <p className="text-label-sm text-secondary" data-no-runs="">{t('studio.judges.program.try.noRuns')}</p>}
      {runs.value?.tests && from === 'tests' && (
        <p className="text-label-sm text-secondary" data-runs-of={runs.value.tests.version}>
          {t('studio.judges.program.try.testsOf', { version: runs.value.tests.version, time: formatDateTime(runs.value.tests.at) })}
          {runs.value.tests.leftOut > 0 && ` ${t('studio.judges.program.try.leftOut', { count: runs.value.tests.leftOut, number: formatNumber(runs.value.tests.leftOut) })}`}
        </p>
      )}
      {mayEdit && places.isKnown && !area && <NoCodePlace ready={places.ready} notReady={places.notReady} />}
      {mayTry && <CodeAreaField id={`${id}-where`} areas={places.areas} area={area} disabled={busy !== null || running} onChoose={setChosen} />}
      <Refused error={error} />
      <SaidHere isResult>{tried && running && <p className="rounded-md bg-fill-selected px-3 py-2 text-label-sm" data-trying-judge={tried.state}>{t(tried.state === 'waiting' ? 'studio.judges.program.try.waiting' : 'studio.judges.program.try.running', { runtime: tried.runtime, area: tried.area })}</p>}</SaidHere>
      {lastId !== null && last.error !== null && !tried && <p className="text-label-sm text-secondary" data-try-gone="">{t('studio.judges.program.try.gone')}</p>}
      {tried && !running && <div className="min-w-0" data-press-result=""><Tried tried={tried} isOther={kept!.is !== is} hrefOfTry={hrefOfTry} onLine={onLine} /></div>}
    </Card>
  )
}

/** What came of it: one line for each answer. */
function Tried({ tried, isOther, hrefOfTry, onLine }: { tried: StudioJudgeTry; /** The program is not what was tried. */ isOther: boolean } & Pick<TryProgramProps, 'hrefOfTry' | 'onLine'>) {
  const { t } = useTranslation()
  const { state, message, rows, scale, leftOut } = tried
  const by = t('studio.judges.measure.by', { name: nameOr(t, tried.startedBy), runtime: tried.runtime, area: tried.area, time: formatDateTime(tried.endedAt ?? tried.startedAt) })
  if (state === 'stopped') return <p dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-judge-tried="stopped">{t('studio.judges.program.try.stopped')} {by}</p>
  if (state === 'failed') return <Notice><p dir="auto" className="wrap-anywhere" data-judge-tried="failed"><span className="font-medium">{t('studio.judges.program.try.failed')}</span> {message}</p></Notice>
  const times = rows.flatMap(({ said }) => (said?.aroundMs === null || said?.aroundMs === undefined ? [] : [said.aroundMs]))
  const each = times.length > 0 ? times.reduce((sum, one) => sum + one, 0) / times.length : null
  return (
    <div className="flex min-w-0 flex-col gap-2" data-judge-tried="done">
      {isOther && <p className="text-label-sm" data-judge-changed="">{t('studio.judges.program.try.other')}</p>}
      <table className="w-full table-fixed border-collapse text-label-sm" data-tried-rows={rows.length}>
        <caption className="sr-only">{t('studio.judges.program.try.caption')}</caption>
        <thead>
          <tr className="border-b border-border text-secondary">
            <th scope="col" className="w-[36%] py-2 pe-2 text-start font-medium">{t(tried.from === 'tests' ? 'studio.judges.program.try.test' : 'studio.judges.program.try.try')}</th>
            <th scope="col" className="w-[24%] py-2 pe-2 text-start font-medium">{t('studio.judges.program.try.mark')}</th>
            <th scope="col" className="py-2 text-start font-medium">{t('studio.judges.program.try.reason')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index} className="border-b border-border align-top last:border-0" data-tried={index} data-mark={row.missing !== null ? 'nothing' : row.said?.mark ?? 'none'}>
              <th scope="row" dir="auto" className="py-2 pe-2 text-start font-normal wrap-anywhere">{row.tryId ? <ShellLink href={hrefOfTry(row.tryId)} className={LINK}>{written(row.title)}</ShellLink> : written(row.title)}</th>
              <td className="py-2 pe-2"><Mark row={row} scale={scale} /></td>
              <td className="min-w-0 py-2">
                <div className="flex min-w-0 flex-col items-start gap-1">
                  <p dir="auto" className="whitespace-pre-line wrap-anywhere">{row.missing !== null ? t('studio.judges.program.try.missing', { what: row.missing }) : row.said === null ? t('studio.judges.people.notJudged') : written(row.said.reason)}</p>
                  {row.said?.line !== null && row.said?.line !== undefined && !isOther && <button type="button" onClick={() => onLine(row.said!.line!)} className={`${LINK} ${FOCUS}`} data-to-line={row.said.line}>{t('studio.try.code.toLine', { line: row.said.line })}</button>}
                  {row.said && <Seen title={row.title} seen={row.seen} printed={row.said.printed} />}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {each !== null && <p className="text-label-sm text-secondary" data-each-ms={Math.round(each)}>{t('studio.judges.program.try.each', { time: ranWords(t, each) })}</p>}
      {leftOut > 0 && <p className="text-label-sm text-secondary">{t('studio.judges.program.try.leftOut', { count: leftOut, number: formatNumber(leftOut) })}</p>}
      <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{by}</p>
    </div>
  )
}

/** Right, wrong, or that there is no mark: a mistake in the program is no bad answer. */
function Mark({ row: { missing, said }, scale: { least, most, goodFrom } }: { row: StudioJudgeTry['rows'][number]; scale: StudioJudgeTry['scale'] }) {
  const { t } = useTranslation()
  if (missing !== null || said === null) return <span className={`${BADGE} bg-sunken text-secondary`}>{t('studio.judges.program.try.nothing')}</span>
  if (said.mark === null) return <span className={`${BADGE} bg-info-tint text-info`} data-no-mark="">{t(said.line === null ? 'studio.judges.program.try.noMark' : 'studio.judges.program.try.mistake')}</span>
  const isGood = said.mark >= goodFrom
  const words = most === 1 && least === 0 ? t(isGood ? 'studio.judges.program.try.right' : 'studio.judges.program.try.wrong') : t('studio.judges.mark.points', { number: formatNumber(said.mark), most: formatNumber(most) })
  return <span className={`${BADGE} ${isGood ? 'bg-success-tint text-success' : 'bg-destructive-tint text-destructive'}`}>{words}</span>
}

/** What the program got and what it printed, for whoever looks for a mistake. */
function Seen({ title, seen, printed }: { title: string; seen: string; printed: string }) {
  const { t } = useTranslation()
  const what = t(printed === '' ? 'studio.judges.program.try.saw' : 'studio.judges.program.try.sawAndPrinted')
  const box = `max-h-60 w-full min-w-0 overflow-auto rounded-md border border-border bg-sunken p-2 font-mono text-[0.75rem] leading-5 whitespace-pre-wrap wrap-anywhere ${FOCUS}`
  return (
    <details className="w-full min-w-0" data-judge-saw="">
      <summary aria-label={t('studio.judges.program.try.of', { what, title: written(title) })} className={`w-fit cursor-pointer rounded-sm text-accent ${FOCUS}`}>{what}</summary>
      <div className="mt-1 flex min-w-0 flex-col gap-2">
        {printed !== '' && <div className="min-w-0"><p className="text-secondary">{t('studio.try.code.output')}</p><pre dir="ltr" tabIndex={0} role="group" aria-label={t('studio.try.code.output')} className={box} data-judge-printed="">{printed}</pre></div>}
        <div className="min-w-0"><p className="text-secondary">{t('studio.judges.program.try.saw')}</p><pre dir="ltr" tabIndex={0} role="group" aria-label={t('studio.judges.program.try.saw')} className={box} data-judge-seen="">{pretty(seen)}</pre></div>
      </div>
    </details>
  )
}
/** Its beginning alone is no whole JSON, and stands as it came. */
function pretty(text: string): string {
  try {
    return JSON.stringify(parseJson(text, (digits) => rawJson?.(digits) ?? digits), null, 2)
  } catch {
    return text
  }
}
