/**
 * "Take from a ready connection" (CNX-3): finds what has to be done in the catalogue, by the task ("send a mail") or by the system, and puts it
 * into the project, together with the connection when that is not there yet. The first view finds, the second one asks what belongs to it.
 */
import { useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, ChevronRight, Search } from 'lucide-react'
import { factsFor, SUMMARIES, type AppSummary } from '@nexgile/agent-connectors/catalogue'
import { GROUPS, type Group } from '@nexgile/agent-connectors/schema'
import { CatalogueSearch } from '@nexgile/agent-connectors/search'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { fetchCode, isLoadFailure } from '@nexgile/ui/lazy-part'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { LoadingRows } from '../../shell/LoadingState'
import { loadAgain } from '../../shell/new-build'
import { FOCUS_INSIDE } from '../changes/parts'
import { useRead } from '../changes/use-read'
import { CONTROL } from '../form/inputs'
import type { Company } from './company-fields'
import { TakeIn, type Adding } from './TakeIn'
import type { What } from './take'

/** What the place takes that opened the dialog: a step that reads takes no action. */
export type Wanted = 'reads' | 'actions' | 'all'

export interface ReadyDialogProps {
  files: PackageFiles
  company: Company
  wanted: Wanted
  /** The workflow on the page, which gets a start. Without one, no start is offered. */
  hasWorkflow: boolean
  /** It is known already what is taken in. */
  first?: What
  problem: string | null
  onAdd(adding: Adding): void
  onClose(): void
  /** All systems, for a test. */
  apps?: readonly AppSummary[]
}

/** More than fit on the screen twice: whoever does not find it there writes another word. */
const MOST_FOUND = 30

interface Line extends What {
  system: string
  title: string
  about?: string
  changes: boolean
}
const WORDS: Readonly<Record<'start' | 'yes' | 'no', string>> = { start: 'studio.ready.does.start', yes: 'studio.ready.does.changes', no: 'studio.ready.does.reads' }

/** What the systems can do, as far as it fits here. */
function linesOf(apps: readonly AppSummary[], wanted: Wanted, hasWorkflow: boolean): Map<string, Line[]> {
  return new Map(apps.flatMap((app): [string, Line[]][] => {
    const lines: Line[] = [
      ...app.actions.filter(({ changes }) => wanted === 'all' || changes === (wanted === 'actions')).map(({ id, title, about, changes }): Line => ({ app: app.id, kind: 'action', id, system: app.name, title: title.en, changes, ...(about && { about: about.en }) })),
      ...(wanted === 'all' && hasWorkflow ? app.starts.map(({ id, title, about }): Line => ({ app: app.id, kind: 'start', id, system: app.name, title: title.en, changes: false, ...(about && { about: about.en }) })) : []),
    ]
    return lines.length === 0 ? [] : [[app.id, lines]]
  }))
}

export function ReadyDialog({ files, company, wanted, hasWorkflow, first, problem, onAdd, onClose, apps = SUMMARIES }: ReadyDialogProps) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const [group, setGroup] = useState<Group | ''>('')
  const [system, setSystem] = useState<string | null>(null)
  const [what, setWhat] = useState<What | null>(first ?? null)
  const search = useRef<HTMLInputElement>(null)
  /** The button that led to the second view gets the focus when the person comes back. */
  const from = useRef<string | null>(null)
  const list = useRef<HTMLDivElement>(null)
  /** Of the system that is open. A finger that opened it does not get the keyboard of the phone over the list. */
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (what !== null) return
    const button = from.current === null ? null : [...(list.current?.querySelectorAll<HTMLElement>('button[data-ready]') ?? [])].find(({ dataset }) => dataset.ready === from.current)
    ;(button ?? heading.current ?? search.current)?.focus()
    from.current = null
  }, [what, system])

  const lines = useMemo(() => linesOf(apps, wanted, hasWorkflow), [apps, wanted, hasWorkflow])
  const finder = useMemo(() => new CatalogueSearch(apps), [apps])
  const asked = useDeferredValue(text).trim()
  const systems = useMemo(() => apps.filter((app) => lines.has(app.id) && (group === '' || app.group === group)), [apps, lines, group])
  const found = useMemo(() => {
    if (asked === '') return null
    const hits = finder.find(asked, { ...(group !== '' && { group }), most: apps.length * 40 })
    // the name of a system stands for everything that it can do
    const of = (app: string) => lines.get(app) ?? []
    const all = hits.flatMap(({ app, id, kind }) => (kind === 'app' ? (hits[0]!.kind === 'app' && hits[0]!.app === app ? of(app) : []) : of(app).filter((one) => one.kind === kind && one.id === id)))
    return [...new Set(all)]
  }, [asked, finder, group, apps, lines])
  const inSystem = system === null ? null : apps.find(({ id }) => id === system)
  const shown = inSystem ? (lines.get(inSystem.id) ?? []) : found?.slice(0, MOST_FOUND)

  const choose = (line: Line) => {
    from.current = nameOf(line)
    setWhat({ app: line.app, kind: line.kind, id: line.id })
  }
  if (what) {
    return <Known key={nameOf(what)} files={files} company={company} what={what} problem={problem} onAdd={onAdd} onClose={onClose} onBack={() => setWhat(null)} />
  }
  return (
    <SettingsDialog
      name="ready-connections" title={t('studio.ready.title')} wide="lg" scrollBody onClose={onClose}
      description={<p>{t(`studio.ready.about.${wanted}`)}</p>}
      actions={<SecondaryButton onClick={onClose}>{t('common.cancel')}</SecondaryButton>}
    >
      <div className="flex min-w-0 flex-wrap items-end gap-3">
        <label className="min-w-0 flex-1 basis-60 text-label-sm font-medium">
          <span className="mb-1.5 block">{t('studio.ready.find')}</span>
          <span className="relative block">
            <Search aria-hidden="true" className="pointer-events-none absolute inset-y-0 start-2 my-auto size-4 text-secondary" />
            <input
              ref={search} type="search" dir="auto" value={text} maxLength={200} autoComplete="off" onChange={({ target }) => { setText(target.value); setSystem(null) }} onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }}
              className={`${CONTROL} h-9 ps-8`} data-ready-find=""
            />
          </span>
        </label>
        <label className="min-w-0 text-label-sm font-medium">
          <span className="mb-1.5 block">{t('studio.ready.group')}</span>
          <select value={group} onChange={({ target }) => { setGroup(target.value as Group | ''); setSystem(null) }} className={`${CONTROL} h-9`} data-ready-group="">
            <option value="">{t('studio.ready.group.all')}</option>
            {GROUPS.filter((one) => apps.some((app) => app.group === one)).map((one) => <option key={one} value={one}>{t(`studio.ready.group.${one}`)}</option>)}
          </select>
        </label>
      </div>
      <div ref={list} className="flex min-w-0 flex-col gap-2">
        {inSystem && (
          <div className="flex min-w-0 flex-col items-start gap-1">
            <button type="button" onClick={() => { from.current = inSystem.id; setSystem(null) }} className={`inline-flex min-h-7 items-center gap-1.5 rounded-sm text-label-sm font-medium text-accent hover:text-foreground ${FOCUS_INSIDE}`} data-ready-all="">
              <ArrowLeft aria-hidden="true" className="size-4 shrink-0 rtl:-scale-x-100" />{t('studio.ready.allSystems')}
            </button>
            <h3 ref={heading} tabIndex={-1} className={`rounded-sm font-semibold ${FOCUS_INSIDE}`}>{inSystem.name}</h3>
          </div>
        )}
        <p role="status" className="text-label-sm text-secondary" data-ready-count={shown ? shown.length : systems.length}>
          {shown
            ? found && !inSystem && found.length > MOST_FOUND ? t('studio.ready.first', { shown: formatNumber(MOST_FOUND), all: formatNumber(found.length) }) : t('studio.ready.count', { count: shown.length, number: formatNumber(shown.length) })
            : t('studio.ready.systems', { count: systems.length, number: formatNumber(systems.length) })}
        </p>
        {shown?.length === 0 && <p className="text-label-sm">{t('studio.ready.none')}</p>}
        <ul role="list" className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border empty:hidden">
          {shown
            ? shown.map((line) => (
                <li key={nameOf(line)} className="min-w-0">
                  <button type="button" onClick={() => choose(line)} className={ROW} data-ready={nameOf(line)}>
                    <span className="min-w-0 flex-1 wrap-anywhere">
                      <span className="block font-medium">{line.title}</span>
                      <span className="block text-secondary">{inSystem ? t(doesOf(line)) : t('studio.ready.in', { system: line.system, does: t(doesOf(line)) })}</span>
                      {line.about && <span className="block text-secondary">{line.about}</span>}
                    </span>
                    <ChevronRight aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-secondary rtl:rotate-180" />
                  </button>
                </li>
              ))
            : systems.map((app) => (
                <li key={app.id} className="min-w-0">
                  <button type="button" onClick={() => setSystem(app.id)} className={ROW} data-ready={app.id}>
                    <span className="min-w-0 flex-1 wrap-anywhere"><span className="block font-medium">{app.name}</span><span className="block text-secondary">{app.short.en}</span></span>
                    <ChevronRight aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-secondary rtl:rotate-180" />
                  </button>
                </li>
              ))}
        </ul>
      </div>
    </SettingsDialog>
  )
}
const ROW = `flex w-full min-w-0 items-start gap-2 px-3 py-2 text-start text-label-sm hover:bg-fill-hover ${FOCUS_INSIDE}`
const nameOf = ({ app, kind, id }: What) => `${app}/${kind}/${id}`
const doesOf = ({ kind, changes }: Line) => WORDS[kind === 'start' ? 'start' : changes ? 'yes' : 'no']

/** What the system says in full is loaded when somebody has chosen something of it. */
function Known({ files, company, what, problem, onAdd, onClose, onBack }: { files: PackageFiles; company: Company; what: What; problem: string | null; onAdd(adding: Adding): void; onClose(): void; onBack(): void }) {
  const { t } = useTranslation()
  const { app } = what
  const read = useCallback(async () => (await fetchCode(() => factsFor([app])))[app] ?? null, [app])
  const { value: facts, error, reading, again } = useRead(read)
  const [hasRetried, setRetried] = useState(false)
  const summary = SUMMARIES.find(({ id }) => id === app)
  if (facts) return <TakeIn files={files} company={company} facts={facts} what={what} tried={summary?.tried} problem={problem} onAdd={onAdd} onClose={onClose} onBack={onBack} />
  return (
    <SettingsDialog
      name="ready-connections" title={t('studio.ready.title')} wide="lg" scrollBody onClose={onClose}
      actions={<><SecondaryButton onClick={onBack} data-ready-back="">{t('common.back')}</SecondaryButton><SecondaryButton onClick={onClose}>{t('common.cancel')}</SecondaryButton></>}
    >
      {reading ? <LoadingRows label={t('studio.ready.loading')} /> : (
        <div role="alert" className="flex flex-col items-start gap-2 text-label-sm" data-ready-not-loaded="">
          <p>{t(error === null ? 'studio.ready.gone' : 'studio.ready.notLoaded')}</p>
          {error !== null && <SecondaryButton onClick={() => { setRetried(true); again() }} data-ready-retry="">{t('common.retry')}</SecondaryButton>}
          {/* Some browsers (Chromium 153, Safari) keep that a file did not arrive for as long as the page is open: only a new load helps there */}
          {hasRetried && isLoadFailure(error) && <SecondaryButton onClick={loadAgain} data-ready-reload="">{t('web.shell.crash.reload')}</SecondaryButton>}
        </div>
      )}
    </SettingsDialog>
  )
}
