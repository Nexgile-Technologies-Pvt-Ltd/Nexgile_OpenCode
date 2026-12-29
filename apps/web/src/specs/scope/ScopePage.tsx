/**
 * The Scope board of a project, `/o/:orgSlug/specs/:projectKey/scope?release=…` or `?spec=…` (SCP-11, docs/specs/scope.md):
 * the requirements of a planned release or of one spec in the columns must, should, could and not now, the days there
 * are, and what fits into them. A card is moved with the pointer or with **Move to…**; its value, effort, who said so and
 * what it needs are behind **Change**.
 *
 * Two people may sort at once: every change names only what it changes, and a change of somebody else comes in on its own.
 * A moved card stands in its new column at once; the cut comes with the board the server sends after it.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Package, Scale, Settings2 } from 'lucide-react'
import type { Release, ScopeBoard, ScopeImportance, SetScopeBody, Spec, SpecProjectDetail } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { saveSettings } from '../../settings/merge-settings'
import { formatDate } from '../../format'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { byTitle } from '../by-name'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { FoundCount, LineSearch, SEARCH_CHARS, useHasSearch } from '../components/ListSearch'
import { SPECS_FILTER_SELECT } from '../components/specs-styles'
import { SELECT } from '../demands/parts'
import { useProjectEventsOf } from '../design-docs/links-store'
import { useNewScreens } from '../hooks/useNewScreens'
import { useWordsInAddress } from '../hooks/useInAddress'
import { useOneAction } from '../hooks/useOneAction'
import { useProjectSpecs, type SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { placeHref, releasePath, releasesPath, scopePath, specPath } from '../paths'
import { ChangeDialog, MoveDialog, ScopeSettingsDialog } from './dialogs'
import { boardIn, COLUMN_KEYS, columnOf, columnsOf, foundOn, namesOf, queryOf, scopeProblem, type BoardOf, type ScopeCard, type ScopeProblem } from './model'
import { ScopeColumns } from './ScopeBoard'
import { CutPanel, PlanPanel, PlanToggle } from './ScopePlanPanel'

type PlannedRelease = Pick<Release, 'id' | 'name'>

/** What can change a board: what is decided (on the page Goals too), the text it is decided about, what a release takes, and the items made of it. */
const BOARD_EVENTS: ReadonlySet<string> = new Set(['scope.changed', 'goals.changed', 'document.changed', 'document.restored', 'spec.changed', 'release.changed', 'work_item.changed', 'work_items.bulk_updated'])

/** The project's planned releases; an empty list while releases are switched off, and when they could not be read (`failed`). Null while they are read. */
function usePlannedReleases(orgId: string, projectId: string, client: SpecsClient): { items: readonly PlannedRelease[] | null; failed: boolean; reload(): void } {
  const isOn = useFlag('specs.releases', orgId)
  const [read, setRead] = useState<{ items: readonly PlannedRelease[] | null; failed: boolean }>({ items: null, failed: false })
  const [round, setRound] = useState(0)
  useEffect(() => {
    if (!isOn) return setRead({ items: [], failed: false })
    let current = true
    void (async () => {
      const found: PlannedRelease[] = []
      let cursor: string | null = null
      do {
        const page: { items: Release[]; nextCursor: string | null } = await client.call('specs.releases.list', { params: { orgId, projectId }, query: { state: 'planned', limit: 100, ...(cursor ? { cursor } : {}) } })
        found.push(...page.items)
        cursor = page.nextCursor
      } while (cursor && found.length < 1_000)
      return found
    })().then(
      (found) => current && setRead({ items: found, failed: false }),
      // the specs are still there to choose from, and the page says that the releases are missing
      (error: unknown) => current && setRead((now) => (now.items === null || now.failed ? { items: [], failed: scopeProblem(error).retryable === true } : now)),
    )
    return () => {
      current = false
    }
  }, [client, isOn, orgId, projectId, round])
  return { ...read, reload: useCallback(() => setRound((n) => n + 1), []) }
}

const valueOf = (of: BoardOf) => `${of.type}:${of.id}`

/** Which board is open: the planned releases, then the specs. `quiet`: on the line above the board of the new screens. */
export function BoardPicker({ of, title, releases, specs, quiet = false, onChoose }: { of: BoardOf | null; title: string | null; releases: readonly PlannedRelease[]; specs: ReadonlyArray<Pick<Spec, 'id' | 'title'>>; quiet?: boolean; onChoose(of: BoardOf): void }) {
  const { t } = useTranslation()
  const id = useId()
  const isListed = of === null || (of.type === 'spec' ? specs : releases).some((x) => x.id === of.id)
  return (
    <div className={`flex min-w-0 items-center gap-2 ${quiet ? '' : 'flex-wrap'}`}>
      <label htmlFor={id} className={`text-label-sm font-medium ${quiet ? 'max-sm:sr-only' : ''}`}>{t('specs.scope.of')}</label>
      <select
        id={id}
        className={quiet ? `${SPECS_FILTER_SELECT} max-w-full min-w-0 border-[color:var(--border-control)] sm:max-w-80 pointer-coarse:min-h-11` : SELECT}
        value={of ? valueOf(of) : ''}
        onChange={(event) => {
          const [type, chosen] = event.target.value.split(':') as [BoardOf['type'], string]
          onChoose({ type, id: chosen })
        }}
        data-scope-of=""
      >
        {/* one that is not in the lists: it is gone, or there are too many to list */}
        {!isListed && <option value={valueOf(of)}>{title ?? t('specs.scope.ofUnknown')}</option>}
        {releases.length > 0 && (
          <optgroup label={t('specs.scope.ofReleases')}>
            {releases.map((r) => <option key={r.id} value={`release:${r.id}`}>{r.name}</option>)}
          </optgroup>
        )}
        {specs.length > 0 && (
          <optgroup label={t('specs.scope.ofSpecs')}>
            {byTitle(specs).map((s) => <option key={s.id} value={`spec:${s.id}`}>{s.title}</option>)}
          </optgroup>
        )}
      </select>
    </div>
  )
}

interface Moving {
  importance: ScopeImportance | null
  /** The first read of the board that has the change in it; null while it is being saved. */
  since: number | null
}

type State = { status: 'loading' } | { status: 'ready'; board: ScopeBoard } | { status: 'error'; error: unknown }
type Dialog = { kind: 'move' | 'change'; key: string } | null

interface BoardProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  of: BoardOf
  /** Each board that was read, for what stands above it. */
  onBoard(board: ScopeBoard): void
  /** The new screens: the days and the cut stand behind this button of the line above the board, and the settings in the page's menu. */
  plan: { id: string; isOpen: boolean } | null
  isSetting: boolean
  onSetting(open: boolean): void
  /** The cards with the words that are looked for; null: all. */
  found: ReadonlySet<string> | null
}

const maySet = (board: ScopeBoard, project: SpecProjectDetail) => board.enabled && board.requirements.length > 0 && project.allowed.includes('project.manage')
const mayChange = (board: ScopeBoard, project: SpecProjectDetail) => board.enabled && project.allowed.includes('document.edit')

function Board({ org, project, client, of, onBoard, plan, isSetting, onSetting, found }: BoardProps) {
  const { t } = useTranslation()
  const { orgId } = org
  const [state, setState] = useState<State>({ status: 'loading' })
  const [moving, setMoving] = useState<ReadonlyMap<string, Moving>>(new Map())
  const [dialog, setDialog] = useState<Dialog>(null)
  const [problem, setProblem] = useState<ScopeProblem | null>(null)
  const [said, setSaid] = useState('')
  /** The card that gets the focus; `always`: it was just moved by hand, else only if nothing else has it. */
  const [goTo, setGoTo] = useState<{ key: string; always: boolean } | null>(null)
  const reads = useRef(0)
  const area = useRef<HTMLDivElement>(null)
  const params = useMemo(() => ({ orgId, projectId: project.id }), [orgId, project.id])
  const { type, id: ofId } = of

  /** The board as read number `read` had it; the moves it has in it are no longer on their way. */
  const show = useCallback((board: ScopeBoard, read: number) => {
    setState({ status: 'ready', board })
    setMoving((now) => ([...now.values()].some((m) => m.since !== null && m.since <= read) ? new Map([...now].filter(([, m]) => m.since === null || m.since > read)) : now))
  }, [])
  const load = useCallback(async () => {
    const mine = ++reads.current
    try {
      const board = await client.call('specs.scope.get', { params, query: queryOf({ type, id: ofId }) })
      if (mine === reads.current) show(board, mine)
    } catch (error) {
      if (mine !== reads.current) return
      const what = scopeProblem(error)
      setState((now) => (now.status === 'ready' && !what.gone && !what.notAllowed ? now : { status: 'error', error }))
      setProblem(what)
    }
  }, [client, params, type, ofId, show])
  useEffect(() => {
    void load()
    return () => {
      reads.current += 1
    }
  }, [load])
  const board = state.status === 'ready' ? state.board : null
  useEffect(() => {
    if (board) onBoard(board)
  }, [board, onBoard])
  useProjectEventsOf(orgId, project.id, (event) => BOARD_EVENTS.has(event.type), () => void load())

  const columns = useMemo(() => (board ? columnsOf(board, new Map([...moving].map(([key, m]) => [key, m.importance]))) : []), [board, moving])

  // an effect, because a dialog that is still open keeps the focus from the page behind it; again whenever the cards are put anew: a board that was read, a move that was refused
  useEffect(() => {
    if (goTo && (goTo.always || isFocusLost())) area.current?.querySelector<HTMLElement>(`[data-scope-key="${CSS.escape(goTo.key)}"]`)?.focus()
    if (goTo?.always) setGoTo({ key: goTo.key, always: false })
  }, [goTo, columns])
  useEffect(() => {
    if (!goTo) return
    const elsewhere = (event: FocusEvent) => {
      if (!(event.target instanceof Element && event.target.closest(`[data-scope-key="${CSS.escape(goTo.key)}"]`))) setGoTo(null)
    }
    document.addEventListener('focusin', elsewhere)
    return () => document.removeEventListener('focusin', elsewhere)
  }, [goTo])

  const names = useMemo(() => (board ? namesOf(board, t) : new Map()), [board, t])
  const cut = useOneAction<ScopeProblem>((error) => {
    const what = scopeProblem(error)
    if (what.stale) void load()
    return what
  })

  if (state.status === 'loading') return <SkeletonRows rows={5} label={t('specs.scope.loading')} />
  if (state.status === 'error' || !board) {
    return (
      <div className="flex min-w-0 flex-col items-start gap-2">
        <SpecsProblemNotice problem={problem} {...(problem?.retryable ? { onRetry: () => void load() } : {})} />
        {problem?.frozen && <ShellLink href={releasePath(org.slug, project.key, of.id, 'scope')} className="rounded-sm text-label-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-scope-frozen-link="">{t('specs.scope.frozen.open')}</ShellLink>}
      </div>
    )
  }

  const editable = mayChange(board, project)
  const slugs = new Map(board.specs.map((s) => [s.id, s.slug]))
  const hrefOf = ({ requirement: r }: ScopeCard) => placeHref(specPath(org.slug, project.key, slugs.get(r.specId) ?? '', 'requirements'), r.anchor)
  const byKey = (key: string) => board.requirements.find((r) => r.key === key)
  const nameOf = (key: string) => names.get(key)?.full ?? ''

  /** The board in the answer of a change: newer than every read that began before it. */
  const answered = (next: ScopeBoard) => {
    show(next, ++reads.current)
    setProblem(null)
  }
  const move = async (key: string, importance: ScopeImportance | null) => {
    const r = byKey(key)
    const was = moving.has(key) ? moving.get(key)!.importance : r?.importance
    if (!r || was === undefined || was === importance) return
    const now = (m: Moving | null) =>
      setMoving((all) => {
        const next = new Map(all)
        if (m) next.set(key, m)
        else next.delete(key)
        return next
      })
    now({ importance, since: null })
    setProblem(null)
    try {
      await client.call('specs.scope.set', { params, body: { documentId: r.documentId, anchor: r.anchor, title: r.title, set: { importance }, was: { importance: was } } })
      // the next read, which `load` begins right away, is the first with the change in it
      now({ importance, since: reads.current + 1 })
      setSaid(t('specs.scope.said.moved', { name: nameOf(key), column: t(COLUMN_KEYS[columnOf(importance)]) }))
      void load()
    } catch (error) {
      now(null)
      const what = scopeProblem(error)
      setProblem(what)
      if (what.stale) void load()
    }
  }
  const save = async (key: string, body: SetScopeBody) => {
    await client.call('specs.scope.set', { params, body })
    setDialog(null)
    setProblem(null)
    setGoTo({ key, always: true })
    setSaid(t('specs.scope.said.changed', { name: nameOf(key) }))
    void load()
  }
  const close = () => {
    const key = dialog?.key ?? null
    setDialog(null)
    if (key) setGoTo({ key, always: false })
  }
  const opened = dialog ? columns.flatMap((c) => [...c.cards, ...c.apart]).find((c) => c.requirement.key === dialog.key)?.requirement : undefined

  const planned = (
    <>
      <PlanPanel
        board={board}
        editable={editable}
        names={names}
        releasesHref={releasesPath(org.slug, project.key)}
        onPlan={async (plan, was) => {
          answered(await client.call('specs.scope.setPlan', { params, body: { of: queryOf(of), plan, was } }))
          setSaid(t('specs.scope.said.plan'))
        }}
        onStale={() => void load()}
      />
      <CutPanel
        board={board}
        editable={editable && moving.size === 0}
        names={names}
        busy={cut.busy}
        problem={cut.problem}
        onTake={(takeAlso) => void cut.run(async () => {
          answered(await client.call('specs.scope.cut', { params, body: { action: 'take', of: queryOf(of), digest: board.digest, takeAlso } }))
          setSaid(t('specs.scope.said.cut'))
        })}
        onUndo={() => void cut.run(async () => {
          answered(await client.call('specs.scope.cut', { params, body: { action: 'undo', of: queryOf(of) } }))
          setSaid(t('specs.scope.said.undone'))
        })}
      />
    </>
  )

  return (
    <div ref={area} className={`flex min-w-0 flex-col ${plan ? 'gap-3' : 'gap-4'}`} data-scope-board={`${board.of.type}:${board.of.id}`}>
      <p className="sr-only" role="status" data-scope-said="">{said}</p>
      {!board.enabled && <Notice tone="info">{t('specs.scope.off')}</Notice>}
      {board.requirements.length === 0 ? (
        <ProjectEmpty icon={Scale} data-scope-empty="requirements"><p className="text-label-sm text-muted-foreground">{t(board.of.type === 'release' ? 'specs.scope.emptyRelease' : 'specs.scope.emptySpec')}</p></ProjectEmpty>
      ) : (
        <>
          {!plan && planned}
          {/* closed it stays, with what somebody typed there and did not save */}
          {plan && <div id={plan.id} hidden={!plan.isOpen} className="flex min-w-0 flex-col gap-3">{planned}</div>}
          {!plan && (
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <p className="min-w-0 text-label-sm text-foreground/70">{t(editable ? 'specs.scope.hint' : 'specs.scope.hintRead')}</p>
              {maySet(board, project) && <SecondaryButton onClick={() => onSetting(true)} data-scope-settings="">{t('specs.scope.settings.open')}</SecondaryButton>}
            </div>
          )}
          <SpecsProblemNotice problem={problem} {...(problem?.retryable ? { onRetry: () => { setProblem(null); void load() } } : {})} />
          <ScopeColumns
            columns={columns}
            names={names}
            found={found}
            editable={editable}
            saving={new Set([...moving].flatMap(([key, m]) => (m.since === null ? [key] : [])))}
            hrefOf={hrefOf}
            onMove={(card, importance) => void move(card.requirement.key, importance)}
            onMoveTo={(card) => setDialog({ kind: 'move', key: card.requirement.key })}
            onChange={(card) => setDialog({ kind: 'change', key: card.requirement.key })}
          />
        </>
      )}
      {dialog?.kind === 'move' && opened && (
        <MoveDialog
          key={dialog.key}
          requirement={opened}
          name={nameOf(dialog.key)}
          onMove={(importance) => {
            setDialog(null)
            setGoTo({ key: dialog.key, always: true })
            void move(dialog.key, importance)
          }}
          onClose={close}
        />
      )}
      {dialog?.kind === 'change' && opened && <ChangeDialog key={dialog.key} board={board} requirement={byKey(dialog.key) ?? opened} name={nameOf(dialog.key)} onSave={(body) => save(dialog.key, body)} onStale={() => void load()} onClose={close} />}
      {isSetting && maySet(board, project) && (
        <ScopeSettingsDialog
          settings={board.settings}
          onSave={async (settings, before) => {
            await saveSettings(settings, before, (next, expected) => client.call('specs.scope.setSettings', { params, body: { ...next, expected } }))
            onSetting(false)
            setSaid(t('specs.scope.said.settings'))
            void load()
          }}
          onClose={() => onSetting(false)}
        />
      )}
    </div>
  )
}

function Scope({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const id = useId()
  const named = boardIn(useShellSearch())
  const { snapshot: specs, store } = useProjectSpecs(org.orgId, project.id, client)
  const releases = usePlannedReleases(org.orgId, project.id, client)
  const isNew = useNewScreens()
  const [shown, setShown] = useState<{ of: string; board: ScopeBoard } | null>(null)
  const [isPlanOpen, setPlanOpen] = useState(false)
  const [isSetting, setSetting] = useState(false)
  useProjectEventsOf(org.orgId, project.id, (event) => event.type === 'release.changed', releases.reload)
  useProjectEventsOf(org.orgId, project.id, (event) => event.type === 'spec.changed', () => void store.refresh())
  const isListed = releases.items !== null && specs.status !== 'loading'
  const first: BoardOf | null = !isListed ? null : releases.items![0] ? { type: 'release', id: releases.items![0].id } : specs.items[0] ? { type: 'spec', id: specs.items[0].id } : null
  const of = named ?? first
  const at = of ? valueOf(of) : null
  const onBoard = useCallback((board: ScopeBoard) => at && setShown({ of: at, board }), [at])
  const board = shown !== null && shown.of === at ? shown.board : null
  const [words, setWords] = useWordsInAddress()
  const hasSearch = useHasSearch(board?.requirements.length ?? 0, words)
  const found = useMemo(() => (board ? foundOn(board, words, t) : null), [board, words, t])
  const date = board?.plan.until ? formatDate(board.plan.until, { timeZone: 'UTC' }) : null
  const picker = of && <BoardPicker of={of} title={board?.of.title ?? null} releases={releases.items ?? []} specs={specs.items} quiet={isNew} onChoose={(next) => navigateShell(scopePath(org.slug, project.key, next))} />
  // One of the two lists of the choice is missing: the page says which, or a person takes another board for theirs
  const missing = !isListed || !of ? null : releases.failed ? 'specs.scope.releasesMissing' : specs.status === 'error' && scopeProblem(specs.error).retryable ? 'specs.scope.specsMissing' : null
  const readAgain = () => {
    if (releases.failed) releases.reload()
    if (specs.status === 'error') void store.refresh()
  }
  return (
    <ProjectFrame
      orgSlug={org.slug}
      project={project}
      current="scope"
      own={{
        fact: date ? t(of?.type === 'release' ? 'specs.scope.line.planned' : 'specs.scope.line.readyBy', { date }) : t('specs.scope.fact'),
        entries: [
          board !== null && maySet(board, project) && { id: 'settings', label: t('specs.scope.settings.open'), icon: Settings2, data: { 'data-scope-settings': '' }, onSelect: () => setSetting(true) },
          of?.type === 'release' && { id: 'releases', label: t('specs.project.tabs.releases'), icon: Package, href: releasesPath(org.slug, project.key) },
        ],
      }}
    >
      <section className={`flex min-w-0 flex-col ${isNew ? 'gap-3' : 'gap-4'}`} aria-labelledby={`${id}-title`} data-scope="">
        {isNew ? (
          <h2 id={`${id}-title`} className="sr-only">{t('specs.scope.title')}</h2>
        ) : (
          <div className="specs-intro flex min-w-0 flex-col gap-1">
            <h2 id={`${id}-title`} className="text-xl font-semibold tracking-tight">{t('specs.scope.title')}</h2>
            <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.scope.intro')}</p>
          </div>
        )}
        {!isNew && picker}
        {isNew && picker && (
          <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-3" data-scope-line-above="">
            {picker}
            {board !== null && board.requirements.length > 0 && <PlanToggle board={board} panel={`${id}-plan`} isOpen={isPlanOpen} onToggle={() => setPlanOpen((now) => !now)} />}
            {board !== null && board.requirements.length > 0 && hasSearch && <LineSearch id={`${id}-q`} label={t('specs.scope.search')} placeholder={t('specs.scope.search')} value={words} maxLength={SEARCH_CHARS} onChange={(event) => setWords(event.target.value)} data-scope-search="" />}
            <FoundCount found={found ? found.size : null} />
            {board !== null && board.requirements.length > 0 && (
              <p className={`min-w-0 text-label-sm text-foreground/70 ${mayChange(board, project) ? 'max-lg:hidden' : ''}`} data-scope-hint="">{t(mayChange(board, project) ? 'specs.scope.hint' : 'specs.scope.hintRead')}</p>
            )}
          </div>
        )}
        {missing && (
          <div className="flex flex-wrap items-center gap-2" data-scope-missing="">
            <Notice>{t(missing)}</Notice>
            <SecondaryButton onClick={readAgain}>{t('specs.project.retry')}</SecondaryButton>
          </div>
        )}
        {of ? (
          <Board key={at} org={org} project={project} client={client} of={of} onBoard={onBoard} plan={isNew ? { id: `${id}-plan`, isOpen: isPlanOpen } : null} isSetting={isSetting} onSetting={setSetting} found={found} />
        ) : !isListed ? (
          <SkeletonRows rows={5} label={t('specs.scope.loading')} />
        ) : specs.status === 'error' ? (
          <SpecsProblemNotice problem={scopeProblem(specs.error)} onRetry={readAgain} />
        ) : (
          <ProjectEmpty icon={Scale} data-scope-empty="specs"><p className="text-label-sm text-muted-foreground">{t('specs.scope.emptyProject')}</p></ProjectEmpty>
        )}
      </section>
    </ProjectFrame>
  )
}

export default function ScopePage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <Scope key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
