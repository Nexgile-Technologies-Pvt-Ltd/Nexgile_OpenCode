/**
 * Adds a secret of one's own, or changes one (CTL-8): its value, for which workspaces or repositories it is, and its last day. The value that is there is never
 * shown: an empty field leaves it as it is. What was typed stays whatever the platform answers, and the value goes with the dialog. The rest is there again after
 * a sign-in that ended by itself (`kept-form.ts`).
 */
import { afterComposing } from '@nexgile/ui/after-composing'
import { KEY_FIELD } from '@nexgile/ui/key-field'
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { type MyPersonalSecrets, PERSONAL_SECRET_LIMITS, type PersonalSecret, worksThere } from '@nexgile/platform-client'
import { listAllWorkspaces } from '../../cloud/agents/workspaces-store'
import { useErrorSummary } from '../../pages/error-summary'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { Choice } from '../../settings/components/form-fields'
import { LoadFailed } from '../../settings/components/LoadFailed'
import { PickedChips, PickRows } from '../../settings/components/PickRows'
import { type Named, toggled } from '../../settings/components/picked'
import { ProblemNotice } from '../../settings/components/ProblemNotice'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { ListSearch } from '../../settings/components/SettingsList'
import { SettingsSwitch } from '../../settings/components/SettingsSwitch'
import { useCountdown } from '../../settings/components/use-countdown'
import { useLoaded } from '../../settings/components/use-loaded'
import { useSettled } from '../../settings/components/use-settled'
import type { FieldProblem } from '../../settings/pages/secret-rules'
import type { SettingsProblem } from '../../settings/settings-errors'
import { platform } from '../../shell/platform'
import { repositoryChoices } from '../../shell/repository-choices'
import { type Membership, useSession } from '../../shell/session'
import { spaceWording } from '../../shell/space-wording'
import { isBegun, keepForm, type KeptForm } from './kept-form'
import { bodyOf, dayIn, faultsOf, formOf, isChangedMeanwhile, type OwnSecretFaults, type OwnSecretField, type OwnSecretForm, refusalOf } from './model'
import { holdsWords } from '../../shell/find-words'

const INPUT = 'w-full min-w-0 rounded-md border bg-background px-3 font-mono text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent'

export interface OwnSecretDialogProps {
  space: Membership
  mine: MyPersonalSecrets
  /** The one that is changed, as the list has it now; null: a new one. */
  one: PersonalSecret | null
  /** What they had chosen here before their sign-in ended or the page was loaded again. */
  kept?: KeptForm | null
  onSaved(one: PersonalSecret): void
  /** Another window of the person was faster: the list is read again. */
  onStale(): void
  onClose(): void
}

export function OwnSecretDialog({ space, mine, one, kept = null, onSaved, onStale, onClose }: OwnSecretDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const userId = useSession().session?.user.id ?? ''
  const [form, setForm] = useState<OwnSecretForm>(() => ({ ...formOf(one), ...kept?.form }))
  useEffect(() => keepForm(userId, space.orgId, isBegun(form, one) ? { of: one?.name ?? null, form } : null), [userId, space.orgId, one, form])
  const close = () => {
    keepForm(userId, space.orgId, null)
    onClose()
  }
  const [left, setLeft] = useState<ReadonlySet<OwnSecretField> | 'all'>(new Set())
  const [said, setSaid] = useState<OwnSecretFaults>({})
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const [isBusy, setBusy] = useState(false)
  const running = useRef(false)
  const wait = useCountdown()
  const taken = useMemo(() => mine.items.map((item) => item.name), [mine.items])
  const own = faultsOf(form, one, mine.rules, taken, new Date(serverNow()))
  const shown: OwnSecretFaults = { ...said }
  for (const field of Object.keys(own) as OwnSecretField[]) if (left === 'all' || left.has(field)) shown[field] = own[field]
  const words = (fault: FieldProblem | undefined): string | null => (fault ? t(fault.key, { ...fault.values, ...spaceWording(space) }) : null)
  const errors = useErrorSummary([
    { id: `${id}-name`, label: t('web.settings.secrets.name'), message: one ? null : words(shown.name) },
    { id: `${id}-value`, label: t('web.settings.secrets.value'), message: words(shown.value) },
    { id: `${id}-search`, label: t('web.ownSecrets.for'), message: form.everywhere ? null : words(shown.places) },
    { id: `${id}-ends`, label: t('web.ownSecrets.lastDay'), message: words(shown.ends) },
  ])

  const change = (field: OwnSecretField, next: Partial<OwnSecretForm>) => {
    setProblem(null)
    setSaid(({ [field]: _, ...rest }) => rest)
    setForm((form) => ({ ...form, ...next }))
  }
  // What a press on something below says about the field that it leaves comes after the press: the message would move what is pressed away from under it
  const isPressing = useRef(false)
  useEffect(() => {
    const press = ({ type }: Event) => { isPressing.current = type === 'pointerdown' }
    for (const type of ['pointerdown', 'pointerup', 'pointercancel']) document.addEventListener(type, press, true)
    return () => { for (const type of ['pointerdown', 'pointerup', 'pointercancel']) document.removeEventListener(type, press, true) }
  }, [])
  const leave = (field: OwnSecretField) => {
    const say = () => setLeft((left) => (left === 'all' ? left : new Set([...left, field])))
    if (isPressing.current) document.addEventListener('pointerup', () => setTimeout(say), { once: true })
    else say()
  }

  async function submit() {
    if (running.current || wait.left > 0) return
    if (Object.keys(own).length > 0) {
      setLeft('all')
      errors.show(true)
      return
    }
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      const { secret } = await platform.call('me.secrets.put', { params: { orgId: space.orgId, name: form.name }, body: bodyOf(form, one, serverNow()) })
      setForm((form) => ({ ...form, value: '' }))
      keepForm(userId, space.orgId, null)
      onSaved(secret)
    } catch (error) {
      if (isChangedMeanwhile(error)) onStale()
      const found = refusalOf(error, one === null)
      setSaid(found.faults)
      setProblem(found.problem)
      if (Object.keys(found.faults).length > 0) errors.show(true)
      if (found.problem?.retryAfterSeconds) wait.hold(found.problem.retryAfterSeconds)
      setBusy(false)
    } finally {
      running.current = false
    }
  }

  const valueProps = {
    id: `${id}-value`, value: form.value, disabled: isBusy, autoComplete: 'off', spellCheck: false, autoCapitalize: 'off', 'data-own-secret-field': 'value', 'data-is-secret': '',
    'aria-invalid': shown.value ? true : undefined, 'aria-describedby': `${id}-value-hint${shown.value ? ` ${id}-value-fault` : ''}`, onBlur: () => leave('value'),
  } as const
  const border = shown.value ? 'border-destructive' : 'border-[color:var(--border-control)]'
  return (
    <SettingsDialog
      name="own-secret"
      wide="lg"
      scrollBody
      busy={isBusy}
      title={one ? t('web.ownSecrets.changeTitle', { name: one.name }) : t('web.ownSecrets.addTitle')}
      onClose={close}
      onSubmit={() => void submit()}
      actions={
        <>
          {/* the press keeps the focus in the field, so that the message of an empty one does not move this away from under it */}
          <SecondaryButton onClick={close} onMouseDown={(event) => event.preventDefault()} disabled={isBusy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={isBusy || wait.left > 0} data-own-secret-save="">
            {isBusy ? t('web.settings.secrets.saving') : wait.left > 0 ? t('web.settings.secrets.saveIn', { seconds: wait.left }) : t('web.settings.secrets.save')}
          </PrimaryButton>
        </>
      }
    >
      {errors.summary}
      {kept && form.value === '' && <Notice tone="info"><span data-own-secret-again="">{t('web.ownSecrets.valueAgain')}</span></Notice>}
      {!one && (
        <TextField
          id={`${id}-name`} label={t('web.settings.secrets.name')} hint={mine.rules.names.length > 0 ? t('web.ownSecrets.nameHintOnly', { names: mine.rules.names.join(', '), ...spaceWording(space) }) : t('web.settings.secrets.nameHint')}
          value={form.name} disabled={isBusy} dir="ltr" className="w-full font-mono" autoComplete="off" spellCheck={false} autoCapitalize="characters" maxLength={128} data-own-secret-field="name" error={words(shown.name)}
          {...afterComposing((name) => change('name', { name }), (typed) => typed.toUpperCase())} onBlur={() => leave('name')}
        />
      )}
      <Field id={`${id}-value`} label={t(one ? 'web.ownSecrets.newValue' : 'web.settings.secrets.value')} hint={t(one ? 'web.ownSecrets.newValueHint' : 'web.settings.secrets.valueHint')} fault={words(shown.value)}>
        {form.multiline
          ? <textarea {...valueProps} rows={6} className={`py-2 ${INPUT} ${border}`} onChange={(event) => change('value', { value: event.target.value })} />
          : <input {...valueProps} type="password" {...KEY_FIELD} className={`h-10 ${INPUT} ${border}`} onChange={(event) => change('value', { value: event.target.value })} />}
        <label className="flex w-fit cursor-pointer items-center gap-2 text-label-sm" onMouseDown={(event) => event.preventDefault()}>
          <SettingsSwitch checked={form.multiline} disabled={isBusy} onChange={(event) => change('value', { multiline: event.target.checked })} data-own-secret-field="multiline" />
          {t('web.settings.secrets.multiline')}
        </label>
      </Field>
      <Choice
        legend={t('web.ownSecrets.for')} name="own-secret-for" value={form.everywhere ? 'all' : 'some'} busy={isBusy}
        options={[{ value: 'all', label: t('web.ownSecrets.everywhere'), hint: t('web.ownSecrets.everywhereHint') }, { value: 'some', label: t('web.ownSecrets.some') }]}
        onPick={(value) => change('places', { everywhere: value === 'all' })}
      />
      {!form.everywhere && <Places space={space} id={id} form={form} fault={words(shown.places)} isBusy={isBusy} onChange={(next) => change('places', next)} />}
      <Field id={`${id}-ends`} label={t('web.ownSecrets.lastDay')} hint={t('web.ownSecrets.lastDayHint')} fault={words(shown.ends)}>
        <input
          id={`${id}-ends`} type="date" value={form.ends} min={dayIn(new Date(serverNow()))} disabled={isBusy} aria-invalid={shown.ends ? true : undefined} aria-describedby={`${id}-ends-hint${shown.ends ? ` ${id}-ends-fault` : ''}`}
          className={`h-10 !w-fit max-w-full font-sans ${INPUT} ${shown.ends ? 'border-destructive' : 'border-[color:var(--border-control)]'}`} data-own-secret-field="ends" onChange={(event) => change('ends', { ends: event.target.value })} onBlur={() => leave('ends')}
        />
      </Field>
      <ProblemNotice problem={problem && { ...problem, values: { ...problem.values, ...wordsFor(space) } }} inline />
    </SettingsDialog>
  )
}

/** A refusal is worded for the space of the secret, which is not the one that is open. */
const wordsFor = (space: Membership): Record<string, string> => {
  const { context } = spaceWording(space)
  return context ? { context } : {}
}

function Field({ id, label, hint, fault, children }: { id: string; label: string; hint: string; fault: string | null; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-label-sm font-medium">{label}</label>
      {children}
      <p id={`${id}-hint`} className="text-label-sm text-secondary">{hint}</p>
      {fault && <p id={`${id}-fault`} className="text-label-sm text-destructive wrap-anywhere">{fault}</p>}
    </div>
  )
}

interface PlacesProps {
  space: Membership
  id: string
  form: OwnSecretForm
  fault: string | null
  isBusy: boolean
  onChange(next: Partial<OwnSecretForm>): void
}

/** The workspaces in which the person works, and the repositories: every workspace with one of these gets the secret, too. */
function Places({ space: { orgId }, id, form, fault, isBusy, onChange }: PlacesProps) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const typed = text.trim()
  const search = useSettled(typed.slice(0, 100), 250)
  const workspaces = useLoaded<Named[]>(`own-secret-workspaces:${orgId}`, async () => (await listAllWorkspaces(platform, orgId)).filter((one) => worksThere({ role: one.myAccess })).map(({ id, name }) => ({ id, name })))
  const repositories = useLoaded<Named[]>(`own-secret-repositories:${orgId}:${search}`, async () => repositoryChoices((await platform.call('repositories.list', { params: { orgId }, query: { limit: 100, ...(search ? { query: search } : {}) } })).items, new Set()))
  const found = useMemo(() => (workspaces.state.status === 'ready' ? workspaces.state.data.filter((one) => holdsWords(typed, one.name)) : []), [workspaces.state, typed])
  const listed = repositories.state.status === 'ready' ? repositories.state.data : []
  const isLoading = [workspaces, repositories].some(({ state }) => state.status === 'loading')
  const failed = [workspaces, repositories].find(({ state }) => state.status === 'error')
  const toggle = (kind: 'workspaces' | 'repositories') => ({ id, name }: Named) => onChange({ [kind]: toggled(form[kind], { id, name }) })
  const chosen = [...form.workspaces.map((one) => ({ ...one, kind: 'workspaces' as const })), ...form.repositories.map((one) => ({ ...one, kind: 'repositories' as const }))]
  return (
    <div role="group" aria-label={t('web.ownSecrets.some')} aria-describedby={`${id}-places-hint${fault ? ` ${id}-places-fault` : ''}`} className="flex min-w-0 flex-col gap-2" data-own-secret-places={chosen.length}>
      <PickedChips items={chosen} disabled={isBusy} onTakeOut={(one) => toggle(one.kind)(one)} />
      <div id={`${id}-search`} tabIndex={-1} className="flex min-w-0 outline-none"><ListSearch label={t('web.ownSecrets.search')} value={text} onChange={setText} /></div>
      <div className="flex max-h-56 min-w-0 flex-col overflow-y-auto rounded-md border border-border py-1">
        <PickRows name="workspaces" title={t('web.ownSecrets.workspaces')} items={found} chosen={form.workspaces} disabled={isBusy} onToggle={toggle('workspaces')} />
        <PickRows name="repositories" title={t('web.settings.systems.pick.repositories')} items={listed} chosen={form.repositories} disabled={isBusy} onToggle={toggle('repositories')} />
        {isLoading && <span role="status" className="px-3 py-2 text-label-sm text-secondary">{t('web.shell.loading')}</span>}
        {!isLoading && !failed && found.length + listed.length === 0 && <span role="status" className="px-3 py-2 text-label-sm text-secondary">{t(typed ? 'web.settings.table.noMatch' : 'web.ownSecrets.noPlace')}</span>}
      </div>
      {failed?.state.status === 'error' && <LoadFailed error={failed.state.error} onRetry={failed.reload} name="own-secret-places" />}
      <p id={`${id}-places-hint`} className="text-label-sm text-secondary">{t('web.ownSecrets.placesHint', { max: PERSONAL_SECRET_LIMITS.places })}</p>
      {fault && <p id={`${id}-places-fault`} className="text-label-sm text-destructive wrap-anywhere" data-own-secret-fault="places">{fault}</p>}
    </div>
  )
}
