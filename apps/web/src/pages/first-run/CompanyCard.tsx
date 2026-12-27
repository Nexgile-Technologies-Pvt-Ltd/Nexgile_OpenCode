/**
 * For somebody who works in a personal space while their company is here: joining it, or asking its administrators, where
 * they see it. Who began before the company was here learns of it nowhere else. On the Home of a personal space it can be
 * put away in this browser until something about it changes; the start page always shows it, and learns from it what the
 * person may start (`onCompany`; null when the server could not say).
 */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Building2, LoaderCircle } from 'lucide-react'
import { JOIN_REQUEST_NOTE_MAX, type Company, type CompanyOrg } from '@nexgile/platform-client'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { isHandledBySession } from '../../shell/errors'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { orgHomePath, sessionStore } from '../../shell/session'
import { NoteField } from '../NoteField'
import { Notice, PrimaryButton, SecondaryButton } from '../page-parts'
import { askLine } from './ask-line'
import { askCompany, joinCompany, unexpected, type FirstRunProblem } from './first-run'

const LOOK_MS = 60_000
const KEY = 'nexgile.company.hidden.'

/** What the card says now: put away, it comes back when this changes. Null: there is nothing to say. */
export function cardOf(company: Company | null): string | null {
  if (!company) return null
  const org = joinableIn(company)
  if (org) return `join:${org.orgId}`
  return company.ask ? `${company.ask.state}:${company.ask.state === 'open' ? company.domain : company.ask.at}` : null
}

const joinableIn = (company: Company): CompanyOrg | null => company.organisations.find(org => org.seatFree) ?? null

function read(userId: string): string | null {
  try {
    return localStorage.getItem(KEY + userId)
  } catch {
    return null
  }
}
function write(userId: string, card: string): void {
  try {
    localStorage.setItem(KEY + userId, card)
  } catch {
    // it is shown again next time
  }
}

const deps = { client: platform, setCurrentOrg: (orgId: string) => sessionStore.setCurrentOrg(orgId), refresh: () => sessionStore.refresh() }

export function CompanyCard({ userId, mayHide = false, onCompany }: { userId: string; mayHide?: boolean; onCompany?(company: Company | null): void }) {
  const { t } = useTranslation()
  const [company, setCompany] = useState<Company | null>(null)
  const [hidden, setHidden] = useState(() => (mayHide ? read(userId) : null))
  const [writes, setWrites] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<FirstRunProblem | null>(null)
  const look = useCallback(async () => {
    try {
      const found = await platform.call('me.company.get', {})
      setCompany(found)
      onCompany?.(found)
    } catch {
      // the page is whole without it, and it is asked again
      onCompany?.(null)
    }
  }, [onCompany])
  useEffect(() => void look(), [look])
  usePeriodicRefresh(() => void look(), LOOK_MS)

  const card = cardOf(company)
  if (!company || !card || (mayHide && hidden === card)) return null
  const org = joinableIn(company)
  const ask = company.ask

  async function press() {
    if (busy) return
    if (!org && !writes) return setWrites(true)
    setBusy(true)
    setProblem(null)
    try {
      const outcome = org ? await joinCompany(deps, org) : await askCompany(deps, note)
      if (outcome.kind === 'opened') return navigateShell(orgHomePath(outcome.slug))
      if (outcome.kind === 'failed') setProblem(outcome.problem)
      if (outcome.kind === 'asked') setWrites(false)
      await look()
    } catch (error) {
      if (!isHandledBySession(error)) setProblem(unexpected(error))
    } finally {
      setBusy(false)
    }
  }

  const title = org ? t('web.company.join.title', { name: org.name }) : ask?.state === 'waiting' ? t('web.firstRun.ask.waitingTitle') : t('web.firstRun.join.title')
  const line = org
    ? t(org.by === 'domain' ? 'web.firstRun.join.line' : 'web.firstRun.join.invitedLine')
    : ask && ask.state !== 'open' ? askLine(ask, t) : t('web.company.ask.line', { domain: company.domain })
  return (
    <section aria-labelledby="company-card" className="flex w-full flex-col gap-4 rounded-xl border border-border bg-raised p-4 shadow-lift-1 sm:p-5" data-company-card={org ? 'join' : ask?.state}>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-lg bg-accent-tint text-accent"><Building2 className="size-5" /></span>
        <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
          <h2 id="company-card" className="text-label-lg font-semibold [overflow-wrap:anywhere]">{title}</h2>
          <p className="text-label text-secondary [overflow-wrap:anywhere]">{line}</p>
        </div>
        <div className="flex flex-wrap gap-2 max-sm:w-full max-sm:[&>button]:flex-1">
          {(org || (ask?.state === 'open' && !writes)) && (
            <PrimaryButton disabled={busy} onClick={() => void press()} className="min-h-10 gap-2" data-company-press="">
              {busy && <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />}
              {org ? t('web.firstRun.join.press', { name: org.name }) : t('web.firstRun.ask.press')}
            </PrimaryButton>
          )}
          {mayHide && !writes && (
            <SecondaryButton className="min-h-10" onClick={() => { write(userId, card); setHidden(card) }} data-company-hide="">{t('web.company.hide')}</SecondaryButton>
          )}
        </div>
      </div>
      {writes && ask?.state === 'open' && (
        <form className="flex flex-col gap-3 sm:ps-14" onSubmit={event => { event.preventDefault(); void press() }}>
          <NoteField id="company-card-note" label={t('web.firstRun.ask.note')} example={t('web.firstRun.ask.noteExample')} maxLength={JOIN_REQUEST_NOTE_MAX} value={note} onChange={setNote} readOnly={busy} />
          <div className="flex flex-wrap gap-2">
            <PrimaryButton type="submit" disabled={busy} className="min-h-10 gap-2" data-company-press="">
              {busy && <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />}
              {t('web.company.ask.send')}
            </PrimaryButton>
            <SecondaryButton className="min-h-10" disabled={busy} onClick={() => setWrites(false)}>{t('web.company.ask.cancel')}</SecondaryButton>
          </div>
        </form>
      )}
      {problem && <Notice>{t(problem.key, problem.values)}</Notice>}
    </section>
  )
}
