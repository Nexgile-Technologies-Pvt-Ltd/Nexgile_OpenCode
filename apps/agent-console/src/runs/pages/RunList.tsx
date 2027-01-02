/** The runs of an area, the newest first, with their search. The address has the search in it, so that "back" and a link come to the same list. */
import type { TextKey } from '../../i18n/index.ts'
import { maySee, seesAllRuns, type ConsolePageProps } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { ListField, ListForm } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, Page } from '../../ui/Page.tsx'
import { nameOfRun, workflowOfRun } from '../name.ts'
import { isOfCall } from '../of-call.ts'
import { ActionsOfNumber } from './ActionsOfNumber.tsx'
import { Cost } from './Cost.tsx'
import { PartOf } from './PartOf.tsx'
import { CameBack, StateMark } from './StateMark.tsx'
import { useTimes } from './useTimes.ts'
import { Waits } from './Waits.tsx'

const EVERY_MS = 5000
const FAILED = 'failed,overdue'
/** What people look for: several states stand together. */
const CHOICES = [
  ['', 'runs.list.any'],
  ['queued,running,waiting,paused', 'runs.list.open'],
  ['waiting', 'runs.state.waiting'],
  [FAILED, 'runs.list.bad'],
  ['done', 'runs.state.done'],
  ['canceled', 'runs.state.canceled'],
] as const satisfies ReadonlyArray<readonly [string, TextKey]>
/** When they ended, in hours until now. */
const ENDED = [
  ['', 'runs.list.ended.any'],
  ['24', 'runs.list.ended.day'],
  ['168', 'runs.list.ended.week'],
] as const satisfies ReadonlyArray<readonly [string, TextKey]>

export function RunList({ area }: Pick<ConsolePageProps, 'area'>) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const asked = address.query()
  const [search, before] = [asked.get('search')?.trim() ?? '', asked.get('before') ?? '']
  const oneOf = (choices: ReadonlyArray<readonly [string, TextKey]>, name: string): string => choices.find(([value]) => value === asked.get(name))?.[0] ?? ''
  const [state, ended] = [oneOf(CHOICES, 'state'), oneOf(ENDED, 'ended')]
  const known = useAnswer('runs.list', { params: { area: area.id }, query: { ...(search && { search }), ...(state && { state }), ...(ended && { endedWithinHours: Number(ended) }), ...(before && { before }) } }, { every: EVERY_MS })
  const runs = known.data?.runs ?? []
  const seesAll = seesAllRuns(area.roles)
  const times = useTimes(runs.at(-1)?.createdAt, runs[0]?.createdAt)
  const nothing = nothingOn(t, before, t(search || state || ended ? 'runs.list.nothing' : seesAll ? 'runs.list.empty' : 'runs.list.empty.own'))
  const go = (query: Record<string, string>): void => {
    const text = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== '')).toString()
    address.go(areaPath(area.id, 'runs') + (text && `?${text}`))
  }
  return (
    <Page title={t('runs.title')}>
      {!seesAll && <p className="mb-4 max-w-prose">{t('runs.list.own')}</p>}
      <ListForm
        values={{ search, state, ended }}
        from={before}
        found={known.data ? { count: runs.length, hasMore: known.data.next !== null, nothing } : null}
        send={t('runs.list.find')}
        onSend={go}
        className="max-w-4xl"
      >
        <ListField label={t('runs.list.search')} className="min-w-0 flex-1 basis-64">
          <input name="search" type="search" maxLength={200} className={FIELD} />
        </ListField>
        <ListField label={t('runs.list.state')} className="basis-48">
          <select name="state" className={FIELD}>
            {CHOICES.map(([value, name]) => (
              <option key={value} value={value}>
                {t(name)}
              </option>
            ))}
          </select>
        </ListField>
        <ListField label={t('runs.list.ended')} className="basis-44">
          <select name="ended" className={FIELD}>
            {ENDED.map(([value, name]) => (
              <option key={value} value={value}>
                {t(name)}
              </option>
            ))}
          </select>
        </ListField>
      </ListForm>
      {search !== '' && !before && <ActionsOfNumber area={area} number={search} />}
      {asked.has('proof') && <Notice>{t('runs.list.noProof')}</Notice>}
      <KnownPart known={known}>
        {state === FAILED && runs.length > 0 && maySee({ needs: 'runs.retry_steps' }, area.roles) && (
          <p className="mb-4 text-label">
            <Link to={areaPath(area.id, 'problems', 'failed')} className="font-medium underline underline-offset-2">
              {t('problems.failed.together')}
            </Link>
          </p>
        )}
        {runs.length === 0 ? (
          <Notice>{nothing}</Notice>
        ) : (
          <ul className="max-w-4xl divide-y divide-subtle rounded-lg border bg-paper">
            {runs.map((run) => (
              <li key={run.id} className="grid gap-x-4 gap-y-1 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_9rem_12rem]">
                <div className="min-w-0">
                  <Link to={areaPath(area.id, 'runs', run.id)} className="font-medium break-words underline-offset-2 hover:underline">
                    {visible(nameOfRun(run))}
                  </Link>
                  <p className="text-label break-words text-secondary">
                    {visible(workflowOfRun(t, run))}{!isOfCall(run) && ` · ${run.package}`}
                    <PartOf run={run} />
                    {run.isTest && ` · ${t('runs.test')}`}
                    {run.door && ` · ${t(run.door.namedCase ? 'runs.door' : 'runs.door.noCase')}`}
                  </p>
                  <Waits waitsFor={run.waitsFor} moment={times.moment} />
                </div>
                <div>
                  <StateMark state={run.state} />
                  <CameBack run={run} />
                </div>
                <div className="text-label text-secondary">
                  <p>
                    <time dateTime={run.createdAt}>{times.moment(run.createdAt)}</time>
                  </p>
                  <Cost usd={run.costUsd} />
                </div>
              </li>
            ))}
          </ul>
        )}
        <ListPages
          label={t('runs.list.pages')}
          back={before ? { text: t('runs.list.newest'), go: () => go({ search, state, ended }) } : null}
          on={known.data?.next ? { text: t('runs.list.older'), go: () => go({ search, state, ended, before: known.data!.next! }) } : null}
        />
      </KnownPart>
    </Page>
  )
}
