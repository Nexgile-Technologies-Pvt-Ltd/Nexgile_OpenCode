/** "It is the same as another one" (CMP-3), by hand: when two names of one machine hide that two connections lead to one system. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, type CompanySource } from '@nexgile/platform-client'
import { NotRead, Refused } from '../../cloud/data/parts'
import { useAnswer } from '../../cloud/use-answer'
import { useStep } from '../../cloud/use-step'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { ListSearch } from '../../settings/components/SettingsList'
import { useSettled } from '../../settings/components/use-settled'
import { apart, nameProps, shortName } from '../../shell/display'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { familyOf, reachedBy, sourceProblem, titleOfSystem } from './words'

const ROWS = 100

interface JoinDialogProps {
  source: CompanySource
  onClose(): void
  onOld(refused: unknown): void
  /** `other`: the name that the other one had. */
  onJoined(next: CompanySource, other: string): void
}

export function JoinDialog({ source, onClose, onOld, onJoined }: JoinDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const { orgId } = useCurrentOrg()
  const [text, setText] = useState('')
  const query = useSettled(text.trim(), 250)
  const [chosen, setChosen] = useState<CompanySource | null>(null)
  const { busy, error, run, clear } = useStep()
  const read = useAnswer(`${orgId}|${query}`, (signal) => platform.call('companySources.list', { params: { orgId }, query: { limit: ROWS, ...(query !== '' && { query }) } }, { signal }))
  // another kind of system is never the same one
  const others = (read.value?.items ?? []).filter(({ key, system }) => key !== source.key && familyOf(system) === familyOf(source.system))
  const isMore = read.value?.nextCursor != null
  const join = () => {
    if (!chosen) return
    run(async () => {
      try {
        const { source: next } = await platform.call('companySources.join', { params: { orgId, source: source.key }, body: { expectedVersion: source.version!, with: { kind: 'source', key: chosen.key } } }, { idempotencyKey: createIdempotencyKey() })
        onJoined(next, chosen.name)
      } catch (refused) {
        onOld(refused)
        read.again()
        throw refused
      }
    })
  }
  return (
    <SettingsDialog
      name="join-source" wide="lg" scrollBody steady busy={busy} title={t('companyMap.sources.join.title', { name: apart(shortName(source.name)) })} onClose={onClose} onSubmit={join}
      description={<p>{t('companyMap.sources.join.about')}</p>}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy || !chosen} data-join-now="">{t(busy ? 'companyMap.sources.join.busy' : 'companyMap.sources.join.do')}</PrimaryButton></>}
    >
      <ListSearch isWide label={t('companyMap.sources.search')} value={text} onChange={(next) => { clear(); setText(next); setChosen(null) }} />
      {read.error !== null && <NotRead error={read.error} reading={read.reading} onRetry={read.again} describe={sourceProblem} />}
      {!read.value && read.error === null && <p role="status" className="text-label text-secondary">{t('companyMap.sources.loading')}</p>}
      {read.value && (
        <fieldset className={`flex min-w-0 flex-col ${read.isOther ? 'opacity-60' : ''}`} disabled={busy}>
          <legend className="sr-only">{t('companyMap.sources.join.which')}</legend>
          {others.map((one) => (
            <label key={one.key} className="flex min-w-0 cursor-pointer items-start gap-2.5 border-t border-border py-2.5 text-label first-of-type:border-t-0 pointer-coarse:py-3.5" data-join-with={one.key}>
              <input type="radio" name={id} checked={chosen?.key === one.key} onChange={() => { clear(); setChosen(one) }} className="mt-1 size-4 shrink-0 accent-accent-solid" />
              <span className="flex min-w-0 flex-col"><span className="font-medium wrap-anywhere" {...nameProps(one.name)} /><span className="text-label-sm text-secondary wrap-anywhere">{titleOfSystem(one.system)} · {reachedBy(one, t)}</span></span>
            </label>
          ))}
          {others.length === 0 && <p className="py-2 text-label-sm text-secondary" role="status">{t('companyMap.sources.join.none', { system: titleOfSystem(source.system) })}</p>}
          {isMore && <p className="py-2 text-label-sm text-secondary">{t('companyMap.sources.join.more')}</p>}
        </fieldset>
      )}
      {chosen && <p role="status" className="text-label-sm wrap-anywhere" data-join-says="">{t('companyMap.sources.join.says', { other: apart(shortName(chosen.name)), name: apart(shortName(source.name)) })}</p>}
      <Refused error={error} describe={sourceProblem} />
    </SettingsDialog>
  )
}
