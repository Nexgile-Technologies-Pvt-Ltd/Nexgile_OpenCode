/**
 * "Bring in files of the map" (USE-9, docs/cloud/company-map-as-code.md): a zip or a folder is compared with the map, and comes in as drafts when the person presses the button. With one mistake in the
 * files nothing comes in, and each one is named with its file and line.
 */
import { ArrowLeft, FolderUp } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { memberAllows, type CompanyMapFilesCompared } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatNumber } from '../../format'
import { Notice, PRIMARY_BUTTON_CLASS, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { LoadingStatus } from '../../shell/LoadingState'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { filesOfDrop, filesOfField } from '../../specs/knowledge/adding/pick'
import { MoreButton } from '../../studio/changes/parts'
import { CARD, SECTION_TITLE } from '../../studio/layout'
import { detailsOf } from '../../shell/errors'
import { focusLater, type TakeFocus } from '../../studio/meanwhile'
import { changeLines, withSide } from '../../studio/ontology/entry-changes'
import { useMapText } from '../../studio/ontology/map-text'
import { Changes, KIND_ICON, LINK, Problem } from '../../studio/ontology/parts'
import { kindWord } from '../../studio/ontology/entry-words'
import { useNameInTitle } from '../../studio/project/title'
import { CHIP } from '../Chips'
import { entryPath, mapPath } from '../paths'
import { comingIn, type FilesSnapshot, type FilesStore } from './files-store'

/** So many lines are drawn at first, and with each press more. */
const ROWS = 30
type Entry = CompanyMapFilesCompared['entries'][number]
const TONE: Readonly<Record<Entry['becomes'], string>> = {
  new: 'bg-success-tint text-success', changed: 'bg-info-tint text-info', same: 'bg-sunken text-secondary', waits: 'bg-sunken text-secondary', older: 'bg-sunken text-secondary', refused: 'bg-sunken text-secondary', out: 'bg-sunken text-secondary',
}

export interface BringFilesProps {
  store: FilesStore
  org: CurrentOrg
  backHref: string
}

export function BringFiles({ store, org, backHref }: BringFilesProps) {
  const t = useMapText()
  useNameInTitle(t('companyMap.files.in'))
  return (
    <div className="mx-auto flex w-full max-w-5xl min-w-0 flex-col gap-3 p-4 text-label sm:p-6" data-bring-files="">
      <p><ShellLink href={backHref} className={`${LINK} inline-flex min-h-7 items-center gap-1.5 text-label-sm pointer-coarse:min-h-11`} data-to-drafts=""><ArrowLeft aria-hidden="true" className="size-4 shrink-0 rtl:-scale-x-100" />{t('companyMap.tabs.drafts')}</ShellLink></p>
      {memberAllows(org, 'company_map.write') ? <Bringing store={store} slug={org.slug} /> : <Notice tone="info">{t('companyMap.files.notAllowed')}</Notice>}
    </div>
  )
}

function Bringing({ store, slug }: { store: FilesStore; slug: string }) {
  const t = useMapText()
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const { doing, files, compared, notPacked, error, taken } = snapshot
  // the focus goes to what came out, unless the person is somewhere else by then
  const heading = useRef<HTMLHeadingElement>(null)
  const moving = useRef<TakeFocus | null>(null)
  useEffect(() => { if (doing !== null) return; moving.current?.(heading.current); moving.current = null }, [doing])
  const then = (what: () => unknown) => { moving.current = focusLater(); what() }
  return (
    <div className={`${CARD} gap-4!`} aria-busy={doing !== null || undefined}>
      <header className="flex min-w-0 flex-col gap-2">
        <h2 className="text-title font-semibold">{t('companyMap.files.in')}</h2>
        {compared === null && <p className="max-w-3xl text-secondary">{t('companyMap.files.inAbout')}</p>}
        {files && <p className="text-label-sm text-secondary wrap-anywhere" data-files-name="">{t('companyMap.files.from', { name: written(files.name) })}{files.others > 0 && <> {t('companyMap.files.stayed', { count: files.others, number: formatNumber(files.others) })}</>}</p>}
      </header>
      {compared === null && <Choose busy={doing !== null} onPick={(picked) => then(() => store.choose(picked))} />}
      <div role="status" className="empty:sr-only">{doing !== null && <LoadingStatus>{t(`companyMap.files.doing.${doing}`)}</LoadingStatus>}</div>
      {notPacked !== null && <Notice><span data-files-not-packed={notPacked}>{t(`companyMap.files.notPacked.${notPacked}`)}</span></Notice>}
      <NotRead error={error} onRetry={compared === null ? () => then(() => store.compare()) : undefined} />
      {taken !== null ? <Done taken={taken} slug={slug} heading={heading} onAnother={() => then(() => store.startAgain())} />
        : compared !== null && <Compared snapshot={snapshot} compared={compared} slug={slug} heading={heading} onAgain={store.setAgain} onTake={() => then(() => store.take())} onAnother={() => then(() => store.startAgain())} />}
    </div>
  )
}

/** What the service could not read at all. Its sentence says why, and is in English. */
function NotRead({ error, onRetry }: { error: unknown; onRetry: (() => void) | undefined }) {
  const t = useMapText()
  if (error === null) return null
  const details = detailsOf(error) as unknown
  const why = Array.isArray(details) ? (details[0] as { path?: unknown; message?: unknown } | undefined) : undefined
  if (why?.path === 'body' && typeof why.message === 'string') return <div data-files-not-read=""><Notice>{t('companyMap.files.notPacked.not_readable')} <span lang="en" dir="auto" className="block text-label-sm">{why.message}</span></Notice></div>
  return <Problem error={error} {...(onRetry && { onRetry })} />
}

function Choose({ busy, onPick }: { busy: boolean; onPick(picked: Parameters<FilesStore['choose']>[0]): void }) {
  const t = useMapText()
  const zip = useRef<HTMLInputElement>(null)
  const folder = useRef<HTMLInputElement | null>(null)
  const [isOver, setOver] = useState(false)
  const field = (input: HTMLInputElement) => { if (input.files?.length) onPick(filesOfField(input.files)); input.value = '' }
  return (
    <div
      className={`flex min-w-0 flex-col items-center gap-3 rounded-xl border border-dashed p-5 text-center ${isOver ? 'border-accent bg-accent-tint' : 'border-[color:var(--border-control)]'}`} data-files-drop=""
      onDragOver={(event) => { event.preventDefault(); if (!busy) setOver(true) }} onDragLeave={() => setOver(false)} onDrop={(event) => { event.preventDefault(); setOver(false); if (!busy) onPick(filesOfDrop(event.dataTransfer)) }}
    >
      <FolderUp aria-hidden="true" className="size-6 text-secondary" />
      <p className="max-sm:hidden">{t('companyMap.files.drop')}</p>
      <div className="flex min-w-0 flex-wrap justify-center gap-2">
        <SecondaryButton disabled={busy} onClick={() => zip.current?.click()} data-files-zip="">{t('companyMap.files.chooseZip')}</SecondaryButton>
        <SecondaryButton disabled={busy} onClick={() => folder.current?.click()} data-files-folder="">{t('companyMap.files.chooseFolder')}</SecondaryButton>
      </div>
      <input ref={zip} type="file" hidden accept=".zip,.tar,.tgz,.gz" onChange={({ target }) => field(target)} data-files-input="zip" />
      <input ref={(input) => { folder.current = input; input?.setAttribute('webkitdirectory', '') }} type="file" multiple hidden onChange={({ target }) => field(target)} data-files-input="folder" />
    </div>
  )
}

interface ComparedProps {
  snapshot: FilesSnapshot
  compared: CompanyMapFilesCompared
  slug: string
  heading: React.Ref<HTMLHeadingElement>
  onAgain(again: boolean): void
  onTake(): void
  onAnother(): void
}

function Compared({ snapshot, compared, slug, heading, onAgain, onTake, onAnother }: ComparedProps) {
  const t = useMapText()
  const id = useId()
  const { counts, mistakesTotal, seen, entries, othersTotal, saysState } = compared
  const { again, doing, isNew } = snapshot
  const left = counts.older + counts.refused
  const coming = comingIn(snapshot)
  const number = (count: number) => ({ count, number: formatNumber(count) })
  const notes = [
    ...(counts.same > 0 ? [['same', counts.same] as const] : []), ...(counts.waits > 0 ? [['waits', counts.waits] as const] : []), ...(counts.areas > 0 ? [['areas', counts.areas] as const] : []),
    ...(counts.out > 0 ? [['out', counts.out] as const] : []), ...(saysState > 0 ? [['saysState', saysState] as const] : []), ...(counts.missing > 0 ? [['missing', counts.missing] as const] : []), ...(othersTotal > 0 ? [['others', othersTotal] as const] : []),
  ]
  const title = mistakesTotal > 0 ? t('companyMap.files.mistakes', number(mistakesTotal)) : coming + left + counts.areas === 0 ? t('companyMap.files.nothing') : t('companyMap.files.changes', number(coming))
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-4" data-files-compared={coming} data-files-mistakes={mistakesTotal}>
      <h3 id={id} ref={heading} tabIndex={-1} className={SECTION_TITLE}>{title}</h3>
      <div role="status" className="empty:sr-only">{isNew && <Notice tone="info">{t('companyMap.files.isNew')}</Notice>}</div>
      {mistakesTotal > 0 && <Mistakes compared={compared} />}
      {notes.length > 0 && <ul role="list" className="flex min-w-0 flex-col gap-1 text-label-sm text-secondary">{notes.map(([name, count]) => <li key={name} data-files-note={name}>{t(`companyMap.files.note.${name}`, number(count))}</li>)}</ul>}
      {entries.length > 0 && <Entries entries={entries} total={counts.new + counts.changed + counts.waits + counts.out + left} slug={slug} />}
      <footer className="flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t border-border pt-4">
        <div className="flex min-w-0 flex-[1_1_20rem] flex-col gap-2 text-label-sm text-secondary">
          {left > 0 && mistakesTotal === 0 && (
            <label className="flex min-h-7 items-center gap-2 text-foreground pointer-coarse:min-h-11"><input type="checkbox" checked={again} disabled={doing !== null} onChange={({ target }) => onAgain(target.checked)} className="size-4 shrink-0 accent-[var(--accent-solid)]" data-files-again="" />{t('companyMap.files.again', number(left))}</label>
          )}
          {coming > 0 && mistakesTotal === 0 && <p>{t('companyMap.files.footer')}</p>}
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <SecondaryButton onClick={onAnother} disabled={doing === 'taking'} data-files-another="">{t('companyMap.files.another')}</SecondaryButton>
          {seen !== null && coming + counts.areas > 0 && <PrimaryButton onClick={onTake} aria-disabled={doing !== null || undefined} data-files-take={coming}>{coming > 0 ? t('companyMap.files.take', number(coming)) : t('companyMap.files.takeAreas', number(counts.areas))}</PrimaryButton>}
        </div>
      </footer>
    </section>
  )
}

const LIST = 'flex min-w-0 flex-col'
const LINE = 'flex min-w-0 flex-col gap-1 border-t border-border py-2.5 first:border-t-0'
const File = ({ name }: { name: string }) => <bdi className="font-mono text-label-sm wrap-anywhere">{written(name)}</bdi>

function Mistakes({ compared: { mistakes, mistakesTotal } }: { compared: CompanyMapFilesCompared }) {
  const t = useMapText()
  const [rows, setRows] = useState(ROWS)
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-lg border border-destructive p-3 sm:p-4">
      <ul role="list" className={LIST}>
        {mistakes.slice(0, rows).map(({ file, line, field, message }, at) => (
          <li key={at} className={LINE} data-files-mistake={file}>
            <span className="text-secondary wrap-anywhere"><File name={file} />{line !== null && <> · {t('companyMap.files.line', { line: formatNumber(line) })}</>}{field !== '' && <> · <bdi className="font-mono text-label-sm">{written(field)}</bdi></>}</span>
            <span lang="en" dir="auto" className="wrap-anywhere">{written(message)}</span>
          </li>
        ))}
      </ul>
      {mistakes.length > rows && <MoreButton reading={false} onMore={() => setRows(rows + ROWS)} className="self-start" data-files-more="mistakes">{t('companyMap.model.showMore', { count: mistakes.length - rows, number: formatNumber(mistakes.length - rows) })}</MoreButton>}
      {mistakesTotal > mistakes.length && rows >= mistakes.length && <p className="text-label-sm text-secondary">{t('companyMap.files.moreMistakes', { count: mistakesTotal - mistakes.length, number: formatNumber(mistakesTotal - mistakes.length) })}</p>}
    </div>
  )
}

function Entries({ entries, total, slug }: { entries: readonly Entry[]; total: number; slug: string }) {
  const t = useMapText()
  const [rows, setRows] = useState(ROWS)
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <ul role="list" className={LIST}>{entries.slice(0, rows).map((entry) => <OneEntry key={`${entry.kind}/${entry.id}`} entry={entry} slug={slug} />)}</ul>
      {entries.length > rows && <MoreButton reading={false} onMore={() => setRows(rows + ROWS)} className="self-start" data-files-more="entries">{t('companyMap.model.showMore', { count: entries.length - rows, number: formatNumber(entries.length - rows) })}</MoreButton>}
      {total > entries.length && rows >= entries.length && <p className="text-label-sm text-secondary">{t('companyMap.files.moreEntries', { count: total - entries.length, number: formatNumber(total - entries.length) })}</p>}
    </div>
  )
}

function OneEntry({ entry, slug }: { entry: Entry; slug: string }) {
  const t = useMapText()
  const { kind, id, title, file, becomes, beside, changes } = entry
  const Icon = KIND_ICON[kind]
  const lines = useMemo(() => (changes.length === 0 ? [] : changeLines(t, kind, withSide({ id, title }, changes, 'before'), withSide({ id, title }, changes, 'after'))), [t, kind, id, title, changes])
  const note: ReactNode = becomes === 'new' || becomes === 'same' ? null : becomes === 'changed' ? (beside ? t('companyMap.files.says.beside') : null) : t(`companyMap.files.says.${becomes}`)
  return (
    <li className={LINE} data-files-entry={`${kind}/${id}`} data-becomes={becomes}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-label-sm text-secondary">
        <span className="inline-flex items-center gap-1 font-medium"><Icon aria-hidden="true" className="size-4 shrink-0" />{kindWord(t, kind)}</span>
        <span className={`${CHIP} ${TONE[becomes]}`}>{t(`companyMap.files.becomes.${becomes}`)}</span>
      </div>
      <p className="font-medium wrap-anywhere">{becomes === 'new' ? <bdi>{written(title)}</bdi> : <ShellLink href={entryPath(slug, { kind, id })} className={LINK}><bdi>{written(title)}</bdi></ShellLink>}</p>
      <p className="text-secondary"><File name={file} /></p>
      {note !== null && <p className="text-label-sm text-secondary">{note}</p>}
      {becomes !== 'new' && becomes !== 'out' && changes.length > 0 && <div className="mt-1 text-label-sm">{lines.length > 0 ? <Changes lines={lines} /> : <p>{t('companyMap.files.says.source')}</p>}</div>}
    </li>
  )
}

function Done({ taken, slug, heading, onAnother }: { taken: NonNullable<FilesSnapshot['taken']>; slug: string; heading: React.Ref<HTMLHeadingElement>; onAnother(): void }) {
  const t = useMapText()
  const came = taken.new + taken.changed + taken.older + taken.refused
  return (
    <section className="flex min-w-0 flex-col gap-3" data-files-taken={came}>
      <h3 ref={heading} tabIndex={-1} className={SECTION_TITLE}>{t('companyMap.files.done.title')}</h3>
      <p className="max-w-3xl text-secondary">{t('companyMap.files.done.about')}</p>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <ShellLink href={mapPath(slug, 'entries', 'state=open')} className={PRIMARY_BUTTON_CLASS} data-files-look="">{t('companyMap.files.done.look')}</ShellLink>
        <SecondaryButton onClick={onAnother} data-files-another="">{t('companyMap.files.another')}</SecondaryButton>
      </div>
    </section>
  )
}
