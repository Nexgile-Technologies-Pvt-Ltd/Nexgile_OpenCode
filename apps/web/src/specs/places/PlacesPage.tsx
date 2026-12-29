/**
 * Where each feature of a project is live, `/o/:orgSlug/specs/:projectKey/places` (RPL-7, docs/specs/places.md): the matrix of
 * features and places (`Matrix.tsx`), what a transition step that is over would change in it, the latest changes with
 * their undo, and the list of the places. The page is under the Features tab, beside the parity plans it belongs to.
 *
 * The filters are kept in the page and not in its address: the name of a group or a place can be that of a customer.
 */
import { SPECS_LIST } from '../components/specs-styles'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Download, Globe, Pencil, Plus, Tags, Trash2, Undo2, X } from 'lucide-react'
import type { PlaceChange, Places, PlaceStep, SpecProjectDetail } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import { useChoicesInAddress } from '../hooks/useInAddress'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { featurePath, featuresPath } from '../paths'
import { useVersionTimes } from '../versions/parts'
import { AddDialog, DeleteDialog, ExportDialog, GroupDialog, RenameDialog, sameState, StateDialog, useSend, WordDialog } from './dialogs'
import { Matrix } from './Matrix'
import { cellAt, cellWords, chosenIn, EXPLAIN_KEYS, filtered, groupsOf, hasFilters, matrixOf, NO_FILTERS, placeName, placesProblem, STATE_KEYS, wordOf, type At, type Block, type Chosen, type Column, type Filters, type PlaceProblem } from './model'
import { shortList } from './parts'

type Dialog =
  | { kind: 'add' }
  | { kind: 'word' }
  | { kind: 'export' }
  | { kind: 'state'; chosen: Chosen; now: ReturnType<typeof sameState> }
  | { kind: 'group'; places: string[] }
  | { kind: 'rename' | 'delete'; place: Column }

const STATES = ['live', 'pilot', 'not_yet', 'off', 'not_planned'] as const
const MATRIX = { view: 'matrix' } as const

function PlacesOf({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  const params = useMemo(() => ({ orgId: org.orgId, projectId: project.id }), [org.orgId, project.id])
  const [data, setData] = useState<Places | null>(null)
  const [problem, setProblem] = useState<PlaceProblem | null>(null)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [{ view }, setView] = useChoicesInAddress<{ view: 'matrix' | 'places' }>(MATRIX, { view: ['matrix', 'places'] })
  const [done, setDone] = useState<{ text: string; undo: string | null } | null>(null)
  const round = useRef(0)
  const statusLine = useRef<HTMLParagraphElement>(null)
  // the button that was pressed is gone with its answer: the sentence about it takes the focus
  const [answered, setAnswered] = useState(0)
  useEffect(() => {
    if (answered > 0) statusLine.current?.focus()
  }, [answered])

  const read = useCallback(async () => {
    const mine = ++round.current
    try {
      const answer = await client.call('specs.places.get', { params })
      if (mine !== round.current) return
      setData(answer)
      setProblem(null)
    } catch (error) {
      if (mine === round.current) setProblem(placesProblem(error))
    }
  }, [client, params])
  useEffect(() => {
    void read()
    return () => {
      // an answer after the page is left is nobody's
      round.current += 1
    }
  }, [read])
  const readAgain = useCallback(() => void read(), [read])
  useProjectEvents(org.orgId, project.id, readAgain)
  const { busy, problem: failed, send } = useSend(readAgain)

  /** Takes an answer over; with `set`, says how many cells changed, with a way back. */
  const saved = (answer: Places, set = false) => {
    // a read that started before this answer is older than it
    round.current += 1
    const change = answer.changes[0]
    const isNew = set && change !== undefined && !data?.changes.some((c) => c.id === change.id)
    setDone(!set ? null : isNew ? { text: t('specs.places.set.done', { count: change.cells, formatted: formatNumber(change.cells) }), undo: change.id } : { text: t('specs.places.set.same'), undo: null })
    setData(answer)
    setProblem(null)
    setDialog(null)
  }
  const undo = (id: string) =>
    void send(async () => {
      const answer = await client.call('specs.places.undo', { params: { ...params, changeId: id }, body: {} })
      saved(answer.places)
      const back = t('specs.places.undo.done', { count: answer.undone, formatted: formatNumber(answer.undone) })
      setDone({ text: answer.kept > 0 ? `${back} ${t('specs.places.undo.kept', { count: answer.kept, formatted: formatNumber(answer.kept) })}` : back, undo: null })
      setAnswered((n) => n + 1)
    })
  const answerStep = (step: PlaceStep, answer: 'set' | 'leave') =>
    void send(async () => {
      const places = await client.call('specs.places.answerStep', { params: { ...params, stepId: step.stepId }, body: { answer } })
      saved(places, answer === 'set')
      if (answer === 'leave') setDone({ text: t('specs.places.step.left'), undo: null })
      setAnswered((n) => n + 1)
    })

  /** The button that opened the form can be gone with its answer, as after the first places or a deleted one. */
  const said = (answer: Places, text: string) => {
    saved(answer)
    setDone({ text, undo: null })
    setAnswered((n) => n + 1)
  }

  const matrix = useMemo(() => (data ? matrixOf(data) : null), [data])
  const open = (d: Dialog) => {
    setDone(null)
    setDialog(d)
  }
  const common = { client, params, onClose: () => setDialog(null), onStale: readAgain, onSaved: (answer: Places) => saved(answer) }
  const none = data !== null && data.places.length === 0

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="features" title={t('specs.places.title')}>
      <nav aria-label={t('specs.parity.backLabel')}>
        <ShellLink href={featuresPath(org.slug, project.key)} className="text-label-sm text-foreground/70 hover:text-accent">{t('specs.parity.back')}</ShellLink>
      </nav>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <p className="max-w-3xl text-label-sm text-muted-foreground">{t('specs.places.intro')}</p>
        {data && !none && (
          <div className="flex min-w-0 flex-wrap gap-2">
            <SecondaryButton className="gap-2" onClick={() => open({ kind: 'export' })} data-places-export=""><Download aria-hidden="true" className="size-4 shrink-0" />{t('specs.places.export.button')}</SecondaryButton>
            {data.mayEdit && <PrimaryButton className="gap-2" onClick={() => open({ kind: 'add' })} data-places-add=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('specs.places.add.button')}</PrimaryButton>}
          </div>
        )}
      </div>
      {!data && !problem && <SkeletonRows rows={6} label={t('specs.places.loading')} />}
      {problem && <SpecsProblemNotice problem={problem} onRetry={readAgain} />}
      {data && !data.enabled && <p className="rounded-md border border-info/50 bg-info-tint px-3 py-2 text-label-sm" data-places-off="">{t('specs.places.off')}</p>}
      {data && !none && !data.named && <p className="text-label-sm text-foreground/70" data-places-hidden-names="">{t('specs.places.hiddenNames')}</p>}
      <div role="status" className="empty:hidden">
        {done && (
          <p ref={statusLine} tabIndex={-1} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-border bg-accent-tint px-3 py-2 text-label-sm wrap-anywhere focus:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-places-done="">
            <span>{done.text}</span>
            {done.undo && data?.mayEdit && <SecondaryButton className="h-7 gap-1.5 px-2" onClick={() => undo(done.undo!)} disabled={busy} aria-disabled={busy} data-places-undo-now=""><Undo2 aria-hidden="true" className="size-3.5 shrink-0" />{t('specs.places.undo.button')}</SecondaryButton>}
          </p>
        )}
      </div>
      {failed && <SpecsProblemNotice problem={failed} />}

      {none && (
        <ProjectEmpty icon={Globe} data-places-none="">
          <p className="max-w-xl text-label-sm text-muted-foreground">{t(data.mayEdit ? 'specs.places.empty' : 'specs.places.emptyReader')}</p>
          {data.mayEdit && <PrimaryButton className="gap-2" onClick={() => open({ kind: 'add' })} data-places-add=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('specs.places.add.first')}</PrimaryButton>}
        </ProjectEmpty>
      )}
      {data && matrix && !none && (
        <>
          {data.steps.map((s) => <OpenStep key={s.stepId} step={s} names={matrix.columns.filter((c) => s.places.includes(c.place.id)).map((c) => placeName(c.place, c.n + 1, t))} mayEdit={data.mayEdit} busy={busy} day={day} onAnswer={(answer) => answerStep(s, answer)} />)}
          <div data-specs-segments="filter" className="flex w-fit max-w-full flex-wrap gap-1 border border-border" role="group" aria-label={t('specs.places.view.label')}>
            {(['matrix', 'places'] as const).map((v) => (
              <button key={v} type="button" aria-pressed={view === v} className={`px-3 py-1 text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${view === v ? 'bg-accent-tint font-medium text-accent' : 'hover:bg-foreground/5'}`} onClick={() => setView({ view: v })} data-places-view={v}>
                {t(v === 'matrix' ? 'specs.places.view.matrix' : 'specs.places.view.places')}
              </button>
            ))}
          </div>
          {view === 'matrix' ? (
            <>
              <MatrixView org={org} project={project} data={data} matrix={matrix} day={day} onOpen={(chosen, now) => open({ kind: 'state', chosen, now })} />
              {data.changes.length > 0 && <Changes changes={data.changes} mayEdit={data.mayEdit} busy={busy} onUndo={undo} />}
            </>
          ) : (
            <PlaceList data={data} columns={matrix.columns} onDialog={open} />
          )}
        </>
      )}

      {dialog && data && matrix && (
        dialog.kind === 'add' ? <AddDialog {...common} onSaved={(answer) => { const count = Math.max(1, answer.places.length - data.places.length); said(answer, t('specs.places.add.done', { count, formatted: formatNumber(count) })) }} places={data} />
        : dialog.kind === 'word' ? <WordDialog {...common} places={data} />
        : dialog.kind === 'export' ? <ExportDialog client={platform} params={params} projectKey={project.key} named={data.named} onClose={common.onClose} />
        : dialog.kind === 'state' ? <StateDialog {...common} onSaved={(answer) => saved(answer, true)} chosen={dialog.chosen} columns={matrix.columns} state={dialog.now.state} since={dialog.now.since} />
        : dialog.kind === 'group' ? <GroupDialog {...common} places={data} chosen={dialog.places} />
        : dialog.kind === 'rename' ? <RenameDialog {...common} place={dialog.place.place.id} name={dialog.place.place.name ?? ''} />
        : <DeleteDialog {...common} onSaved={(answer) => said(answer, t('specs.places.delete.done', { name: placeName(dialog.place.place, dialog.place.n + 1, t) }))} place={dialog.place.place.id} name={placeName(dialog.place.place, dialog.place.n + 1, t)} states={matrix.rows.filter((r) => r.cells.has(dialog.place.n)).length} />
      )}
    </ProjectFrame>
  )
}

/** What a transition step that is over would change, until somebody says yes or no. */
export function OpenStep({ step, names, mayEdit, busy, day, onAnswer }: { step: PlaceStep; /** Of its places. */ names: readonly string[]; mayEdit: boolean; busy: boolean; day(ymd: string): string; onAnswer(answer: 'set' | 'leave'): void }) {
  const { t } = useTranslation()
  const n = (count: number) => ({ count, formatted: formatNumber(count) })
  const changes = [...(step.live > 0 ? [t('specs.places.step.live', n(step.live))] : []), ...(step.pilot > 0 ? [t('specs.places.step.pilot', n(step.pilot))] : []), ...(step.off > 0 ? [t('specs.places.step.off', n(step.off))] : [])]
  return (
    <section className="flex min-w-0 flex-col gap-2 rounded-md border border-info/50 bg-info-tint px-4 py-3" data-places-step={step.stepId}>
      <h2 className="text-label-sm font-semibold wrap-anywhere">{t('specs.places.step.title', { step: step.name, day: day(step.doneOn) })}</h2>
      <p className="text-label-sm">{t('specs.places.step.text', { features: t('specs.places.set.features', n(step.features)), places: shortList(names, t), changes: formatList(changes) })}</p>
      {mayEdit && (
        <div className="flex min-w-0 flex-wrap gap-2">
          <PrimaryButton onClick={() => onAnswer('set')} disabled={busy} aria-label={t('specs.places.step.setOf', { step: step.name })} data-places-step-set="">{t('specs.places.step.set')}</PrimaryButton>
          <SecondaryButton onClick={() => onAnswer('leave')} disabled={busy} aria-label={t('specs.places.step.leaveOf', { step: step.name })} data-places-step-leave="">{t('specs.places.step.leave')}</SecondaryButton>
        </div>
      )}
    </section>
  )
}

export function MatrixView({ org, project, data, matrix, day, onOpen }: { org: CurrentOrg; project: SpecProjectDetail; data: Places; matrix: ReturnType<typeof matrixOf>; day(ymd: string): string; onOpen(chosen: Chosen, now: ReturnType<typeof sameState>): void }) {
  const { t } = useTranslation()
  const [filters, setFilters] = useState<Filters>(NO_FILTERS)
  const [at, setAt] = useState<At>({ row: 0, column: 0 })
  const nameOf = useCallback((c: Column) => placeName(c.place, c.n + 1, t), [t])
  const counted = (count: number) => ({ count, formatted: formatNumber(count) })
  const shown = useMemo(() => filtered(matrix, filters, nameOf), [matrix, filters, nameOf])
  const groups = useMemo(() => groupsOf(shown.columns), [shown.columns])
  const allGroups = useMemo(() => groupsOf(matrix.columns), [matrix.columns])
  // a block is about the rows and columns that were there when it was chosen: with others it is nobody's choice
  const sight = useMemo(() => [...shown.rows.map((r) => r.feature.id), '|', ...shown.columns.map((c) => c.place.id)].join(' '), [shown])
  const [choice, setChoice] = useState<{ block: Block; sight: string } | null>(null)
  const block = choice && choice.sight === sight ? choice.block : null
  const chosen = useMemo(() => chosenIn(shown, block), [shown, block])
  const word = wordOf(data.word, t)
  const openFor = (b: Block) => {
    const what = chosenIn(shown, b)
    if (!what) return
    setChoice({ block: b, sight })
    const rows = new Set(what.features.map((f) => f.id))
    onOpen(what, sameState(shown.rows.filter((r) => rows.has(r.feature.id)).flatMap((r) => what.places.map((c) => cellAt(r, c)))))
  }
  const change = (next: Partial<Filters>) => setFilters((now) => ({ ...now, ...next }))
  const empty = shown.rows.length === 0 || shown.columns.length === 0

  if (matrix.rows.length === 0) return <p className="text-label-sm text-foreground/70" data-places-no-features="">{t('specs.places.noFeatures')}</p>
  return (
    <section className="flex min-w-0 flex-col gap-3" aria-label={t('specs.places.view.matrix')}>
      <div className="flex min-w-0 flex-wrap items-end gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor="places-filter-feature" className="text-label-sm font-medium">{t('specs.places.filter.feature')}</label>
          <input id="places-filter-feature" type="search" className={SPECS_FIELD} value={filters.feature} onChange={(event) => change({ feature: event.target.value })} data-places-filter="feature" />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor="places-filter-place" className="text-label-sm font-medium">{t('specs.places.filter.place')}</label>
          <input id="places-filter-place" type="search" className={SPECS_FIELD} value={filters.place} onChange={(event) => change({ place: event.target.value })} data-places-filter="place" />
        </div>
        {allGroups.some((g) => g.name !== null) && (
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor="places-filter-group" className="text-label-sm font-medium">{t('specs.places.filter.group')}</label>
            <select id="places-filter-group" className={`${SPECS_FIELD} max-w-56 truncate`} value={filters.group === null ? 'all' : `=${filters.group}`} onChange={(event) => change({ group: event.target.value === 'all' ? null : event.target.value.slice(1) })} data-places-filter="group">
              <option value="all">{t('specs.places.filter.allGroups')}</option>
              {allGroups.map((g) => <option key={g.name ?? ''} value={`=${g.name ?? ''}`}>{g.name ?? t('specs.places.group.none')}</option>)}
            </select>
          </div>
        )}
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor="places-filter-state" className="text-label-sm font-medium">{t('specs.places.filter.state')}</label>
          <select id="places-filter-state" className={SPECS_FIELD} value={filters.state ?? ''} onChange={(event) => change({ state: STATES.find((s) => s === event.target.value) ?? null })} data-places-filter="state">
            <option value="">{t('specs.places.filter.all')}</option>
            {STATES.map((s) => <option key={s} value={s}>{t('specs.places.filter.has', { state: t(STATE_KEYS[s]) })}</option>)}
          </select>
        </div>
        {hasFilters(filters) && <SecondaryButton className="gap-2" onClick={() => setFilters(NO_FILTERS)} data-places-filter-clear=""><X aria-hidden="true" className="size-4 shrink-0" />{t('specs.places.filter.clear')}</SecondaryButton>}
      </div>
      <p role="status" className="text-label-sm text-foreground/70" data-places-shown={`${shown.rows.length}x${shown.columns.length}`}>
        {empty ? t('specs.places.filter.none') : t('specs.places.filter.shown', { features: formatNumber(shown.rows.length), allFeatures: formatNumber(matrix.rows.length), places: formatNumber(shown.columns.length), allPlaces: formatNumber(matrix.columns.length), word })}
      </p>
      {data.mayEdit && !empty && (
        <div className="flex min-h-10 min-w-0 flex-wrap items-center gap-2 rounded-md border border-border px-3 py-1.5" data-places-chosen={chosen ? chosen.features.length * chosen.places.length : 0}>
          <p role="status" className="min-w-0 text-label-sm wrap-anywhere">
            {!chosen ? t('specs.places.matrix.chosenNone')
              : chosen.features.length * chosen.places.length === 1 ? t('specs.places.matrix.chosenOne', { feature: chosen.features[0]!.title, place: nameOf(chosen.places[0]!) })
              : chosen.places.length === 1 ? t('specs.places.matrix.chosenInOne', { cells: formatNumber(chosen.features.length), features: t('specs.places.set.features', counted(chosen.features.length)), place: nameOf(chosen.places[0]!) })
              : t('specs.places.matrix.chosen', { cells: formatNumber(chosen.features.length * chosen.places.length), features: t('specs.places.set.features', counted(chosen.features.length)), places: formatNumber(chosen.places.length), word })}
          </p>
          {chosen && block && (
            <>
              <PrimaryButton className="gap-2" onClick={() => openFor(block)} data-places-set=""><Pencil aria-hidden="true" className="size-4 shrink-0" />{t('specs.places.set.button')}</PrimaryButton>
              <SecondaryButton onClick={() => setChoice(null)} data-places-choose-none="">{t('specs.places.matrix.clear')}</SecondaryButton>
            </>
          )}
        </div>
      )}
      {!empty && (
        <Matrix
          matrix={shown}
          groups={groups}
          totals={{ features: matrix.rows.length, places: matrix.columns.length }}
          mayEdit={data.mayEdit}
          at={at}
          block={block}
          nameOf={nameOf}
          hrefOf={(name) => featurePath(org.slug, project.key, name)}
          day={day}
          onMove={setAt}
          onChoose={(b) => setChoice(b && { block: b, sight })}
          onOpen={openFor}
        />
      )}
      <p className="max-w-3xl text-label-sm text-muted-foreground">{t(data.mayEdit ? 'specs.places.matrix.hint' : 'specs.places.matrix.hintRead')}</p>
      <details className="text-label-sm">
        <summary className="w-fit cursor-pointer rounded-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('specs.places.explain.title')}</summary>
        <dl className="mt-2 grid min-w-0 gap-x-4 gap-y-1 sm:grid-cols-[max-content_1fr]">
          {STATES.map((s) => (
            <div key={s} className="contents">
              <dt className="font-medium">{t(STATE_KEYS[s])}</dt>
              <dd className="mb-1 text-foreground/80">{t(EXPLAIN_KEYS[s])}</dd>
            </div>
          ))}
        </dl>
      </details>
    </section>
  )
}

export function Changes({ changes, mayEdit, busy, onUndo }: { changes: readonly PlaceChange[]; mayEdit: boolean; busy: boolean; onUndo(id: string): void }) {
  const { t } = useTranslation()
  const { day, dateTime } = useVersionTimes()
  const n = (count: number) => ({ count, formatted: formatNumber(count) })
  const who = (p: PlaceChange['by']) => p?.name ?? t(p ? 'specs.members.unnamed' : 'specs.workItems.formerMember')
  return (
    <section aria-labelledby="places-changes" className="flex min-w-0 flex-col gap-2">
      <h2 id="places-changes" className="text-label-sm font-semibold">{t('specs.places.changes.title')}</h2>
      <ul className={SPECS_LIST}>
        {changes.map((c) => {
          const what = { features: t('specs.places.set.features', n(c.features)), places: t('specs.places.changes.places', n(c.places)) }
          const words = c.state === null ? t('specs.places.changes.step', { step: c.step, ...what }) : t('specs.places.changes.set', { state: cellWords({ state: c.state, since: c.since }, t, day), ...what })
          return (
            <li key={c.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-2 text-label-sm" data-places-change={c.undone ? 'undone' : 'done'}>
              <span className="min-w-0 wrap-anywhere">
                <span className={c.undone ? 'text-foreground/70 line-through' : 'font-medium'}>{words}</span>
                <span className="block text-foreground/70">
                  {t('specs.places.changes.by', { person: who(c.by), time: dateTime(c.at) })}
                  {c.undone && <> · {t('specs.places.changes.undone', { person: who(c.undone.by), time: dateTime(c.undone.at) })}</>}
                </span>
              </span>
              {mayEdit && !c.undone && <SecondaryButton className="h-8 gap-1.5 px-2" onClick={() => onUndo(c.id)} disabled={busy} aria-label={t('specs.places.undo.of', { change: words })} data-places-undo=""><Undo2 aria-hidden="true" className="size-3.5 shrink-0" />{t('specs.places.undo.button')}</SecondaryButton>}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** The places one by one: their names and groups, for the people who may change them. */
export function PlaceList({ data, columns, onDialog }: { data: Places; columns: readonly Column[]; onDialog(d: Dialog): void }) {
  const { t } = useTranslation()
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set())
  // what somebody deleted meanwhile is no longer chosen
  const chosen = columns.filter((c) => marked.has(c.place.id)).map((c) => c.place.id)
  const all = chosen.length === columns.length
  const toggle = (id: string) => setMarked((now) => new Set(now.has(id) ? [...now].filter((x) => x !== id) : [...now, id]))
  const cell = 'border-b border-border px-3 py-2 text-left align-middle'
  return (
    <section className="flex min-w-0 flex-col gap-3" aria-label={t('specs.places.view.places')} data-places-list={columns.length}>
      {data.mayEdit && (
        <div className="flex min-h-9 min-w-0 flex-wrap items-center gap-2">
          <SecondaryButton onClick={() => onDialog({ kind: 'word' })} data-places-change-word="">{t('specs.places.word.change')}</SecondaryButton>
          <SecondaryButton className="gap-2" disabled={chosen.length === 0} aria-disabled={chosen.length === 0} onClick={() => onDialog({ kind: 'group', places: chosen })} data-places-group-button=""><Tags aria-hidden="true" className="size-4 shrink-0" />{t('specs.places.group.button')}</SecondaryButton>
          <p role="status" className="text-label-sm text-foreground/70">{chosen.length > 0 && t('specs.places.list.chosen', { count: chosen.length, formatted: formatNumber(chosen.length) })}</p>
        </div>
      )}
      <div className="min-w-0 overflow-x-auto rounded-md border border-border" role="region" aria-label={t('specs.places.list.label')} tabIndex={0}>
        <table className="w-full border-separate border-spacing-0 text-label-sm">
          <thead>
            <tr>
              {data.mayEdit && <th scope="col" className={`${cell} w-8`}><input type="checkbox" checked={all} ref={(el) => { if (el) el.indeterminate = chosen.length > 0 && !all }} onChange={() => setMarked(new Set(all ? [] : columns.map((c) => c.place.id)))} aria-label={t('specs.places.list.chooseAll')} data-places-choose-all="" /></th>}
              <th scope="col" className={cell}>{t('specs.places.list.name')}</th>
              <th scope="col" className={cell}>{t('specs.places.group.label')}</th>
              <th scope="col" className={`${cell} whitespace-nowrap`}>{t('specs.places.list.live')}</th>
              {data.mayEdit && <th scope="col" className={cell}>{t('specs.places.list.actions')}</th>}
            </tr>
          </thead>
          <tbody>
            {columns.map((c) => {
              const name = placeName(c.place, c.n + 1, t)
              return (
                <tr key={c.place.id} data-places-row={c.place.id}>
                  {data.mayEdit && <td className={cell}><input type="checkbox" checked={marked.has(c.place.id)} onChange={() => toggle(c.place.id)} aria-label={t('specs.places.list.choose', { name })} data-places-choose="" /></td>}
                  <th scope="row" className={`${cell} min-w-32 max-w-80 font-medium wrap-anywhere`}><span {...nameProps(name, 200)} /></th>
                  <td className={`${cell} max-w-60 text-foreground/80 wrap-anywhere`}>{c.place.group ?? t('specs.places.group.none')}</td>
                  <td className={cell}>{formatNumber(c.live)}</td>
                  {data.mayEdit && (
                    <td className={cell}>
                      <span className="flex gap-2">
                        <SecondaryButton className="h-8 gap-1.5 px-2" onClick={() => onDialog({ kind: 'rename', place: c })} aria-label={t('specs.places.rename.of', { name })} data-places-rename=""><Pencil aria-hidden="true" className="size-3.5 shrink-0" />{t('specs.places.rename.button')}</SecondaryButton>
                        <SecondaryButton className="h-8 gap-1.5 px-2" onClick={() => onDialog({ kind: 'delete', place: c })} aria-label={t('specs.places.delete.of', { name })} data-places-delete=""><Trash2 aria-hidden="true" className="size-3.5 shrink-0" />{t('specs.places.delete.button')}</SecondaryButton>
                      </span>
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}

export default function PlacesPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <PlacesOf key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
