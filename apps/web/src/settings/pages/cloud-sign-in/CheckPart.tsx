/** **Check** (MCH-13): a token as a piece of work would get it, what it says, and what the cloud says to it. The token itself is in no answer. */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { audienceOf, isFilledIn, type CloudSignIn, type CloudSignInCheck } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { platform } from '../../../shell/platform'
import { serverNow } from '../../../server-clock'
import { ProblemNotice } from '../../components/ProblemNotice'
import type { SettingsProblem } from '../../settings-errors'
import { CLOUD_KEYS, lackOf, WHY_KEYS } from './model'
import { ResultPill } from './parts'
import { signInProblem } from './problems'

export function CheckPart({ orgId, one, mayChange }: { orgId: string; one: CloudSignIn | null; mayChange: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const [repositoryId, setRepositoryId] = useState('')
  const [isBusy, setBusy] = useState(false)
  const [checked, setChecked] = useState<{ version: number; at: number; it: CloudSignInCheck } | null>(null)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const running = useRef(false)
  const lack = one ? lackOf(one) : 'nowhere'
  // what was checked before a change says nothing about what is there now
  const shown = checked && checked.version === one?.version ? checked : null
  // nobody can say yet for whom a token is
  const isTooEarly = lack === 'nowhere' || (one !== null && audienceOf(one) === null)
  const about = one?.repositories.find((r) => r.id === repositoryId) ?? one?.repositories[0] ?? null

  async function check() {
    if (!one || running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      const it = await platform.call('cloudSignIns.check', { params: { orgId, signInId: one.id }, body: { repositoryId: about?.id ?? null } })
      setChecked({ version: one.version, at: serverNow(), it })
    } catch (error) {
      setChecked(null)
      setProblem(signInProblem(error))
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-3" data-check="">
      <div className="flex min-h-6 min-w-0 items-center justify-between gap-3">
        <h3 id={`${id}-title`} className="text-label font-semibold">{t('web.settings.cloudSignIn.check.title')}</h3>
        <span role="status">{shown && <ResultPill result={shown.it.result} />}</span>
      </div>
      {shown ? <Said it={shown.it} minutes={Math.round((shown.it.claims.exp * 1000 - shown.at) / 60_000)} about={about?.name ?? null} /> : (
        <p className="rounded-md border border-border bg-sunken px-3 py-3 text-label-sm text-secondary" data-check-before="">
          {t(!one ? 'web.settings.cloudSignIn.check.none' : lack === 'nowhere' ? 'web.settings.cloudSignIn.check.nowhere' : isTooEarly || (lack === 'names' && !isFilledIn(one.settings)) ? 'web.settings.cloudSignIn.check.names' : one.settings.cloud === 'other' ? 'web.settings.cloudSignIn.check.beforeOther' : 'web.settings.cloudSignIn.check.before', { cloud: one ? t(CLOUD_KEYS[one.settings.cloud]) : '' })}
        </p>
      )}
      <ProblemNotice problem={problem} inline />
      {one && mayChange && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {one.repositories.length > 1 && (
            <select value={about?.id ?? ''} disabled={isBusy} aria-label={t('web.settings.cloudSignIn.check.repository')} onChange={(event) => { setRepositoryId(event.target.value); setChecked(null) }} className="h-9 min-w-0 max-w-full rounded-md border border-[color:var(--border-control)] bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent max-sm:h-11 pointer-coarse:h-11" data-check-repository="">
              {one.repositories.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          )}
          <SecondaryButton disabled={isBusy || isTooEarly} aria-disabled={isBusy} onClick={() => void check()} data-check-now="">{t(isBusy ? 'web.settings.cloudSignIn.check.busy' : shown ? 'web.settings.cloudSignIn.check.again' : 'web.settings.cloudSignIn.check.now')}</SecondaryButton>
        </div>
      )}
    </section>
  )
}

function Said({ it, minutes, about }: { it: CloudSignInCheck; minutes: number; about: string | null }) {
  const { t } = useTranslation()
  const { claims } = it
  const rows: Array<[key: string, name: string, value: string]> = [
    ['who', t('web.settings.cloudSignIn.check.who'), about ? t('web.settings.cloudSignIn.check.whoRepository', { repository: about, branch: claims.branch ?? '' }) : t('web.settings.cloudSignIn.check.whoRules')],
    ['by', t('web.settings.cloudSignIn.check.by'), it.person.name],
    ['for', t('web.settings.cloudSignIn.check.for'), claims.aud],
    ['ends', t('web.settings.cloudSignIn.check.ends'), t('web.settings.cloudSignIn.check.inMinutes', { count: minutes, number: formatNumber(minutes) })],
    ['subject', t('web.settings.cloudSignIn.check.subject'), claims.sub],
  ]
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1 rounded-md border border-border bg-sunken px-3 py-3 font-mono text-label-sm" data-check-said={it.result}>
        {rows.map(([key, name, value]) => (
          <div key={key} className="contents" data-check-row={key}>
            <dt className="text-secondary">{name}</dt>
            <dd dir="auto" className="min-w-0 wrap-anywhere">{value}</dd>
          </div>
        ))}
      </dl>
      {it.why && <p className="text-label-sm text-secondary" data-check-why={it.why}>{t(WHY_KEYS[it.why])}</p>}
      {it.result === 'away' && <p className="text-label-sm">{t('web.settings.cloudSignIn.check.away')}</p>}
      {it.said && (
        <p className="text-label-sm wrap-anywhere" data-check-words="">
          <span className="font-medium">{t(it.result === 'works' ? 'web.settings.cloudSignIn.check.knows' : 'web.settings.cloudSignIn.check.says')}</span>{' '}
          <bdi className="font-mono">{it.said}</bdi>
        </p>
      )}
      {it.result === 'refused' && <p className="text-label-sm text-secondary">{t('web.settings.cloudSignIn.check.compare')}</p>}
      <details className="min-w-0 text-label-sm">
        <summary className="w-fit cursor-pointer rounded-md font-medium text-accent outline-none focus-visible:ring-2 focus-visible:ring-accent max-sm:min-h-11 max-sm:py-3">{t('web.settings.cloudSignIn.check.everything')}</summary>
        <pre dir="ltr" tabIndex={0} aria-label={t('web.settings.cloudSignIn.check.everything')} className="mt-2 max-h-80 overflow-auto rounded-md bg-sunken p-3 font-mono text-caption outline-none focus-visible:ring-2 focus-visible:ring-accent" data-check-claims="">{JSON.stringify(claims, null, 2)}</pre>
      </details>
    </div>
  )
}
