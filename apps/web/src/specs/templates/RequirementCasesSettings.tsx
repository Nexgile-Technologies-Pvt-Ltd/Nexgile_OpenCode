/**
 * The cases that every requirement goes through, beside the template of a feature (DPH-3): switch one off, put them in
 * another order, write one anew, add own ones, take a deleted one back, and give the whole list to the organisation.
 *
 * - **Each press is saved at once**, and shown before the answer. Presses that come while one is saved are sent together
 *   after it. When the server says no, the list is again as it was, with the reason and Try again.
 * - **Somebody else changed it meanwhile** (409): their list is shown, and this person is told to look and press again. Words
 *   that stand in the dialog stay there.
 * - **Moving**: with the mouse, a pen or a finger at the grip; with the arrow keys, Home and End on it; or from the menu.
 * - Everybody of the project reads the list; the names show their question. Who may not change it sees no control for it.
 *
 * It is not there while the switch `specs.full_depth` is off.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { DndContext, closestCenter, useDraggable, useDroppable, type DragEndEvent } from '@dnd-kit/core'
import { ArrowDown, ArrowUp, GripVertical, Pencil, Plus, Trash2, Undo2 } from 'lucide-react'
import { createIdempotencyKey, memberAllows, REQUIREMENT_CASE_LIMITS, type RequirementCase, type RequirementCaseList, type SpecProjectDetail } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SettingsSwitch } from '../../settings/components/SettingsSwitch'
import { useFlagOffByDefault } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useStable } from '../../shell/use-stable'
import { useBoardSensors } from '../components/board-pointer'
import { RowMenu, useRowMenu, type RowAction } from '../components/ListRow'
import { useWhoCan } from '../components/only-read'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import { useAnswerOrder } from '../hooks/answer-order'
import { useChangedSettings } from '../hooks/use-changed-settings'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { projectAllows } from '../permissions'
import type { SpecsProblem } from '../specs-errors'
import {
  CASE_FIELD_CHARS,
  caseFaults,
  casesProblem,
  EMPTY_CASE,
  entriesOf,
  formOfCase,
  isStaleList,
  movedTo,
  ownCount,
  placeOfKey,
  reworded,
  switched,
  whoseList,
  withOurWords,
  withOwn,
  without,
  type CaseField,
  type CaseForm,
  type CasesScope,
} from './requirement-cases'

type State = { status: 'loading' } | { status: 'error'; problem: SpecsProblem } | { status: 'ready'; list: RequirementCaseList }
/** `id` null: a new one. */
type Open = { what: 'case'; id: string | null } | { what: 'give-up' } | { what: 'give-to-org' }

export interface RequirementCasesSettingsProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  scope?: CasesScope
  onNotAllowed?(): void
}

export function RequirementCasesSettings(props: RequirementCasesSettingsProps) {
  const isOn = useFlagOffByDefault('specs.full_depth', props.org.orgId) === 'on'
  // another list begins with nothing of the last one
  return isOn ? <CasesCard key={`${props.project.id} ${props.scope ?? 'project'}`} {...props} /> : null
}

function CasesCard({ org, project, client, scope = 'project', onNotAllowed: tellNotAllowed }: RequirementCasesSettingsProps) {
  const { t } = useTranslation()
  const who = useWhoCan()
  const id = useId()
  const orgId = org.orgId
  const projectId = project.id
  const orgAdmin = memberAllows(org, 'specs.manage')
  const mayChange = scope === 'org' ? orgAdmin : projectAllows(project, 'project.manage')
  const onNotAllowed = useStable(() => tellNotAllowed?.())
  const [state, setState] = useState<State>({ status: 'loading' })
  const order = useAnswerOrder()
  /** The list as this person wants it, while it is not saved. */
  const [wanted, setWanted] = useState<readonly RequirementCase[] | null>(null)
  const [problem, setProblem] = useState<(SpecsProblem & { again?: readonly RequirementCase[] }) | null>(null)
  const [done, setDone] = useState<{ key: string; name?: string; back?: string } | null>(null)
  const [told, setTold] = useState('')
  const [open, setOpen] = useState<Open | null>(null)

  const read = useCallback(
    () => (scope === 'org' ? client.call('specs.orgRequirementCases.get', { params: { orgId } }) : client.call('specs.requirementCases.get', { params: { orgId, projectId } })),
    [client, orgId, projectId, scope],
  )
  const put = (list: RequirementCaseList, cases: readonly RequirementCase[]) => {
    const body = { version: list.version, cases: entriesOf(cases) }
    return scope === 'org' ? client.call('specs.orgRequirementCases.put', { params: { orgId }, body }) : client.call('specs.requirementCases.put', { params: { orgId, projectId }, body })
  }
  const failed = useCallback(
    (error: unknown): SpecsProblem => {
      const found = casesProblem(error)
      if (found.notAllowed) onNotAllowed()
      return found
    },
    [onNotAllowed],
  )

  /** The list that the server has, as this page knows it: a press right after an answer must not wait for the next drawing. */
  const saved = useRef<RequirementCaseList | null>(null)
  const show = useCallback((list: RequirementCaseList) => {
    saved.current = list
    setState({ status: 'ready', list })
  }, [])
  const load = useCallback(async () => {
    const counts = order.ask()
    try {
      const list = await read()
      if (counts()) show(list)
    } catch (error) {
      const problem = failed(error)
      // what is on the screen stays when only a later read fails
      setState((now) => (now.status === 'ready' ? now : { status: 'error', problem }))
    }
  }, [failed, order, read, show])
  useEffect(() => void load(), [load])

  const next = useRef<readonly RequirementCase[] | null>(null)
  const running = useRef<Promise<SpecsProblem | null> | null>(null)
  useChangedSettings(orgId, projectId, ['specs.requirement_cases.'], () => {
    // an answer that is on its way knows better
    if (!running.current) void load()
  })

  /** Sends what is wanted, one request at a time. Answers the problem, or null once it is saved. */
  const send = (cases: readonly RequirementCase[]): Promise<SpecsProblem | null> => {
    next.current = cases
    setWanted(cases)
    // the request on its way takes it along afterwards
    running.current ??= sendAll(cases).finally(() => { running.current = null })
    return running.current
  }
  const sendAll = async (cases: readonly RequirementCase[]): Promise<SpecsProblem | null> => {
    setProblem(null)
    try {
      while (next.current) {
        const now = next.current
        next.current = null
        const list = await put(saved.current!, now)
        order.changed()
        show(list)
      }
      setWanted(null)
      return null
    } catch (error) {
      const lost = next.current ?? cases
      next.current = null
      const found = failed(error)
      if (isStaleList(error)) await load()
      setWanted(null)
      setDone(null)
      setProblem({ ...found, ...(found.retryable || found.unanswered ? { again: lost } : {}) })
      return found
    }
  }

  // ── the focus goes with a case that moves, and to a neighbour of one that is gone ──
  const card = useRef<HTMLElement>(null)
  const focusNext = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (!focusNext.current) return
    const place = card.current?.querySelector<HTMLElement>(focusNext.current)
    focusNext.current = null
    place?.focus({ preventScroll: false })
  })

  // what went wrong, and the way back of a deleted case, stand under a list that can be longer than the window
  const notices = useRef<HTMLDivElement>(null)
  const back = done?.back
  useEffect(() => {
    if (problem || back) notices.current?.scrollIntoView({ block: 'nearest' })
  }, [problem, back])

  const sensors = useBoardSensors()

  if (state.status === 'loading') return <CardFrame id={id}><SkeletonRows rows={8} label={t('specs.project.cases.loading')} /></CardFrame>
  if (state.status === 'error') return <CardFrame id={id}><SpecsProblemNotice problem={state.problem} onRetry={() => { setState({ status: 'loading' }); void load() }} /></CardFrame>
  const { list } = state
  if (!list.enabled) return null
  const cases = wanted ?? list.cases
  const whose = whoseList(list, scope)
  const isFull = ownCount(cases) >= REQUIREMENT_CASE_LIMITS.own

  const change = (to: readonly RequirementCase[], said: typeof done = null) => {
    if (to === cases) return
    setDone(said)
    void send(to)
  }
  const move = (one: RequirementCase, to: number, back: string) => {
    const moved = movedTo(cases, one.id, to)
    if (moved === cases) return
    focusNext.current = `[data-case="${one.id}"] ${back}`
    setTold(t('specs.project.cases.moved', { name: one.name, place: moved.findIndex((x) => x.id === one.id) + 1, count: moved.length }))
    change(moved)
  }
  const remove = (one: RequirementCase) => {
    const at = cases.findIndex((x) => x.id === one.id)
    const beside = cases[at + 1] ?? cases[at - 1]
    focusNext.current = beside ? `[data-case="${beside.id}"] [data-case-open]` : '[data-case-add]'
    change(without(cases, one.id), { key: 'specs.project.cases.deletedNow', name: one.name, back: one.id })
  }
  const takeBack = (caseId: string) => {
    const gone = list.deleted.find((x) => x.id === caseId)
    if (!gone) return
    focusNext.current = `[data-case="${caseId}"] [data-case-open]`
    change(withOwn(cases, caseId, gone), { key: 'specs.project.cases.takenBack', name: gone.name })
  }
  const actionsOf = (one: RequirementCase, at: number): RowAction[] => [
    { id: 'edit', label: t('specs.project.cases.edit'), icon: Pencil, run: () => setOpen({ what: 'case', id: one.id }) },
    ...(at > 0 ? [{ id: 'up', label: t('specs.project.cases.up'), icon: ArrowUp, run: () => move(one, at - 1, '[data-row-menu]') }] : []),
    ...(at < cases.length - 1 ? [{ id: 'down', label: t('specs.project.cases.down'), icon: ArrowDown, run: () => move(one, at + 1, '[data-row-menu]') }] : []),
    ...(one.isReworded ? [{ id: 'ours', label: t('specs.project.cases.ourWords'), icon: Undo2, run: () => change(withOurWords(cases, one.id)) }] : []),
    ...(one.isOwn ? [{ id: 'delete', label: t('specs.project.cases.delete'), icon: Trash2, danger: true, apart: true, run: () => remove(one) }] : []),
  ]

  const opened = open?.what === 'case' ? (open.id === null ? null : cases.find((x) => x.id === open.id)) : undefined
  return (
    <CardFrame
      id={id}
      cardRef={card}
      add={mayChange && (
        <SecondaryButton className="min-h-9 gap-1.5 !px-3 text-label-sm" onClick={() => setOpen({ what: 'case', id: null })} disabled={isFull} aria-describedby={isFull ? `${id}-full` : undefined} data-case-add="">
          <Plus aria-hidden="true" className="size-4 shrink-0" />
          {t('specs.project.cases.add')}
        </SecondaryButton>
      )}
    >
      {isFull && mayChange && <p id={`${id}-full`} className="text-label-sm text-secondary">{t('specs.refusals.limits.ownCases', { max: REQUIREMENT_CASE_LIMITS.own })}</p>}
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        // the live line of this page says where a case went, for the mouse and the keys alike
        accessibility={{ announcements: { onDragStart: () => '', onDragOver: () => '', onDragEnd: () => '', onDragCancel: () => '' }, screenReaderInstructions: { draggable: '' } }}
        onDragEnd={({ active, over }: DragEndEvent) => {
          const one = cases.find((x) => x.id === active.id)
          if (one && over) move(one, cases.findIndex((x) => x.id === over.id), '[data-case-grip]')
        }}
      >
        <ol className="flex min-w-0 flex-col" aria-labelledby={`${id}-title`} data-cases-list="" data-cases-from={list.from}>
          {cases.map((one, at) => (
            <CaseRow
              key={one.id}
              one={one}
              at={at}
              count={cases.length}
              lang={one.isOwn ? undefined : list.language}
              scope={scope}
              hintId={`${id}-move`}
              actions={mayChange ? actionsOf(one, at) : null}
              onOpen={() => setOpen({ what: 'case', id: one.id })}
              onSwitch={(on) => change(switched(cases, one.id, on))}
              onMove={(to) => move(one, to, '[data-case-grip]')}
            />
          ))}
        </ol>
      </DndContext>
      {mayChange && <p id={`${id}-move`} hidden>{t('specs.project.cases.moveHint')}</p>}
      <p role="status" className="sr-only">{told}</p>

      <div ref={notices} aria-live="polite" className="scroll-mb-4 flex min-w-0 flex-col gap-2 empty:hidden">
        {done && (
          <Notice tone="info">
            <span className="wrap-anywhere">{t(done.key, { name: done.name })}</span>{' '}
            {done.back && list.deleted.some((x) => x.id === done.back) && (
              <button type="button" onClick={() => takeBack(done.back!)} className="rounded-sm font-medium text-accent underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent" data-case-undo="">{t('specs.project.cases.takeBack')}</button>
            )}
          </Notice>
        )}
        <SpecsProblemNotice problem={problem} sends {...(problem?.again ? { onRetry: () => void send(problem.again!) } : {})} />
      </div>

      <div className="flex min-w-0 flex-col items-start gap-2 text-label-sm" data-cases-whose={list.from}>
        <p className="text-secondary">{t(whose.key)}{!mayChange && <> {who(scope === 'org' ? 'specs.project.cases.readOnlyOrg' : 'specs.project.cases.readOnly')}</>}</p>
        {mayChange && (whose.giveUp || (scope === 'project' && orgAdmin && list.from === 'project')) && (
          <div className="flex flex-wrap gap-2">
            {scope === 'project' && orgAdmin && list.from === 'project' && <SecondaryButton onClick={() => setOpen({ what: 'give-to-org' })} disabled={wanted !== null} data-cases-give="">{t('specs.project.cases.give.open')}</SecondaryButton>}
            {whose.giveUp && <SecondaryButton onClick={() => setOpen({ what: 'give-up' })} disabled={wanted !== null} data-cases-give-up="">{t(whose.giveUp)}</SecondaryButton>}
          </div>
        )}
        {mayChange && list.deleted.length > 0 && (
          <details className="w-full min-w-0" data-cases-deleted={list.deleted.length}>
            <summary className="w-fit cursor-pointer rounded-sm py-1 text-secondary outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('specs.project.cases.deleted', { count: list.deleted.length })}</summary>
            <ul className="flex min-w-0 flex-col">
              {list.deleted.map((gone) => (
                <li key={gone.id} className="flex min-w-0 items-center justify-between gap-3 border-b border-border py-1.5 last:border-b-0">
                  <span className="min-w-0 wrap-anywhere" dir="auto">{gone.name}</span>
                  <SecondaryButton onClick={() => takeBack(gone.id)} disabled={isFull} aria-label={t('specs.project.cases.takeBackOf', { name: gone.name })} data-case-take-back={gone.id}>{t('specs.project.cases.takeBack')}</SecondaryButton>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>

      {open?.what === 'case' && opened !== undefined && (
        <CaseDialog
          one={opened}
          cases={cases}
          lang={opened && !opened.isOwn ? list.language : undefined}
          mayChange={mayChange}
          onClose={() => setOpen(null)}
          onSave={async (form, newId) => {
            const found = await send(opened ? reworded(cases, opened.id, form) : withOwn(cases, newId, form))
            if (found) {
              setProblem(null) // the dialog says it
              return found
            }
            setDone(opened ? null : { key: 'specs.project.cases.added', name: form.name.trim() })
            if (!opened) focusNext.current = `[data-case="${newId}"] [data-case-open]`
            setOpen(null)
            return null
          }}
        />
      )}
      {open?.what === 'give-up' && (
        <ConfirmDialog
          name="give-up-cases"
          title={t(whose.giveUp ?? 'specs.project.cases.giveUp.ours')}
          description={<p>{t(scope === 'org' ? 'specs.project.cases.giveUp.orgHint' : 'specs.project.cases.giveUp.hint')}</p>}
          confirmLabel={t(whose.giveUp ?? 'specs.project.cases.giveUp.ours')}
          busyLabel={t('specs.project.cases.saving')}
          describe={failed}
          onClose={() => setOpen(null)}
          onConfirm={async () => {
            const query = { version: saved.current!.version }
            try {
              show(scope === 'org' ? await client.call('specs.orgRequirementCases.reset', { params: { orgId }, query }) : await client.call('specs.requirementCases.reset', { params: { orgId, projectId }, query }))
            } catch (error) {
              if (isStaleList(error)) await load()
              throw error
            }
            setProblem(null)
            setDone({ key: 'specs.project.cases.giveUp.done' })
            setOpen(null)
          }}
        />
      )}
      {open?.what === 'give-to-org' && (
        <ConfirmDialog
          name="give-cases"
          title={t('specs.project.cases.give.title')}
          description={<p>{t('specs.project.cases.give.hint')}</p>}
          confirmLabel={t('specs.project.cases.give.confirm')}
          busyLabel={t('specs.project.cases.saving')}
          describe={failed}
          onClose={() => setOpen(null)}
          onConfirm={async () => {
            const now = await client.call('specs.orgRequirementCases.get', { params: { orgId } })
            await client.call('specs.orgRequirementCases.put', { params: { orgId }, body: { version: now.version, fromProjectId: projectId } })
            await load()
            setProblem(null)
            setDone({ key: 'specs.project.cases.give.done' })
            setOpen(null)
          }}
        />
      )}
    </CardFrame>
  )
}

function CardFrame({ id, add, cardRef, children }: { id: string; add?: ReactNode; cardRef?: Ref<HTMLElement>; children: ReactNode }) {
  const { t } = useTranslation()
  return (
    <section ref={cardRef} aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-raised p-4" data-requirement-cases="">
      <header className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
          <h3 id={`${id}-title`} className="text-label-lg font-semibold tracking-tight">{t('specs.project.cases.title')}</h3>
          <p className="text-label-sm text-secondary">{t('specs.project.cases.description')}</p>
        </div>
        {add}
      </header>
      {children}
    </section>
  )
}

const PRESS = 'outline-none focus-visible:ring-2 focus-visible:ring-accent'

function CaseRow({ one, at, count, lang, scope, hintId, actions, onOpen, onSwitch, onMove }: {
  one: RequirementCase
  at: number
  count: number
  lang: string | undefined
  scope: CasesScope
  hintId: string
  /** Null: this person only reads. */
  actions: readonly RowAction[] | null
  onOpen(): void
  onSwitch(on: boolean): void
  onMove(to: number): void
}) {
  const { t } = useTranslation()
  const drag = useDraggable({ id: one.id, disabled: !actions })
  const drop = useDroppable({ id: one.id, disabled: !actions })
  const { menu, beside, onContextMenu } = useRowMenu(!actions)
  const isOver = drop.isOver && drop.active?.id !== one.id
  /** The case comes from above, so it lands under this one. */
  const isUnder = isOver && (drop.active?.rect.current.initial?.top ?? 0) < (drop.rect.current?.top ?? 0)
  const onKeyDown = (event: KeyboardEvent) => {
    const to = event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ? null : placeOfKey(event.key, at, count)
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown' || event.key === 'Home' || event.key === 'End') event.preventDefault()
    if (to !== null) onMove(to)
  }
  return (
    <li
      ref={drop.setNodeRef}
      style={drag.transform ? { transform: `translate3d(0, ${Math.round(drag.transform.y)}px, 0)` } : undefined}
      className={`group/row relative flex min-h-9 min-w-0 items-center gap-2 border-b border-border last:border-b-0 ${drag.isDragging ? 'z-10 rounded-md bg-raised shadow-elev-2' : ''}`}
      onContextMenu={onContextMenu}
      data-case={one.id}
      data-case-on={one.on ? '' : undefined}
      data-case-own={one.isOwn ? '' : undefined}
    >
      {isOver && <span aria-hidden="true" className={`absolute inset-x-0 h-0.5 bg-accent ${isUnder ? '-bottom-px' : '-top-px'}`} data-case-lands="" />}
      {actions && (
        <button
          ref={drag.setNodeRef}
          type="button"
          {...drag.listeners}
          onKeyDown={onKeyDown}
          aria-label={t('specs.project.cases.grip', { name: one.name, place: at + 1, count })}
          aria-describedby={hintId}
          className={`flex h-8 w-5 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-secondary hover:text-foreground active:cursor-grabbing pointer-coarse:h-11 pointer-coarse:w-8 ${PRESS}`}
          data-case-grip=""
        >
          <GripVertical aria-hidden="true" className="size-4" />
        </button>
      )}
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 py-0.5">
        <button type="button" onClick={onOpen} className={`me-auto min-w-0 max-w-full rounded-sm py-1 text-start text-label-sm wrap-anywhere hover:underline hover:underline-offset-2 pointer-coarse:min-h-11 ${PRESS} ${one.on ? 'text-foreground' : 'text-secondary'}`} data-case-open="">
          <span dir="auto" lang={lang} data-case-name="">{one.name}</span>
          {one.isOwn && <> {t('specs.project.cases.ownMark')}</>}
        </button>
        {!one.on && <span className="text-label-sm text-secondary" data-case-off="">{t(scope === 'org' ? 'specs.project.cases.off' : 'specs.project.cases.offHere')}</span>}
      </span>
      {actions && (
        <>
          <RowMenu row={{ id: one.id, name: one.name, actions }} isBusy={false} tabIndex={0} menu={menu} beside={beside} onRun={(action) => void action.run?.()} />
          <SettingsSwitch checked={one.on} onChange={(event) => onSwitch(event.target.checked)} aria-label={one.name} data-case-switch="" />
        </>
      )}
    </li>
  )
}

const FIELDS: ReadonlyArray<{ field: CaseField; rows: number }> = [
  { field: 'name', rows: 1 },
  { field: 'question', rows: 2 },
  { field: 'example', rows: 2 },
  { field: 'notNeeded', rows: 2 },
]
const FIELD_KEYS: Record<CaseField, { label: string; hint: string | null }> = {
  name: { label: 'specs.project.cases.field.name', hint: 'specs.project.cases.field.nameHint' },
  question: { label: 'specs.project.cases.field.question', hint: 'specs.project.cases.field.questionHint' },
  example: { label: 'specs.project.cases.field.example', hint: 'specs.project.cases.field.exampleHint' },
  notNeeded: { label: 'specs.project.cases.field.notNeeded', hint: null },
}

/** The words of a case: to read, to write anew, or for a new one. */
function CaseDialog({ one, cases, lang, mayChange, onSave, onClose }: {
  /** Null: a new one. */
  one: RequirementCase | null
  cases: readonly RequirementCase[]
  lang: string | undefined
  mayChange: boolean
  onSave(form: CaseForm, newId: string): Promise<SpecsProblem | null>
  onClose(): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const [form, setForm] = useState<CaseForm>(() => (one ? formOfCase(one) : EMPTY_CASE))
  const [tried, setTried] = useState(0)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const running = useRef(false)
  /** The id of a new case is made once, so that a second press after a lost answer adds no second one. */
  const newId = useRef(createIdempotencyKey())
  const area = useRef<HTMLDivElement>(null)
  const faults = caseFaults(form, cases, one?.id ?? newId.current)
  const isSame = one !== null && JSON.stringify(form) === JSON.stringify(formOfCase(one))
  useEffect(() => {
    if (tried > 0) area.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [tried])

  async function save() {
    if (running.current || !mayChange) return
    if (isSame) return onClose()
    if (Object.keys(faults).length > 0) return setTried((n) => n + 1)
    running.current = true
    setBusy(true)
    setProblem(null)
    const found = await onSave(form, newId.current)
    running.current = false
    if (!found) return
    setProblem(found)
    setBusy(false)
  }

  return (
    <SettingsDialog
      name="requirement-case"
      wide
      scrollBody
      busy={busy}
      title={one ? (mayChange ? t('specs.project.cases.editTitle', { name: one.name }) : <span dir="auto" lang={lang}>{one.name}</span>) : t('specs.project.cases.add')}
      description={one ? undefined : <p>{t('specs.project.cases.addIntro')}</p>}
      onClose={onClose}
      onSubmit={() => void save()}
      actions={mayChange ? (
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || isSame} data-case-save="">{t(busy ? 'specs.project.cases.saving' : one ? 'specs.project.cases.save' : 'specs.project.cases.addNow')}</PrimaryButton>
        </>
      ) : <SecondaryButton onClick={onClose}>{t('specs.project.cases.close')}</SecondaryButton>}
    >
      {mayChange ? (
        <div ref={area} className="flex min-w-0 flex-col gap-4">
          <SpecsProblemNotice problem={problem} />
          {FIELDS.map(({ field, rows }) => {
            const fault = tried > 0 || (form[field] !== '' && faults[field]?.key === 'specs.project.cases.tooLong') ? faults[field] : undefined
            const { label, hint } = FIELD_KEYS[field]
            const props = {
              id: `${id}-${field}`,
              value: form[field],
              disabled: busy,
              dir: 'auto' as const,
              lang,
              // a little room past the limit, so that pasted words are seen and refused, not cut
              maxLength: CASE_FIELD_CHARS[field] * 4,
              'aria-invalid': fault ? (true as const) : undefined,
              'aria-describedby': [fault ? `${id}-${field}-fault` : '', hint ? `${id}-${field}-hint` : ''].filter(Boolean).join(' ') || undefined,
              'data-case-field': field,
            }
            return (
              <div key={field} className="flex min-w-0 flex-col gap-1">
                <label htmlFor={props.id} className="text-label-sm font-medium">{t(label)}{(field === 'example' || field === 'notNeeded') && <span className="font-normal text-secondary"> {t('specs.project.cases.field.optional')}</span>}</label>
                {rows === 1
                  ? <input {...props} autoComplete="off" onChange={(event) => setForm({ ...form, [field]: event.target.value })} className={SPECS_FIELD} />
                  : <textarea {...props} rows={rows} onChange={(event) => setForm({ ...form, [field]: event.target.value })} className={`${SPECS_FIELD} py-2`} />}
                {fault && <p id={`${id}-${field}-fault`} role="alert" className="text-label-sm text-destructive">{t(fault.key, fault.values)}</p>}
                {hint && <p id={`${id}-${field}-hint`} className="text-label-sm text-secondary">{t(hint)}</p>}
              </div>
            )
          })}
        </div>
      ) : (
        <dl className="flex min-w-0 flex-col gap-3 text-label-sm">
          {FIELDS.filter(({ field }) => field !== 'name' && form[field] !== '').map(({ field }) => (
            <div key={field} className="flex min-w-0 flex-col gap-0.5">
              <dt className="font-medium">{t(FIELD_KEYS[field].label)}</dt>
              <dd className="text-secondary wrap-anywhere" dir="auto" lang={lang} data-case-words={field}>{form[field]}</dd>
            </div>
          ))}
        </dl>
      )}
    </SettingsDialog>
  )
}
