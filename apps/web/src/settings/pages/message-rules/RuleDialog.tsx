/**
 * Adds a rule for messages, or changes one (CTL-13). What was typed stays in the dialog whatever the platform answers, also for the kinds that are not
 * chosen. A service of one's own gets its secret with its first rule: it is shown once, by the card.
 */
import { useId, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  MESSAGE_RULE_ACTIONS, MESSAGE_RULE_KINDS, MESSAGE_RULE_LIMITS as L, type MessagePersonalKind, type MessageRule, type MessageRuleAction, type MessageRuleKind, type MessageRuleList,
  type MessageRuleMade,
} from '@nexgile/platform-client'
import { formatNumber, startSentence } from '../../../format'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../../pages/page-parts'
import { isMaybeOwn, mayStandThere, wasMaybeDone } from '../../../shell/errors'
import { platform } from '../../../shell/platform'
import { useSession } from '../../../shell/session'
import { Choice } from '../../components/form-fields'
import { ProblemNotice } from '../../components/ProblemNotice'
import { SettingsDialog } from '../../components/SettingsDialog'
import { SettingsSwitch } from '../../components/SettingsSwitch'
import type { SettingsProblem } from '../../settings-errors'
import { faultsOf, formOf, type PersonalGroup, PERSONAL_GROUPS, personalWords, type RuleFaults, type RuleForm, thenWords, usualName, whatOf } from './model'
import { faultsSaid, isChangedMeanwhile, ruleProblem } from './problems'

const FIELD = 'min-w-0 rounded-md border bg-background px-3 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent'
const SELECT = `${FIELD} h-10 border-[color:var(--border-control)] max-sm:h-11 pointer-coarse:h-11`

const KIND_KEYS: Record<MessageRuleKind, { name: string; hint: string }> = {
  keys: { name: 'web.settings.messages.kind.keys', hint: 'web.settings.messages.kindHint.keys' },
  personal: { name: 'web.settings.messages.kind.personal', hint: 'web.settings.messages.kindHint.personal' },
  words: { name: 'web.settings.messages.kind.words', hint: 'web.settings.messages.kindHint.words' },
  pattern: { name: 'web.settings.messages.kind.pattern', hint: 'web.settings.messages.kindHint.pattern' },
  subject: { name: 'web.settings.messages.kind.subject', hint: 'web.settings.messages.kindHint.subject' },
  files: { name: 'web.settings.messages.kind.files', hint: 'web.settings.messages.kindHint.files' },
  service: { name: 'web.settings.messages.kind.service', hint: 'web.settings.messages.kindHint.service' },
}
const THEN_HINTS: Record<MessageRuleAction, string> = {
  note: 'web.settings.messages.thenHint.note',
  hide: 'web.settings.messages.thenHint.hide',
  ask: 'web.settings.messages.thenHint.ask',
  refuse: 'web.settings.messages.thenHint.refuse',
}
const GROUP_KEYS: Record<PersonalGroup, string> = {
  people: 'web.settings.messages.group.people',
  money: 'web.settings.messages.group.money',
  papers: 'web.settings.messages.group.papers',
  devices: 'web.settings.messages.group.devices',
}
const SECONDS = [1, 2, 3, 5, 10, 15, 30] as const

export interface RuleDialogProps {
  orgId: string
  list: MessageRuleList
  /** The one that is changed, as the list has it now; without it, a new one is made. */
  rule: MessageRule | null
  onSaved(made: MessageRuleMade): void
  /** Somebody else changed it: the page reads the list again, and this dialog keeps what was typed. */
  onStale(): void
  onClose(): void
}

export function RuleDialog({ orgId, list, rule, onSaved, onStale, onClose }: RuleDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const me = useSession().session?.user.id
  const [form, setForm] = useState<RuleForm>(() => formOf(rule))
  const [isTold, setTold] = useState(false)
  const [isBusy, setBusy] = useState(false)
  const [said, setSaid] = useState<RuleFaults>({})
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const others = useMemo(() => list.items.filter((one) => one.id !== rule?.id), [list.items, rule?.id])
  const name = form.name ?? usualName(form.kind, others.map((one) => one.name), t)
  const faults = useMemo(() => faultsOf(form, name, others, t), [form, name, others, t])
  const shown: RuleFaults = isTold ? { ...said, ...faults } : said
  const change = (next: Partial<RuleForm>) => {
    setProblem(null)
    setSaid({})
    setForm((form) => ({ ...form, ...next }))
  }

  /** Nobody answered, now or the last time, and the rule is there. The secret of a service is shown once, and never came: that one is said to be there already. */
  async function madeAllTheSame(name: string, kind: MessageRuleKind): Promise<MessageRule | null> {
    if (kind === 'service') return null
    const now = await platform.call('messageRules.get', { params: { orgId } }).catch(() => null)
    return now?.items.find((one) => one.name === name && one.what.kind === kind && one.createdBy?.id === me && !list.items.some(({ id }) => id === one.id)) ?? null
  }

  async function submit() {
    if (isBusy) return
    setTold(true)
    if (Object.keys(faults).length > 0) return
    setBusy(true)
    setProblem(null)
    setSaid({})
    const what = whatOf(form)
    const then = form.kind === 'service' ? null : form.then
    try {
      onSaved(
        rule
          ? await platform.call('messageRules.update', { params: { orgId, ruleId: rule.id }, body: { expectedVersion: rule.version, name: name.trim(), looks: { what, then }, on: form.on, setId: form.setId } })
          : await platform.call('messageRules.create', { params: { orgId }, body: { name: name.trim(), what, then, on: form.on, setId: form.setId } }),
      )
    } catch (error) {
      // the suggested name goes by the list: with this rule on it, the next press would make the same one again under another name
      setForm((form) => ({ ...form, name }))
      const made = !rule && (wasMaybeDone(error) || isMaybeOwn(error)) ? await madeAllTheSame(name.trim(), form.kind) : null
      if (made) return onSaved({ rule: made, secret: null })
      if (isChangedMeanwhile(error) || mayStandThere(error, 'name_taken')) onStale()
      const named = faultsSaid(error, t)
      setSaid(named)
      if (Object.keys(named).length === 0) setProblem(ruleProblem(error))
      setBusy(false)
    }
  }

  return (
    <SettingsDialog
      name="message-rule"
      wide="lg"
      scrollBody
      busy={isBusy}
      title={t(rule ? 'web.settings.messages.changeTitle' : 'web.settings.messages.addTitle')}
      onClose={onClose}
      onSubmit={() => void submit()}
      actions={(
        <>
          <SecondaryButton disabled={isBusy} onClick={onClose}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={isBusy} data-rule-save="">{t(isBusy ? 'web.settings.network.saving' : rule ? 'web.settings.network.save' : 'web.settings.messages.add')}</PrimaryButton>
        </>
      )}
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-kind`} className="text-label-sm font-medium">{t('web.settings.messages.kindLabel')}</label>
        <select id={`${id}-kind`} value={form.kind} disabled={isBusy} aria-describedby={`${id}-kind-hint`} onChange={(event) => change({ kind: event.target.value as MessageRuleKind })} className={SELECT} data-rule-kind="">
          {MESSAGE_RULE_KINDS.map((kind) => <option key={kind} value={kind}>{t(KIND_KEYS[kind].name)}</option>)}
        </select>
        <p id={`${id}-kind-hint`} className="text-label-sm text-secondary">{t(KIND_KEYS[form.kind].hint)}</p>
      </div>
      <LooksFor id={id} form={form} faults={shown} isBusy={isBusy} onChange={change} />
      {form.kind !== 'service' && (
        <Choice<MessageRuleAction>
          legend={t('web.settings.messages.thenLabel')} name="then" value={form.then} busy={isBusy} onPick={(then) => change({ then })}
          options={MESSAGE_RULE_ACTIONS.map((value) => ({ value, label: thenWords(value, t), hint: t(value !== 'hide' ? THEN_HINTS[value] : form.kind === 'files' ? 'web.settings.messages.thenHint.hideFile' : form.kind === 'subject' ? 'web.settings.messages.thenHint.hideWhole' : THEN_HINTS.hide) }))}
        />
      )}
      <TextField id={`${id}-name`} label={t('web.settings.messages.nameLabel')} hint={t('web.settings.messages.nameHint')} value={name} disabled={isBusy} className="w-full" maxLength={L.name} autoComplete="off"
        data-rule-name="" error={shown.name ?? null} onChange={(event) => change({ name: event.target.value })} />
      {list.sets.length > 0 && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-set`} className="text-label-sm font-medium">{t('web.settings.messages.whereLabel')}</label>
          <select id={`${id}-set`} value={form.setId ?? ''} disabled={isBusy} onChange={(event) => change({ setId: event.target.value || null })} className={SELECT} data-rule-set="">
            <option value="">{t('web.settings.messages.everywhere')}</option>
            {list.sets.map((set) => <option key={set.id} value={set.id}>{t('web.settings.messages.inSet', { name: set.name })}</option>)}
          </select>
        </div>
      )}
      {rule && (
        <label className="flex min-h-9 w-fit cursor-pointer items-center gap-3 text-label-sm max-sm:min-h-11 pointer-coarse:min-h-11">
          <SettingsSwitch checked={form.on} disabled={isBusy} onChange={(event) => change({ on: event.target.checked })} data-rule-on="" />
          {t('web.settings.messages.isOn')}
        </label>
      )}
      <ProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

interface LooksForProps {
  id: string
  form: RuleForm
  faults: RuleFaults
  isBusy: boolean
  onChange(next: Partial<RuleForm>): void
}

/** The fields of the kind that is chosen. */
function LooksFor({ id, form, faults, isBusy, onChange }: LooksForProps) {
  const { t } = useTranslation()
  const lines = (field: 'words' | 'about' | 'files', label: string, hint: string, rows: number, options: { mono?: boolean; max?: number } = {}) => (
    <Lines id={`${id}-${field}`} name={field} label={label} hint={hint} rows={rows} value={form[field]} isBusy={isBusy} fault={faults[field]} onChange={(text) => onChange({ [field]: text })} {...options} />
  )
  switch (form.kind) {
    case 'keys':
      return null
    case 'personal':
      return <Personal chosen={form.personal} fault={faults.personal} isBusy={isBusy} onChange={(personal) => onChange({ personal })} />
    case 'words':
      return lines('words', t('web.settings.messages.words'), t('web.settings.messages.wordsHint'), 4)
    case 'pattern':
      return (
        <TextField id={`${id}-pattern`} label={t('web.settings.messages.pattern')} hint={t('web.settings.messages.patternHint')} value={form.pattern} disabled={isBusy} dir="ltr" className="w-full font-mono"
          maxLength={L.pattern} autoComplete="off" spellCheck={false} autoCapitalize="none" data-rule-pattern="" error={faults.pattern ?? null} onChange={(event) => onChange({ pattern: event.target.value })} />
      )
    case 'subject':
      return (
        <>
          {lines('about', t('web.settings.messages.about'), t('web.settings.messages.aboutHint'), 3, { max: L.about })}
          <Everywhere id={id} isOn={form.everywhere} isBusy={isBusy} hint={t('web.settings.messages.everywhereSubject')} onChange={(everywhere) => onChange({ everywhere })} />
        </>
      )
    case 'files':
      return lines('files', t('web.settings.messages.files'), t('web.settings.messages.filesHint'), 4, { mono: true })
    case 'service':
      return (
        <>
          <TextField id={`${id}-url`} label={t('web.settings.messages.url')} hint={t('web.settings.messages.urlHint')} value={form.url} disabled={isBusy} dir="ltr" className="w-full font-mono" type="url"
            maxLength={L.url} autoComplete="off" spellCheck={false} autoCapitalize="none" data-rule-url="" error={faults.url ?? null} onChange={(event) => onChange({ url: event.target.value })} />
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={`${id}-seconds`} className="text-label-sm font-medium">{t('web.settings.messages.seconds')}</label>
            <select id={`${id}-seconds`} value={form.seconds} disabled={isBusy} onChange={(event) => onChange({ seconds: Number(event.target.value) })} className={`${SELECT} w-fit max-w-full`} data-rule-seconds="">
              {[...new Set([...SECONDS, form.seconds])].sort((a, b) => a - b).map((count) => <option key={count} value={count}>{t('web.settings.messages.secondsOf', { count, number: formatNumber(count) })}</option>)}
            </select>
          </div>
          <Choice<RuleForm['away']>
            legend={t('web.settings.messages.away')} name="away" value={form.away} busy={isBusy} onPick={(away) => onChange({ away })}
            options={[
              { value: 'stop', label: t('web.settings.messages.awayStop'), hint: t('web.settings.messages.awayStopHint') },
              { value: 'go_on', label: t('web.settings.messages.awayGoOn'), hint: t('web.settings.messages.awayGoOnHint') },
            ]}
          />
          <Everywhere id={id} isOn={form.everywhere} isBusy={isBusy} hint={t('web.settings.messages.everywhereService')} onChange={(everywhere) => onChange({ everywhere })} />
          <Notice tone="info">{t('web.settings.messages.serviceSees')}</Notice>
        </>
      )
  }
}

export function Lines({ id, name, label, hint, rows, value, isBusy, fault, mono = false, max, onChange }: {
  id: string
  name: string
  label: string
  hint: ReactNode
  rows: number
  value: string
  isBusy: boolean
  fault?: string | undefined
  mono?: boolean
  max?: number
  onChange(text: string): void
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-label-sm font-medium">{label}</label>
      <textarea
        id={id} rows={rows} dir={mono ? 'ltr' : 'auto'} value={value} disabled={isBusy} maxLength={max} autoComplete="off" spellCheck={false} autoCapitalize="none" aria-invalid={fault ? true : undefined}
        aria-describedby={`${id}-hint${fault ? ` ${id}-fault` : ''}`} onChange={(event) => onChange(event.target.value)} data-rule-lines={name}
        className={`${FIELD} max-h-72 py-2 ${mono ? 'font-mono' : ''} ${fault ? 'border-destructive' : 'border-[color:var(--border-control)]'}`}
      />
      <p id={`${id}-hint`} className="text-label-sm text-secondary wrap-anywhere">{hint}</p>
      {fault && <p id={`${id}-fault`} role="alert" className="text-label-sm text-destructive wrap-anywhere" data-rule-fault={name}>{fault}</p>}
    </div>
  )
}

function Everywhere({ id, isOn, isBusy, hint, onChange }: { id: string; isOn: boolean; isBusy: boolean; hint: string; onChange(isOn: boolean): void }) {
  const { t } = useTranslation()
  return (
    <label className="flex min-h-9 cursor-pointer items-start gap-2.5 py-1.5 text-label-sm has-[:disabled]:cursor-default max-sm:min-h-11 pointer-coarse:min-h-11">
      <input type="checkbox" checked={isOn} disabled={isBusy} aria-labelledby={`${id}-everywhere`} aria-describedby={`${id}-everywhere-hint`} onChange={(event) => onChange(event.target.checked)}
        className="mt-0.5 size-4 shrink-0 accent-accent-solid" data-rule-everywhere="" />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span id={`${id}-everywhere`} className="font-medium">{t('web.settings.messages.alsoResults')}</span>
        <span id={`${id}-everywhere-hint`} className="text-secondary">{hint}</span>
      </span>
    </label>
  )
}

/** Twenty kinds in four groups; the box of a group takes all of them, or none. */
function Personal({ chosen, fault, isBusy, onChange }: { chosen: readonly MessagePersonalKind[]; fault?: string | undefined; isBusy: boolean; onChange(kinds: MessagePersonalKind[]): void }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const pick = (kinds: readonly MessagePersonalKind[], isOn: boolean) => onChange(isOn ? [...new Set([...chosen, ...kinds])] : chosen.filter((one) => !kinds.includes(one)))
  return (
    <fieldset className="flex min-w-0 flex-col gap-3" aria-describedby={fault ? `${id}-fault` : undefined}>
      <legend className="mb-1.5 text-label-sm font-medium">{t('web.settings.messages.personalLabel')}</legend>
      <div className="grid min-w-0 gap-x-6 gap-y-3 sm:grid-cols-2">
        {PERSONAL_GROUPS.map(({ id: group, kinds }) => {
          const count = kinds.filter((kind) => chosen.includes(kind)).length
          return (
            <div key={group} role="group" aria-labelledby={`${id}-${group}`} className="flex min-w-0 flex-col">
              <label className="flex min-h-8 cursor-pointer items-center gap-2.5 text-label-sm font-medium max-sm:min-h-11 pointer-coarse:min-h-11">
                <input type="checkbox" checked={count === kinds.length} disabled={isBusy} ref={(box) => { if (box) box.indeterminate = count > 0 && count < kinds.length }}
                  onChange={(event) => pick(kinds, event.target.checked)} className="size-4 shrink-0 accent-accent-solid" data-rule-group={group} />
                <span id={`${id}-${group}`}>{t(GROUP_KEYS[group])}</span>
              </label>
              {kinds.map((kind) => (
                <label key={kind} className="flex min-h-8 cursor-pointer items-center gap-2.5 ps-6 text-label-sm max-sm:min-h-11 pointer-coarse:min-h-11">
                  <input type="checkbox" checked={chosen.includes(kind)} disabled={isBusy} onChange={(event) => pick([kind], event.target.checked)} className="size-4 shrink-0 accent-accent-solid" data-rule-personal={kind} />
                  <span className="min-w-0 wrap-anywhere">{startSentence(personalWords(kind, t), i18n.language || 'en')}</span>
                </label>
              ))}
            </div>
          )
        })}
      </div>
      {fault && <p id={`${id}-fault`} role="alert" className="text-label-sm text-destructive" data-rule-fault="personal">{fault}</p>}
    </fieldset>
  )
}
