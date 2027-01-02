/**
 * SRC-15: **Confidentiality labels** on the organisation's Knowledge page: the labels that its sources send and its own, and
 * what each lets happen to a file. Owners and Admins decide; everybody else reads the rules. Labels that nobody decided on
 * stand first.
 *
 * A rule is chosen in the row's own form and holds from **Save** on. One that takes text and files away says of how many, and
 * asks once more.
 */
import { unlessGone } from '../specs-errors'
import { SPECS_LINK_ACTION as LINK } from '../components/specs-styles'
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, Tag } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { KNOWLEDGE_LABEL_NAME_MAX_CHARS, KNOWLEDGE_LABEL_RULES, type KnowledgeLabel, type KnowledgeLabelCreateBody, type KnowledgeLabelDefaultRule, type KnowledgeLabelSettingsBody, type KnowledgeLabelUpdateBody, type KnowledgeLabelList, type KnowledgeLabelRule, type PlatformClient } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../format'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { SettingsLoading } from '../../settings/components/SettingsLoading'
import { useFlag } from '../../shell/flags'
import { SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import { useOpened } from '../../shell/opened'
import type { SpecsProblem } from '../specs-errors'
import { DEFAULTS, inOrder, isSameRule, isWhole, KNOWLEDGE_LABELS_FLAG, LABEL_SEARCH_FROM, labelName, labelProblem, LABELS_ANCHOR, ORIGINS, placeAfterMove, ruleBody, RULES, takesContents, undecidedOf, type LabelDraft } from './label-model'
import { useFocusWhenFree } from './useRowForm'
import './knowledge-labels.css'
import { holdsWords } from '../../shell/find-words'

const ICON_BUTTON = 'inline-flex size-7 items-center justify-center rounded-md border border-border disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

export type LabelsClient = Pick<PlatformClient, 'call'>
type Connections = KnowledgeLabelList['connections']

/** What a save came to: done, or why not, or of how many files it takes the contents. */
type Saved = { done: string } | { problem: SpecsProblem } | { takes: number }
type LabelSeen = Required<NonNullable<KnowledgeLabelUpdateBody['was']>>
type SendLabel = ReturnType<typeof useOpened<LabelSeen>>['send']
const seenOf = (label: KnowledgeLabel): LabelSeen => ({ name: label.name, rule: label.rule, connections: label.connections })

export interface KnowledgeLabelsProps {
  orgId: string
  client: LabelsClient
  /** A rule changed: the files say something else now. */
  onChanged?(): void
  /** How many labels wait for a decision of this person. */
  onUndecided?(count: number): void
}

export function KnowledgeLabels({ orgId, client, onChanged, onUndecided }: KnowledgeLabelsProps) {
  const { t } = useTranslation()
  const isOn = useFlag(KNOWLEDGE_LABELS_FLAG, orgId)
  const [list, setList] = useState<KnowledgeLabelList | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [announcement, setAnnouncement] = useState('')
  /** Why a change of a label failed that is not in the list any more, so its row cannot say it. */
  const [gone, setGone] = useState<SpecsProblem | null>(null)
  const goneNotice = useRef<HTMLParagraphElement>(null)
  useEffect(() => goneNotice.current?.focus(), [gone])
  const turn = useRef(0)
  const read = useCallback(async () => {
    const mine = ++turn.current
    try {
      const answer = await client.call('specs.knowledgeLabels.list', { params: { orgId } })
      if (mine !== turn.current) return
      setList(answer)
      setProblem(null)
      return answer
    } catch (error) {
      if (mine === turn.current) setProblem(labelProblem(error))
    }
  }, [client, orgId])
  useEffect(() => {
    void read()
    return () => void (turn.current += 1)
  }, [read])
  const waiting = list?.mayDecide ? undecidedOf(list.labels) : 0
  useEffect(() => onUndecided?.(waiting), [waiting, onUndecided])

  /** One change, then the list as it is now: another person may have changed it too. */
  const change = async (call: () => Promise<unknown>, done: string, label?: KnowledgeLabel): Promise<Saved> => {
    setGone(null)
    try {
      await call()
    } catch (error) {
      const takes = takesContents(error)
      if (takes !== null) return { takes }
      const now = await read()
      const why = labelProblem(error)
      if (label && now && !now.labels.some((l) => l.id === label.id)) setGone(why)
      return { problem: why }
    }
    await read()
    setAnnouncement(done)
    onChanged?.()
    return { done }
  }

  // nothing to say while labels are off and there are none, or to somebody who decides nothing
  if (list && list.labels.length === 0 && (!isOn || !list.mayDecide)) return null
  if (!list && !problem) return isOn ? <LabelsCard><SettingsLoading /></LabelsCard> : null
  if (!list) return isOn ? <LabelsCard><SpecsProblemNotice problem={problem!} onRetry={() => void read()} /></LabelsCard> : null
  return (
    <LabelsCard>
      <p role="status" className="sr-only" data-knowledge-labels-said="">{announcement}</p>
      {problem && <SpecsProblemNotice problem={problem} onRetry={() => void read()} />}
      {gone && <p ref={goneNotice} role="alert" tabIndex={-1} className="text-label-sm text-destructive focus-visible:outline-none" data-knowledge-label-gone="">{t(gone.key, gone.values)}</p>}
      {!isOn && list.mayDecide && <Notice tone="info">{t('specs.knowledge.labels.off')}</Notice>}
      <LabelList
        list={list}
        canAdd={isOn}
        onAdd={(body) => change(() => client.call('specs.knowledgeLabels.create', { params: { orgId }, body }), t('specs.knowledge.labels.done.added', { name: body.name }))}
        onChange={(label, body, send) => change(() => send((was) => client.call('specs.knowledgeLabels.update', { params: { orgId, labelId: label.id }, body: { ...body, was } })), t('specs.knowledge.labels.done.changed', { name: labelName(body.name ?? label.name, t) }), label)}
        onMove={(label, position) => change(() => client.call('specs.knowledgeLabels.update', { params: { orgId, labelId: label.id }, body: { position } }), t('specs.knowledge.labels.done.moved', { name: labelName(label.name, t) }), label)}
        onDelete={(label) => change(() => unlessGone(client.call('specs.knowledgeLabels.delete', { params: { orgId, labelId: label.id } })), t('specs.knowledge.labels.done.deleted', { name: label.name }), label)}
        onSettings={(body) => change(() => client.call('specs.knowledgeLabels.settings', { params: { orgId }, body }), t('specs.knowledge.labels.done.settings'))}
      />
    </LabelsCard>
  )
}

function LabelsCard({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  return (
    <SettingsCard icon={Tag} id={LABELS_ANCHOR} title={t('specs.knowledge.labels.title')} subtitle={t('specs.knowledge.labels.intro')}>
      {children}
    </SettingsCard>
  )
}

/** Above the files, for whom it is to decide: labels came for which nobody made a rule. */
export function UndecidedLabels({ count }: { count: number }) {
  const { t } = useTranslation()
  if (count === 0) return null
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-md border border-info/40 bg-foreground/[0.03] px-3 py-2 text-label-sm" data-knowledge-labels-undecided={count}>
      <span className="min-w-0 flex-1 basis-48 break-words">{t('specs.knowledge.labels.undecided', { count })}</span>
      <SecondaryButton
        onClick={() => {
          const heading = document.getElementById(LABELS_ANCHOR)
          if (!heading) return
          heading.tabIndex = -1
          heading.scrollIntoView({ block: 'start' })
          heading.focus({ preventScroll: true })
        }}
      >
        {t('specs.knowledge.labels.decideNow')}
      </SecondaryButton>
    </div>
  )
}

export interface LabelListProps {
  list: KnowledgeLabelList
  /** While the switch is off, no label is added. */
  canAdd: boolean
  onAdd(body: KnowledgeLabelCreateBody): Promise<Saved>
  /** `send` says with it what the person saw of the label. */
  onChange(label: KnowledgeLabel, body: KnowledgeLabelUpdateBody, send: SendLabel): Promise<Saved>
  onMove(label: KnowledgeLabel, position: number): Promise<Saved>
  onDelete(label: KnowledgeLabel): Promise<Saved>
  onSettings(body: KnowledgeLabelSettingsBody): Promise<Saved>
}

/** The list once read (tested on its own: `knowledge-labels.test.tsx`). */
export function LabelList({ list, canAdd, ...on }: LabelListProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const [search, setSearch] = useState('')
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState(false)
  const add = useRef<HTMLButtonElement>(null)
  const focusAdd = useFocusWhenFree(busy, () => add.current)
  const labels = inOrder(list.labels)
  const hasSearch = labels.length >= LABEL_SEARCH_FROM
  const wanted = hasSearch ? search.trim() : ''
  const found = labels.filter((l) => holdsWords(wanted, labelName(l.name, t), l.seenAs ?? ''))
  /** The labels whose form is open: each stays in the list with what was typed, whatever is searched. */
  const [changing, setChanging] = useState<readonly string[]>([])
  const onForm = useCallback((labelId: string, isOpen: boolean) => setChanging((all) => [...all.filter((one) => one !== labelId), ...(isOpen ? [labelId] : [])]), [])
  const shown = labels.filter((l) => found.includes(l) || changing.includes(l.id))
  /** One change at a time: the next one starts from what the last one left. */
  const run = async (call: () => Promise<Saved>): Promise<Saved | null> => {
    if (busy) return null
    setBusy(true)
    try {
      return await call()
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {labels.length === 0 && <p className="text-label-sm text-foreground/70" data-knowledge-labels-empty="">{t('specs.knowledge.labels.empty')}</p>}
      {hasSearch && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-search`} className="text-label-sm font-medium">{t('specs.knowledge.labels.search')}</label>
          <input id={`${id}-search`} type="search" className={SPECS_FIELD} value={search} onChange={(event) => setSearch(event.target.value)} data-knowledge-labels-search="" />
          {wanted && <p role="status" className="text-label-sm text-foreground/70">{t('specs.knowledge.labels.found', { count: found.length })}</p>}
        </div>
      )}
      {shown.length > 0 && (
        <ul className="flex min-w-0 flex-col divide-y divide-border border-y border-border" data-knowledge-labels="">
          {shown.map((label) => (
            <LabelRow key={label.id} label={label} list={list} canMove={list.mayDecide && !wanted} locale={locale} busy={busy} run={run} onForm={onForm} onChange={on.onChange} onMove={on.onMove} onDelete={on.onDelete} />
          ))}
        </ul>
      )}
      {list.mayDecide && labels.length > 1 && <p className="text-label-sm text-foreground/70">{t('specs.knowledge.labels.orderHint')}</p>}
      {list.mayDecide && canAdd && !adding && (
        <SecondaryButton ref={add} className="w-fit" onClick={() => setAdding(true)} disabled={busy} data-knowledge-label-add="">{t('specs.knowledge.labels.add')}</SecondaryButton>
      )}
      {adding && (
        <LabelForm
          title={t('specs.knowledge.labels.add')}
          name=""
          withOrigin
          first={{ rule: 'search_only', connections: [] }}
          asksFirst
          connections={list.connections}
          busy={busy}
          onCancel={() => {
            setAdding(false)
            focusAdd()
          }}
          onSave={async ({ name, origin, draft, asks }) => {
            const saved = await run(() => on.onAdd({ name, origin, asks, ...ruleBody(draft.rule ?? 'search_only', draft.connections) }))
            if (saved && 'done' in saved) {
              setAdding(false)
              focusAdd()
            }
            return saved
          }}
        />
      )}
      <LabelDefaults list={list} busy={busy} onSave={(body) => run(() => on.onSettings(body))} />
    </div>
  )
}

interface LabelRowProps extends Pick<LabelListProps, 'list' | 'onChange' | 'onMove' | 'onDelete'> {
  label: KnowledgeLabel
  canMove: boolean
  locale: string
  busy: boolean
  run(call: () => Promise<Saved>): Promise<Saved | null>
  /** Somebody opened the form of the label, or closed it. */
  onForm(labelId: string, isOpen: boolean): void
}

function LabelRow({ label, list, canMove, locale, busy, run, onForm, onChange, onMove, onDelete }: LabelRowProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState<'form' | 'delete' | null>(null)
  const { opened: was, saw, send } = useOpened(() => seenOf(label))
  const isForm = open === 'form'
  useEffect(() => onForm(label.id, isForm), [onForm, label.id, isForm])
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const change = useRef<HTMLButtonElement>(null)
  const up = useRef<HTMLButtonElement>(null)
  const down = useRef<HTMLButtonElement>(null)
  const moved = useRef<-1 | 1>(-1)
  const focusChange = useFocusWhenFree(busy, () => change.current)
  // at the end of the list the button for that way takes no focus: the other one does
  const focusMove = useFocusWhenFree(busy, () => {
    const [same, other] = moved.current === -1 ? [up.current, down.current] : [down.current, up.current]
    return same?.disabled ? other : same
  })
  const name = labelName(label.name, t)
  const rule = label.rule ?? list.defaultRule
  const names = label.connections.map((id) => list.connections.find((c) => c.id === id)?.name).filter((n) => n !== undefined)
  const close = () => {
    setOpen(null)
    focusChange()
  }
  const move = async (step: -1 | 1) => {
    const position = placeAfterMove(list.labels, label.id, step)
    if (position === null) return
    moved.current = step
    setProblem(null)
    const saved = await run(() => onMove(label, position))
    if (saved && 'problem' in saved) setProblem(saved.problem)
    focusMove()
  }
  return (
    <li className="flex min-w-0 flex-col gap-2 py-3 text-label-sm" data-knowledge-label={label.id} data-knowledge-label-rule={label.rule ?? 'none'}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
          <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="min-w-0 wrap-anywhere font-medium" dir="auto">{name}</span>
            <span className="text-foreground/70">{t(ORIGINS[label.origin])}</span>
            {label.files !== null && <span className="tabular-nums text-foreground/70" data-knowledge-label-files={label.files}>{t('specs.knowledge.labels.files', { count: label.files, n: formatNumber(label.files, { locale }) })}</span>}
          </p>
          {label.seenAs && <p className="min-w-0 wrap-anywhere text-foreground/70" data-knowledge-label-seen="">{t('specs.knowledge.labels.seenAs', { name: label.seenAs })}</p>}
          <p className="min-w-0 break-words" data-knowledge-label-says="">
            {label.rule === null ? t('specs.knowledge.labels.nobody', { rule: t(RULES[rule].name) }) : t(RULES[rule].name)}
            {label.rule === 'connections' && list.mayDecide && <>: <span className="wrap-anywhere">{names.length > 0 ? names.join(', ') : t('specs.knowledge.labels.noConnection')}</span></>}
          </p>
          {!label.asks && <p className="text-foreground/70" data-knowledge-label-silent="">{t('specs.knowledge.labels.asksNobody')}</p>}
          {label.decided && <p className="text-foreground/70">{t('specs.knowledge.labels.decidedBy', { name: label.decided.personName ?? t('specs.knowledge.someone'), date: formatDate(label.decided.at, { locale }) })}</p>}
        </div>
        {list.mayDecide && open === null && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            {canMove && label.rule !== null && (
              <span className="flex gap-1">
                <button ref={up} type="button" className={ICON_BUTTON} disabled={busy || placeAfterMove(list.labels, label.id, -1) === null} aria-label={t('specs.knowledge.labels.up', { name })} onClick={() => void move(-1)} data-knowledge-label-up="">
                  <ArrowUp aria-hidden="true" className="size-4" />
                </button>
                <button ref={down} type="button" className={ICON_BUTTON} disabled={busy || placeAfterMove(list.labels, label.id, 1) === null} aria-label={t('specs.knowledge.labels.down', { name })} onClick={() => void move(1)} data-knowledge-label-down="">
                  <ArrowDown aria-hidden="true" className="size-4" />
                </button>
              </span>
            )}
            <button ref={change} type="button" className={LINK} disabled={busy} aria-label={t(label.rule === null ? 'specs.knowledge.labels.decideOf' : 'specs.knowledge.labels.changeOf', { name })} onClick={() => { setProblem(null); saw(seenOf(label)); setOpen('form') }} data-knowledge-label-change="">
              {t(label.rule === null ? 'specs.knowledge.labels.decide' : 'specs.knowledge.labels.change')}
            </button>
            {label.added && label.files === 0 && (
              <button type="button" className={LINK} disabled={busy} aria-label={t('specs.knowledge.labels.deleteOf', { name })} onClick={() => { setProblem(null); setOpen('delete') }} data-knowledge-label-delete="">
                {t('specs.knowledge.labels.delete')}
              </button>
            )}
          </div>
        )}
      </div>
      {problem && <p role="alert" className="wrap-anywhere text-destructive" data-knowledge-label-problem="">{t(problem.key, problem.values)}</p>}
      {open === 'delete' && (
        <div className="flex flex-wrap items-center justify-end gap-2" role="group" aria-label={t('specs.knowledge.labels.deleteAsk', { name })}>
          <span className="min-w-0 wrap-anywhere">{t('specs.knowledge.labels.deleteAsk', { name })}</span>
          <SecondaryButton onClick={close} disabled={busy} autoFocus>{t('specs.knowledge.cancel')}</SecondaryButton>
          <DangerButton
            disabled={busy}
            onClick={async () => {
              const saved = await run(() => onDelete(label))
              if (!saved || 'done' in saved) return
              if ('problem' in saved) setProblem(saved.problem)
              close()
            }}
            data-knowledge-label-delete-yes=""
          >
            {t('specs.knowledge.labels.delete')}
          </DangerButton>
        </div>
      )}
      {open === 'form' && (
        <LabelForm
          title={t('specs.knowledge.labels.changeOf', { name })}
          {...(label.origin === 'own' ? { name: label.name } : { defaultRule: list.defaultRule })}
          first={{ rule: label.rule, connections: label.connections }}
          asksFirst={label.asks}
          connections={list.connections}
          busy={busy}
          onCancel={close}
          onSave={async ({ name: next, draft, asks, takesContentsOf }) => {
            // what somebody else has decided meanwhile stays where this person decided nothing
            const body: KnowledgeLabelUpdateBody = { ...(isSameRule(draft, was) ? {} : ruleBody(draft.rule, draft.connections)), ...(asks !== label.asks ? { asks } : {}), ...(label.origin === 'own' && next !== was.name ? { name: next } : {}) }
            // nothing was changed: asked all the same, somebody may have deleted it meanwhile
            if (Object.keys(body).length === 0) body.asks = asks
            const saved = await run(() => onChange(label, { ...body, ...(takesContentsOf !== undefined ? { takesContentsOf } : {}) }, send))
            if (saved && 'done' in saved) close()
            return saved
          }}
        />
      )}
    </li>
  )
}

interface LabelFormProps {
  title: string
  /** The label's name, where a person gives it. */
  name?: string
  /** It asks whether the label is the organisation's own or one of Confluence pages. */
  withOrigin?: boolean
  /** The rule for labels nobody decided on: it can be chosen for a label of a source. */
  defaultRule?: KnowledgeLabelDefaultRule
  first: LabelDraft
  /** TRC-9: whether people are asked before text from its files is shown to a project. */
  asksFirst: boolean
  connections: Connections
  busy: boolean
  onCancel(): void
  /** `name`: empty where nobody gives one. */
  onSave(said: { name: string; origin: 'own' | 'confluence'; draft: LabelDraft; asks: boolean; takesContentsOf?: number }): Promise<Saved | null>
}

function LabelForm({ title, name: named, withOrigin = false, defaultRule, first, asksFirst, connections, busy, onCancel, onSave }: LabelFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const [name, setName] = useState(named ?? '')
  const [origin, setOrigin] = useState<'own' | 'confluence'>('own')
  const [draft, setDraft] = useState<LabelDraft>({ rule: first.rule, connections: [...first.connections] })
  const [asks, setAsks] = useState(asksFirst)
  const [problem, setProblem] = useState<string | null>(null)
  const [takes, setTakes] = useState<number | null>(null)
  const box = useRef<HTMLFormElement>(null)
  const save = useRef<HTMLButtonElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  // a button that cannot be pressed meanwhile loses the focus; before contents go it is on Cancel
  const focusAgain = useFocusWhenFree(busy, () => save.current ?? cancel.current)
  useEffect(() => {
    ;(box.current?.querySelector<HTMLElement>('input[type=text]') ?? box.current?.querySelector<HTMLElement>('input:checked') ?? box.current?.querySelector<HTMLElement>('input'))?.focus()
  }, [])
  const say = (next: Partial<LabelDraft>) => {
    setDraft((d) => ({ ...d, ...next }))
    setProblem(null)
    setTakes(null)
  }
  const send = async (takesContentsOf?: number) => {
    if (busy) return
    if (named !== undefined && name.trim() === '') {
      setProblem(t('specs.knowledge.labels.errors.nameNeeded'))
      box.current?.querySelector<HTMLElement>('input[type=text]')?.focus()
      return
    }
    if (!isWhole(draft)) return setProblem(t('specs.knowledge.labels.errors.connectionNeeded'))
    setProblem(null)
    const saved = await onSave({ name: name.trim(), origin, draft, asks, ...(takesContentsOf !== undefined ? { takesContentsOf } : {}) })
    if (saved && 'takes' in saved) setTakes(saved.takes)
    if (saved && 'problem' in saved) {
      setTakes(null)
      setProblem(t(saved.problem.key, saved.problem.values))
    }
    if (saved && !('done' in saved)) focusAgain()
  }
  const choices: Array<KnowledgeLabelRule | null> = [...KNOWLEDGE_LABEL_RULES, ...(defaultRule ? [null] : [])]
  return (
    <form
      ref={box}
      className="flex min-w-0 flex-col gap-3 rounded-md border border-border p-3 text-label-sm"
      aria-label={title}
      onSubmit={(event) => {
        event.preventDefault()
        void send()
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        onCancel()
      }}
      noValidate
      data-knowledge-label-form=""
    >
      {named !== undefined && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-name`} className="font-medium">{t('specs.knowledge.labels.name')}</label>
          <input id={`${id}-name`} type="text" className={SPECS_FIELD} value={name} maxLength={KNOWLEDGE_LABEL_NAME_MAX_CHARS} disabled={busy} dir="auto" onChange={(event) => { setName(event.target.value); setProblem(null) }} data-knowledge-label-name="" />
        </div>
      )}
      {withOrigin && (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 font-medium">{t('specs.knowledge.labels.whose')}</legend>
          {(['own', 'confluence'] as const).map((of) => (
            <label key={of} className="flex items-start gap-2">
              <input type="radio" name={`${id}-origin`} className="mt-0.5 shrink-0" checked={origin === of} disabled={busy} onChange={() => setOrigin(of)} data-knowledge-label-origin={of} />
              <span className="min-w-0 break-words">{t(of === 'own' ? 'specs.knowledge.labels.whoseOwn' : 'specs.knowledge.labels.whoseConfluence')}</span>
            </label>
          ))}
        </fieldset>
      )}
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1 font-medium">{t('specs.knowledge.labels.what')}</legend>
        {choices.map((rule) => (
          <label key={rule ?? 'default'} className="flex items-start gap-2">
            <input type="radio" name={`${id}-rule`} className="mt-0.5 shrink-0" checked={draft.rule === rule} disabled={busy} onChange={() => say({ rule })} data-knowledge-label-choice={rule ?? 'default'} />
            <span className="min-w-0 break-words">{rule ? t(RULES[rule].choose) : t('specs.knowledge.labels.choose.asDefault', { rule: t(RULES[defaultRule!].name) })}</span>
          </label>
        ))}
      </fieldset>
      {draft.rule === 'connections' && (
        <fieldset className="ms-5 flex flex-col gap-1.5">
          <legend className="mb-1 font-medium">{t('specs.knowledge.labels.connections')}</legend>
          {connections.length === 0 && <p className="text-foreground/70">{t('specs.knowledge.labels.noConnections')}</p>}
          {connections.map((c) => (
            <label key={c.id} className="flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-0.5 shrink-0"
                checked={draft.connections.includes(c.id)}
                disabled={busy}
                onChange={(event) => say({ connections: event.target.checked ? [...draft.connections, c.id] : draft.connections.filter((have) => have !== c.id) })}
                data-knowledge-label-connection={c.id}
              />
              <span className="min-w-0 wrap-anywhere" dir="auto">{c.name}</span>
            </label>
          ))}
        </fieldset>
      )}
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-0.5 shrink-0" checked={asks} disabled={busy} onChange={(event) => { setAsks(event.target.checked); setProblem(null) }} data-knowledge-label-asks="" />
        <span className="min-w-0 break-words">{t('specs.knowledge.labels.asks')}</span>
      </label>
      {problem && <p role="alert" className="wrap-anywhere text-destructive" data-knowledge-label-error="">{problem}</p>}
      {takes !== null && <TakesContents files={takes} />}
      <div className="flex flex-wrap justify-end gap-2">
        <SecondaryButton ref={cancel} onClick={onCancel} disabled={busy}>{t('specs.knowledge.cancel')}</SecondaryButton>
        {takes === null ? (
          <PrimaryButton ref={save} type="submit" disabled={busy} data-knowledge-label-save="">{t('specs.knowledge.labels.save')}</PrimaryButton>
        ) : (
          <DangerButton onClick={() => void send(takes)} disabled={busy} data-knowledge-label-take="">{t('specs.knowledge.labels.take')}</DangerButton>
        )}
      </div>
    </form>
  )
}

/** Before the text and the stored files go for good. */
export function TakesContents({ files }: { files: number }) {
  const { t, i18n } = useTranslation()
  return (
    <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-destructive" data-knowledge-label-takes={files}>
      {t('specs.knowledge.labels.takes', { count: files, n: formatNumber(files, { locale: i18n.language || 'en' }) })}
    </p>
  )
}

/** What holds for labels nobody decided on, and which labels of Confluence pages count. */
function LabelDefaults({ list, busy, onSave }: { list: KnowledgeLabelList; busy: boolean; onSave(body: KnowledgeLabelSettingsBody): Promise<Saved | null> }) {
  const { t } = useTranslation()
  const id = useId()
  const [rule, setRule] = useState(list.defaultRule)
  const [every, setEvery] = useState(list.everyConfluenceLabel)
  const [problem, setProblem] = useState<string | null>(null)
  const [takes, setTakes] = useState<number | null>(null)
  const [saved, setSaved] = useState(false)
  const box = useRef<HTMLFormElement>(null)
  const said = useRef<HTMLParagraphElement>(null)
  const save = useRef<HTMLButtonElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  // on "Saved.", on Cancel before contents go, on Save after a problem, or on what is chosen when there is nothing to save
  const focusAgain = useFocusWhenFree(busy, () => said.current ?? cancel.current ?? (save.current?.disabled ? null : save.current) ?? box.current?.querySelector<HTMLElement>('input:checked') ?? null)
  // another person's change, or this one saved
  useEffect(() => setRule(list.defaultRule), [list.defaultRule])
  useEffect(() => setEvery(list.everyConfluenceLabel), [list.everyConfluenceLabel])
  if (!list.mayDecide) return <p className="text-label-sm text-foreground/70">{t('specs.knowledge.labels.defaultReadOnly', { rule: t(RULES[list.defaultRule].name) })}</p>
  const isChanged = rule !== list.defaultRule || every !== list.everyConfluenceLabel
  const say = (next: () => void) => {
    next()
    setProblem(null)
    setTakes(null)
    setSaved(false)
  }
  const send = async (takesContentsOf?: number) => {
    if (busy || !isChanged) return
    setProblem(null)
    const answer = await onSave({ ...(rule !== list.defaultRule ? { defaultRule: rule } : {}), ...(every !== list.everyConfluenceLabel ? { everyConfluenceLabel: every } : {}), ...(takesContentsOf !== undefined ? { takesContentsOf } : {}) })
    setTakes(answer && 'takes' in answer ? answer.takes : null)
    if (answer && 'problem' in answer) setProblem(t(answer.problem.key, answer.problem.values))
    setSaved(answer !== null && 'done' in answer)
    if (answer) focusAgain()
  }
  return (
    <form
      ref={box}
      className="flex min-w-0 flex-col gap-3 text-label-sm"
      onSubmit={(event) => {
        event.preventDefault()
        void send()
      }}
      data-knowledge-label-defaults=""
    >
      <fieldset className="flex flex-col gap-1.5" aria-describedby={`${id}-default-hint`}>
        <legend className="mb-1 font-medium">{t('specs.knowledge.labels.default')}</legend>
        {DEFAULTS.map((choice) => (
          <label key={choice} className="flex items-start gap-2">
            <input type="radio" name={`${id}-default`} className="mt-0.5 shrink-0" checked={rule === choice} disabled={busy} onChange={() => say(() => setRule(choice))} data-knowledge-label-default={choice} />
            <span className="min-w-0 break-words">{t(RULES[choice].choose)}</span>
          </label>
        ))}
        <p id={`${id}-default-hint`} className="text-foreground/70">{t('specs.knowledge.labels.defaultHint')}</p>
      </fieldset>
      <div className="flex flex-col gap-1">
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-0.5 shrink-0" checked={every} disabled={busy} aria-describedby={`${id}-every-hint`} onChange={(event) => { const on = event.target.checked; say(() => setEvery(on)) }} data-knowledge-label-every="" />
          <span className="min-w-0 break-words font-medium">{t('specs.knowledge.labels.every')}</span>
        </label>
        <p id={`${id}-every-hint`} className="ms-5 text-foreground/70">{t('specs.knowledge.labels.everyHint')}</p>
      </div>
      {problem && <p role="alert" className="wrap-anywhere text-destructive" data-knowledge-label-error="">{problem}</p>}
      {takes !== null && <TakesContents files={takes} />}
      {saved && !isChanged && <p ref={said} role="status" data-press-result="" tabIndex={-1} className="text-foreground/70 focus-visible:outline-none" data-knowledge-label-saved="">{t('specs.knowledge.labels.done.settings')}</p>}
      <div className="flex flex-wrap gap-2">
        {takes === null ? (
          <PrimaryButton ref={save} type="submit" disabled={busy || !isChanged} data-knowledge-label-defaults-save="">{t('specs.knowledge.labels.save')}</PrimaryButton>
        ) : (
          <>
            <SecondaryButton ref={cancel} onClick={() => { say(() => setRule(list.defaultRule)); focusAgain() }} disabled={busy}>{t('specs.knowledge.cancel')}</SecondaryButton>
            <DangerButton onClick={() => void send(takes)} disabled={busy} data-knowledge-label-take="">{t('specs.knowledge.labels.take')}</DangerButton>
          </>
        )}
      </div>
    </form>
  )
}
