/** KNW-4: another page for one decision of a meeting: one that is there, found by its name or its folder, or a new one. */
import { useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MEETING_LIMITS, type MeetingPoint, type SpecTree, type UpdateMeetingPointBody } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { SkeletonRows, SpecsProblemNotice } from '../../components/parts'
import { FIELD, Labelled, SELECT } from '../../demands/parts'
import { specsProblem, type SpecsProblem } from '../../specs-errors'
import { foldersOf, matchingPages, pagesOf } from './model'
import type { MeetingAt, MeetingClient } from './store'

/** So many pages are listed: a search finds the others. */
const SHOWN = 50
/** From so many pages on there is a search. */
const FIND_FROM = 8
const NEW = 'new'
/** The name that a new page has at most (`UpdateMeetingPointBody`). */
const TITLE_CHARS = 120

/** A folder as the value of a choice: its names, which may hold a stroke themselves. */
const keyOf = (names: readonly string[]): string => JSON.stringify(names)
const namesOf = (key: string): string[] => JSON.parse(key) as string[]
const TOP = keyOf([])

type Place = NonNullable<UpdateMeetingPointBody['place']>

interface MeetingPlaceDialogProps {
  point: MeetingPoint
  at: MeetingAt
  client: MeetingClient
  isBusy: boolean
  problem: SpecsProblem | null
  onPlace(place: Place): void
  onClose(): void
}

export default function MeetingPlaceDialog({ point, at, client, isBusy, problem, onPlace, onClose }: MeetingPlaceDialogProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const [tree, setTree] = useState<SpecTree | null>(null)
  const [failed, setFailed] = useState<SpecsProblem | null>(null)
  const [round, setRound] = useState(0)
  const { orgId, projectId } = at
  useEffect(() => {
    let isOpen = true
    setFailed(null)
    client.call('specs.contents.tree', { params: { orgId, projectId } }).then(
      (answer) => isOpen && setTree(answer),
      (error: unknown) => isOpen && setFailed(specsProblem(error)),
    )
    return () => {
      isOpen = false
    }
  }, [client, orgId, projectId, round])

  const now = point.place?.type === 'page' ? point.place.documentId : null
  const [chosen, setChosen] = useState<string | null>(point.place?.type === 'new' ? NEW : now)
  const [query, setQuery] = useState('')
  const [title, setTitle] = useState(point.place?.type === 'new' ? point.place.title : '')
  const [folder, setFolder] = useState<string>(keyOf(point.place === null || point.place.type === 'phase' ? [] : point.place.folder))
  const [isMissing, setMissing] = useState(false)

  const pages = useMemo(() => (tree ? pagesOf(tree) : []), [tree])
  const found = matchingPages(pages, query)
  // the page of now stays in sight, whatever is searched for
  const shown = found.slice(0, SHOWN)
  const folders = useMemo(() => {
    const there = tree ? foldersOf(tree).map(keyOf) : []
    // the folder that the agent proposes may be a new one
    return folder !== TOP && !there.includes(folder) ? [folder, ...there] : there
  }, [tree, folder])

  const submit = () => {
    if (isBusy) return
    const name = title.replace(/\s+/g, ' ').trim()
    if (chosen === null || (chosen === NEW && (name === '' || /[/\\]/.test(name)))) return setMissing(true)
    if (chosen === now) return onClose()
    onPlace(chosen === NEW ? { type: 'new', title: name, folder: namesOf(folder).slice(0, MEETING_LIMITS.folderNames) } : { type: 'page', documentId: chosen })
  }
  const choose = (what: string) => {
    setMissing(false)
    setChosen(what)
  }
  return (
    <SettingsDialog
      name="meeting-place"
      title={t('specs.knowledge.meeting.move.title')}
      description={<p dir="auto">{point.short}</p>}
      wide
      scrollBody
      busy={isBusy}
      onClose={onClose}
      onSubmit={submit}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={isBusy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={isBusy || tree === null} data-meeting-place-save="">{t('specs.knowledge.meeting.move.put')}</PrimaryButton>
        </>
      }
    >
      {tree === null && failed === null && <SkeletonRows rows={5} label={t('specs.knowledge.meeting.move.loading')} />}
      <SpecsProblemNotice problem={failed} onRetry={() => setRound((n) => n + 1)} />
      {tree !== null && (
        <>
          {pages.length >= FIND_FROM && (
            <Labelled id={`${id}-find`} label={t('specs.knowledge.meeting.move.find')}>
              <input id={`${id}-find`} type="search" autoFocus autoComplete="off" className={FIELD} value={query} maxLength={200} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()} data-meeting-find="" />
            </Labelled>
          )}
          <fieldset className="flex min-w-0 flex-col gap-1.5">
            <legend className="mb-1.5 text-label-sm font-medium">{t('specs.knowledge.meeting.move.page')}</legend>
            <label className="flex min-w-0 items-start gap-2 text-label-sm" data-meeting-choice={NEW}>
              <input type="radio" name={`${id}-page`} className="mt-0.5 size-4 shrink-0 accent-accent-solid" checked={chosen === NEW} disabled={isBusy} onChange={() => choose(NEW)} />
              <span className="font-medium">{t('specs.knowledge.meeting.move.new')}</span>
            </label>
            {chosen === NEW && (
              <div className="mb-2 flex min-w-0 flex-col gap-3 ps-6">
                <Labelled id={`${id}-title`} label={t('specs.knowledge.meeting.move.name')}>
                  <input id={`${id}-title`} className={FIELD} value={title} maxLength={TITLE_CHARS} disabled={isBusy} aria-invalid={isMissing || undefined} aria-describedby={isMissing ? `${id}-missing` : undefined} onChange={(event) => { setMissing(false); setTitle(event.target.value) }} data-meeting-new-title="" />
                </Labelled>
                <Labelled id={`${id}-folder`} label={t('specs.knowledge.meeting.move.folder')}>
                  <select id={`${id}-folder`} className={SELECT} value={folder} disabled={isBusy} onChange={(event) => setFolder(event.target.value)} data-meeting-new-folder="">
                    <option value={TOP}>{t('specs.knowledge.meeting.move.top')}</option>
                    {folders.map((path) => <option key={path} value={path}>{namesOf(path).join(' / ')}</option>)}
                  </select>
                </Labelled>
              </div>
            )}
            {shown.map((page) => (
              <label key={page.documentId} className="flex min-w-0 items-start gap-2 text-label-sm" data-meeting-choice={page.documentId}>
                <input type="radio" name={`${id}-page`} className="mt-0.5 size-4 shrink-0 accent-accent-solid" checked={chosen === page.documentId} disabled={isBusy} onChange={() => choose(page.documentId)} />
                <span className="min-w-0 wrap-anywhere" dir="auto">
                  <span className="font-medium">{page.title}</span>
                  {page.folder.length > 0 && <span className="text-foreground/70"> {t('specs.knowledge.meeting.move.in', { path: page.folder.join(' / ') })}</span>}
                </span>
              </label>
            ))}
          </fieldset>
          <p role="status" className="text-label-sm text-foreground/70 empty:hidden" data-meeting-found="">
            {pages.length > 0 && found.length === 0 ? t('specs.knowledge.meeting.move.none') : found.length > SHOWN ? t('specs.knowledge.meeting.move.more', { shown: formatNumber(SHOWN, { locale: i18n.language || 'en' }), total: formatNumber(found.length, { locale: i18n.language || 'en' }) }) : ''}
          </p>
          {isMissing && <p role="alert" id={`${id}-missing`} className="text-label-sm text-destructive" data-meeting-missing="">{t(chosen === NEW ? 'specs.knowledge.meeting.move.nameMissing' : 'specs.knowledge.meeting.move.missing')}</p>}
        </>
      )}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
