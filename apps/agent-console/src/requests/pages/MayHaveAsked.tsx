/** In the middle of a letter somebody may have asked about their own data. A program has found the sentence, and whoever looks at it notes it as a request or says that it is none. */
import { type ReactNode, useEffect, useRef, useState } from 'react'
import type { AreaOfMe } from '../../pages/index.ts'
import { AttachedFile } from '../../files/AttachedFile.tsx'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { type ActWords, useActWith } from '../../ui/act.tsx'
import { Button, classOf } from '../../ui/Button.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Lingers } from '../../ui/Lingers.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Failed, MayCome } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { dayIn } from '../../ui/time.ts'
import { isTooSoon } from '../../ui/too-soon.ts'
import { type Ask, askName, pathToNewFrom } from '../may-have-asked.ts'
import { mayNote } from './RequestList.tsx'

const WORDS: ActWords = { unsure: 'requests.unsure', refused: (error) => (error.reason === 'ask_over' ? <Over /> : <ErrorWords error={error} />) }

export function Over() {
  const { t } = useTexts()
  return <Notice kind="bad" title={t('requests.may.over')} />
}

export function MayHaveAsked({ area }: { area: AreaOfMe }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const known = useAnswer('person_asks.list', { params: { area: area.id }, query: { state: 'open' } })
  const act = useActWith(known, WORDS)
  /** What this person has pressed on stays in its place, with the way back. */
  const [pressed, setPressed] = useState<readonly Ask[]>([])
  const last = useRef<string | null>(null)
  const { data } = known
  if (!data) return <><MayCome known={known} /><Failed error={known.error} refresh={known.refresh} /></>
  const waits = new Set(data.asks.map(({ id }) => id))
  const all = [...data.asks, ...pressed.filter(({ id }) => !waits.has(id))].toSorted((a, b) => (a.cameAt < b.cameAt ? -1 : a.cameAt > b.cameAt ? 1 : a.id < b.id ? -1 : 1))
  if (all.length === 0) return null
  const say = (ask: Ask, state: 'none' | 'open'): void => {
    last.current = ask.id
    setPressed((before) => [...before.filter(({ id }) => id !== ask.id), ask])
    void act.run(() => client('person_asks.decide', { params: { area: area.id, ask: ask.id }, body: { state } }), {
      isDone: ({ asks }) => asks.some(({ id }) => id === ask.id) === (state === 'open'), said: t(state === 'none' ? 'requests.may.said.none' : 'requests.may.said.open'),
    })
  }
  return (
    <section aria-labelledby="may-have-asked" className="mb-8 max-w-4xl rounded-lg border bg-paper px-4 py-4" data-may-have-asked={String(data.open)}>
      <h2 id="may-have-asked" className="text-label-lg font-semibold">{t('requests.may.title')}</h2>
      <p className="mt-1 text-label text-secondary">{t('requests.may.more')}</p>
      <ul className="mt-3 divide-y">
        {all.map((ask) => {
          const isOpen = waits.has(ask.id)
          const named = `${askName(t, ask)}${ask.name === null ? '' : `, ${visible(ask.name)}`}`
          return (
            <li key={ask.id} className="py-4 first:pt-0 last:pb-0" data-ask={ask.id} data-late={ask.isLate ? '' : undefined}>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <h3 className="font-medium">{askName(t, ask)}</h3>
                {isOpen && ask.isLate && <Pill tone="bad">{t('requests.late')}</Pill>}
              </div>
              <Words area={area.id} ask={ask} />
              <p className="mt-1 text-label text-secondary">
                {ask.name !== null && <><bdi>{visible(ask.name)}</bdi>{ask.contact !== null && ask.contact !== ask.name && <> (<bdi className="break-all">{visible(ask.contact)}</bdi>)</>} · </>}
                {t(`requests.by.${ask.by}`)} · {t('requests.may.came', { day: dayIn(language, ask.came) })}
                {ask.due !== null && <> · {t('requests.may.due', { day: dayIn(language, ask.due) })}</>} · <Link to={areaPath(area.id, 'runs', ask.run.id)} className="underline underline-offset-2" aria-label={`${t('requests.may.run')}: ${named}`}>{t('requests.may.run')}</Link>
              </p>
              {mayNote(area) && (
                <div className="mt-3">
                  <Lingers isShown={isOpen}>
                    <div className="flex flex-wrap gap-2">
                      <Link to={pathToNewFrom(area.id, ask.id)} className={classOf('usual')} aria-label={`${t('requests.note')}: ${named}`}>{t('requests.note')}</Link>
                      <After autoFocus={last.current === ask.id} isBusy={act.isBusy} label={`${t('requests.may.none')}: ${named}`} press={() => say(ask, 'none')}>{t('requests.may.none')}</After>
                    </div>
                  </Lingers>
                  <Lingers isShown={!isOpen}>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                      <span className="text-label">{t('requests.may.isNone')}</span>
                      <After autoFocus={last.current === ask.id} isBusy={act.isBusy} label={`${t('requests.may.undo')}: ${named}`} press={() => say(ask, 'open')}>{t('requests.may.undo')}</After>
                    </div>
                  </Lingers>
                  {last.current === ask.id && act.trouble}
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {data.next !== null && <p className="mt-3 text-label text-secondary">{t('requests.may.rest', { number: new Intl.NumberFormat(language).format(data.open), shown: String(data.asks.length) })}</p>}
    </section>
  )
}

/** A button that takes the place of another one: the second press of a double click was for that one. */
function After({ autoFocus, isBusy, label, press, children }: { autoFocus: boolean; isBusy: boolean; label: string; press(): void; children: ReactNode }) {
  const cameAt = useRef(Infinity)
  useEffect(() => {
    cameAt.current = performance.now()
  }, [])
  return <Button autoFocus={autoFocus} aria-disabled={isBusy} aria-label={label} onClick={() => void (isBusy || isTooSoon(cameAt.current) || press())}>{children}</Button>
}

/** The sentence, or why nobody here can read it. */
export function Words({ area, ask: { sentence, words, person, run, file } }: { area: string; ask: Pick<Ask, 'sentence' | 'words' | 'person' | 'run' | 'file'> }) {
  const { t } = useTexts()
  const inFile = <AttachedFile area={area} run={run.id} file={file} />
  if (sentence !== null) return <><blockquote className="mt-1 break-words"><bdi>{t('runs.quoted', { text: visible(sentence) })}</bdi></blockquote>{inFile}</>
  return <><p className="mt-1">{words === 'hidden' ? t('requests.may.hidden') : words === 'shown' ? t('requests.may.gone') : person?.name ? t('requests.may.others', { name: visible(person.name) }) : t('requests.may.others.somebody')}</p>{inFile}</>
}
