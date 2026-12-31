/**
 * AUT-6 (docs/cloud/alerts-and-incidents.md): what a thread that looks into an alarm found out, above its chat: the most likely cause, each possible one with
 * what speaks for and against it, and what to do now. The page of the incident, which "Where it came from" opens, has the time line and the rest. An agent
 * wrote these words from logs and pages: they are shown as text, and only an https address of a source is a link.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { IncidentCause, IncidentSource } from '@nexgile/shared/threads/incident-report'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { Button } from '@/components/ui/button'
import { outsideAddress } from '@/lib/from-outside'

function Source({ source }: { source: IncidentSource }) {
  const address = outsideAddress(source.url)
  if (!address) return <bdi className="text-secondary">{source.name}</bdi>
  return <button type="button" title={address} className="rounded-sm text-start text-accent underline underline-offset-2 wrap-anywhere" onClick={() => { void window.electronAPI.openUrl(address) }} data-testid="thread-incident-source">{source.name}</button>
}

function Facts({ title, facts, none }: { title: string; facts: IncidentCause['speaksFor']; none: string }) {
  return (
    <div className="min-w-0">
      <div className="text-label-sm text-secondary">{title}</div>
      {facts.length === 0 ? <div className="text-secondary">{none}</div> : (
        <ul className="list-disc ps-4">{facts.map(({ text, source }, n) => <li key={n} className="wrap-anywhere"><bdi>{text}</bdi> <Source source={source} /></li>)}</ul>
      )}
    </div>
  )
}

export function ThreadIncident({ thread }: { thread: Pick<ThreadRecord, 'outside'> }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const report = thread.outside?.incident
  if (!report) return null
  return (
    <section className="flex min-w-0 flex-col gap-2 rounded-md px-2.5 py-2 text-label inset-ring inset-ring-border" aria-label={t('threads.incident.title')} data-testid="thread-incident" data-found={report.found}>
      <h3 className="font-semibold wrap-anywhere"><bdi>{report.title}</bdi></h3>
      <p className="wrap-anywhere"><strong className="font-medium">{t(report.found ? 'threads.incident.mostLikely' : 'threads.incident.notKnown')}</strong> <bdi>{report.summary}</bdi></p>
      {open && report.causes.length > 0 && (
        <ol className="flex min-w-0 flex-col gap-2" data-testid="thread-incident-causes">
          {report.causes.map(({ what, change, speaksFor, speaksAgainst }, n) => (
            <li key={n} className="flex min-w-0 flex-col gap-1 border-t border-border pt-2">
              <span className="font-medium wrap-anywhere">{n + 1}. <bdi>{what}</bdi>{change && <> <Source source={change} /></>}</span>
              <Facts title={t('threads.incident.speaksFor')} facts={speaksFor} none={t('threads.incident.nothingFound')} />
              <Facts title={t('threads.incident.speaksAgainst')} facts={speaksAgainst} none={t('threads.incident.nothingFound')} />
            </li>
          ))}
        </ol>
      )}
      <p className="wrap-anywhere"><strong className="font-medium">{t('threads.incident.doNow')}</strong> <bdi>{report.doNow}</bdi></p>
      {open && report.notLooked.length > 0 && (
        <div className="min-w-0 text-label-sm text-secondary">
          {t('threads.incident.notLooked')}
          <ul className="list-disc ps-4">{report.notLooked.map(({ what, why }, n) => <li key={n} className="wrap-anywhere"><bdi>{what}</bdi>: <bdi>{why}</bdi></li>)}</ul>
        </div>
      )}
      {(report.causes.length > 0 || report.notLooked.length > 0) && <Button type="button" size="sm" variant="ghost" className="self-start" aria-expanded={open} onClick={() => setOpen((now) => !now)} data-testid="thread-incident-more">{t(open ? 'threads.pane.showLess' : 'threads.incident.showCauses')}</Button>}
    </section>
  )
}
