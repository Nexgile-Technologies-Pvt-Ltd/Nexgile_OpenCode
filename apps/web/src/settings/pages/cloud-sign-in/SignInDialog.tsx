/**
 * Allows a sign-in to a cloud account, or changes one (MCH-13): for which repositories or under which sets of rules, and the names that the cloud gave. They can
 * come later: the steps of the page say first what to enter there. What was typed stays in the dialog whatever the platform answers, for every cloud.
 */
import { useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CLOUD_SIGN_IN_LIMITS as L, CLOUDS, createIdempotencyKey, type Cloud, type CloudSignIn, type CloudSignInList, type Repository, type RuleSetList } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { PrimaryButton, SecondaryButton, TextField } from '../../../pages/page-parts'
import { useSetFlag } from '../../../shell/flags'
import { platform } from '../../../shell/platform'
import { wholeList } from '../../../shell/whole-list'
import { repositoryChoices } from '../../../shell/repository-choices'
import { LoadFailed } from '../../components/LoadFailed'
import { PickedChips, PickRows } from '../../components/PickRows'
import { toggled, type Named } from '../../components/picked'
import { ProblemNotice } from '../../components/ProblemNotice'
import { SettingsDialog } from '../../components/SettingsDialog'
import { ListSearch } from '../../components/SettingsList'
import { useLoaded } from '../../components/use-loaded'
import { useSettled } from '../../components/use-settled'
import { RULE_SETS_FLAG } from '../../../rule-sets/model'
import type { SettingsProblem } from '../../settings-errors'
import { bodyOf, CLOUD_FIELDS, CLOUD_KEYS, faultsOf, formOf, MINUTES, needsOwnAudience, suggestedAudience, takesRuleSets, usualName, type FormFaults, type SignInForm } from './model'
import { faultsSaid, isChangedMeanwhile, signInProblem } from './problems'
import { holdsWords } from '../../../shell/find-words'

const SELECT = 'h-10 min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-3 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent max-sm:h-11 pointer-coarse:h-11'

export interface SignInDialogProps {
  orgId: string
  list: CloudSignInList
  /** The one that is changed, as the list has it now; without it, a new one is made. */
  one: CloudSignIn | null
  /** For a new one. */
  cloud: Cloud
  onSaved(one: CloudSignIn): void
  /** Somebody else changed it: the page reads the list again, and this dialog keeps what was typed. */
  onStale(): void
  onClose(): void
}

export function SignInDialog({ orgId, list, one, cloud, onSaved, onStale, onClose }: SignInDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const [form, setForm] = useState<SignInForm>(() => formOf(one, cloud))
  const [isTold, setTold] = useState(false)
  const [isBusy, setBusy] = useState(false)
  const [said, setSaid] = useState<FormFaults>({})
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  // the same sign-in sent twice, after a cut line, is made once
  const key = useRef(createIdempotencyKey())
  const others = useMemo(() => list.items.filter((other) => other.id !== one?.id), [list.items, one?.id])
  const name = form.name ?? usualName(form.cloud, others.map((other) => other.name))
  const faults = useMemo(() => faultsOf(form, name, others, t), [form, name, others, t])
  const shown: FormFaults = isTold ? { ...said, ...faults } : said
  const change = (next: Partial<SignInForm>) => {
    setProblem(null)
    setSaid({})
    key.current = createIdempotencyKey()
    setForm((form) => ({ ...form, ...next }))
  }

  async function submit() {
    if (isBusy) return
    setTold(true)
    if (Object.keys(faults).length > 0) return
    setBusy(true)
    setProblem(null)
    setSaid({})
    const body = bodyOf(form, name)
    try {
      onSaved(
        one
          ? await platform.call('cloudSignIns.update', { params: { orgId, signInId: one.id }, body: { ...body, expectedVersion: one.version } })
          : await platform.call('cloudSignIns.create', { params: { orgId }, body }, { idempotencyKey: key.current }),
      )
    } catch (error) {
      // the suggested name goes by the list: once sent, it stays, so that pressed again it is the same sign-in
      setForm((form) => ({ ...form, name }))
      if (isChangedMeanwhile(error)) onStale()
      const named = faultsSaid(error, t)
      setSaid(named)
      if (Object.keys(named).length === 0) setProblem(signInProblem(error))
      setBusy(false)
    }
  }

  const audience = suggestedAudience(form, name)
  return (
    <SettingsDialog
      name="cloud-sign-in"
      wide="lg"
      scrollBody
      busy={isBusy}
      title={t(one ? 'web.settings.cloudSignIn.changeTitle' : 'web.settings.cloudSignIn.addTitle')}
      onClose={onClose}
      onSubmit={() => void submit()}
      actions={
        <>
          <SecondaryButton disabled={isBusy} onClick={onClose}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={isBusy} data-sign-in-save="">{t(isBusy ? 'web.settings.network.saving' : one ? 'web.settings.network.save' : 'web.settings.cloudSignIn.add')}</PrimaryButton>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-cloud`} className="text-label-sm font-medium">{t('web.settings.cloudSignIn.cloudLabel')}</label>
        <select id={`${id}-cloud`} value={form.cloud} disabled={isBusy} onChange={(event) => change({ cloud: event.target.value as Cloud })} className={SELECT} data-sign-in-cloud="">
          {CLOUDS.map((value) => <option key={value} value={value}>{t(CLOUD_KEYS[value])}</option>)}
        </select>
      </div>
      <TextField
        id={`${id}-name`} label={t('web.settings.cloudSignIn.nameLabel')} hint={t('web.settings.cloudSignIn.nameHint')} value={name} disabled={isBusy} dir="ltr" className="w-full font-mono" maxLength={L.name}
        autoComplete="off" spellCheck={false} autoCapitalize="none" data-sign-in-name="" error={shown.name ?? null} onChange={(event) => change({ name: event.target.value })}
      />
      <Places orgId={orgId} form={form} fault={shown.places} isBusy={isBusy} onChange={change} />
      <Outside isOn={form.outside} isBusy={isBusy} onChange={(outside) => change({ outside })} />
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-minutes`} className="text-label-sm font-medium">{t('web.settings.cloudSignIn.minutesLabel')}</label>
        <select id={`${id}-minutes`} value={form.minutes} disabled={isBusy} aria-describedby={`${id}-minutes-hint`} onChange={(event) => change({ minutes: Number(event.target.value) })} className={`${SELECT} w-fit max-w-full`} data-sign-in-minutes="">
          {[...new Set([...MINUTES, form.minutes])].sort((a, b) => a - b).map((count) => <option key={count} value={count}>{t('web.settings.cloudSignIn.minutes', { count, number: formatNumber(count) })}</option>)}
        </select>
        <p id={`${id}-minutes-hint`} className="text-label-sm text-secondary">{t('web.settings.cloudSignIn.minutesHint')}</p>
      </div>
      <fieldset className="flex min-w-0 flex-col gap-4 rounded-md border border-border p-4" disabled={isBusy}>
        <legend className="px-1 text-label-sm font-medium">{t('web.settings.cloudSignIn.namesLabel')}</legend>
        {form.cloud !== 'other' && <p className="text-label-sm text-secondary">{t('web.settings.cloudSignIn.namesHint')}</p>}
        {CLOUD_FIELDS[form.cloud].map(({ field, label, example, hint, isNeeded }) => (
          <TextField
            key={`${form.cloud}-${field}`} id={`${id}-${field}`} label={isNeeded ? t(label) : t('web.settings.cloudSignIn.optional', { name: t(label) })} hint={hint ? t(hint) : undefined} placeholder={example} dir="ltr" className="w-full font-mono"
            autoComplete="off" spellCheck={false} autoCapitalize="none" data-sign-in-value={field} error={shown[`value.${field}`] ?? null} value={form.values[form.cloud][field] ?? ''}
            onChange={(event) => change({ values: { ...form.values, [form.cloud]: { ...form.values[form.cloud], [field]: event.target.value } } })}
          />
        ))}
        <TextField
          id={`${id}-audience`} label={form.cloud === 'other' ? t('web.settings.cloudSignIn.audienceLabel') : t('web.settings.cloudSignIn.optional', { name: t('web.settings.cloudSignIn.audienceLabel') })}
          hint={t(needsOwnAudience(form) ? 'web.settings.cloudSignIn.audienceOwn' : 'web.settings.cloudSignIn.audienceHint')} placeholder={audience} value={form.audience} dir="ltr" className="w-full font-mono" maxLength={L.audience}
          autoComplete="off" spellCheck={false} autoCapitalize="none" data-sign-in-audience="" error={shown.audience ?? null} onChange={(event) => change({ audience: event.target.value })}
        />
      </fieldset>
      <ProblemNotice problem={problem} inline />
    </SettingsDialog>
  )
}

interface PlacesProps {
  orgId: string
  form: SignInForm
  fault: string | undefined
  isBusy: boolean
  onChange(next: Partial<SignInForm>): void
}

/** The chosen ones, each with a button that takes it out, above a list of all with a search. */
function Places({ orgId, form, fault, isBusy, onChange }: PlacesProps) {
  const { t } = useTranslation()
  const id = useId()
  const [text, setText] = useState('')
  const search = useSettled(text.trim().slice(0, 100), 250)
  const hasSets = useSetFlag(RULE_SETS_FLAG, orgId)
  const repositories = useLoaded<Repository[]>(`sign-in-repositories:${orgId}:${search}`, async () => (await platform.call('repositories.list', { params: { orgId }, query: { ...wholeList(orgId), limit: 100, ...(search ? { query: search } : {}) } })).items)
  // whoever may not see the sets of rules chooses among the repositories
  const sets = useLoaded<Named[]>(`sign-in-sets:${orgId}:${hasSets}`, async () => (hasSets ? (await platform.call('ruleSets.list', { params: { orgId } }).catch(() => ({ items: [] as RuleSetList['items'] }))).items.map(({ id, name }) => ({ id, name })) : []))
  const isWithSets = takesRuleSets(form.cloud)
  const listed = useMemo(() => (repositories.state.status === 'ready' ? repositoryChoices(repositories.state.data, new Set()) : []), [repositories.state])
  const found = useMemo(() => (sets.state.status === 'ready' && isWithSets ? sets.state.data.filter((set) => holdsWords(text, set.name)) : []), [sets.state, isWithSets, text])
  const isLoading = repositories.state.status === 'loading' || sets.state.status === 'loading'
  const chosen = [...form.repositories.map((one) => ({ ...one, kind: 'repositories' as const })), ...(isWithSets ? form.ruleSets.map((one) => ({ ...one, kind: 'ruleSets' as const })) : [])]
  const toggle = (kind: 'repositories' | 'ruleSets') => ({ id, name }: Named) => onChange({ [kind]: toggled(form[kind], { id, name }) })
  return (
    <div role="group" aria-labelledby={`${id}-label`} aria-describedby={`${id}-hint${fault ? ` ${id}-fault` : ''}`} className="flex min-w-0 flex-col gap-2" data-sign-in-places="">
      <span id={`${id}-label`} className="text-label-sm font-medium">{t('web.settings.cloudSignIn.placesLabel')}</span>
      <p id={`${id}-hint`} className="text-label-sm text-secondary">{t(isWithSets ? 'web.settings.cloudSignIn.placesHint' : 'web.settings.cloudSignIn.placesHintAzure')}</p>
      <PickedChips items={chosen} disabled={isBusy} onTakeOut={(one) => toggle(one.kind)(one)} />
      <ListSearch label={t('web.settings.cloudSignIn.placesSearch')} value={text} onChange={setText} />
      <div className="flex max-h-56 min-w-0 flex-col overflow-y-auto rounded-md border border-border py-1">
        <PickRows name="repositories" title={t('web.settings.systems.pick.repositories')} items={listed} chosen={form.repositories} disabled={isBusy} onToggle={toggle('repositories')} />
        <PickRows name="rule-sets" title={t('web.settings.ruleSets.title')} items={found} chosen={form.ruleSets} disabled={isBusy} onToggle={toggle('ruleSets')} />
        {isLoading && <span role="status" className="px-3 py-2 text-label-sm text-secondary">{t('web.shell.loading')}</span>}
        {!isLoading && repositories.state.status === 'ready' && listed.length + found.length === 0 && <span role="status" className="px-3 py-2 text-label-sm text-secondary">{t(text.trim() ? 'web.settings.table.noMatch' : 'web.settings.cloudSignIn.noRepository')}</span>}
      </div>
      {repositories.state.status === 'error' && <LoadFailed error={repositories.state.error} onRetry={repositories.reload} name="sign-in-places" />}
      {fault && <p id={`${id}-fault`} role="alert" className="text-label-sm text-destructive wrap-anywhere" data-sign-in-fault="places">{fault}</p>}
    </div>
  )
}

function Outside({ isOn, isBusy, onChange }: { isOn: boolean; isBusy: boolean; onChange(isOn: boolean): void }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <label className="flex min-h-9 cursor-pointer items-start gap-2.5 py-1.5 text-label-sm has-[:disabled]:cursor-default max-sm:min-h-11 pointer-coarse:min-h-11">
      <input type="checkbox" checked={isOn} disabled={isBusy} aria-labelledby={`${id}-name`} aria-describedby={`${id}-hint`} onChange={(event) => onChange(event.target.checked)} className="mt-0.5 size-4 shrink-0 accent-accent-solid" data-sign-in-outside="" />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span id={`${id}-name`} className="font-medium">{t('web.settings.cloudSignIn.outside')}</span>
        <span id={`${id}-hint`} className="text-secondary">{t('web.settings.cloudSignIn.outsideHint')}</span>
      </span>
    </label>
  )
}
