/** **All work** in the web app, `/o/:orgSlug/agents/work` (CLI-8, docs/cloud/all-work.md): every chat and thread of all workspaces that the person may open. */
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cloudPathOf } from '@nexgile/shared/all-work/cloud'
import type { WorkItem } from '@nexgile/shared/all-work/types'
import { formatHotkeyDisplay, matchesHotkey } from '@/actions'
import { AllWork, type AllWorkHost, type OpenWork } from '@/components/all-work/AllWork'
import { PAGE_TITLE } from '../../pages/page-headings'
import { SECONDARY_BUTTON_CLASS } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import type { ShellPageProps } from '../../shell/routes'
import { orgHomePath, useKnownSession, type Membership } from '../../shell/session'
import { ShellLink } from '../../shell/ShellLink'
import { useMayTalk } from '../../talk/host'
import { TalkLink } from '../../talk/TalkLink'
import { canCreateWorkspace, coworkPath } from '../agents/agents-model'
import { BackToCowork } from '../BackToCowork'
import { answerWords, useAppBadge, useCloudWork, type WorkClient } from './cloud-work'
import { allWorkPath } from './waiting'
import './all-work.css'

const NONE: Membership[] = []
const NEXT_HOTKEY = 'mod+j'

const goes = (href: string): OpenWork => ({ href, open: () => navigateShell(href) })

/** Counts up with each press of the key, and starts at one when the address asks for the next one (`?next`). */
function useNextAsked(orgSlug: string): number {
  const isAsked = new URLSearchParams(useShellSearch()).has('next')
  const [asked, setAsked] = useState(0)
  useEffect(() => {
    if (!isAsked) return
    setAsked(before => before + 1)
    // Not again after a reload
    navigateShell(allWorkPath(orgSlug), { replace: true })
  }, [isAsked, orgSlug])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !matchesHotkey(event, NEXT_HOTKEY)) return
      // The browser has a use for it too
      event.preventDefault()
      if (!event.repeat) setAsked(before => before + 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return asked
}

export default function AllWorkPage({ client = platform }: ShellPageProps & { client?: WorkClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const heading = usePageHeadingFocus()
  const memberships = useKnownSession().session?.memberships ?? NONE
  const nextAsked = useNextAsked(slug)
  const cloud = useCloudWork(orgId, memberships, 'page', client)
  const { items, sources, waiting } = cloud
  const mayTalk = useMayTalk()
  useAppBadge(waiting)
  const host = useMemo((): AllWorkHost => ({
    find: words => cloud.find(words),
    again: sourceId => void cloud.readNow(sourceId),
    answer: (item, askId, answer) => cloud.answer(item, askId, answer),
    open: (item: WorkItem) => goes(cloudPathOf(item)!),
    changes: item => (item.kind === 'thread' ? goes(cloudPathOf(item, true)!) : null),
    openSource: ({ id }) => {
      const org = memberships.find(one => one.orgId === id)
      return org ? goes(orgHomePath(org.slug)) : null
    },
    errorWords: error => {
      const { key, values } = answerWords(error)
      return t(key, values)
    },
  }), [cloud, memberships, t])
  return (
    <div className="mx-auto w-full max-w-[100rem] min-w-0 px-4 pt-4 pb-8 font-sans text-foreground sm:px-8 sm:pt-6" data-all-work-area="">
      <div className="mb-4 flex"><BackToCowork slug={slug} /></div>
      <AllWork
        items={items} sources={sources} hasComputer={false} host={host} heading={heading} headingLook={PAGE_TITLE} nextAsked={nextAsked} nextHotkey={formatHotkeyDisplay(NEXT_HOTKEY)}
        start={canCreateWorkspace(org) ? <ShellLink href={coworkPath(slug)} className={`${SECONDARY_BUTTON_CLASS} min-h-11`} data-new-chat="">{t('allWork.newChat')}</ShellLink> : null}
        actions={mayTalk && <TalkLink slug={slug} className={`${SECONDARY_BUTTON_CLASS} h-control-lg min-h-11 shrink-0 gap-2 @3xl:min-h-0`} />}
      />
    </div>
  )
}
