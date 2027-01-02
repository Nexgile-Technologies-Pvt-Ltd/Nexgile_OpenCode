/** Which addresses the organisation allows for skills (BLD-7): none, those of a list, or all. Everybody reads it, and an Owner or an Admin says it with a reason. */
import { useCallback, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_ADDRESS_RULES, STUDIO_SKILL_SOURCE_LIMITS as L, type StudioAddressRule, type StudioSkillAddresses, type StudioSkillAddressesNew } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { detailNumber, reasonOf } from '../../../shell/errors'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { Problem, Reading, SaidHere } from '../../changes/parts'
import { useKeptAnswer, useRead } from '../../changes/use-read'
import type { StudioClient } from '../../home-store'
import { CARD, SECTION_TITLE } from '../../layout'
import { textOf } from '../../project/name'
import { FIELD, LABEL, useStep } from '../../release/parts'
import { useUnsentFields } from '../../unsent'
import { Refused } from '../parts'
import { skillProblem } from '../skill-words'

const RULES: Readonly<Record<StudioAddressRule, { is: string; option: string; hint: string }>> = {
  none: { is: 'studio.skills.rule.none', option: 'studio.skills.rule.option.none', hint: 'studio.skills.rule.option.noneHint' },
  list: { is: 'studio.skills.rule.list', option: 'studio.skills.rule.option.list', hint: 'studio.skills.rule.option.listHint' },
  all: { is: 'studio.skills.rule.all', option: 'studio.skills.rule.option.all', hint: 'studio.skills.rule.option.allHint' },
}
/** What stands in the field, one address in each line. */
export const linesOf = (text: string): string[] => text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== '')

type Missing = 'lines' | 'tooMany' | 'reason'
function RuleDialog({ client, now, onClose, onSaved }: { client: StudioClient; now: StudioSkillAddresses; onClose(): void; onSaved(): void }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const id = useId()
  /** As it was when the person began. */
  const [opened] = useState(now)
  const { fields: { rule: said, lines, reason }, type, forget } = useUnsentFields(`skills.addresses.${orgId}`, { rule: now.number === 0 ? 'list' : now.rule, lines: now.list.join('\n'), reason: '' })
  const rule = said as StudioAddressRule
  const [missing, setMissing] = useState<ReadonlySet<Missing>>(new Set())
  const { busy, error, run } = useStep(undefined, skillProblem)
  const leave = () => { forget(); onClose() }
  const save = () => {
    const list = linesOf(lines)
    const why = textOf(reason).replace(/\s+/g, ' ')
    const wrong = new Set<Missing>([...(rule === 'list' && list.length === 0 ? ['lines' as const] : []), ...(rule === 'list' && list.length > L.allowed ? ['tooMany' as const] : []), ...(why === '' ? ['reason' as const] : [])])
    setMissing(wrong)
    if (wrong.size > 0) return
    // the list of another rule stays as it was: a line that is no address is not looked at then
    const body: StudioSkillAddressesNew = { base: opened.number, rule, list: rule === 'list' ? list : opened.list, reason: why }
    void run('save', async () => {
      await client.call('studio.skills.allow', { params: { orgId }, body })
      forget()
      onSaved()
    })
  }
  // the answer counts what was sent, and the person counts what stands in the field, with the empty lines
  const wrongAt = reasonOf(error) === 'address_line' ? detailNumber(error, 'line') : undefined
  const lineAt = wrongAt === undefined ? undefined : lines.split(/\r?\n/).flatMap((line, at) => (line.trim() === '' ? [] : [at]))[wrongAt] ?? wrongAt
  const isNewer = reasonOf(error) === 'newer_version'
  const ofLines = missing.has('lines') ? t('studio.skills.rule.linesMissing') : missing.has('tooMany') ? t('studio.skills.rule.linesTooMany', { max: formatNumber(L.allowed) }) : lineAt !== undefined ? t('studio.skills.rule.lineWrong', { line: formatNumber(lineAt + 1) }) : null
  return (
    <SettingsDialog
      name="studio-skill-addresses" title={t('studio.skills.rule.title')} wide="lg" scrollBody busy={busy !== null} onClose={leave} onSubmit={save}
      actions={<><SecondaryButton onClick={leave} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy !== null} aria-busy={busy !== null} data-rule-save="">{t('studio.skills.rule.save')}</PrimaryButton></>}
    >
      <fieldset className="flex min-w-0 flex-col gap-2" disabled={busy !== null}>
        <legend className="sr-only">{t('studio.skills.rule.title')}</legend>
        {STUDIO_ADDRESS_RULES.map((one) => (
          <label key={one} className="flex min-h-7 min-w-0 items-start gap-2.5">
            <input type="radio" name="skill-addresses" value={one} checked={rule === one} aria-describedby={`${id}-${one}`} onChange={() => type('rule', one)} className="mt-0.5 size-4 shrink-0" data-rule-option={one} />
            <span className="min-w-0"><span className="block text-label font-medium">{t(RULES[one].option)}</span><span id={`${id}-${one}`} className="block text-label-sm text-secondary">{t(RULES[one].hint)}</span></span>
          </label>
        ))}
      </fieldset>
      {rule === 'list' && (
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-lines`} className={LABEL}>{t('studio.skills.rule.lines')}</label>
          <p id={`${id}-lines-hint`} className="text-label-sm text-secondary">{t('studio.skills.rule.linesHint')}</p>
          <textarea
            id={`${id}-lines`} rows={5} dir="ltr" value={lines} disabled={busy !== null} autoCapitalize="none" spellCheck={false} aria-required="true" aria-invalid={ofLines !== null || undefined} aria-describedby={`${id}-lines-hint${ofLines === null ? '' : ` ${id}-lines-wrong`}`}
            onChange={({ target }) => { type('lines', target.value); setMissing(new Set([...missing].filter((one) => one === 'reason'))) }} className={`${FIELD} w-full py-1.5 font-mono`} data-rule-lines=""
          />
          {ofLines !== null && <p id={`${id}-lines-wrong`} role="alert" className="text-label-sm text-destructive" data-rule-wrong="">{ofLines}</p>}
        </div>
      )}
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-reason`} className={LABEL}>{t('studio.skills.rule.reason')}</label>
        <p id={`${id}-reason-hint`} className="text-label-sm text-secondary">{t('studio.skills.rule.reasonHint')}</p>
        <input
          id={`${id}-reason`} type="text" dir="auto" value={reason} maxLength={L.reason} disabled={busy !== null} autoComplete="off" aria-required="true" aria-invalid={missing.has('reason') || undefined} aria-describedby={`${id}-reason-hint${missing.has('reason') ? ` ${id}-reason-missing` : ''}`}
          onChange={({ target }) => { type('reason', target.value); setMissing(new Set([...missing].filter((one) => one !== 'reason'))) }} className={`${FIELD} h-9 w-full`} data-rule-reason=""
        />
        {missing.has('reason') && <p id={`${id}-reason-missing`} className="text-label-sm text-destructive">{t('studio.skills.rule.reasonMissing')}</p>}
      </div>
      {isNewer ? <Notice>{t('studio.skills.rule.newer')}</Notice> : lineAt === undefined && <Refused error={error} />}
    </SettingsDialog>
  )
}

export function AddressRule({ client }: { client: StudioClient }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const id = useId()
  const [isOpen, setOpen] = useState(false)
  const [isSaved, setSaved] = useState(false)
  const answer = useRead(useCallback((signal: AbortSignal) => client.call('studio.skills.addresses', { params: { orgId } }, { signal }), [client, orgId]))
  const { again } = answer
  // the button that opened the dialog stays where it is, so that the focus comes back to it
  const { value, error } = useKeptAnswer(answer)
  const close = () => { setOpen(false); again() }
  return (
    <section aria-labelledby={id} className={CARD} data-address-rule={value?.rule}>
      <h2 id={id} className={SECTION_TITLE}>{t('studio.skills.rule.title')}</h2>
      {error !== null && <Problem error={error} onRetry={again} />}
      {!value && error === null && <Reading text={t('studio.skills.from.looking')} />}
      {value && (
        <>
          <div className="flex min-w-0 flex-col gap-1 text-label">
            <p>{t(value.number === 0 ? 'studio.skills.rule.first' : RULES[value.rule].is)}</p>
            {value.rule === 'list' && <ul role="list" className="flex max-h-60 min-w-0 flex-col gap-0.5 overflow-y-auto ps-3 font-mono text-label-sm" data-rule-list={value.list.length}>{value.list.map((line) => <li key={line} dir="ltr" className="wrap-anywhere">{written(line)}</li>)}</ul>}
            {value.changedAt !== null && <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{t('studio.skills.rule.changedBy', { name: value.changedBy?.name || t('studio.changes.maker.nobody'), time: formatDateTime(value.changedAt), reason: written(value.reason) })}</p>}
          </div>
          {value.mayChange ? <SecondaryButton onClick={() => { setSaved(false); setOpen(true) }} className="self-start" data-rule-change="">{t(value.number === 0 ? 'studio.skills.rule.choose' : 'studio.skills.rule.change')}</SecondaryButton> : <p className="text-label-sm text-secondary" data-rule-ask="">{t('studio.skills.rule.ask')}</p>}
        </>
      )}
      <SaidHere isResult>{isSaved && <p className="text-label-sm font-medium" data-rule-saved="">{t('studio.skills.rule.saved')}</p>}</SaidHere>
      {isOpen && value && <RuleDialog client={client} now={value} onClose={close} onSaved={() => { setSaved(true); close() }} />}
    </section>
  )
}
