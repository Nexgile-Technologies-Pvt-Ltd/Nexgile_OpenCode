/** Another source for a knowledge base (`/sources/new`): a website, or for an administrator a place in a document system whose account is connected (KBS-6, KBS-8). */
import { type ReactNode, type RefObject, useEffect, useId, useRef, useState } from 'react'
import { addPath } from '../../connections/address.ts'
import { useAnswer, useConsole, useTexts, useWayOn } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Icon } from '../../ui/Icon.tsx'
import { Link, LinkButton } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { MayCome } from '../../ui/Page.tsx'
import { Choices } from '../../ui/PageField.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { basePath } from '../address.ts'
import { newPlace, type SystemConnection, type WrittenPlace, type WrongPlace, wrongPlace } from '../document-systems.ts'
import { addressIn, givenOf, LIMITS, linesOf, newSource, type Source, type WrittenSource, type WrongSource, wrongSource } from '../sources.ts'
import { oneOf, systemCalled, SYSTEMS } from '../systems.ts'
import { useAct } from './act.tsx'
import type { OfBase } from './BasePage.tsx'
import { AtOnceField, PlaceField, PlaceMore, RightsField } from './PlaceFields.tsx'
import { Tried, TryFields, useTry, WayFields, withPlace } from './HowPagesAreRead.tsx'
import type { SourcesAnswer } from './SourceCard.tsx'
import { MainFields, MoreFields, StartField } from './SourceFields.tsx'
import { SystemMark } from './SystemMark.tsx'

interface NewSourceProps extends OfBase {
  sources: ReturnType<typeof useAnswer<'knowledge_bases.sources'>>
}

export function NewSource(of: NewSourceProps) {
  const { area, base, sources } = of
  const { data } = sources
  const { t } = useTexts()
  const { address } = useConsole()
  const id = useId()
  /** The name of a connection. Null: a website. Whoever has just made a connection for this base begins with it (`goOnPath`). */
  const [wanted, setWanted] = useState(() => address.query().get('with'))
  const connections = data?.systems?.toSorted((a, b) => placeOf(a.system) - placeOf(b.system)) ?? null
  const connection = connections?.find((one) => one.connection === wanted) ?? null
  const chosen = connection?.connection ?? null
  const isFull = (data?.sources.length ?? 0) >= LIMITS.sources
  return (
    <section aria-labelledby={id} className="space-y-4 rounded-lg border bg-paper px-4 py-4">
      <h2 id={id} tabIndex={-1} className="text-label-lg font-semibold">
        {t('bases.addSource')}
      </h2>
      {isFull ? (
        <>
          <Notice>{t('bases.refused.tooManySources')}</Notice>
          <LinkButton to={basePath(area.id, base.id, 'sources')}>{t('reason.back')}</LinkButton>
        </>
      ) : (
        <>
          {data ? <WhatItIs area={area} base={base} connections={connections} chosen={chosen} onChoose={setWanted} /> : <MayCome known={sources} />}
          {/* what somebody has written stays while they look at the other one */}
          <div hidden={connection !== null}>
            <NewWebsite {...of} isShown={connection === null} />
          </div>
          {connections?.map((one) => one.connection === chosen && <NewPlace key={one.connection} {...of} connection={one} />)}
        </>
      )}
    </section>
  )
}

/** Those of one system stand together, in the order of the names on every page. */
const placeOf = (system: string): number => Object.keys(SYSTEMS).indexOf(system)

function WhatItIs({ area, base, connections, chosen, onChoose }: Pick<OfBase, 'area' | 'base'> & { connections: readonly SystemConnection[] | null; chosen: string | null; onChoose(connection: string | null): void }) {
  const { t, language } = useTexts()
  const id = useId()
  // Confluence stands for both of them
  const systems = oneOf(language, Object.values(SYSTEMS).flatMap(({ title, short }) => (title === short || short === 'Drive' ? [title] : [])))
  if (connections === null) return <p className="max-w-prose text-label text-secondary">{t('bases.sources.byAdministrator', { systems })}</p>
  const connect = (
    <p className="text-label text-secondary">
      {t(connections.length === 0 ? 'bases.sources.connectFirst' : 'bases.sources.connectAnother', { systems })}{' '}
      {area.features?.includes('connections') ? (
        <Link to={addPath(area.id, { kind: 'document_system', back: `knowledge-bases/${base.id}/sources/new` })} className="underline underline-offset-2">
          {t('bases.sources.connect')}
        </Link>
      ) : (
        t('bases.sources.connectBySettings')
      )}
    </p>
  )
  if (connections.length === 0) return connect
  const ways: Array<{ value: string | null; mark: ReactNode; name: string; more: string }> = [
    { value: null, mark: <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-fill-selected"><Icon name="globe" className="size-5 text-accent" /></span>, name: t('bases.sources.website'), more: t('bases.sources.website.more') },
    ...connections.map(({ connection, system, title }) => ({ value: connection, mark: <SystemMark system={system} />, name: title, more: t('bases.sources.with', { connection: visible(connection) }) })),
  ]
  return (
    <div className="space-y-2">
      <Choices field="what" label={t('bases.sources.whatIsRead')} error={null}>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {ways.map(({ value, mark, name, more }) => (
            <label key={value} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-label has-checked:border-accent has-checked:bg-accent-tint">
              <input type="radio" name={`${id}-what`} checked={chosen === value} onChange={() => onChoose(value)} className="size-4 shrink-0" />
              {mark}
              <span className="min-w-0 wrap-anywhere">
                <span className="block font-medium">{name}</span>
                <span className="block text-secondary">{more}</span>
              </span>
            </label>
          ))}
        </div>
      </Choices>
      {connect}
    </div>
  )
}

/** Those that were there before it was sent: after an answer got lost, another one like this is the new one. */
function useNewOnes(known: NewSourceProps['sources']) {
  const were = useRef<ReadonlySet<string>>(new Set())
  return { note: () => void (were.current = new Set(known.data?.sources.map(({ id }) => id))), isNew: (one: Source) => !were.current.has(one.id) }
}
const firstField = (form: RefObject<HTMLFormElement | null>, field: string) => form.current?.querySelector<HTMLElement>(`[data-field="${field}"] :is(input, select, textarea, [role="treeitem"][tabindex="0"])`) ?? null

function Go({ area, base, isBusy, children }: Pick<OfBase, 'area' | 'base'> & { isBusy: boolean; children: ReactNode }) {
  const { t } = useTexts()
  return (
    <div className="flex flex-wrap gap-3">
      <Button type="submit" look="main" disabled={isBusy}>
        {children}
      </Button>
      <LinkButton to={basePath(area.id, base.id, 'sources')}>{t('reason.back')}</LinkButton>
    </div>
  )
}

const FIELDS = ['start', 'taken', 'depth', 'most', 'repeats', 'title', 'waitsFor', 'leavesOut', 'places'] as const

function NewWebsite({ area, base, sources: known, isShown }: NewSourceProps & { isShown: boolean }) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const leadOn = useWayOn()
  const [written, setWritten] = useState<WrittenSource>(() => newSource(texts))
  const [wrong, setWrong] = useState<WrongSource>({})
  const form = useRef<HTMLFormElement>(null)
  const focusOn = useFocusAfterDrawing()
  const id = useId()
  const act = useAct<SourcesAnswer>(known)
  const { note, isNew } = useNewOnes(known)
  // whoever can choose what it is begins with that
  const isOnly = !known.data?.systems?.length
  useEffect(() => void (isOnly && isShown && form.current?.querySelector('textarea')?.focus()), [])
  const [isWay, setWay] = useState(false)
  /** What is wrong stands at its field, and the first of them gets the focus. False: nothing is. */
  const showWrong = (): boolean => {
    const found = wrongSource(written, { isNew: true })
    setWrong(found)
    const field = FIELDS.find((one) => found[one] !== undefined)
    if (!field) return false
    if (['waitsFor', 'leavesOut', 'places'].includes(field)) setWay(true)
    focusOn(() => firstField(form, field))
    return true
  }
  const tried = useTry({ area, base }, null, written, () => void showWrong())
  const add = (): void => {
    if (showWrong()) return
    const { title, ...given } = givenOf(written)
    note()
    const starts = linesOf(written.start).map(addressIn).join()
    void act.run(() => client('knowledge_bases.add_source', { params: { area: area.id, base: base.id }, body: { ...given, ...(title !== '' && { title }) } }), {
      isDone: ({ sources }) => sources.some((one) => isNew(one) && one.website?.start.join() === starts),
      said: t('bases.sources.added'),
      onDone: () => leadOn(basePath(area.id, base.id, 'sources')),
    })
  }
  const fields = { written, wrong, onChange: (more: Partial<WrittenSource>) => setWritten({ ...written, ...more }) }
  return (
    <form
      ref={form}
      aria-label={t('bases.sources.website')}
      aria-describedby={id}
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        add()
      }}
      className="space-y-4"
    >
      <p id={id} className="max-w-prose text-label text-secondary">
        {t('bases.sources.new.more')}
      </p>
      <StartField {...fields} isNew />
      <MainFields {...fields} />
      <div className="max-w-2xl space-y-4">
        <MoreFields area={area} {...fields} isNew />
      </div>
      <details open={isWay} onToggle={(event) => setWay(event.currentTarget.open)}>
        <summary className="min-h-6 cursor-pointer text-label font-medium pointer-coarse:min-h-11">{t('bases.sources.way.new', { way: t(`bases.sources.way.${written.read}`) })}</summary>
        {isWay && (
          <div className="mt-3 grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <div className="space-y-4">
              <WayFields {...fields} noBrowser={known.data?.noBrowser ?? null} />
              <TryFields {...tried} written={written} />
            </div>
            <Tried {...tried} places={written.places} onPlace={(host) => fields.onChange({ places: withPlace(written.places, host) })} />
          </div>
        )}
      </details>
      {base.needsApproval && <p className="text-label">{t('bases.sources.new.waits')}</p>}
      <Go area={area} base={base} isBusy={act.isBusy}>
        {t('bases.sources.new.go')}
      </Go>
      {act.trouble}
    </form>
  )
}

function NewPlace({ area, base, sources: known, connection }: NewSourceProps & { connection: SystemConnection }) {
  const { t } = useTexts()
  const { client, voice } = useConsole()
  const leadOn = useWayOn()
  const [written, setWritten] = useState<WrittenPlace>(() => newPlace(connection))
  const [wrong, setWrong] = useState<WrongPlace>({})
  const form = useRef<HTMLFormElement>(null)
  const focusOn = useFocusAfterDrawing()
  const id = useId()
  const act = useAct<SourcesAnswer>(known)
  const { note, isNew } = useNewOnes(known)
  const { system } = connection
  const add = (): void => {
    const found = wrongPlace(written, { isNew: true })
    setWrong(found)
    const [field] = Object.keys(found)
    if (field !== undefined || written.place === null) {
      // a field says itself what is wrong with it, and a tree cannot
      if (written.place === null) voice.say(t('bases.sources.place.none'))
      return focusOn(() => firstField(form, field ?? 'place'))
    }
    const { place, rights, repeats, atOnce } = written
    const title = written.title.trim()
    note()
    void act.run(() => client('knowledge_bases.add_source', { params: { area: area.id, base: base.id }, body: { system: { connection: connection.connection, place: place.id, rights }, repeats, atOnce, ...(title !== '' && { title }) } }, { timeoutMs: 45_000 }), {
      isDone: ({ sources }) => sources.some((one) => isNew(one) && one.system?.place === place.id),
      said: t('bases.sources.added.there', { system: systemCalled(system).title }),
      onDone: () => leadOn(basePath(area.id, base.id, 'sources')),
    })
  }
  const fields = { area, base, system, written, wrong, onChange: (more: Partial<WrittenPlace>) => setWritten({ ...written, ...more }) }
  return (
    <form
      ref={form}
      aria-label={systemCalled(system).title}
      aria-describedby={id}
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        add()
      }}
      className="max-w-3xl space-y-4"
    >
      <p id={id} className="max-w-prose text-label text-secondary">
        {t(systemCalled(system).hasRights ? 'bases.sources.new.more.there' : 'bases.sources.new.more.noRights', { system: systemCalled(system).title })}
      </p>
      <PlaceField {...fields} isNew />
      <RightsField {...fields} />
      <PlaceMore {...fields} isNew />
      <AtOnceField {...fields} />
      {base.needsApproval && <p className="text-label">{t('bases.sources.new.waits.there')}</p>}
      <Go area={area} base={base} isBusy={act.isBusy}>
        {t('bases.sources.new.go')}
      </Go>
      {act.trouble}
    </form>
  )
}
