/**
 * The Rule changes tab of a spec's requirements or bugfix document (IMP-3): which acceptance criterion changes, replaces
 * or removes which rule of the features the spec changes, and where the spec's rules stand (planned, in work, live since
 * a date, canceled), worked out by the server from its phases and work items.
 *
 * People allowed `document.edit` link a criterion to a rule, change what a link says, take it away, and accept or
 * dismiss what the drafting agent proposed; a proposal counts for nothing until then. Everyone else reads the list.
 * The rules of the features are read when the form opens. A failed change says so in place and keeps what was entered;
 * a link someone else took away meanwhile is gone from the list with the next read.
 */
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { unlessGone } from '../specs-errors'
import { LoadingStatus } from '../../shell/LoadingState'
import { useCallback, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { FEATURE_RULE_LIMITS, RULE_CHANGE_ACTIONS, type FeatureRuleView, type SpecRuleChange, type SpecRuleChangeList } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { nameProps } from '../../shell/display'
import { holdsWords } from '../../shell/find-words'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { writtenMeanwhile } from '../../shell/opened'
import { platform } from '../../shell/platform'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { isText, isTyped, keepUnsent, useUnsentForm } from '../../studio/unsent'
import { ShellLink } from '../components/parts'
import { BothChanged, CHANGED_MEANWHILE } from '../components/SavedMeanwhile'
import { dropSecondClick } from '../../settings/components/second-click'
import { eventsProjectOf, type SpecDocumentContext } from '../editor/registries'
import { projectKeyOfPage } from '../features/ChangesPanel'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { useFocusWhenFree } from '../knowledge/useRowForm'
import { featurePath } from '../paths'
import { ACTION_CHOICE_KEYS, actionKey, ruleLabel, specStateWords } from './model'
import { RulesError, rulesProblemKey } from './RulesError'
import { RULE_FIELD_CLASS } from './RulesPanel'
import { useQuietRead, type ReadState } from './useQuietRead'

type Client = Pick<SpecsClient, 'call'>
type RuleChangeAction = SpecRuleChange['action']

/** The rules of one feature the spec changes, for the form's menu. */
export interface FeatureRulesOption {
  id: string
  title: string
  rules: Array<Pick<FeatureRuleView, 'id' | 'ref' | 'text'>>
}

export interface RuleChangeDraft {
  criterionId: string
  ruleId: string
  action: RuleChangeAction
  reason: string
}

/** Rules a menu lists at once; the search field finds the others. */
export const RULES_IN_MENU = 200

/** The features' rules that hold every word of `query`, at most `max` in all. */
export function searchRules(features: readonly FeatureRulesOption[], query: string, max = RULES_IN_MENU): { features: FeatureRulesOption[]; more: number } {
  let room = max
  let more = 0
  const out: FeatureRulesOption[] = []
  for (const f of features) {
    const found = f.rules.filter((r) => holdsWords(query, r.ref ?? '', r.text))
    const shown = found.slice(0, room)
    room -= shown.length
    more += found.length - shown.length
    if (shown.length > 0) out.push({ ...f, rules: shown })
  }
  return { features: out, more }
}

/** Reads the features the spec changes and the rules in their text, in the order of their titles. */
async function readFeatureRules(client: Client, orgId: string, specId: string): Promise<FeatureRulesOption[]> {
  const { items } = await client.call('specs.features.ofSpec', { params: { orgId, specId } })
  const lists = await Promise.all(items.map((f) => client.call('specs.featureRules.list', { params: { orgId, documentId: f.id } })))
  return items.map((f, i) => ({ id: f.id, title: f.title, rules: lists[i]!.items.filter((r) => r.inText).map(({ id, ref, text }) => ({ id, ref, text })) }))
}

/** Where what was begun is kept: another tab of the panel and the button of another link take the form away. */
const placeOfForm = (specId: string, editing: SpecRuleChange | null) => `rule.change.${specId}.${editing?.id ?? 'new'}`
const isDraft = (kept: unknown): kept is RuleChangeDraft => isTyped(kept) && RULE_CHANGE_ACTIONS.some((a) => a === kept.action) && [kept.criterionId, kept.ruleId, kept.reason].every(isText)

/** What a link says of its rule, as a change of it sends it. */
type RuleChangeSaid = Partial<Pick<SpecRuleChange, 'action' | 'reason'>>

export interface RuleChangeFormProps {
  /** Under which name it is kept (`placeOfForm`). */
  place: string
  criteria: SpecRuleChangeList['criteria']
  /** The rules to pick from, or how reading them stands. */
  features: ReadState<FeatureRulesOption[]>
  /** The link being changed; null for a new one. */
  editing: SpecRuleChange | null
  /** What somebody else has said of the link since this form was opened. */
  theirs?: RuleChangeSaid | null
  busy: boolean
  error: unknown
  onSave(draft: RuleChangeDraft): void
  onCancel(): void
  onRetry(): void
}

/** The focus goes to what the pressed button gave way to, once it is there (the rules are read first). */
const takeFocus = (element: HTMLElement | null) => element?.focus()
/** As `takeFocus`, but not away from where somebody works meanwhile: the rules can come long after the form was opened. */
const takeFreeFocus = (element: HTMLElement | null) => {
  if (isFocusLost()) element?.focus()
}

/** The form that links a criterion to a rule, or changes what a link says. */
export function RuleChangeForm({ place, criteria, features, editing, theirs, busy, error, onSave, onCancel, onRetry }: RuleChangeFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const { form, change } = useUnsentForm<RuleChangeDraft>(place, JSON.stringify([editing?.action, editing?.reason]), { criterionId: editing?.criterionId ?? criteria[0]?.id ?? '', ruleId: editing?.rule.id ?? '', action: editing?.action ?? 'change', reason: editing?.reason ?? '' }, isDraft)
  // the criterion can be gone from the text by now
  const draft = editing || criteria.some((c) => c.id === form.criterionId) ? form : { ...form, criterionId: criteria[0]?.id ?? '' }
  const [query, setQuery] = useState('')
  const [tried, setTried] = useState(false)
  const all = useMemo(() => (features.status === 'ready' ? features.value : []), [features])
  const { features: found, more } = useMemo(() => searchRules(all, query), [all, query])
  const total = all.reduce((n, f) => n + f.rules.length, 0)
  const noReason = draft.action === 'remove' && !draft.reason.trim()
  // the picked rule stays picked while the search leaves it out
  const picked = all.flatMap((f) => f.rules).find((r) => r.id === draft.ruleId)
  const pickedShown = found.some((f) => f.rules.some((r) => r.id === draft.ruleId))
  const noRule = !editing && !picked
  const submit = (event: FormEvent) => {
    event.preventDefault()
    setTried(true)
    if (busy || noReason || noRule || !draft.criterionId) return
    onSave({ ...draft, reason: draft.reason.trim() })
  }
  if (!editing && features.status === 'loading') return <LoadingStatus aria-busy="true">{t('specs.rules.link.loadingRules')}</LoadingStatus>
  if (!editing && features.status === 'error') return <RulesError error={features.error} onRetry={onRetry} />
  if (!editing && total === 0) {
    return (
      <div className="flex flex-col items-start gap-2" data-rule-form-empty="">
        <p>{t(all.length === 0 ? 'specs.rules.link.noFeatures' : 'specs.rules.link.noRules')}</p>
        <SecondaryButton ref={takeFocus} onClick={onCancel}>{t('specs.rules.link.close')}</SecondaryButton>
      </div>
    )
  }
  if (!editing && criteria.length === 0) {
    return (
      <div className="flex flex-col items-start gap-2" data-rule-form-empty="">
        <p>{t('specs.rules.link.noCriteria')}</p>
        <SecondaryButton ref={takeFocus} onClick={onCancel}>{t('specs.rules.link.close')}</SecondaryButton>
      </div>
    )
  }
  return (
    <form className="flex min-w-0 flex-col gap-3 rounded-md border border-border p-3" onSubmit={submit} noValidate aria-label={t(editing ? 'specs.rules.link.editTitle' : 'specs.rules.link.title')} data-rule-form={editing ? 'edit' : 'new'}>
      {editing ? (
        <p className="break-words">
          <span className="font-medium">{editing.criterionId}</span> · {ruleLabel(editing.rule, 200)}
        </p>
      ) : (
        <>
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-criterion`} className="font-medium">{t('specs.rules.link.criterion')}</label>
            <select ref={takeFreeFocus} id={`${id}-criterion`} className={RULE_FIELD_CLASS} value={draft.criterionId} onChange={(e) => change({ criterionId: e.target.value })} data-rule-field="criterion">
              {criteria.map((c) => (
                <option key={c.id} value={c.id}>{ruleLabel({ ref: c.id, text: c.text })}</option>
              ))}
            </select>
          </div>
          {total > 12 && (
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor={`${id}-search`} className="font-medium">{t('specs.rules.link.search')}</label>
              <input id={`${id}-search`} type="search" className={RULE_FIELD_CLASS} value={query} maxLength={200} onChange={(e) => setQuery(e.target.value)} data-rule-field="search" />
              <p className="text-foreground/70" role="status">{t('specs.rules.link.found', { count: found.reduce((n, f) => n + f.rules.length, 0) + more })}</p>
            </div>
          )}
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-rule`} className="font-medium">{t('specs.rules.link.rule')}</label>
            <select
              id={`${id}-rule`}
              className={RULE_FIELD_CLASS}
              value={draft.ruleId}
              aria-invalid={(tried && noRule) || undefined}
              aria-describedby={tried && noRule ? `${id}-rule-error` : undefined}
              onChange={(e) => change({ ruleId: e.target.value })}
              data-rule-field="rule"
            >
              <option value="">{t('specs.rules.link.pickRule')}</option>
              {picked && !pickedShown && <option value={picked.id}>{ruleLabel(picked)}</option>}
              {found.map((f) => (
                <optgroup key={f.id} label={f.title}>
                  {f.rules.map((r) => (
                    <option key={r.id} value={r.id}>{ruleLabel(r)}</option>
                  ))}
                </optgroup>
              ))}
            </select>
            {tried && noRule && <p id={`${id}-rule-error`} className="text-destructive">{t('specs.rules.link.ruleNeeded')}</p>}
            {more > 0 && <p className="text-foreground/70">{t('specs.rules.link.more', { count: more })}</p>}
          </div>
        </>
      )}
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-action`} className="font-medium">{t('specs.rules.link.action')}</label>
        <select
          ref={editing ? takeFocus : undefined}
          id={`${id}-action`}
          className={RULE_FIELD_CLASS}
          value={draft.action}
          disabled={editing?.landedAt != null}
          aria-describedby={`${id}-action-hint`}
          onChange={(e) => change({ action: e.target.value as RuleChangeAction })}
          data-rule-field="action"
        >
          {RULE_CHANGE_ACTIONS.map((a) => (
            <option key={a} value={a}>{t(ACTION_CHOICE_KEYS[a].name)}</option>
          ))}
        </select>
        <p id={`${id}-action-hint`} className="text-foreground/70">{t(ACTION_CHOICE_KEYS[draft.action].hint)}</p>
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-reason`} className="font-medium">{t(draft.action === 'remove' ? 'specs.rules.link.reason' : 'specs.rules.link.reasonOptional')}</label>
        <textarea
          id={`${id}-reason`}
          rows={2}
          maxLength={FEATURE_RULE_LIMITS.reasonChars}
          className={RULE_FIELD_CLASS}
          value={draft.reason}
          aria-invalid={(tried && noReason) || undefined}
          aria-describedby={tried && noReason ? `${id}-reason-error` : undefined}
          onChange={(e) => change({ reason: e.target.value })}
          data-rule-field="reason"
        />
        {tried && noReason && <p id={`${id}-reason-error`} className="text-destructive">{t('specs.rules.link.reasonNeeded')}</p>}
      </div>
      {error != null && <Notice>{t(writtenMeanwhile(error) ? CHANGED_MEANWHILE.key : rulesProblemKey(error))}</Notice>}
      {theirs && <BothChanged fields={[theirs.action !== undefined && [t('specs.rules.link.action'), t(ACTION_CHOICE_KEYS[theirs.action].name)], theirs.reason !== undefined && [t('specs.rules.link.reason'), theirs.reason ?? '']]} />}
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={busy} data-rule-save="">{t(editing ? 'specs.rules.link.save' : 'specs.rules.link.add')}</PrimaryButton>
        <SecondaryButton onClick={onCancel} disabled={busy}>{t('specs.rules.link.cancel')}</SecondaryButton>
      </div>
    </form>
  )
}

export interface RuleChangesListProps {
  list: SpecRuleChangeList
  locale: string
  mayEdit: boolean
  /** The link a request runs for. */
  busyId: string | null
  hrefOf(feature: { name: string }): string | null
  onAccept(change: SpecRuleChange): void
  onRemove(change: SpecRuleChange): void
  onEdit(change: SpecRuleChange): void
}

function ChangeRow({ change, criteria, ...props }: { change: SpecRuleChange; criteria: SpecRuleChangeList['criteria'] } & Omit<RuleChangesListProps, 'list'>) {
  const { t } = useTranslation()
  const href = props.hrefOf(change.feature)
  const busy = props.busyId !== null
  const name = ruleLabel(change.rule, 60)
  // the draft's criterion is a suggestion until somebody accepts it: the text has another one by that number, or none
  const isAwaited = change.wording !== null && change.landedAt === null && !criteria.some((c) => c.id === change.criterionId && c.text === change.wording)
  return (
    <li className="flex min-w-0 flex-col gap-1 border-t border-border pt-2 first:border-t-0 first:pt-0" data-spec-rule-change={change.id} data-change-status={change.status} data-change-action={change.action} data-criterion={change.criterionId}>
      <p className="min-w-0 break-words">
        <span className="font-medium">{change.criterionId}</span> {change.wording ?? <span className="text-foreground/70">{t('specs.rules.link.criterionGone')}</span>}
        {isAwaited && <span className="text-foreground/70" data-criterion-awaited=""> {t('specs.rules.link.criterionAwaited')}</span>}
      </p>
      <p className="min-w-0 break-words">
        <span className="font-medium">{t(actionKey(change.action))}</span> <span data-change-rule="">{ruleLabel(change.rule, 300)}</span>{' '}
        <span className="text-foreground/70">
          (
          {href ? (
            <ShellLink href={href} className="underline underline-offset-2">
              <span {...nameProps(change.feature.title, 80)} />
            </ShellLink>
          ) : (
            <span {...nameProps(change.feature.title, 80)} />
          )}
          )
        </span>
      </p>
      {change.reason && <p className="break-words text-foreground/70">{t('specs.rules.rule.reason', { reason: change.reason })}</p>}
      {change.landedAt ? (
        <p className="text-foreground/70" data-change-landed="">{t('specs.rules.link.landed', { date: formatDate(change.landedAt, { locale: props.locale }) })}</p>
      ) : (
        !change.rule.inText && <p className="text-foreground/70">{t('specs.rules.link.ruleGone')}</p>
      )}
      {props.mayEdit && (
        <div className="flex flex-wrap gap-2">
          {change.status === 'proposed' ? (
            <>
              <SecondaryButton disabled={busy} onClick={() => props.onAccept(change)} aria-label={t('specs.rules.link.acceptLabel', { rule: name, criterion: change.criterionId })} data-change-accept="">{t('specs.rules.link.accept')}</SecondaryButton>
              <SecondaryButton disabled={busy} onClick={() => props.onRemove(change)} aria-label={t('specs.rules.link.dismissLabel', { rule: name, criterion: change.criterionId })} data-change-dismiss="">{t('specs.rules.link.dismiss')}</SecondaryButton>
            </>
          ) : (
            <>
              <SecondaryButton disabled={busy} onClick={() => props.onEdit(change)} aria-label={t('specs.rules.link.editLabel', { rule: name, criterion: change.criterionId })} data-change-edit="">{t('specs.rules.link.edit')}</SecondaryButton>
              <SecondaryButton disabled={busy} onClick={() => props.onRemove(change)} aria-label={t('specs.rules.link.removeLabel', { rule: name, criterion: change.criterionId })} data-change-remove="">{t('specs.rules.link.remove')}</SecondaryButton>
            </>
          )}
        </div>
      )}
    </li>
  )
}

/** Where the spec stands, what the agent proposed, and the links (unit tests render it with `react-dom/server`). */
export function RuleChangesList({ list, ...props }: RuleChangesListProps) {
  const { t } = useTranslation()
  const id = useId()
  const words = specStateWords(list, (iso) => formatDate(iso, { locale: props.locale }))
  const groups = [
    { id: 'proposed', title: 'specs.rules.link.proposed', items: list.items.filter((i) => i.status === 'proposed') },
    { id: 'active', title: 'specs.rules.link.linked', items: list.items.filter((i) => i.status === 'active') },
  ].filter((g) => g.items.length > 0)
  return (
    <div className="flex min-w-0 flex-col gap-3" data-rule-changes={list.items.length}>
      <p className="text-foreground/70">{t('specs.rules.spec.intro')}</p>
      <p data-spec-rule-state={list.state}>{t(words.key, words.values)}</p>
      {groups.length === 0 && <p className="text-foreground/70" data-rule-changes-empty="">{t('specs.rules.link.none')}</p>}
      {groups.map((g) => (
        <div key={g.id} className="flex min-w-0 flex-col gap-2" data-rule-changes-group={g.id}>
          <h3 id={`${id}-${g.id}`} className="font-semibold">{t(g.title)}</h3>
          {g.id === 'proposed' && <p className="text-foreground/70">{t('specs.rules.link.proposedHint')}</p>}
          <ul className="flex min-w-0 flex-col gap-2" aria-labelledby={`${id}-${g.id}`}>
            {g.items.map((change) => (
              <ChangeRow key={change.id} change={change} criteria={list.criteria} {...props} />
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}

export function RuleChangesPanel({ ctx, client = platform }: { ctx: SpecDocumentContext; client?: Client }) {
  const { t, i18n } = useTranslation()
  const org = useOptionalCurrentOrg()
  const { orgId } = ctx
  const specId = ctx.specId!
  const mayEdit = ctx.allowed.includes('document.edit')
  const read = useCallback(() => client.call('specs.ruleChanges.list', { params: { orgId, specId } }), [client, orgId, specId])
  const { state, reload } = useQuietRead(read, orgId, eventsProjectOf(ctx))
  const [form, setForm] = useState<{ editing: SpecRuleChange | null; theirs?: RuleChangeSaid } | null>(null)
  const [features, setFeatures] = useState<ReadState<FeatureRulesOption[]>>({ status: 'loading' })
  const [busy, setBusy] = useState<string | null>(null)
  const [formError, setFormError] = useState<unknown>(null)
  const [rowError, setRowError] = useState<unknown>(null)
  const [said, setSaid] = useState('')
  const opener = useRef<HTMLButtonElement>(null)
  const box = useRef<HTMLElement>(null)
  const running = useRef(false)

  const loadFeatures = useCallback(
    async (quiet = false) => {
      if (!quiet) setFeatures({ status: 'loading' })
      try {
        setFeatures({ status: 'ready', value: await readFeatureRules(client, orgId, specId) })
      } catch (error) {
        if (!quiet) setFeatures({ status: 'error', error })
      }
    },
    [client, orgId, specId],
  )
  // the open form says that the spec changes no feature yet: it has the rules as soon as somebody adds one in the header
  const isWaiting = form !== null && !form.editing && features.status === 'ready' && features.value.length === 0
  useProjectEvents(orgId, eventsProjectOf(ctx), () => {
    if (isWaiting) void loadFeatures(true)
  })

  const open = (editing: SpecRuleChange | null) => {
    setFormError(null)
    setRowError(null)
    setForm({ editing })
    if (!editing) void loadFeatures()
  }
  // the button is there again after the form is gone
  const focusOpener = useFocusWhenFree(busy !== null, () => opener.current ?? box.current)
  const close = () => {
    if (form) keepUnsent(placeOfForm(specId, form.editing), null)
    setForm(null)
    setFormError(null)
    focusOpener()
  }

  /** Runs one change at a time: a double click sends one request. */
  const send = async (id: string, work: () => Promise<unknown>, done: string, fail: (error: unknown) => void): Promise<boolean> => {
    if (running.current) return false
    running.current = true
    setBusy(id)
    fail(null)
    setSaid('')
    try {
      await work()
      setSaid(t(done))
      return true
    } catch (error) {
      fail(error)
      return false
    } finally {
      running.current = false
      setBusy(null)
      void reload(true)
    }
  }

  const save = async (draft: RuleChangeDraft) => {
    const editing = form?.editing
    const reason = draft.reason || null
    const was = { action: editing?.action, reason: editing?.reason, ...form?.theirs }
    const said = { ...(!editing?.landedAt && draft.action !== was.action && { action: draft.action }), ...(reason !== was.reason && { reason }) }
    // nothing else is said than what is there
    if (editing && Object.keys(said).length === 0) return close()
    const failed = (error: unknown) => {
      setFormError(error)
      const now = writtenMeanwhile(error) as RuleChangeSaid | null
      if (!now) return
      dropSecondClick(window)
      setForm((open) => open && { ...open, theirs: { ...open.theirs, ...now } })
    }
    const ok = editing
      ? await send(editing.id, () => client.call('specs.ruleChanges.update', { params: { orgId, specId, changeId: editing.id }, body: { ...said, was } }), 'specs.rules.link.saved', failed)
      : await send('new', () => client.call('specs.ruleChanges.create', { params: { orgId, specId }, body: { criterionId: draft.criterionId, ruleId: draft.ruleId, action: draft.action, reason } }), 'specs.rules.link.added', setFormError)
    if (ok) close()
  }
  const accept = (change: SpecRuleChange) => void send(change.id, () => client.call('specs.ruleChanges.update', { params: { orgId, specId, changeId: change.id }, body: { status: 'active' } }), 'specs.rules.link.accepted', setRowError)
  const remove = async (change: SpecRuleChange) => {
    const ok = await send(change.id, () => unlessGone(client.call('specs.ruleChanges.delete', { params: { orgId, specId, changeId: change.id } })), change.status === 'proposed' ? 'specs.rules.link.dismissed' : 'specs.rules.link.removed', setRowError)
    if (ok) (opener.current ?? box.current)?.focus()
  }

  if (state.status === 'loading') return <LoadingStatus aria-busy="true">{t('specs.rules.spec.loading')}</LoadingStatus>
  if (state.status === 'error') return <RulesError error={state.error} onRetry={() => void reload(false)} />
  const key = projectKeyOfPage()
  return (
    <section ref={box} tabIndex={-1} className="flex min-w-0 flex-col gap-3 text-label-sm outline-none">
      <RuleChangesList
        list={state.value}
        locale={i18n.language || 'en'}
        mayEdit={mayEdit}
        busyId={busy}
        hrefOf={(feature) => (org && key ? featurePath(org.slug, key, feature.name) : null)}
        onAccept={accept}
        onRemove={(change) => void remove(change)}
        onEdit={open}
      />
      {rowError != null && <Notice>{t(rulesProblemKey(rowError))}</Notice>}
      <p className="sr-only" role="status">{said}</p>
      {mayEdit &&
        (form ? (
          <RuleChangeForm key={form.editing?.id ?? 'new'} place={placeOfForm(specId, form.editing)} criteria={state.value.criteria} features={features} editing={form.editing} theirs={form.theirs ?? null} busy={busy !== null} error={formError} onSave={(draft) => void save(draft)} onCancel={close} onRetry={() => void loadFeatures()} />
        ) : (
          <div>
            <SecondaryButton ref={opener} onClick={() => open(null)} data-rule-link-open="">{t('specs.rules.link.open')}</SecondaryButton>
          </div>
        ))}
    </section>
  )
}
