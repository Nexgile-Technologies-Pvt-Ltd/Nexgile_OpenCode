/** One group begins (SCN-3): how bad its findings are at least, how many pull requests, what exactly changes, and what cannot be repaired this way. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CODE_FINDING_LIMITS as F, CODE_FINDING_SEVERITIES, FINDING_SOURCE_LIMITS as L, type CodeFindingSeverity, type RepairBatch, type RepairGroup, type RepairGroupPackage, type RepairGroups } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatNumber, typedNumber } from '../../format'
import { useOnce } from '../../studio/once'
import { useUnsentText } from '../../studio/unsent'
import { Labelled, saidOf } from '../Labelled'
import { shortName } from '../repositories'
import { useAnswer } from '../use-answer'
import { useStep } from '../use-step'
import { closesWords, groupWords, raiseWords, STEP_KEYS } from './group-words'
import { viewOf } from './asked'
import { FIELD, NotRead } from './parts'
import { securityProblem } from './problems'
import { Frame } from './SayDialogs'
import type { SecurityClient } from './use-findings'
import { severityWord } from './words'

/** This and everything worse, with how many findings that are: only where it makes a difference. */
export function severitiesOf({ severities }: Pick<RepairGroup, 'severities'>): Array<{ from: CodeFindingSeverity; findings: number }> {
  let findings = 0
  return CODE_FINDING_SEVERITIES.flatMap((from) => {
    findings += severities[from]
    return severities[from] > 0 ? [{ from, findings }] : []
  })
}

const FILES_SHOWN = 3
export function PackageLine({ one }: { one: RepairGroupPackage }) {
  const { t } = useTranslation()
  const files = one.files.slice(0, FILES_SHOWN).map((file) => written(file)).join(', ')
  const left = one.files.length - FILES_SHOWN
  return (
    <li className="min-w-0 border-b border-border py-1.5 last:border-b-0" data-package={one.name} data-to={one.to ?? ''}>
      <span dir="auto" className="block text-label-sm font-medium wrap-anywhere">{written(one.name)} <span className="font-normal tabular-nums">{raiseWords(one)}</span></span>
      <span dir="auto" className="block text-label-sm text-secondary wrap-anywhere">{[one.to && t(STEP_KEYS[one.step]), shortName(one.repository.fullName), left > 0 ? t('web.security.batch.filesMore', { files, number: formatNumber(left) }) : files].filter(Boolean).join(' · ')}</span>
    </li>
  )
}

/** Packages that nobody can raise, each with its sentence. */
export function NoFix({ packages }: { packages: readonly RepairGroupPackage[] }) {
  const { t } = useTranslation()
  if (packages.length === 0) return null
  return (
    <details className="min-w-0 text-label-sm" data-no-fix={packages.length}>
      <summary className="inline-flex min-h-6 cursor-pointer items-center rounded-sm text-secondary outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('web.security.batch.noFix', { count: packages.length, number: formatNumber(packages.length) })}</summary>
      <ul role="list" className="mt-1 flex min-w-0 flex-col gap-1">
        {packages.map((one) => (
          <li key={`${one.repository.id}:${one.ecosystem}:${one.name}`} dir="auto" className="min-w-0 wrap-anywhere">
            <span className="font-medium">{written(one.name)} {raiseWords(one)}</span> <span className="text-secondary">{t('web.security.batch.noFixWhy', { repository: shortName(one.repository.fullName) })}</span>
          </li>
        ))}
      </ul>
    </details>
  )
}

export function StartGroup({ client, orgId, group, offer, onClose, onStarted, onOld }: {
  client: SecurityClient
  orgId: string
  /** As the page shows it: with all that is open. */
  group: RepairGroup
  offer: RepairGroups
  onClose(): void
  onStarted(batch: RepairBatch): void
  onOld(): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const choices = severitiesOf(group)
  const view = viewOf(group)
  const ofView = view ? { area: view } : {}
  const [from, setFrom] = useState<CodeFindingSeverity>(choices.at(-1)?.from ?? 'low')
  const [typed, setTyped] = useState<string | null>(null)
  const [note, setNote] = useUnsentText(`security.group.${group.key}`)
  const { busy, error, run } = useStep()
  const once = useOnce()
  const all = useAnswer<RepairGroups>(`${group.key}:${from}`, (signal) => client.call('security.batches.offer', { params: { orgId }, query: { ...ofView, key: group.key, from } }, { signal }))
  const whole = all.isOther ? null : all.value
  const most = whole?.items[0]?.pullRequests ?? null
  const shown = typed ?? (most === null ? '' : String(most))
  const number = Number(typedNumber(shown))
  const isNumber = Number.isSafeInteger(number) && number >= 1 && number <= L.pieces
  const isAll = most === null || !isNumber || number >= most
  const less = useAnswer<RepairGroups>(isAll ? null : `${group.key}:${from}:${number}`, (signal) => client.call('security.batches.offer', { params: { orgId }, query: { ...ofView, key: group.key, from, most: number } }, { signal }))
  const now = isAll ? whole : less.isOther ? null : less.value
  const chosen = now?.items[0] ?? null
  const isGone = whole !== null && whole.items.length === 0
  const problem = typed !== null && !isNumber ? t('web.security.batch.start.mostWrong', { max: formatNumber(L.pieces) }) : null
  const start = () => {
    if (!isNumber) return
    const words = note.trim()
    const body = { key: group.key, from, most: number, ...(words && { note: words }) }
    run(async () => {
      try {
        const batch = await once(body, (idempotencyKey) => client.call('security.batches.start', { params: { orgId }, body }, { idempotencyKey }))
        setNote('')
        onStarted(batch)
      } catch (error) {
        if (securityProblem(error).isOld) onOld()
        throw error
      }
    })
  }
  return (
    <Frame
      name="start-group" title={groupWords(t, group)} about={t(group.what === 'packages' ? 'web.security.batch.start.aboutPackages' : view ? 'web.security.batch.start.aboutMeasured' : 'web.security.batch.start.aboutRule', { number: formatNumber(offer.atOnce), files: formatNumber(L.smallFiles) })}
      save={t('web.security.repair.start')} busy={busy} isOff={isGone || chosen === null || !isNumber} error={error} onClose={onClose} onSave={start}
    >
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <Labelled id={`${id}-from`} label={t('web.security.batch.start.from')}>
          <select id={`${id}-from`} value={from} disabled={busy} onChange={({ target }) => { setFrom(target.value as CodeFindingSeverity); setTyped(null) }} className={`${FIELD} h-9 w-full`} data-group-from="">
            {choices.map((one, n) => (
              <option key={one.from} value={one.from}>
                {t('web.security.batch.start.fromChoice', { count: one.findings, number: formatNumber(one.findings), severity: n === choices.length - 1 ? t('web.security.settings.everything') : one.from === 'critical' ? severityWord(t, one.from) : t('web.security.settings.from', { severity: severityWord(t, one.from) }) })}
              </option>
            ))}
          </select>
        </Labelled>
        <Labelled id={`${id}-most`} label={t('web.security.batch.start.most')} hint={t('web.security.batch.start.mostHint', { number: most === null ? '…' : formatNumber(most) })} problem={problem}>
          <input {...saidOf(`${id}-most`, true, problem)} type="text" inputMode="numeric" autoComplete="off" maxLength={4} value={shown} readOnly={busy} onChange={({ target }) => setTyped(target.value)} className={`${FIELD} h-9 w-full tabular-nums`} data-group-most="" />
        </Labelled>
      </div>
      {all.error !== null ? <NotRead error={all.error} reading={all.reading} onRetry={all.again} /> : less.error !== null && !isAll ? <NotRead error={less.error} reading={less.reading} onRetry={less.again} /> : (
        <div role="status" aria-busy={now === null || undefined} className="flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-sunken px-3 py-2" data-group-chosen={chosen?.pullRequests ?? ''}>
          {isGone ? <p className="text-label-sm">{t('web.security.batch.start.nothing')}</p> : chosen === null ? <p className="text-label-sm text-secondary">{t('web.security.batch.start.reading')}</p> : (
            <>
              <p className="text-label font-medium">{t('web.security.batch.start.makes', { count: chosen.pullRequests, number: formatNumber(chosen.pullRequests) })}</p>
              <p className="text-label-sm text-secondary wrap-anywhere">{closesWords(t, chosen.closes)}</p>
              {chosen.packages.length > 0 && <ul role="list" tabIndex={0} aria-label={t('web.security.batch.start.packages')} className="max-h-64 min-w-0 overflow-y-auto rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-accent">{chosen.packages.map((one) => <PackageLine key={`${one.repository.id}:${one.ecosystem}:${one.name}`} one={one} />)}</ul>}
              {chosen.what === 'rule' && chosen.repositories.length > 1 && <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{chosen.repositories.map(({ fullName }) => shortName(fullName)).join(', ')}</p>}
            </>
          )}
        </div>
      )}
      <Labelled id={`${id}-note`} label={t('web.security.repair.note')} hint={t('web.security.repair.noteHint')}>
        <textarea id={`${id}-note`} aria-describedby={`${id}-note-hint`} rows={2} dir="auto" maxLength={F.repairNote} value={note} readOnly={busy} onChange={({ target }) => setNote(target.value)} className={`${FIELD} w-full py-1.5`} data-repair-note="" />
      </Labelled>
    </Frame>
  )
}
