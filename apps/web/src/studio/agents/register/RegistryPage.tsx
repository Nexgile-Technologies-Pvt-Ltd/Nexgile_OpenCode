/**
 * Every agent of the organisation, `/o/:orgSlug/studio/agents` (LIB-1, docs/agents/agents-list.md): what it does, who answers for it, and how it
 * is. Also those of other platforms. The words, the filters and the order stand in the address. Whoever may change packages chooses some or
 * all of them, and puts them into a folder, gives them a tag or names who answers.
 */
import { useCallback, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Bot, Columns3, Download, FileUp, Plus, Search } from 'lucide-react'
import {
  manyOf, memberAllows, STUDIO_AGENTS_LIMITS, STUDIO_REGISTRY_LIMITS as L, STUDIO_REGISTRY_SORTS,
  type PlatformClient, type StudioRegistryItem, type StudioRegistryList, type StudioRegistrySort, type StudioRegistryView,
} from '@nexgile/platform-client'
import { LookFor } from '@nexgile/ui/look-for'
import { browserTimeZone, formatNumber, formatRelative } from '../../../format'
import { HEADER_ACTION, PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../../pages/page-headings'
import { SecondaryButton } from '../../../pages/page-parts'
import { saveBlobAs } from '../../../settings/audit-export'
import { usePeriodicRefresh } from '../../../settings/components/use-periodic-refresh'
import { LoadingRows } from '../../../shell/LoadingState'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../../shell/page-heading'
import { platform } from '../../../shell/platform'
import { navigateShell, useShellSearch } from '../../../shell/router'
import { ShellLink } from '../../../shell/ShellLink'
import { useShellTitle } from '../../../shell/titles'
import { useTypedSearch } from '../../../shell/use-typed-search'
import { fileNameOf } from '../../../specs/file-name'
import { spreadsheetQuery } from '../../../specs/spreadsheet'
import { FieldMissing, LINK, MoreButton, Problem, SaidHere } from '../../changes/parts'
import { useRead } from '../../changes/use-read'
import type { StudioClient } from '../../home-store'
import { useKeptBar } from '../../kept-bar'
import { FILTER_FIELD, STUDIO_PAGE } from '../../layout'
import { studioNewOutsideAgentPath, studioPath, studioStorePath } from '../../paths'
import { useStep } from '../../release/parts'
import { useWhileOn } from '../../while-on'
import { NoteDialog, Refused, type NoteKind } from './dialogs'
import { AgentNotes } from './AgentNotes'
import { ColumnsDialog } from './ColumnsDialog'
import { FieldsCard } from './FieldsCard'
import { FileDialog } from './FileDialog'
import { FilterBar } from './FilterBar'
import { columnsOf, EVERYTHING, filtersOf, filtersPath, isFiltered, keyOfItem, onlyFilters, withFilters, type Filters } from './filters'
import { columnWords, refOfItem } from './note-words'
import { nameOfItem, registryProblem, SORT_WORDS } from './registry-words'
import { Rows } from './Rows'
import { canKeep, KeepDialog, SidePanel } from './SidePanel'
import { Todo, TODO_ID } from './Todo'
import { useRegistry, type Registry } from './use-registry'
import { ValueDialog, type NoteTarget } from './ValueDialog'

/** `download`: the file with all agents. */
export type RegistryClient = StudioClient & Pick<PlatformClient, 'download'>

/** A Runtime tells how its agents do every half minute. */
const REFRESH_MS = 60_000
const NO_VIEWS: readonly StudioRegistryView[] = []

/** What nobody answers for, what nobody uses and where a note is missing: said by name, with the way to them. */
function Named({ said: { named, todo }, filters, orgSlug }: { said: StudioRegistryList; filters: Filters; orgSlug: string }) {
  const { t } = useTranslation()
  const id = useId()
  const { nobody, unused, incomplete } = named
  const lines = [
    nobody > 0 && !manyOf(filters.owner).includes('nobody') && { name: 'nobody', words: t('studio.registry.named.nobody', { count: nobody, number: formatNumber(nobody) }), to: { ...EVERYTHING, owner: 'nobody' } },
    incomplete > 0 && filters.incomplete !== 'yes' && { name: 'incomplete', words: t('studio.registry.named.incomplete', { count: incomplete, number: formatNumber(incomplete) }), to: { ...EVERYTHING, incomplete: 'yes' as const } },
    unused > 0 && filters.unused !== 'yes' && { name: 'unused', words: t('studio.registry.named.unused', { count: unused, number: formatNumber(unused), days: L.unusedDays }), to: { ...EVERYTHING, unused: 'yes' as const } },
  ].filter((line) => line !== false)
  if (lines.length === 0 && todo.total === 0) return null
  return (
    <ul role="list" className="flex min-w-0 flex-col gap-1 rounded-lg border border-info/40 bg-info-tint px-3 py-2 text-label-sm" data-registry-named="">
      {todo.total > 0 && (
        <li className="min-w-0 wrap-anywhere">
          {t('studio.registry.named.todo', { count: todo.total, number: formatNumber(todo.total) })}{' '}
          <button type="button" onClick={() => goTo(TODO_ID)} className={`${LINK} inline-flex min-h-6 items-center underline underline-offset-2 outline-none`} data-named="todo">{t('studio.registry.named.toTodo')}</button>
        </li>
      )}
      {lines.map(({ name, words, to }) => <li key={name} className="min-w-0 wrap-anywhere"><span id={`${id}-${name}`}>{words}</span> <ShellLink href={filtersPath(orgSlug, to)} aria-describedby={`${id}-${name}`} className={`${LINK} inline-flex min-h-6 items-center underline underline-offset-2`} data-named={name}>{t('studio.registry.named.show')}</ShellLink></li>)}
    </ul>
  )
}

export interface RegistryViewProps {
  client: RegistryClient
  orgId: string
  orgSlug: string
  list: Registry
  views: readonly StudioRegistryView[]
  /** In their place, when they could not be read. */
  viewsMissing: ReactNode
  onViews(): void
  filters: Filters
  onFilters(next: Filters): void
  mayEdit: boolean
  mayDecide: boolean
  now: number
}

export function RegistryView({ client, orgId, orgSlug, list, views, viewsMissing, onViews, filters, onFilters, mayEdit, mayDecide, now }: RegistryViewProps) {
  const { t } = useTranslation()
  const { said, items, error, reading, readingMore, again, more, rest } = list
  const id = useId()
  const heading = usePageHeadingFocus()
  useShellTitle('studio.agents.title')
  const [words, setWords] = useTypedSearch(filters.search, (search) => onFilters(withFilters(filters, { search })))
  const csv = useStep(undefined, registryProblem)
  const [dialog, setDialog] = useState<NoteKind | 'value' | 'keep' | 'columns' | 'file' | null>(null)
  const [done, setDone] = useState<string | null>(null)
  /** What a file wrote. It stands above the list, beside the button that takes files in. */
  const [taken, setTaken] = useState<string | null>(null)
  // Whoever looks for something else has chosen nothing there yet: what cannot be seen is not changed
  const place = filtersPath('', onlyFilters(filters))
  const [choice, setChoice] = useState<{ place: string; keys: ReadonlySet<string> }>({ place, keys: new Set() })
  const keys = choice.place === place ? choice.keys : new Set<string>()
  // Whoever may only look at a project notes nothing about its agents
  const mine = items.filter(({ onlyLooks }) => !onlyLooks)
  const chosen = mine.filter((item) => keys.has(keyOfItem(item)))
  const choose = useCallback((some: readonly string[], isChosen: boolean) => {
    setDone(null)
    setChoice((before) => {
      const now = before.place === place ? [...before.keys] : []
      const these = new Set(some)
      return { place, keys: new Set(isChosen ? [...now, ...some] : now.filter((key) => !these.has(key))) }
    })
  }, [place])
  // Made anew in each drawing, they would draw every row again
  const columns = useMemo(() => columnsOf(filters), [filters])
  const [one, ...others] = chosen
  const only = one && others.length === 0 ? one : null
  const names = said?.choices.notes.filter(({ field }) => field === null).map(({ name }) => name) ?? []
  const isNone = said !== null && said.all === 0 && said.waiting === 0
  const save = () => void csv.run('csv', async () => {
    const res = await client.download('studio.registry.csv', { params: { orgId }, query: { ...onlyFilters(filters), sort: filters.sort, timeZone: browserTimeZone() ?? 'UTC', ...spreadsheetQuery() } })
    saveBlobAs(await res.blob(), fileNameOf(res.headers.get('content-disposition'), 'agents.csv'))
  })
  const add = mayEdit && (
    <ShellLink href={studioNewOutsideAgentPath(orgSlug)} className={`${HEADER_ACTION} inline-flex items-center justify-center border border-border bg-background px-4 py-1.5 text-label hover:bg-fill-hover`} data-add-outside=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('studio.registry.newOutside')}</ShellLink>
  )
  return (
    <div className={STUDIO_PAGE} data-studio-registry="" data-ready={said && !reading ? '' : undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={studioPath(orgSlug)} className={`${PROJECT_BACK} min-h-6`}><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.project.back')}</ShellLink>
        <div className="flex w-full min-w-0 flex-col gap-3 lg:flex-row lg:items-start lg:justify-between lg:gap-6">
          <div className="flex min-w-0 max-w-5xl flex-1 flex-col gap-1">
            <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.agents.title')}</h1>
            <p className={PAGE_DESCRIPTION}>{t('studio.registry.intro')}</p>
          </div>
          {said && !isNone && (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {add}
              {mayEdit && <SecondaryButton onClick={() => { setTaken(null); setDialog('file') }} className={HEADER_ACTION} data-registry-take-in=""><FileUp aria-hidden="true" className="size-4 shrink-0" />{t('studio.registry.file.title')}</SecondaryButton>}
              <SecondaryButton onClick={save} disabled={csv.busy !== null} aria-busy={csv.busy !== null} className={HEADER_ACTION} data-registry-csv=""><Download aria-hidden="true" className="size-4 shrink-0" />{t(csv.busy ? 'studio.registry.csv.busy' : 'studio.registry.csv.save')}</SecondaryButton>
            </div>
          )}
        </div>
      </header>
      <Refused error={csv.error} />
      <SaidHere>{taken && <p className="text-label font-medium" data-file-done="">{taken}</p>}</SaidHere>
      {error !== null && <Problem error={error} reading={reading} onRetry={again} />}
      {!said && error === null && <LoadingRows label={t('studio.agents.loading')} />}
      {isNone && (
        <section className="flex flex-col items-center gap-3 rounded-2xl border border-border bg-raised px-4 py-10 text-center shadow-lift-1" data-agents-none="">
          <span className="grid size-12 place-items-center rounded-2xl border border-accent/15 bg-accent-tint text-accent"><Bot aria-hidden="true" className="size-6" strokeWidth={1.75} /></span>
          <h2 className="text-label-lg font-semibold">{t('studio.agents.noneTitle')}</h2>
          <p className="max-w-md text-label text-secondary">{t('studio.registry.noneText')} <ShellLink href={studioStorePath(orgSlug)} className="font-medium text-accent hover:text-foreground">{t('studio.home.toStore')}</ShellLink></p>
          {add}
        </section>
      )}
      {said && !isNone && (
        <>
          <Named said={said} filters={filters} orgSlug={orgSlug} />
          <div className="grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-[13rem_minmax(0,1fr)]">
            <SidePanel client={client} orgId={orgId} orgSlug={orgSlug} said={said} filters={filters} views={views} viewsMissing={viewsMissing} mayEdit={mayEdit} mayDecide={mayDecide} onRead={again} onViews={onViews} onFilters={onFilters} />
            <div className="flex min-w-0 flex-col gap-3">
              <Tools id={id} said={said} filters={filters} words={words} onWords={setWords} onFilters={onFilters} onColumns={() => setDialog('columns')} />
              <div className="flex min-w-0 flex-wrap items-start gap-2" data-registry-chips="">
                <FilterBar client={client} orgId={orgId} said={said} filters={filters} onFilters={onFilters} />
                {canKeep(filters, views) && <SecondaryButton onClick={() => setDialog('keep')} className="min-h-8 px-3 text-label-sm max-sm:min-h-10" data-registry-keep="">{t('studio.registry.views.keep')}</SecondaryButton>}
              </div>
              <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-label-sm">
                <p role="status" className="text-secondary" data-found={reading ? undefined : said.total}>
                  {said.waiting > 0 ? t('studio.agents.waiting', { count: said.waiting, number: formatNumber(said.waiting) })
                    : isFiltered(filters) ? t('studio.agents.found', { count: said.total, number: formatNumber(said.total), all: formatNumber(said.all) })
                      : t('studio.agents.count', { count: said.all, number: formatNumber(said.all) })}
                </p>
                {isFiltered(filters) && <ShellLink href={filtersPath(orgSlug, { ...EVERYTHING, sort: filters.sort, columns: filters.columns })} className={`${LINK} inline-flex min-h-6 items-center`} data-registry-clear="">{t('studio.registry.filter.clear')}</ShellLink>}
              </div>
              {said.isCut && <p className="text-label-sm" data-agents-cut="">{t('studio.agents.cut', { number: formatNumber(STUDIO_AGENTS_LIMITS.looked) })}</p>}
              {items.length === 0 && !reading && <p className="text-label" data-found-none="">{t('studio.agents.foundNone')}</p>}
              {items.length > 0 && <Rows items={items} orgSlug={orgSlug} now={now} chosen={mayEdit && mine.length > 0 ? keys : null} onChoose={choose} showsFolder={manyOf(filters.folder).length !== 1} chosenColumns={columns} said={said} />}
              {said.next !== null && !reading && <MoreButton reading={readingMore} onMore={more} className="self-center" data-agents-more="">{t('studio.agents.showMore')}</MoreButton>}
              {items.length > 0 && (
                <ChosenBar
                  items={items} chosen={chosen} mayEdit={mayEdit && mine.length > 0} now={now} done={done} onNote={setDialog} onNone={() => choose([...keys], false)}
                  onAll={said.next !== null && chosen.length === mine.length ? async () => { const all = await rest(L.atOnce); if (all) choose(all.map(keyOfItem), true) } : null} total={Math.min(said.total, L.atOnce)} reading={readingMore}
                />
              )}
              <div className="flex min-w-0 flex-wrap items-start gap-4 empty:hidden" data-registry-cards="">
                {only && <div className="min-w-0 flex-[5_1_22rem] max-w-full"><AgentNotes key={keyOfItem(only)} headingId={NOTES_ID} version={JSON.stringify([said.fields, only.notes])} client={client} orgId={orgId} item={only} title={t('studio.registry.notes.of', { agent: nameOfItem(only) })} names={names} onChanged={again} /></div>}
                {(said.fields.length > 0 || mayDecide) && <div className="min-w-0 flex-[5_1_22rem] max-w-full"><FieldsCard client={client} orgId={orgId} orgSlug={orgSlug} fields={said.fields} mayDecide={mayDecide} onRead={again} /></div>}
                {said.todo.total > 0 && <div className="min-w-0 flex-[3_1_15rem] max-w-full"><Todo client={client} orgId={orgId} orgSlug={orgSlug} said={said} onChanged={again} /></div>}
              </div>
            </div>
          </div>
          {dialog === 'columns' && <ColumnsDialog said={said} columns={columnsOf(filters)} onSet={(columns) => onFilters(withFilters(filters, { columns: columns ?? undefined }))} onClose={() => setDialog(null)} />}
          {dialog === 'file' && <FileDialog client={client} orgId={orgId} onRead={again} onDone={setTaken} onClose={() => setDialog(null)} />}
          {dialog === 'value' && chosen.length > 0 && (
            <ValueDialog
              client={client} orgId={orgId} title={t('studio.registry.note.value')} targets={chosen.map(targetOfRow)} names={names} onChanged={again} onClose={() => setDialog(null)}
              offers={said.fields.filter(({ changedBy }) => mayDecide || changedBy !== 'manages').map((field) => ({ ...field, note: field.id }))} onDone={(count) => setDone(t('studio.registry.notes.done', { count, number: formatNumber(count) }))}
            />
          )}
          {dialog === 'keep' && <KeepDialog client={client} orgId={orgId} filters={filters} onKept={onViews} onClose={() => setDialog(null)} />}
          {(dialog === 'folder' || dialog === 'tags' || dialog === 'owner') && chosen.length > 0 && (
            <NoteDialog
              kind={dialog} client={client} orgId={orgId} items={chosen} choices={said.choices} onClose={() => setDialog(null)} onChanged={again}
              onDone={(count) => setDone(t('studio.registry.note.done', { count, number: formatNumber(count) }))}
            />
          )}
        </>
      )}
    </div>
  )
}

const NOTES_ID = 'registry-notes'
/** Leads to a card below the list, which can be fifty rows away: the keyboard goes on there too. */
function goTo(id: string): void {
  const place = document.getElementById(id)
  place?.scrollIntoView({ block: 'center' })
  place?.focus({ preventScroll: true })
}

/** What the row of an agent knows about its notes: every one that the organisation fixes, and those that are columns. */
const targetOfRow = (item: StudioRegistryItem): NoteTarget => ({ of: refOfItem(item), name: nameOfItem(item), now: Object.fromEntries(item.notes.flatMap((note) => [[note.name, note], ...(note.field ? [[note.field, note]] : [])])) })

function Tools({ id, said, filters, words, onWords, onFilters, onColumns }: { id: string; said: StudioRegistryList; filters: Filters; words: string; onWords(words: string): void; onFilters(next: Filters): void; onColumns(): void }) {
  const { t } = useTranslation()
  return (
    <div role="search" aria-label={t('studio.agents.find')} className="flex min-w-0 flex-wrap items-center gap-2" data-registry-tools="">
      <div className="relative flex min-w-0 flex-1 basis-60 items-center">
        <Search aria-hidden="true" className="pointer-events-none absolute start-2.5 size-4 text-secondary" />
        <LookFor id={`${id}-words`} dir="auto" aria-label={t('studio.registry.words')} placeholder={t('studio.registry.words')} maxLength={STUDIO_AGENTS_LIMITS.search} value={words} onLook={onWords} className={`${FILTER_FIELD} h-9 w-full ps-8 text-label-sm max-sm:h-11`} data-find-agent="" />
      </div>
      <label className="flex min-w-0 max-w-full items-center gap-2 text-label-sm lg:order-1">
        <span className="shrink-0 text-secondary">{t('studio.registry.sort.label')}</span>
        <select value={filters.sort} onChange={(event) => onFilters(withFilters(filters, { sort: event.target.value as StudioRegistrySort }))} className={`${FILTER_FIELD} h-9 min-w-0 text-label-sm max-sm:h-11`} data-registry-sort="">
          {STUDIO_REGISTRY_SORTS.map((sort) => <option key={sort} value={sort}>{t(SORT_WORDS[sort])}</option>)}
          {filters.sort.startsWith('note:') && !said.choices.notes.some(({ note }) => `note:${note}` === filters.sort) && <option value={filters.sort}>{t('studio.registry.filter.note', { name: columnWords(t, filters.sort as `note:${string}`, said) })}</option>}
          {said.choices.notes.length > 0 && <optgroup label={t('studio.registry.notes.group')}>{said.choices.notes.map(({ note, name }) => <option key={note} value={`note:${note}`}>{name}</option>)}</optgroup>}
        </select>
      </label>
      <SecondaryButton onClick={onColumns} className="gap-1.5 px-3 text-label-sm max-sm:min-h-11 lg:order-2" data-registry-columns=""><Columns3 aria-hidden="true" className="size-4 shrink-0" />{t('studio.registry.columns.button')}</SecondaryButton>
    </div>
  )
}

const NOTES: readonly { kind: NoteKind | 'value'; words: string }[] = [
  { kind: 'folder', words: 'studio.registry.note.folder' }, { kind: 'tags', words: 'studio.registry.note.tag' }, { kind: 'owner', words: 'studio.registry.note.owner' }, { kind: 'value', words: 'studio.registry.note.value' },
]

interface ChosenBarProps {
  items: readonly StudioRegistryItem[]
  chosen: readonly StudioRegistryItem[]
  mayEdit: boolean
  now: number
  done: string | null
  /** Chooses also those that are not read yet. Null: all are read, or not all of the page are chosen. */
  onAll: (() => Promise<void>) | null
  total: number
  reading: boolean
  onNote(kind: NoteKind | 'value'): void
  onNone(): void
}

/** Under the list: what to do with those that are chosen, and what "Answers" means. */
function ChosenBar({ items, chosen, mayEdit, now, done, onAll, total, reading, onNote, onNone }: ChosenBarProps) {
  const { t } = useTranslation()
  const barRef = useKeptBar()
  const asked = items.reduce<string | null>((last, { state, sign }) => (state === 'answers' && sign && (last === null || sign.askedAt > last) ? sign.askedAt : last), null)
  const count = chosen.length
  if (!mayEdit && asked === null) return null
  return (
    <div ref={barRef} data-kept-bar="" className={`kept-bar flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-border bg-sunken px-4 py-3 text-label-sm ${count > 0 ? 'sticky bottom-2 z-10 shadow-lift-1' : ''}`} data-registry-bar={count}>
      {mayEdit && (count === 0 ? <p className="text-secondary">{t('studio.registry.chosen.none')}</p> : (
        <div role="group" aria-label={t('studio.registry.chosen.label')} className="flex min-w-0 flex-wrap items-center gap-2">
          <strong className="font-semibold" data-chosen={count}>{t('studio.registry.chosen.count', { count, number: formatNumber(count) })}</strong>
          {NOTES.map(({ kind, words }) => <SecondaryButton key={kind} onClick={() => onNote(kind)} className="px-3 text-label-sm max-sm:min-h-11" data-note={kind}>{t(words)}</SecondaryButton>)}
          {onAll && total > count && <button type="button" aria-disabled={reading} onClick={() => { if (!reading) void onAll() }} className={`${LINK} min-h-8 outline-none`} data-choose-rest="">{t('studio.registry.chosen.all', { count: total, number: formatNumber(total) })}</button>}
          {count === 1 && <button type="button" onClick={() => goTo(NOTES_ID)} className={`${LINK} min-h-8 outline-none`} data-see-notes="">{t('studio.registry.notes.see')}</button>}
          <button type="button" onClick={onNone} className={`${LINK} min-h-8 outline-none`} data-choose-none="">{t('studio.registry.chosen.clear')}</button>
        </div>
      ))}
      <SaidHere isResult>{done && <p data-note-done="">{done}</p>}</SaidHere>
      {asked && <p className="text-secondary sm:ms-auto" data-answers-means="">{t('studio.registry.answersMeans', { when: formatRelative(asked, now) })}</p>}
    </div>
  )
}

function OpenRegistry({ client }: { client: RegistryClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const search = useShellSearch()
  const filters = useMemo(() => filtersOf(search), [search])
  const list = useRegistry(client, orgId, filters)
  const views = useRead(useCallback((signal: AbortSignal) => client.call('studio.registry.views', { params: { orgId } }, { signal }), [client, orgId]))
  // While the lists are read again, those of before stay
  const known = useRef(NO_VIEWS)
  if (views.value) known.current = views.value.views
  usePeriodicRefresh(list.refresh, REFRESH_MS)
  const off = useWhileOn(list.error, orgId)
  if (off) return off
  return (
    <RegistryView
      client={client} orgId={orgId} orgSlug={slug} list={list} views={known.current} viewsMissing={views.value === null && <FieldMissing answer={views} label={t('studio.registry.views.title')} />} onViews={views.again} filters={filters} onFilters={(next) => navigateShell(filtersPath(slug, next), { replace: true })}
      mayEdit={memberAllows(org, 'studio.package.edit')} mayDecide={memberAllows(org, 'studio.runtime.manage')} now={list.said ? Date.parse(list.said.at) : 0}
    />
  )
}

/** Another organisation starts anew: nothing of the one before shows. */
export default function RegistryPage({ client = platform }: { client?: RegistryClient }) {
  return <OpenRegistry key={useCurrentOrg().orgId} client={client} />
}
