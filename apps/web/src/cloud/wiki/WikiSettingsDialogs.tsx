/** The settings of one wiki, and those of all wikis of an organisation. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { WIKI_DEFAULTS, WIKI_LIMITS as L, WIKI_PACES, type Wiki, type WikiPace } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatLanguageName, formatNumber, typedNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SettingsSwitch } from '../../settings/components/SettingsSwitch'
import { Labelled, saidOf } from '../Labelled'
import { FIELD, LINK } from '../looks'
import { useStep } from '../use-step'
import { Refused } from './parts'
import { wikiRefusal } from './problems'
import { usdIn } from './shape'
import type { OrgWikis, WikiClient } from './use-wiki'
import { amount, holds, PACE_KEYS, WIKI_LANGUAGES } from './words'
import type { Read } from '../use-answer'

const INPUT = `${FIELD} h-9 w-full`
const FILE = '.nexgile/wiki.yaml'
const FOLDER = 'legacy/'

function Switch({ label, hint, checked, disabled, onChange, name }: { label: string; hint: string; checked: boolean; disabled: boolean; onChange(checked: boolean): void; name: string }) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4 text-label">
      <span className="min-w-0">{label}<span className="block text-label-sm text-secondary">{hint}</span></span>
      <SettingsSwitch checked={checked} disabled={disabled} onChange={({ target }) => onChange(target.checked)} data-switch={name} />
    </label>
  )
}

function Money({ id, label, hint, value, disabled, onChange, isWrong }: { id: string; label: string; hint: string; value: string; disabled: boolean; onChange(value: string): void; isWrong: boolean }) {
  const { t } = useTranslation()
  const problem = isWrong ? t('web.wiki.settings.moneyWrong', { min: amount(L.usdMin), max: formatNumber(L.usdMax) }) : null
  return (
    <Labelled id={id} label={label} hint={hint} problem={problem}>
      <span className="relative flex">
        <span aria-hidden="true" className="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 text-label text-secondary">$</span>
        <input {...saidOf(id, true, problem)} type="text" inputMode="decimal" autoComplete="off" value={value} disabled={disabled} maxLength={12} onChange={({ target }) => onChange(target.value)} className={`${INPUT} ps-6`} data-money="" />
      </span>
    </Labelled>
  )
}

interface Typed { isOn: boolean; pace: WikiPace; usd: string; audience: string; language: string; leftOut: string; model: string }

export function WikiSettingsDialog({ client, orgId, wiki, onClose, onSaved, onOld, onDelete }: { client: WikiClient; orgId: string; wiki: Wiki; onClose(): void; onSaved(wiki: Wiki): void; onOld(): void; onDelete: (() => void) | null }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const kept = wiki.settings ?? WIKI_DEFAULTS
  const [typed, setTyped] = useState<Partial<Typed>>({})
  const [isPressed, setPressed] = useState(false)
  const { busy, error, run } = useStep()
  const now: Typed = { isOn: kept.isOn, pace: kept.pace, usd: typedAmount(kept.monthlyUsd), audience: kept.audience, language: kept.language, leftOut: kept.leftOut.join('\n'), model: kept.model ?? '', ...typed }
  const change = (next: Partial<Typed>) => setTyped((last) => ({ ...last, ...next }))
  const says = new Set(wiki.file?.says)
  const fixed = holds(kept, wiki.file)
  const monthlyUsd = usdIn(typedNumber(now.usd))
  const isMoneyWrong = isPressed && monthlyUsd === null
  const folders = now.leftOut.split('\n').map((line) => line.trim()).filter(Boolean)
  const refusal = error === null ? null : wikiRefusal(error)
  const leftOutProblem = folders.length > L.leftOut ? t('web.wiki.settings.leftOutMost', { max: formatNumber(L.leftOut) }) : refusal?.key === 'web.wiki.refused.leftOut' ? t(refusal.key) : null
  const byFile = (field: 'audience' | 'language' | 'leftOut', hint: string) => (says.has(field) ? t('web.wiki.settings.byFile', { file: FILE }) : hint)
  const languages = [...new Set([...WIKI_LANGUAGES, now.language, fixed.language])].map((code) => [code, formatLanguageName(code, { locale: i18n.language })] as const).sort(([, a], [, b]) => a.localeCompare(b, i18n.language))
  const save = () => {
    setPressed(true)
    if (monthlyUsd === null || folders.length > L.leftOut) return
    run(async () => {
      try {
        const { wiki: next } = await client.call('wiki.settings.put', {
          params: { orgId, repositoryId: wiki.repository.id },
          body: { expectedVersion: wiki.version, isOn: now.isOn, pace: now.pace, monthlyUsd, audience: now.audience.trim(), language: now.language, leftOut: folders, model: now.model || null },
        })
        onSaved(next)
      } catch (error) {
        // what somebody else said meanwhile is read, and what was chosen here stays chosen
        if (wikiRefusal(error).isOld) onOld()
        throw error
      }
    })
  }
  return (
    <SettingsDialog
      name="wiki-settings" wide="lg" scrollBody busy={busy} title={t('web.wiki.settings.title')} onClose={onClose} onSubmit={save}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy} data-save="">{t('web.wiki.save')}</PrimaryButton></>}
    >
      <Switch name="on" label={t('web.wiki.settings.isOn')} hint={t('web.wiki.settings.isOnHint')} checked={now.isOn} disabled={busy} onChange={(isOn) => change({ isOn })} />
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <Labelled id={`${id}-pace`} label={t('web.wiki.settings.pace')} hint={t('web.wiki.settings.paceHint')}>
          <select id={`${id}-pace`} aria-describedby={`${id}-pace-hint`} value={now.pace} disabled={busy || !now.isOn} onChange={({ target }) => change({ pace: target.value as WikiPace })} className={INPUT} data-pace="">
            {WIKI_PACES.map((pace) => <option key={pace} value={pace}>{t(PACE_KEYS[pace])}</option>)}
          </select>
        </Labelled>
        <Money id={`${id}-usd`} label={t('web.wiki.settings.money')} hint={t('web.wiki.settings.moneyHint')} value={now.usd} disabled={busy} isWrong={isMoneyWrong} onChange={(usd) => change({ usd })} />
        <Labelled id={`${id}-audience`} label={t('web.wiki.settings.audience')} hint={byFile('audience', t('web.wiki.settings.audienceHint'))}>
          <input id={`${id}-audience`} aria-describedby={`${id}-audience-hint`} type="text" dir="auto" maxLength={L.audienceChars} value={says.has('audience') ? fixed.audience : now.audience} disabled={busy || says.has('audience')} placeholder={t('web.wiki.settings.audienceExample')} onChange={({ target }) => change({ audience: target.value })} className={INPUT} data-audience="" />
        </Labelled>
        <Labelled id={`${id}-language`} label={t('web.wiki.settings.language')} hint={byFile('language', t('web.wiki.settings.languageHint'))}>
          <select id={`${id}-language`} aria-describedby={`${id}-language-hint`} value={says.has('language') ? fixed.language : now.language} disabled={busy || says.has('language')} onChange={({ target }) => change({ language: target.value })} className={INPUT} data-language="">
            {languages.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </select>
        </Labelled>
      </div>
      <Labelled id={`${id}-left-out`} label={t('web.wiki.settings.leftOut')} hint={byFile('leftOut', t('web.wiki.settings.leftOutHint'))} problem={leftOutProblem}>
        <textarea {...saidOf(`${id}-left-out`, true, leftOutProblem)} dir="ltr" rows={3} spellCheck={false} value={says.has('leftOut') ? fixed.leftOut.join('\n') : now.leftOut} disabled={busy || says.has('leftOut')} placeholder={FOLDER} onChange={({ target }) => change({ leftOut: target.value })} className={`${FIELD} w-full py-1.5 font-mono`} data-left-out="" />
      </Labelled>
      {(wiki.models.length > 0 || now.model !== '') && (
        <Labelled id={`${id}-model`} label={t('web.wiki.settings.model')} hint={t('web.wiki.settings.modelHint')}>
          <select id={`${id}-model`} aria-describedby={`${id}-model-hint`} value={now.model} disabled={busy} onChange={({ target }) => change({ model: target.value })} className={INPUT} data-model="">
            <option value="">{t('web.wiki.settings.modelOfOrg')}</option>
            {[...new Set([...wiki.models, ...(now.model ? [now.model] : [])])].map((model) => <option key={model} value={model}>{written(model)}</option>)}
          </select>
        </Labelled>
      )}
      {onDelete && <p><button type="button" disabled={busy} onClick={onDelete} className={`${LINK} !text-destructive`} data-delete-wiki="">{t('web.wiki.delete.button')}</button></p>}
      {refusal?.key !== 'web.wiki.refused.leftOut' && <Refused error={error} />}
    </SettingsDialog>
  )
}

/** As it stands in the field: "20", "0.5". */
const typedAmount = (usd: number): string => String(usd)

export function OrgWikiSettingsDialog({ client, orgId, read, onClose, onSaved }: { client: WikiClient; orgId: string; read: Read<OrgWikis>; onClose(): void; onSaved(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [typed, setTyped] = useState<{ isAutomatic?: boolean; usd?: string }>({})
  const [isPressed, setPressed] = useState(false)
  const { busy, error, run } = useStep()
  const kept = read.value
  if (!kept) return null
  const isAutomatic = typed.isAutomatic ?? kept.settings.isAutomatic
  const usd = typed.usd ?? typedAmount(kept.settings.monthlyUsd)
  const monthlyUsd = usdIn(typedNumber(usd))
  return (
    <SettingsDialog
      name="wikis-settings" wide busy={busy} title={t('web.wiki.org.title')} onClose={onClose}
      onSubmit={() => {
        setPressed(true)
        if (monthlyUsd === null) return
        run(async () => {
          try {
            read.put(await client.call('wiki.org.put', { params: { orgId }, body: { expectedVersion: kept.version, isAutomatic, monthlyUsd } }))
            onSaved()
          } catch (error) {
            if (wikiRefusal(error).isOld) read.again()
            throw error
          }
        })
      }}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy} data-save="">{t('web.wiki.save')}</PrimaryButton></>}
    >
      <Switch name="automatic" label={t('web.wiki.org.isAutomatic')} hint={t('web.wiki.org.isAutomaticHint')} checked={isAutomatic} disabled={busy} onChange={(next) => setTyped((last) => ({ ...last, isAutomatic: next }))} />
      <Money id={`${id}-usd`} label={t('web.wiki.org.money')} hint={t('web.wiki.org.moneyHint', { spent: amount(kept.monthUsd) })} value={usd} disabled={busy} isWrong={isPressed && monthlyUsd === null} onChange={(next) => setTyped((last) => ({ ...last, usd: next }))} />
      <Refused error={error} />
    </SettingsDialog>
  )
}
