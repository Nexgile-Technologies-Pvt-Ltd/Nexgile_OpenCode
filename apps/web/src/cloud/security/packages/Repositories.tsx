/** What was read of each repository (SCN-4): its default branch and the versions that somebody marked, and by name what could not be read. */
import { type RefObject, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BookmarkPlus, BookmarkX, Download, RefreshCw, Search } from 'lucide-react'
import { PACKAGE_PLACE_TYPES, type PackageOverview, type PackagePlace, type PackageRepository } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { hintRoom } from '../../../languages/hint-room'
import { formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { LoadingRows } from '../../../shell/LoadingState'
import { useTypedSearch } from '../../../shell/use-typed-search'
import { Labelled, saidOf } from '../../Labelled'
import { useStep } from '../../use-step'
import { CARD, FIELD, FOCUS, LINK, NotRead, Refused } from '../parts'
import { securityProblem } from '../problems'
import { Frame } from '../SayDialogs'
import type { ReadPages } from '../../use-pages'
import type { SecurityClient } from '../use-findings'
import { takeFile } from './Cards'
import { rowOf, type RepositoryRow } from './use-packages'
import { counted, FILE_PROBLEMS, placeWords, PLACE_PROBLEMS, typeWord, whenWithin } from './words'

interface Shared {
  client: SecurityClient
  orgId: string
  mayMark: boolean
  onSaid(words: string): void
  onPut(one: PackageRepository): void
  onAgain(): void
}

export function Repositories({ read, overview, query, isUnread, heading, onQuery, onUnread, ...shared }: Omit<Shared, 'onPut' | 'onAgain'> & {
  read: ReadPages<RepositoryRow>
  overview: PackageOverview
  query: string
  isUnread: boolean
  heading: RefObject<HTMLHeadingElement>
  onQuery(query: string): void
  onUnread(isUnread: boolean): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const [words, setWords] = useTypedSearch(query, onQuery)
  const [marking, setMarking] = useState<RepositoryRow | null>(null)
  const { list, error } = read
  const troubles = overview.unread.files + overview.unread.repositories
  const find = t('web.security.packages.repositories.find')
  const own: Shared = { ...shared, onPut: (one) => read.put([rowOf(one)]), onAgain: () => read.again(true) }
  return (
    <section aria-labelledby={id} className={`${CARD} flex flex-col gap-2 p-4`} data-repositories={list && !read.isOther ? list.total : undefined}>
      <h2 ref={heading} tabIndex={-1} id={id} className="scroll-mt-4 text-label-lg font-semibold outline-none">{t('web.security.packages.repositories.title')}</h2>
      <p className="text-label-sm text-secondary">{t(shared.mayMark ? 'web.security.packages.repositories.about' : 'web.security.packages.repositories.aboutViewer')}</p>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="relative flex w-full min-w-0 sm:w-72" style={hintRoom(find)}>
          <Search aria-hidden="true" className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-secondary" />
          <input type="search" value={words} maxLength={200} dir="auto" aria-label={find} placeholder={find} onChange={({ target }) => setWords(target.value)} className={`${FIELD} h-9 w-full ps-8`} data-find-repository="" />
        </span>
        {(troubles > 0 || isUnread) && (
          <button type="button" aria-pressed={isUnread} onClick={() => onUnread(!isUnread)} className={`inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 text-label-sm font-medium ${FOCUS} ${isUnread ? 'border-accent bg-accent-tint text-accent' : 'border-border bg-background hover:bg-fill-hover'}`} data-only-unread="">
            {t('web.security.packages.repositories.onlyUnread')} <span className="tabular-nums">{formatNumber(troubles)}</span>
          </button>
        )}
      </div>
      {error !== null && <NotRead error={error} reading={read.reading} onRetry={() => read.again(true)} />}
      {!list && error === null && <LoadingRows label={t('web.security.packages.repositories.reading')} />}
      {list && list.items.length === 0 && <p className="border-t border-border py-4 text-label-sm text-secondary" data-no-repositories="">{t(isUnread && query === '' ? 'web.security.packages.repositories.allRead' : 'web.security.packages.repositories.nothing')}</p>}
      {list && list.items.length > 0 && <ul role="list" className={`flex min-w-0 flex-col ${read.isOther ? 'opacity-60' : ''}`}>{list.items.map((row) => <OneRepository key={row.id} row={row} {...own} onMark={() => setMarking(row)} />)}</ul>}
      {list?.next && !read.isOther && (
        <div className="flex flex-wrap items-center gap-2 text-label-sm">
          <SecondaryButton onClick={read.more} className="min-h-9" data-more-repositories="">{t('web.security.packages.more')}</SecondaryButton>
          {read.moreFailed && <span role="alert" className="text-destructive">{t('web.security.packages.moreFailed')}</span>}
        </div>
      )}
      {marking && <MarkVersion client={own.client} orgId={own.orgId} row={marking} onClose={() => setMarking(null)} onMarked={(one, name) => { own.onPut(one); own.onSaid(t('web.security.packages.mark.done', { name })); setMarking(null) }} />}
    </section>
  )
}

function OneRepository({ row, onMark, ...own }: Shared & { row: RepositoryRow; onMark(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const name = useRef<HTMLHeadingElement>(null)
  // why something was refused outlives the version that is not there any more
  const [gone, setGone] = useState<unknown>(null)
  const count = row.places.length
  const before = useRef(count)
  useEffect(() => {
    if (count < before.current && (document.activeElement === null || document.activeElement === document.body)) name.current?.focus()
    before.current = count
  }, [count])
  return (
    <li aria-labelledby={id} className="flex min-w-0 flex-col gap-1 border-t border-border py-2.5" data-repository={row.id}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h3 ref={name} tabIndex={-1} id={id} dir="auto" className="min-w-0 text-label font-semibold wrap-anywhere outline-none">{written(row.repository.fullName)}</h3>
        {own.mayMark && <button type="button" onClick={onMark} aria-haspopup="dialog" aria-describedby={id} className={`${LINK} inline-flex min-h-8 items-center gap-1`} data-mark-version=""><BookmarkPlus aria-hidden="true" className="size-4 shrink-0" />{t('web.security.packages.mark.button')}</button>}
      </div>
      {row.places.length === 0 && <p className="text-label-sm text-secondary" data-place-waits="">{t('web.security.packages.place.waits')}</p>}
      {row.places.map((place) => <Place key={place.id} place={place} row={row} {...own} onGone={setGone} />)}
      <Refused error={gone} />
    </li>
  )
}

function Place({ place, row, client, orgId, mayMark, onSaid, onPut, onAgain, onGone }: Shared & { place: PackagePlace; row: RepositoryRow; onGone(error: unknown): void }) {
  const { t } = useTranslation()
  const step = useStep()
  const name = placeWords(t, place)
  const about = { name, repository: written(row.repository.fullName) }
  const params = { orgId, placeId: place.id }
  const run = (work: () => Promise<unknown>) => step.run(async () => {
    onGone(null)
    try {
      await work()
    } catch (error) {
      if (!securityProblem(error).isOld) throw error
      onGone(error)
      onAgain()
    }
  })
  const button = `${LINK} inline-flex min-h-8 items-center gap-1 disabled:opacity-50`
  return (
    <div className="flex min-w-0 flex-col gap-0.5" data-place={place.id} data-place-kind={place.kind} data-place-reading={place.isReading ? '' : undefined}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-0.5 text-label-sm">
        <span dir="auto" className="font-medium wrap-anywhere">{name}</span>
        {place.readAt && <span className="text-secondary" data-place-holds={place.packages}>{place.files === 0 ? t('web.security.packages.place.noFile') : counted(t, 'web.security.packages.place.packages', place.packages, { files: counted(t, 'web.security.batch.files', place.files) })}</span>}
        <span className="text-secondary" role={place.isReading ? 'status' : undefined}>{place.isReading ? t('web.security.packages.place.reading') : place.readAt ? t('web.security.packages.place.read', { time: whenWithin(t, place.readAt) }) : null}</span>
        <span className="flex flex-wrap gap-x-4">
          {mayMark && <button type="button" disabled={step.busy || place.isReading} aria-label={t('web.security.packages.place.readNowOf', about)} onClick={() => run(async () => { onPut(await client.call('security.packages.read', { params })); onSaid(t('web.security.packages.place.saidReads', about)) })} className={button} data-read-place=""><RefreshCw aria-hidden="true" className={`size-3.5 shrink-0 ${place.isReading ? 'motion-safe:animate-spin' : ''}`} />{t('web.security.packages.place.readNow')}</button>}
          {place.commit && place.readAt && place.files > 0 && <button type="button" disabled={step.busy} aria-label={t('web.security.packages.place.fileOf', about)} onClick={() => run(async () => { await takeFile(client, orgId, place.id, about.repository); onSaid(t('web.security.packages.lists.saved')) })} className={button} data-file-of-place=""><Download aria-hidden="true" className="size-3.5 shrink-0" />{t('web.security.packages.place.file')}</button>}
          {mayMark && place.kind === 'marked' && <button type="button" disabled={step.busy} aria-label={t('web.security.packages.mark.takeAwayOf', about)} onClick={() => run(async () => { await client.call('security.packages.unmark', { params }); onPut({ ...row, places: row.places.filter(({ id }) => id !== place.id) }); onSaid(t('web.security.packages.mark.takenAway', about)) })} className={button} data-unmark=""><BookmarkX aria-hidden="true" className="size-3.5 shrink-0" />{t('web.security.packages.mark.takeAway')}</button>}
        </span>
      </div>
      {place.problem && <p className={`text-label-sm ${place.problem === 'empty' ? 'text-secondary' : 'text-destructive'}`} data-place-problem={place.problem}>{t(PLACE_PROBLEMS[place.problem])} {place.problem !== 'empty' && place.readAt && t('web.security.packages.place.asBefore')}</p>}
      {place.unread.length > 0 && (
        <ul role="list" aria-label={t('web.security.packages.place.unread')} className="flex min-w-0 flex-col text-label-sm" data-unread={place.unread.length}>
          {place.unread.map(({ path, problem }) => <li key={path} className="min-w-0 wrap-anywhere" data-unread-file={path}><span dir="auto" className="font-medium">{written(path)}</span> <span className="text-secondary">{t(FILE_PROBLEMS[problem])}</span></li>)}
        </ul>
      )}
      {place.isCut && <p className="text-label-sm text-destructive" data-is-cut="">{t('web.security.packages.place.isCut')}</p>}
      <Refused error={step.error} />
    </div>
  )
}

/** A version that is in use somewhere, a release for example, is looked at as well. */
function MarkVersion({ client, orgId, row, onClose, onMarked }: { client: SecurityClient; orgId: string; row: RepositoryRow; onClose(): void; onMarked(one: PackageRepository, name: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [type, setType] = useState<PackagePlace['type']>('tag')
  const [name, setName] = useState('')
  const [isTouched, setTouched] = useState(false)
  const { busy, error, run } = useStep()
  const problem = isTouched && name.trim() === '' ? t('web.security.packages.mark.nameMissing') : null
  return (
    <Frame
      name="mark-version" title={t('web.security.packages.mark.title', { repository: written(row.repository.fullName) })} about={t('web.security.packages.mark.about')} save={t('web.security.packages.mark.save')} busy={busy} error={error} onClose={onClose}
      onSave={() => {
        setTouched(true)
        const words = name.trim()
        if (words !== '') run(async () => onMarked(await client.call('security.packages.mark', { params: { orgId }, body: { repositoryId: row.repository.id, type, name: words } }), placeWords(t, { type, name: words })))
      }}
    >
      <div className="grid min-w-0 gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
        <Labelled id={`${id}-type`} label={t('web.security.packages.mark.type')}>
          <select id={`${id}-type`} value={type} disabled={busy} onChange={({ target }) => setType(target.value as PackagePlace['type'])} className={`${FIELD} h-9 w-full`} data-mark-type="">
            {PACKAGE_PLACE_TYPES.map((one) => <option key={one} value={one}>{typeWord(t, one)}</option>)}
          </select>
        </Labelled>
        <Labelled id={`${id}-name`} label={t('web.security.packages.mark.name')} hint={t('web.security.packages.mark.nameHint')} problem={problem}>
          <input {...saidOf(`${id}-name`, true, problem)} type="text" value={name} maxLength={255} readOnly={busy} spellCheck={false} autoCapitalize="off" onChange={({ target }) => setName(target.value)} className={`${FIELD} h-9 w-full`} data-mark-name="" />
        </Labelled>
      </div>
    </Frame>
  )
}
