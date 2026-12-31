/**
 * On the start page of Studio: how many skills wait for whoever may approve them (LIB-2), and how many have a newer version where they come from, for whoever
 * may take it (BLD-7). Nobody misses these lines when they could not be read.
 */
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { GitBranch, Hourglass, type LucideIcon } from 'lucide-react'
import { formatNumber } from '../../format'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../changes/parts'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { studioSkillsPath } from '../paths'

function Line({ icon: Icon, words, href, ...props }: { icon: LucideIcon; words: string; href: string } & Record<`data-${string}`, unknown>) {
  const { t } = useTranslation()
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-border bg-sunken px-4 py-3 text-label-sm sm:px-5" {...props}>
      <Icon aria-hidden="true" className="size-4 shrink-0 text-accent" />
      <span className="min-w-0">{words}</span>
      <ShellLink href={href} className={`${LINK} inline-flex min-h-6 items-center`}>{t('studio.skills.home.look')}</ShellLink>
    </p>
  )
}

export function SkillsWaiting({ client, orgId, orgSlug, mayApprove, mayWrite }: { client: StudioClient; orgId: string; orgSlug: string; mayApprove: boolean; mayWrite: boolean }) {
  const { t } = useTranslation()
  const { value } = useRead(useCallback((signal: AbortSignal) => client.call('studio.skills.list', { params: { orgId } }, { signal }), [client, orgId]))
  const waiting = mayApprove ? value?.skills.filter((one) => one.waiting !== null).length ?? 0 : 0
  const newer = mayWrite ? value?.skills.filter(({ follows }) => follows?.newer).length ?? 0 : 0
  return (
    <>
      {waiting > 0 && <Line icon={Hourglass} words={t('studio.skills.home.waiting', { count: waiting, number: formatNumber(waiting) })} href={studioSkillsPath(orgSlug, { waits: '1' })} data-skills-wait={waiting} />}
      {newer > 0 && <Line icon={GitBranch} words={t('studio.skills.from.newer.home', { count: newer, number: formatNumber(newer) })} href={studioSkillsPath(orgSlug, { newer: '1' })} data-skills-newer={newer} />}
    </>
  )
}
