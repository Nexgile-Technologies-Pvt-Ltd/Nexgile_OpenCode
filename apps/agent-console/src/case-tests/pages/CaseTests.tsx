/**
 * `areas/<area>/quality/tests`: every test that was made out of a case of this area, the newest first, who gave it out, and whether Studio has it. `…/tests/<test>` is
 * one of them, for whoever is asked to look through it (docs/agents/case-tests.md).
 */
import { serverNow } from '@nexgile/ui/server-clock'
import { useRef } from 'react'
import type { ConsolePageProps } from '../../pages/index.ts'
import { nameOfRun } from '../../runs/name.ts'
import { timesIn } from '../../runs/times.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { AreaClock } from '../../ui/AreaClock.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { ListField, ListForm, useIsLong } from '../../ui/ListForm.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { byName, type ListedTest, TEST_STATES, testPath, type TestState, waitsText } from '../words.ts'
import { setPath } from '../sets/address.ts'
import { NewestSets } from '../sets/NewestSets.tsx'
import { KnownTest, Test, titleOf, useCaseTest } from './CaseTest.tsx'

export function CaseTests(props: ConsolePageProps) {
  const [, test] = props.rest
  return test === undefined ? <List {...props} /> : <One key={test} {...props} test={test} />
}

const Back = ({ to, children }: { to: string; children: string }) => (
  <p className="mb-2">
    <Link to={to} className="inline-flex min-h-8 items-center text-label underline underline-offset-2 pointer-coarse:min-h-11">
      {children}
    </Link>
  </p>
)

function One({ area, me, test }: ConsolePageProps & { test: string }) {
  const texts = useTexts()
  const { t } = texts
  const { address } = useConsole()
  const known = useCaseTest(area, test)
  const { data } = known
  const goBack = (): void => address.go(testPath(area.id))
  return (
    <Page title={titleOf(texts, data)} above={<Back to={testPath(area.id)}>{t('caseTests.all')}</Back>} {...(known.error?.status !== 404 && { known })}>
      <KnownTest test={test} known={known} isSecond onGone={goBack}>
        {data && (
          <div className="max-w-3xl">
            <p className="-mt-2 mb-4 text-label wrap-anywhere sm:-mt-5">
              <Link to={areaPath(area.id, 'runs', data.run)} className="underline underline-offset-2">
                {t('caseTests.toRun')}
              </Link>
              <span className="text-secondary"> · {t('caseTests.of', { package: visible(data.packageTitle ?? data.package), version: visible(data.version) })}</span>
            </p>
            {data.set && (
              <p className="mb-4 text-label wrap-anywhere">
                {t('caseTests.inSet')} <Link to={setPath(area.id, data.set.id, { test: data.id })} className="font-medium underline underline-offset-2"><bdi>{visible(data.set.name)}</bdi></Link>
              </p>
            )}
            <Test area={area} me={me} known={known} test={data} isWhole onChanged={() => undefined} onGone={goBack} />
            <AreaClock timeZone={data.timeZone} />
          </div>
        )}
      </KnownTest>
    </Page>
  )
}

const isState = (text: string | null): text is TestState => (TEST_STATES as readonly (string | null)[]).includes(text)
/** With so few nobody has to look for one. */
const FEW = 10

function List({ area }: ConsolePageProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { address } = useConsole()
  usePlace()
  const asked = address.query()
  const [state, search, before] = [asked.get('state'), asked.get('search') ?? '', asked.get('before') ?? '']
  const only = isState(state) ? state : null
  const known = useAnswer('case_tests.list', { params: { area: area.id }, query: { ...(only && { state: only }), ...(search !== '' && { search }), ...(before !== '' && { before }) } })
  const { data } = known
  const last = useRef(data)
  last.current = data ?? last.current
  const counts = last.current?.counts
  const all = counts ? TEST_STATES.reduce((sum, one) => sum + counts[one], 0) : 0
  const isLong = useIsLong(search !== '' || only !== null || all > FEW)
  const go = (query: Record<string, string>): void => {
    const kept = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== ''))
    address.go(`${testPath(area.id)}${kept.size > 0 ? `?${kept.toString()}` : ''}`)
  }
  const now = new Date(serverNow()).toISOString()
  const tests = data?.tests ?? []
  const nothing = t(all === 0 ? 'caseTests.none' : before !== '' ? 'caseTests.none.older' : 'caseTests.none.found')
  return (
    <Page title={t('caseTests.page')} known={known} above={<Back to={areaPath(area.id, 'quality')}>{t('quality.back')}</Back>}>
      <p className="-mt-2 mb-6 max-w-4xl text-secondary sm:-mt-5">{t('caseTests.page.what')}</p>
      {data && (
        <div className="max-w-5xl">
          {data.caseTests !== 'on' && (
            <div className="mb-4 max-w-3xl">
              <Notice>{t(`caseTests.is.${data.caseTests}`)}</Notice>
            </div>
          )}
          <NewestSets area={area.id} />
          {isLong && (
            <ListForm values={{ search, state: only ?? '' }} from={before} found={{ count: tests.length, hasMore: data.next !== null, nothing }} send={t('runs.list.find')} onSend={go}>
              <ListField label={t('caseTests.search')} className="min-w-0 flex-1 basis-56">
                <input name="search" type="search" maxLength={200} autoComplete="off" defaultValue={search} className={FIELD} />
              </ListField>
              <ListField label={t('caseTests.state')} className="min-w-0 basis-56 max-sm:basis-full">
                <select name="state" defaultValue={only ?? ''} className={FIELD}>
                  <option value="">{t('caseTests.state.all', { count: all })}</option>
                  {TEST_STATES.map((one) => (
                    <option key={one} value={one}>
                      {t('caseTests.state.count', { state: t(`caseTests.state.${one}`), count: data.counts[one] })}
                    </option>
                  ))}
                </select>
              </ListField>
            </ListForm>
          )}
          {tests.length === 0 ? (
            <Notice data-tour-at="no-tests">{nothing}</Notice>
          ) : (
            <ul data-tour-at="tests" className="divide-y divide-subtle rounded-lg border bg-paper">
              {tests.map((one) => (
                <Listed key={one.id} area={area.id} test={one} times={timesIn(language, data.timeZone, one.made.at, now)} />
              ))}
            </ul>
          )}
          <ListPages
            label={t('caseTests.pages')}
            back={before === '' ? null : { text: t('caseTests.newest'), go: () => go({ search, state: only ?? '' }) }}
            on={data.next === null ? null : { text: t('caseTests.older'), go: () => go({ search, state: only ?? '', before: data.next! }) }}
          />
          <p className="mt-4 text-label text-secondary">{t('runs.head.zone', { zone: data.timeZone })}</p>
        </div>
      )}
    </Page>
  )
}

const TONES = { draft: 'none', asked: 'info', agreed: 'none', sent: 'good' } as const satisfies Record<TestState, string>

function Listed({ area, test, times }: { area: string; test: ListedTest; times: ReturnType<typeof timesIn> }) {
  const texts = useTexts()
  const { t } = texts
  const { state, made, asked, agreed, returned, sentAt, waits } = test
  return (
    <li className="min-w-0 px-4 py-3 text-label">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 className="min-w-0 text-base font-medium wrap-anywhere">
          <Link to={testPath(area, test.id)} className="underline underline-offset-2">
            <bdi>{visible(nameOfRun(test))}</bdi>
          </Link>
        </h2>
        <Pill tone={TONES[state]}>{t(`caseTests.state.${state}`)}</Pill>
      </div>
      <p className="text-secondary wrap-anywhere">{t('caseTests.of', { package: visible(test.packageTitle ?? test.package), version: visible(test.version) })}</p>
      <p className="wrap-anywhere">
        {[
          state === 'draft' && returned === null && t('caseTests.did.made', { who: byName(texts, made), at: times.moment(made.at) }),
          state === 'draft' && returned !== null && t('caseTests.did.returned', { who: byName(texts, returned), at: times.moment(returned.at) }),
          asked && t('caseTests.did.asked', { who: byName(texts, asked), at: times.moment(asked.at) }),
          agreed && t('caseTests.did.agreed', { who: byName(texts, agreed), at: times.moment(agreed.at) }),
          sentAt && t('caseTests.did.sent', { at: times.moment(sentAt) }),
          state === 'agreed' && waits !== null && waitsText(texts, waits),
        ].filter(Boolean).join(' ')}
      </p>
    </li>
  )
}
