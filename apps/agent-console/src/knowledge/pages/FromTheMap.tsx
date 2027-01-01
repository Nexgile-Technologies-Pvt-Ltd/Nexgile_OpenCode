/** Which customers, orders and products of the company map the documents of a base name (USE-11): what is compared, how far that is, and which one is meant where a name fits several. */
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { nothingOn } from '../../ui/empty-page.ts'
import { Lingers } from '../../ui/Lingers.tsx'
import { Link } from '../../ui/Link.tsx'
import { ListPages } from '../../ui/ListPages.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { Question } from '../../ui/Question.tsx'
import { dateIn, momentIn } from '../../ui/time.ts'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { basePath, documentPath } from '../address.ts'
import { type MapThing, type MapView, type OpenName, recordText, standOf, thingTitle, whyNot } from '../from-map.ts'
import { placeText } from '../place-text.ts'
import { makerName, type OneBase, quotedList } from '../words.ts'
import { type Act, useAct } from './act.tsx'
import type { OfBase } from './BasePage.tsx'

export function FromTheMap({ area, base }: OfBase) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const params = { area: area.id, base: base.id }
  const known = useAnswer('knowledge_records.view', { params }, { every: (last) => (last?.kinds.some(({ isComparing }) => isComparing) ? 3_000 : 30_000) })
  const act = useAct(known)
  const id = useId()
  const focusOn = useFocusAfterDrawing()
  const { data: view } = known
  const list = `${id}-list`
  const take = ({ package: of, thing, title }: MapView['choices'][number]): void =>
    void act.run(() => client('knowledge_records.add', { params, body: { package: of, thing } }), {
      isDone: ({ kinds }) => kinds.some((one) => one.package === of && one.thing === thing), said: t('bases.map.said.in', { thing: visible(title) }),
      // the button that was pressed is gone
      onDone: () => focusOn(() => document.getElementById(list)),
    })
  return (
    <section aria-labelledby={id} className="max-w-3xl space-y-6">
      <div>
        <h2 id={id} className="mb-1 text-label-lg font-semibold">
          {t('bases.map.title')}
        </h2>
        <p className="max-w-prose text-label text-secondary">{t('bases.map.about')}</p>
      </div>
      <KnownPart known={known} isSecond>
        {view && (
          <>
            {act.trouble}
            {view.kinds.length > 0 && (
              <ul id={list} tabIndex={-1} aria-label={t('bases.map.title')} className="divide-y divide-subtle rounded-lg border bg-paper">
                {view.kinds.map((one) => (
                  <Compared key={one.id} area={area.id} base={base} view={view} one={one} act={act} onGone={() => focusOn(() => document.getElementById(list) ?? document.getElementById(id))} />
                ))}
              </ul>
            )}
            {view.choices.length > 0 && <Choices view={view} act={act} onTake={take} />}
            {view.kinds.length === 0 && view.choices.length === 0 && <p className="max-w-prose text-label">{view.may.set ? t('bases.map.empty') : t('bases.map.empty.others', { owner: base.owner })}</p>}
            {view.may.decide && view.kinds.length > 0 && <Names area={area.id} base={base} asked={view.kinds.map(({ lookedAt, counts }) => `${lookedAt} ${counts?.asked}`).join()} onDecided={() => void known.refresh()} />}
          </>
        )}
      </KnownPart>
    </section>
  )
}

interface ComparedProps {
  area: string
  base: OneBase
  view: MapView
  one: MapThing
  act: Act<MapView>
  onGone(): void
}

/** One thing, with how many of its records the documents name. */
function Compared({ area, base, view, one, act, onGone }: ComparedProps) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const [isAsked, setIsAsked] = useState(false)
  const id = useId()
  const wasAsked = useRef(false)
  const params = { area, base: base.id, kind: one.id }
  const thing = thingTitle(one)
  const { tone, text } = standOf(texts, one)
  const why = whyNot(texts, one, view.may)
  const number = new Intl.NumberFormat(language)
  const again = (): void =>
    void act.run(() => client('knowledge_records.compare', { params }), { isDone: ({ kinds }) => kinds.some((other) => other.id === one.id && other.lookedAt !== one.lookedAt), said: t('bases.map.said.again', { thing }) })
  const takeOut = (): void =>
    void act.run(() => client('knowledge_records.remove', { params }), { isDone: ({ kinds }) => !kinds.some((other) => other.id === one.id), said: t('bases.map.said.out', { thing }), onDone: onGone })
  return (
    <li className="space-y-2 px-4 py-3 text-label">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 id={id} className="font-semibold wrap-anywhere">
            {thing}
          </h3>
          {one.from !== null && <p className="text-secondary wrap-anywhere">{visible(one.from)}</p>}
        </div>
        <Pill tone={tone}>{text}</Pill>
      </div>
      {one.counts && (
        <ul className="flex flex-wrap gap-x-4 gap-y-1">
          {one.counts.records > 0 && <li>{t('bases.map.records', { count: one.counts.records, number: number.format(one.counts.records) })}</li>}
          <li>{t('bases.map.documents', { count: one.counts.documents, number: number.format(one.counts.documents) })}</li>
          {one.counts.asked > 0 && <li>{t('bases.map.asked', { count: one.counts.asked, number: number.format(one.counts.asked) })}</li>}
        </ul>
      )}
      <p className="text-secondary">
        {t('bases.map.rights', { name: makerName(texts, one.by) })} · {one.lookedAt === null ? t('bases.map.notYet') : t('bases.map.lookedAt', { at: momentIn(language, Date.parse(one.lookedAt), base.timeZone) })}
      </p>
      {why !== null && (
        <Notice kind="bad" title={why}>
          {one.problemSince !== null && <p>{t('bases.map.since', { day: dateIn(language, Date.parse(one.problemSince), base.timeZone) })}</p>}
        </Notice>
      )}
      <Lingers isShown={isAsked}>
        <Question text={t('bases.map.out.sure', { thing })} sure={t('bases.map.out.yes')} isSending={act.isBusy} onSure={takeOut} onBack={() => setIsAsked(false)} />
      </Lingers>
      <Lingers isShown={!isAsked && (view.may.compare || view.may.set)}>
        <div className="flex flex-wrap gap-2">
          {view.may.compare && (
            // not closed while they are compared: the focus would leave it, and one more time does no harm
            <Button disabled={act.isBusy} aria-describedby={id} onClick={again}>
              {t('bases.map.again')}
            </Button>
          )}
          {view.may.set && (
            <Button
              autoFocus={wasAsked.current}
              disabled={act.isBusy}
              aria-describedby={id}
              onClick={() => {
                wasAsked.current = true
                setIsAsked(true)
              }}
            >
              {t('bases.map.out')}
            </Button>
          )}
        </div>
      </Lingers>
    </li>
  )
}

/** What the packages of the area have beside those. */
function Choices({ view: { choices }, act, onTake }: { view: MapView; act: Act<MapView>; onTake(choice: MapView['choices'][number]): void }) {
  const { t } = useTexts()
  const id = useId()
  return (
    <section aria-labelledby={id}>
      <h3 id={id} className="mb-1 text-label font-semibold">
        {t('bases.map.choices')}
      </h3>
      <p className="mb-3 max-w-prose text-label text-secondary">{t('bases.map.choices.about')}</p>
      <ul className="divide-y divide-subtle rounded-lg border bg-paper">
        {choices.map((one) => (
          <li key={`${one.package} ${one.thing}`} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-label">
            <div id={`${id}-${one.package}-${one.thing}`} className="min-w-0 flex-1 basis-64 wrap-anywhere">
              <p className="font-medium">{visible(one.title)}</p>
              <p className="text-secondary">
                {visible(one.from)} · {t('bases.map.package', { name: visible(one.packageTitle) })}
              </p>
            </div>
            <Button disabled={act.isBusy} aria-describedby={`${id}-${one.package}-${one.thing}`} onClick={() => onTake(one)}>
              {t('bases.map.in')}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  )
}

const ON_A_PAGE = 20
const STATES = ['open', 'decided'] as const
type State = (typeof STATES)[number]

/** Names that fit several, and those of which somebody has said it. */
function Names({ area, base, asked: compared, onDecided }: { area: string; base: OneBase; /** Another one after each time that documents were compared, or a name was decided. */ asked: string; onDecided(): void }) {
  const texts = useTexts()
  const { t, language } = texts
  const { address, client } = useConsole()
  usePlace()
  const id = useId()
  const asked = address.query()
  const state: State = asked.get('state') === 'decided' ? 'decided' : 'open'
  const after = asked.get('after') ?? ''
  const params = { area, base: base.id }
  const known = useAnswer('knowledge_records.names', { params, query: { state, limit: ON_A_PAGE, ...(after !== '' && { after }) } })
  const act = useAct(known)
  const { data, refresh } = known
  // the names are there as soon as the documents are compared, and not some time later
  const seen = useRef(compared)
  useEffect(() => {
    if (seen.current === compared) return
    seen.current = compared
    void refresh()
  }, [compared, refresh])
  const go = (next: { state?: State; after?: string }): void => address.go(basePath(area, base.id, 'map', { state: (next.state ?? state) === 'open' ? '' : (next.state ?? state), after: next.after ?? '' }))
  const say = (name: OpenName, body: { is: 'one'; at: number; key: string | null } | { is: 'none' } | { is: 'open' }, said: string): void =>
    void act.run(() => client('knowledge_records.decide', { params: { ...params, name: name.id }, body }), { isDone: ({ names }) => !names.some((one) => one.id === name.id), said, onDone: onDecided })
  return (
    <section aria-labelledby={id}>
      <h3 id={id} className="mb-1 text-label font-semibold">
        {t('bases.map.names')}
      </h3>
      <p className="mb-3 max-w-prose text-label text-secondary">{t('bases.map.names.about')}</p>
      <div role="group" aria-label={t('bases.map.names.which')} className="mb-3 flex flex-wrap gap-2">
        {STATES.map((one) => (
          <Button key={one} aria-pressed={one === state} onClick={() => go({ state: one })} className="aria-pressed:border-accent aria-pressed:bg-fill-selected">
            {t(`bases.map.names.${one}`)}
          </Button>
        ))}
      </div>
      <KnownPart known={known} isSecond>
        {data && (
          <>
            {data.names.length === 0 && <p className="text-label text-secondary">{data.next !== null ? t('bases.map.names.noneHere') : nothingOn(t, after, t('bases.map.names.none'))}</p>}
            {data.notAsked.length > 0 && (
              <div className="mb-3">
                <Notice>{t('bases.map.names.notAsked', { sources: quotedList(texts, data.notAsked) })}</Notice>
              </div>
            )}
            {act.trouble && <div className="mb-3">{act.trouble}</div>}
            <ul className="divide-y divide-subtle rounded-lg border bg-paper empty:hidden">
              {data.names.map((name) => (
                <li key={name.id} className="space-y-2 px-4 py-3 text-label">
                  <div id={`${id}-${name.id}`} className="min-w-0 wrap-anywhere">
                    <p className="font-medium">{quotedList(texts, [name.said])}</p>
                    <p className="text-secondary">
                      {visible(name.title)} ·{' '}
                      <Link to={documentPath(area, base.id, { name: name.document.name, part: name.part })} className="underline underline-offset-2">
                        {visible(name.document.title)}
                      </Link>
                      {name.place !== '' && `, ${placeText(texts, name.place)}`}
                    </p>
                  </div>
                  {name.decided === null ? (
                    <div role="group" aria-labelledby={`${id}-${name.id}`} className="flex flex-wrap gap-2">
                      {name.mayBe.map((record, at) => (
                        <Button key={at} disabled={act.isBusy} className="text-start wrap-anywhere" onClick={() => say(name, { is: 'one', at, key: record.key }, t('bases.map.names.said.one', { name: recordText(texts, record) }))}>
                          {recordText(texts, record)}
                        </Button>
                      ))}
                      <Button disabled={act.isBusy} onClick={() => say(name, { is: 'none' }, t('bases.map.names.said.none'))}>
                        {t('bases.map.names.noneOf')}
                      </Button>
                    </div>
                  ) : (
                    <Said texts={texts} name={name} at={dateIn(language, Date.parse(name.decided.at), base.timeZone)}>
                      <Button disabled={act.isBusy} aria-describedby={`${id}-${name.id}`} onClick={() => say(name, { is: 'open' }, t('bases.map.names.said.open'))}>
                        {t('bases.map.names.undo')}
                      </Button>
                    </Said>
                  )}
                </li>
              ))}
            </ul>
            <ListPages label={t('bases.map.names.pages')} back={after === '' ? null : { text: t('bases.map.names.first'), go: () => go({ after: '' }) }} on={data.next === null ? null : { text: t('bases.map.names.next'), go: () => go({ after: data.next! }) }} />
          </>
        )}
      </KnownPart>
    </section>
  )
}

/** What somebody has said of a name. */
function Said({ texts, name: { mayBe, decided }, at, children }: { texts: ReturnType<typeof useTexts>; name: OpenName; at: string; children: ReactNode }) {
  const { t } = texts
  const [record] = mayBe
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 flex-1 basis-64 wrap-anywhere">
        <p>{record ? t('bases.map.names.said.one', { name: recordText(texts, record) }) : t('bases.map.names.said.none')}</p>
        <p className="text-secondary">
          {t('bases.map.names.by', { name: makerName(texts, decided!.by) })} · {at}
        </p>
      </div>
      {children}
    </div>
  )
}
