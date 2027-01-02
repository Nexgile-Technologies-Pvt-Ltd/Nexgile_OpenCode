/**
 * `work/<area>/cases`: what waits for the person, and the cases in their name. `cases/<id>`: one of them. `cases/asked` and `cases/asked/<id>`: the inbox and one
 * request in it, which are the same pages as in the Console.
 */
import { useId } from 'react'
import type { Answer } from '../../api/client.ts'
import type { TextKey } from '../../i18n/index.ts'
import { oftenIn } from '../../inbox/often.ts'
import { Others } from '../../inbox/pages/Others.tsx'
import { Until } from '../../inbox/pages/parts.tsx'
import { nameOfEntry } from '../../inbox/own-title.ts'
import { type AreaOfMe, beginsAtWork, PAGES } from '../../pages/index.ts'
import { caseInWords } from '../../runs/name.ts'
import { CameBack, StateMark } from '../../runs/pages/StateMark.tsx'
import { useTimes } from '../../runs/pages/useTimes.ts'
import { Waits } from '../../runs/pages/Waits.tsx'
import { NoSuchPage } from '../../shell/NoSuchPage.tsx'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { InOtherAreas } from '../../shell/OtherAreas.tsx'
import { workPath } from '../../state/address.ts'
import { useAnswer, useConsole, useNow, usePlace, useTexts } from '../../state/console.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { ListField, ListForm } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart, Page } from '../../ui/Page.tsx'
import type { WorkPageProps } from '../work-pages.ts'
import { Main } from '../WorkFrame.tsx'
import { OneCase } from './OneCase.tsx'
import { ToCases } from './ToCases.tsx'

/** The same as in the Console, loaded when somebody opens a request: the list of the cases shows only the way there. */
const INBOX = PAGES.find(({ path }) => path === 'inbox')!

const EVERY_MS = 5000
/** So many requests stand above the cases, and the rest behind a link. */
const FIRST = 5
/** What people look for: several states stand together. */
const CHOICES = [
  ['', 'work.cases.any'],
  ['queued,running,waiting,paused', 'work.cases.open'],
  ['done', 'runs.state.done'],
  ['failed,overdue,canceled', 'work.cases.bad'],
] as const satisfies ReadonlyArray<readonly [string, TextKey]>

export function Cases({ area, me, rest }: WorkPageProps) {
  const [first, ...more] = rest
  const page = (): React.ReactNode => {
    if (first === undefined) return <AllCases area={area} />
    // results that nobody knows are for those who look after the area
    if (first === 'asked' && more.length <= 1 && more[0] !== 'unknown') return (
        <>
          <ToCases area={area.id} />
          <OpenPage page={INBOX} area={area} me={me} rest={more} />
        </>
      )
    return more.length > 0 ? <NoSuchPage /> : <OneCase key={first} area={area} me={me} id={first} />
  }
  return <Main>{page()}</Main>
}

function AllCases({ area }: { area: AreaOfMe }) {
  const { t } = useTexts()
  const id = useId()
  return (
    <Page title={t('work.cases')}>
      <div className="max-w-4xl space-y-8">
        <div>
          {beginsAtWork(area) && <Others area={area.id} unknown={0} />}
          <InOtherAreas area={area.id} />
          <ForYou area={area} />
        </div>
        <section aria-labelledby={id}>
          <h2 id={id} className="mb-2 text-label-lg font-semibold">
            {t('work.cases.own')}
          </h2>
          <OwnCases area={area.id} />
        </section>
      </div>
    </Page>
  )
}

/** What nobody but the person, or somebody with their role, can answer. */
function ForYou({ area }: { area: AreaOfMe }) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const now = useNow()
  const { data } = useAnswer('inbox.list', { params: { area: area.id }, query: {} }, { every: oftenIn(area) })
  const entries: Answer<'inbox.list'>['entries'] = data?.entries.filter(({ isOwn, hasSaidYes }) => !isOwn && !hasSaidYes) ?? []
  const times = useTimes(entries[0]?.until, entries.at(-1)?.until)
  if (entries.length === 0) return null
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="mb-2 text-label-lg font-semibold">
        {t('work.cases.forYou')}
      </h2>
      <ul className="divide-y divide-subtle rounded-lg border border-info/60 bg-paper">
        {entries.slice(0, FIRST).map((entry) => (
          <li key={entry.id} className="px-4 py-3">
            <Link to={workPath(area.id, 'cases', 'asked', entry.id)} aria-describedby={`${id}-${entry.id}`} className="font-medium break-words underline-offset-2 hover:underline">
              {nameOfEntry(texts, entry)}
            </Link>
            <p id={`${id}-${entry.id}`} className="text-label break-words text-secondary">
              <bdi>{visible(caseInWords(t, entry, entry.isTalk))}</bdi> · <Until until={entry.until} times={times} now={now} />
            </p>
          </li>
        ))}
      </ul>
      {(entries.length > FIRST || data?.next != null) && (
        <p className="mt-2 text-label">
          <Link to={workPath(area.id, 'cases', 'asked')} className="underline underline-offset-2">
            {t('inbox.all')}
          </Link>
        </p>
      )}
    </section>
  )
}

function OwnCases({ area }: { area: string }) {
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const asked = address.query()
  const [search, before] = [asked.get('search')?.trim() ?? '', asked.get('before') ?? '']
  const state = CHOICES.find(([value]) => value === asked.get('state'))?.[0] ?? ''
  const known = useAnswer('runs.list', { params: { area }, query: { own: 'cases', ...(search && { search }), ...(state && { state }), ...(before && { before }) } }, { every: EVERY_MS })
  const runs = known.data?.runs ?? []
  const times = useTimes(runs.at(-1)?.createdAt, runs[0]?.createdAt)
  const isAll = search === '' && state === '' && before === ''
  const nothing = nothingOn(t, before, t(isAll ? 'work.cases.none' : 'work.cases.notFound'))
  const go = (query: Record<string, string>): void => {
    const text = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== '')).toString()
    address.go(workPath(area, 'cases') + (text && `?${text}`))
  }
  return (
    <>
      {!(isAll && known.data && runs.length === 0) && (
        <ListForm values={{ search, state }} from={before} found={known.data ? { count: runs.length, hasMore: known.data.next !== null, nothing } : null} send={t('work.cases.find')} onSend={go}>
          <ListField label={t('work.cases.search')} className="min-w-0 flex-1 basis-64">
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
        </ListForm>
      )}
      <KnownPart known={known}>
        {runs.length === 0 ? (
          <Notice>{nothing}</Notice>
        ) : (
          <ul className="divide-y divide-subtle rounded-lg border bg-paper">
            {runs.map((run) => (
              <li key={run.id} className="grid gap-x-4 gap-y-1 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_9rem]">
                <div className="min-w-0">
                  <Link to={workPath(area, 'cases', run.id)} className="font-medium break-words underline-offset-2 hover:underline">
                    <bdi>{visible(caseInWords(t, run, false))}</bdi>
                  </Link>
                  <p className="text-label break-words text-secondary">
                    {visible(run.workflowTitle ?? run.workflow)} · <time dateTime={run.createdAt}>{times.moment(run.createdAt)}</time>
                  </p>
                  <Waits waitsFor={run.waitsFor} moment={times.moment} />
                </div>
                <div>
                  <StateMark state={run.state} />
                  <CameBack run={run} />
                </div>
              </li>
            ))}
          </ul>
        )}
        <ListPages
          label={t('work.cases.pages')}
          back={before ? { text: t('runs.list.newest'), go: () => go({ search, state }) } : null}
          on={known.data?.next ? { text: t('work.cases.older'), go: () => go({ search, state, before: known.data!.next! }) } : null}
        />
      </KnownPart>
    </>
  )
}
