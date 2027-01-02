/** **For all rules** (CTL-13): whom people ask, what everybody may read although a rule looks for it, and whether the record keeps some words. */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SlidersHorizontal } from 'lucide-react'
import { MESSAGE_RULE_LIMITS as L, type MessageRulesForAll } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { PrimaryButton, TextField } from '../../../pages/page-parts'
import { platform } from '../../../shell/platform'
import { ProblemNotice } from '../../components/ProblemNotice'
import { SettingsCard } from '../../components/SettingsCard'
import { SettingsSwitch } from '../../components/SettingsSwitch'
import type { SettingsProblem } from '../../settings-errors'
import { linesOf, wordsFault } from './model'
import { isChangedMeanwhile, ruleProblem } from './problems'
import { Lines } from './RuleDialog'

type Fields = { contact: string; exceptions: string; excerpts: boolean }
const fieldsOf = ({ contact, exceptions, excerpts }: MessageRulesForAll): Fields => ({ contact, exceptions: exceptions.join('\n'), excerpts })
const isSame = (a: Fields, b: Fields): boolean => a.contact.trim() === b.contact.trim() && a.excerpts === b.excerpts && linesOf(a.exceptions).join('\n') === linesOf(b.exceptions).join('\n')

export function ForAllCard({ orgId, forAll, onSaved, onStale }: { orgId: string; forAll: MessageRulesForAll; onSaved(forAll: MessageRulesForAll): void; onStale(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [base, setBase] = useState(forAll)
  const [fields, setFields] = useState<Fields>(() => fieldsOf(forAll))
  const [isBusy, setBusy] = useState(false)
  const [said, setSaid] = useState('')
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const typed = useRef(fields)
  typed.current = fields
  // somebody else changed it: theirs, unless something is being typed here
  if (forAll.version !== base.version) {
    setBase(forAll)
    if (isSame(fields, fieldsOf(base))) setFields(fieldsOf(forAll))
  }
  const isChanged = !isSame(fields, fieldsOf(forAll))
  const exceptions = linesOf(fields.exceptions)
  const fault = wordsFault(exceptions, L.exceptions, t)
  const change = (next: Partial<Fields>) => {
    setSaid('')
    setProblem(null)
    setFields((fields) => ({ ...fields, ...next }))
  }
  async function submit() {
    if (isBusy || !isChanged || fault) return
    const sent = fields
    setBusy(true)
    setProblem(null)
    setSaid('')
    try {
      const saved = await platform.call('messageRules.forAll', { params: { orgId }, body: { expectedVersion: forAll.version, contact: sent.contact.trim(), exceptions, excerpts: sent.excerpts } })
      if (typed.current === sent) setFields(fieldsOf(saved))
      onSaved(saved)
      setSaid(t('web.settings.messages.said.saved'))
    } catch (error) {
      if (isChangedMeanwhile(error)) onStale()
      setProblem(ruleProblem(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form noValidate onSubmit={(event) => { event.preventDefault(); void submit() }}>
      <SettingsCard id="settings-messages-all" icon={SlidersHorizontal} title={t('web.settings.messages.all.title')} subtitle={t('web.settings.messages.all.hint')}>
        <TextField id={`${id}-contact`} label={t('web.settings.messages.all.contact')} hint={t('web.settings.messages.all.contactHint')} value={fields.contact} disabled={isBusy} dir="auto" className="w-full" maxLength={L.contact}
          autoComplete="off" placeholder={t('web.settings.messages.all.contactExample')} data-all-contact="" onChange={(event) => change({ contact: event.target.value })} />
        <Lines id={`${id}-exceptions`} name="exceptions" label={t('web.settings.messages.all.exceptions')} hint={t('web.settings.messages.all.exceptionsHint', { most: formatNumber(L.exceptions) })} rows={3} value={fields.exceptions}
          isBusy={isBusy} fault={fault ?? undefined} onChange={(text) => change({ exceptions: text })} />
        <label className="flex min-w-0 cursor-pointer items-start gap-3 text-label-sm">
          <SettingsSwitch checked={fields.excerpts} disabled={isBusy} aria-labelledby={`${id}-excerpts`} aria-describedby={`${id}-excerpts-hint`} onChange={(event) => change({ excerpts: event.target.checked })} data-all-excerpts="" />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span id={`${id}-excerpts`} className="font-medium">{t('web.settings.messages.all.excerpts')}</span>
            <span id={`${id}-excerpts-hint`} className="text-secondary">{t('web.settings.messages.all.excerptsHint', { count: L.excerptDays, number: formatNumber(L.excerptDays) })}</span>
          </span>
        </label>
        <ProblemNotice problem={problem} inline />
        <div className="flex flex-wrap items-center gap-3">
          <PrimaryButton type="submit" className="max-sm:min-h-11 pointer-coarse:min-h-11" aria-disabled={isBusy || !isChanged || undefined} data-all-save="">{t(isBusy ? 'web.settings.network.saving' : 'web.settings.network.save')}</PrimaryButton>
          <span role="status" data-press-result="" className="text-label-sm text-secondary" data-all-said="">{said}</span>
        </div>
      </SettingsCard>
    </form>
  )
}
