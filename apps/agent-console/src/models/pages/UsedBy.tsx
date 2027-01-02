/** Which agents work with a role, whether their tests still say something about its model, and the button that starts these tests again (CNX-2). */
import { type ReactNode, useId, useRef, useState } from 'react'
import { useMoreLines } from '@nexgile/ui/page-search'
import { useConsole, useTexts, type Shown } from '../../state/console.tsx'
import { Dot } from '../../runs/pages/StateMark.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import type { ModelsOfArea, Role } from '../draft.ts'
import { canStart, havePassed, inOrder, lastText, noStart, REFUSED, reportText, type Said, stillAsked, type Used } from '../used-by.ts'
import { isForPictures, namesIn } from '../words.ts'

const FIRST = 10
const FEW_AGENTS = 3

export interface UsedByProps {
  area: string
  /** Of the person who is signed in. */
  me: string
  role: Role
  tests: ModelsOfArea['tests']
  timeZone: string
  /** This person may start them. */
  mayStart: boolean
  /** What the person has changed here is not saved, so the tests would not run with it. */
  isUnsaved: boolean
  known: Shown<ModelsOfArea>
}

export function UsedBy({ role, tests, timeZone, mayStart, ...rest }: UsedByProps) {
  const { t } = useTexts()
  const id = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const [shown, setShown] = useMoreLines(FIRST)
  const all = inOrder(role.usedBy)
  if (all.length === 0) return null
  const open = stillAsked(all)
  // with the easy requests alone nothing stands in the way of the next release: they only wait for their model
  const areOnlyLevels = open.every(({ tests }) => tests?.again?.why === 'levels')
  const why = noStart(tests)
  return (
    <section aria-labelledby={id} className="border-t border-subtle pt-3">
      <h3 ref={heading} id={id} tabIndex={-1} className="text-label font-semibold">
        {t('models.used')}
      </h3>
      <ul>
        {all.slice(0, shown).map((used) => (
          <OnePackage key={used.package} id={`${id}-${used.package}`} used={used} isTested={!isForPictures(role)} timeZone={timeZone} places={tests.places}>
            {mayStart && why === null && canStart(used) && <Start of={`${id}-${used.package}`} used={used} places={tests.places} toHeading={() => heading.current} {...rest} />}
          </OnePackage>
        ))}
      </ul>
      {all.length > shown && <Button onClick={() => setShown(shown + FIRST)}>{t('models.used.more', { count: all.length - shown })}</Button>}
      {open.length > 0 && <p className="mt-1 text-label text-secondary">{t(areOnlyLevels ? 'models.used.goesOn.levels' : 'models.used.goesOn')}</p>}
      {open.length > 0 && mayStart && why !== null && <p className="mt-1 text-label">{t(why)}</p>}
    </section>
  )
}

function OnePackage({ id, used, isTested, timeZone, places, children }: { id: string; used: Used; /** The tests of a package ask no provider for a picture. */ isTested: boolean; timeZone: string; places: ModelsOfArea['tests']['places']; children: ReactNode }) {
  const texts = useTexts()
  const { t } = texts
  const { title, version, agents, moreAgents, tests } = used
  const names = agents.map((agent) => agent.title)
  return (
    <li className="flex min-w-0 flex-wrap items-start gap-x-4 gap-y-2 border-b border-subtle py-2.5 text-label last:border-b-0">
      <div className="min-w-0 flex-1 basis-60 space-y-1">
        <p id={id} className="wrap-anywhere">
          <span className="font-medium">{visible(title)}</span> <span className="text-secondary">{visible(version)}</span>
        </p>
        {names.length > FEW_AGENTS || moreAgents ? (
          <details>
            <summary className="cursor-pointer py-1 text-secondary pointer-coarse:py-3">{t(moreAgents ? 'models.used.agents.more' : 'models.used.agents', { count: names.length })}</summary>
            <ul className="list-disc ps-5">
              {agents.map((agent) => (
                <li key={agent.id} className="wrap-anywhere">
                  {visible(agent.title)}
                </li>
              ))}
            </ul>
          </details>
        ) : (
          <p className="text-secondary wrap-anywhere">{namesIn(texts, names)}</p>
        )}
        {/* that they have to run again is over then */}
        {isTested && !(havePassed(used) && tests?.again) && <Line said={reportText(texts, used, timeZone)} />}
        {tests?.last && <Line said={lastText(texts, tests.last, places.find(({ id }) => id === tests.last!.place)?.name ?? tests.last.place, timeZone, tests.again === null)} />}
      </div>
      {children}
    </li>
  )
}

function Line({ said: { tone, words, more } }: { said: Said }) {
  return (
    <p className="flex items-baseline gap-2">
      <Dot tone={tone} />
      <span className="min-w-0 wrap-anywhere">
        {words}
        {more !== null && (
          <>
            {' '}
            <span lang="en">{visible(more)}</span>
          </>
        )}
      </span>
    </p>
  )
}

function Start({ area, me, of, used, places, isUnsaved, known, toHeading }: Pick<UsedByProps, 'area' | 'me' | 'isUnsaved' | 'known'> & { of: string; used: Used; places: ModelsOfArea['tests']['places']; toHeading(): HTMLElement | null }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [place, setPlace] = useState('')
  // the one of last time is mostly the one of this time
  const before = used.tests?.last?.place
  const chosen = places.find(({ id }) => id === place) ?? places.find(({ id }) => id === before) ?? places[0]!
  const last = used.tests?.last ?? null
  const seen = useRef<string | null>(null)
  return (
    <ReasonDialog
      label={t('models.used.run')}
      of={of}
      title={t('models.used.run.title', { package: visible(used.title) })}
      confirm={t('models.used.run.now')}
      confirmLook="main"
      reasonLabel={null}
      isForm
      onOpen={() => (seen.current = last?.id ?? null)}
      send={() => client('models.run_tests', { params: { area }, body: { package: used.package, place: chosen.id } }, { timeoutMs: 30_000 })}
      failed={(failure) => <NotStarted failure={failure} />}
      refresh={() => void known.refresh()}
      at={known.at}
      hasArrived={() => last !== null && last.id !== seen.current && last.by.id === me && last.state !== 'not_run'}
      said={() => t('models.used.run.said')}
      onDone={() => void known.refresh()}
      goesAway={toHeading}
    >
      <p className="text-label">{t('models.used.run.what')}</p>
      <ul className="list-disc space-y-1 ps-5 text-label">
        <li>{t('models.used.run.models')}</li>
        <li>{t('models.used.run.cost')}</li>
        <li>{t('models.used.run.report')}</li>
      </ul>
      {isUnsaved && <Notice>{t('models.used.run.unsaved')}</Notice>}
      {places.length === 1 ? (
        <p className="text-label wrap-anywhere">{t('models.used.run.place', { place: visible(chosen.name) })}</p>
      ) : (
        <label className="block text-label font-medium">
          <span className="mb-1 block">{t('models.used.run.place.choose')}</span>
          <select value={chosen.id} onChange={(event) => setPlace(event.target.value)} className={FIELD}>
            {places.map(({ id, name }) => (
              <option key={id} value={id}>
                {visible(name)}
              </option>
            ))}
          </select>
        </label>
      )}
    </ReasonDialog>
  )
}

function NotStarted({ failure: { error, isHeard } }: { failure: Failure }) {
  const { t } = useTexts()
  if (error === null) return <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'models.used.run.unsure')}</Notice>
  const words = Object.hasOwn(REFUSED, error.reason ?? '') ? REFUSED[error.reason!] : undefined
  if (!words) return <ErrorWords error={error} />
  return (
    <Notice kind="bad" title={t(words)}>
      {/* why it cannot run there: Studio knows it, and speaks English */}
      {error.reason === 'no_place' && (
        <p lang="en" className="wrap-anywhere">
          {visible(error.message)}
        </p>
      )}
    </Notice>
  )
}
