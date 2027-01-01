/** Below the box: the agents at work, what the person did last, what others did today, and what is ready to use. */
import { ArrowRight, Bot, ChevronRight, Coins, FileText, GitBranch, History, MessagesSquare, Sparkles, UserRound } from 'lucide-react'
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { OrgHome, OrgHomeRecentEntry, OrgHomeRunEntry, OrgHomeTodayEntry, SpecPhase } from '@nexgile/platform-client'
import { formatDollars, formatNumber, formatRelative } from '../format'
import { nameProps } from '../shell/display'
import { ShellLink } from '../shell/ShellLink'
import { specPath, workItemPath } from '../specs/paths'
import { studioProjectPath } from '../studio/paths'
import type { HomeProduct } from './suggest-product'
import { chatPath } from './waiting-words'

const usd = (amount: number) => formatDollars(amount)

const RUN_STATUS: Readonly<Record<OrgHomeRunEntry['status'], string>> = {
  queued: 'web.home.work.queued',
  starting: 'web.home.work.starting',
  running: 'web.home.work.running',
  needs_you: 'web.home.work.needsYou',
  finished: 'web.home.work.finished',
  failed: 'web.home.work.finished',
  stopped: 'web.home.work.finished',
  refused: 'web.home.work.finished',
}

export function AgentsAtWork({ runs, orgSlug, now }: { runs: readonly OrgHomeRunEntry[]; orgSlug: string; now: number }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <section aria-labelledby={id} className="home-panel home-work" data-home-work="">
      <h2 id={id}>{t('web.home.work.title')}</h2>
      <ul>
        {runs.map((run) => {
          const spent = Math.min(100, run.limitUsd > 0 ? run.spentUsd / run.limitUsd * 100 : 0)
          const open = run.mayOpen ? 'web.home.work.watch' : 'web.home.work.look'
          const href = run.mayOpen ? chatPath(orgSlug, run) : run.itemKey ? workItemPath(orgSlug, run.projectKey, run.itemKey) : null
          return (
            <li key={run.runId} data-home-run={run.status}>
              <div className="min-w-0">
                <b {...nameProps(run.title, 200)} />
                <small>{run.mine || !run.startedBy ? t('web.home.work.mine', { place: run.projectName, when: formatRelative(run.startedAt, now) }) : t('web.home.work.by', { place: run.projectName, person: run.startedBy, when: formatRelative(run.startedAt, now) })}</small>
              </div>
              <div className="home-spent">
                <p><span>{t(RUN_STATUS[run.status])}</span><span>{run.withoutPrice ? t('web.home.work.noPrice') : t('web.home.work.spent', { spent: usd(run.spentUsd), limit: usd(run.limitUsd) })}</span></p>
                {!run.withoutPrice && <div aria-hidden="true"><span style={{ width: `${spent}%` }} /></div>}
              </div>
              {href && <ShellLink href={href} className="home-act" aria-label={t('web.home.work.openOf', { what: t(open), title: run.title })}>{t(open)}</ShellLink>}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

export function recentOf(entry: OrgHomeRecentEntry, orgSlug: string): { area: HomeProduct; Icon: typeof Bot; name: string; href: string; key: string } {
  switch (entry.kind) {
    case 'spec': return { area: 'specs', Icon: FileText, name: entry.specName, href: specPath(orgSlug, entry.projectKey, entry.specSlug, entry.document), key: `${entry.projectKey}/${entry.specSlug}` }
    case 'agent': return { area: 'studio', Icon: Bot, name: entry.name, href: studioProjectPath(orgSlug, entry.studioProjectId), key: entry.studioProjectId }
    // the chats of a project come without an address of their own: two of them in one workspace are told apart by their time
    case 'chat': return { area: 'agents', Icon: MessagesSquare, name: entry.title, href: chatPath(orgSlug, entry), key: `${entry.workspaceId}/${entry.sessionId ?? entry.at}` }
  }
}

const AREA_WHEN: Readonly<Record<HomeProduct, string>> = { agents: 'web.home.recent.agents', specs: 'web.home.recent.specs', studio: 'web.home.recent.studio' }

export function Recent({ entries, orgSlug, now }: { entries: readonly OrgHomeRecentEntry[]; orgSlug: string; now: number }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <section aria-labelledby={id} className="home-panel home-recent" data-home-recent="">
      <h2 id={id}><History aria-hidden="true" size={19} />{t('web.home.recent.title')}</h2>
      <ul>
        {entries.map((entry) => {
          const { area, Icon, name, href, key } = recentOf(entry, orgSlug)
          return (
            <li key={key}>
              <span className="home-mark" data-area={area}><Icon aria-hidden="true" className="size-4" /></span>
              <ShellLink href={href} className="home-cover" data-home-recent-link="" {...nameProps(name, 200)} />
              <small>{t(AREA_WHEN[area], { when: formatRelative(entry.at, now) })}</small>
              <ChevronRight className="rtl:rotate-180" aria-hidden="true" size={16} />
            </li>
          )
        })}
      </ul>
    </section>
  )
}

const APPROVED: Readonly<Record<SpecPhase, string>> = {
  requirements: 'web.home.today.approved.requirements',
  bugfix: 'web.home.today.approved.bugfix',
  design: 'web.home.today.approved.design',
  tasks: 'web.home.today.approved.tasks',
}

function todayOf(entry: OrgHomeTodayEntry, orgSlug: string): { deed: string; name?: string; link?: { key: string; href: string } } {
  if (entry.kind === 'joined') return { deed: 'web.home.today.joined' }
  if (entry.kind === 'released' || entry.kind === 'changed_agent') {
    const deed = entry.kind === 'released' ? 'web.home.today.released' : 'web.home.today.changedAgent'
    return { deed, name: entry.name, link: { key: 'web.home.today.agent', href: studioProjectPath(orgSlug, entry.studioProjectId) } }
  }
  const deed = entry.kind === 'approved' ? APPROVED[entry.phase] : entry.kind === 'started' ? 'web.home.today.started' : entry.kind === 'wrote' ? 'web.home.today.wrote' : 'web.home.today.commented'
  return { deed, name: entry.specName, link: { key: 'web.home.today.spec', href: specPath(orgSlug, entry.projectKey, entry.specSlug, entry.kind === 'approved' ? entry.phase : null) } }
}

const letters = (name: string): string => {
  const words = name.trim().split(/\s+/)
  return [words[0], words.length > 1 ? words.at(-1) : undefined].map(word => (word ? Array.from(word)[0]!.toUpperCase() : '')).join('')
}

export function Today({ entries, orgName, orgSlug, now }: { entries: readonly OrgHomeTodayEntry[]; orgName: string; orgSlug: string; now: number }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <section aria-labelledby={id} className="home-panel home-today" data-home-today="">
      <h2 id={id}>{t('web.home.today.title', { name: orgName })}</h2>
      <ul>
        {entries.map((entry) => {
          const { deed, name, link } = todayOf(entry, orgSlug)
          return (
            <li key={entry.userId}>
              <span className="home-face" aria-hidden="true">{letters(entry.person)}</span>
              <div className="min-w-0">
                <p><b {...nameProps(entry.person)} /></p>
                <p>{t(deed, { name: name ?? orgName })}</p>
                <p className="home-today-foot">
                  <span>{formatRelative(entry.at, now)}</span>
                  {link && <ShellLink href={link.href} aria-label={t('web.home.today.openOf', { what: t(link.key), name })}>{t(link.key)}<ArrowRight aria-hidden="true" className="size-4 rtl:rotate-180" /></ShellLink>}
                </p>
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** What is ready, in a line at the end. */
export function Facts({ facts, usesAi, children }: { facts: OrgHome['facts']; usesAi: boolean; children?: ReactNode }) {
  const { t } = useTranslation()
  return (
    <ul className="home-facts" aria-label={t('web.home.facts.label')} data-home-facts="">
      {usesAi && <li><Sparkles aria-hidden="true" className="size-4" />{facts.aiModel === 'none' ? t('web.home.facts.noModel') : t('web.home.facts.model')}</li>}
      <li><GitBranch aria-hidden="true" className="size-4" />{t('web.home.facts.repositories', { count: facts.repositories, shown: formatNumber(facts.repositories) })}</li>
      {usesAi && <li><Coins aria-hidden="true" className="size-4" />{facts.withoutPrice ? t('web.home.facts.noPrice') : t('web.home.facts.limit', { amount: usd(facts.taskLimitUsd) })}</li>}
      {facts.helper && <li><UserRound aria-hidden="true" className="size-4" />{t('web.home.facts.helper', { name: facts.helper })}</li>}
      {children}
    </ul>
  )
}
