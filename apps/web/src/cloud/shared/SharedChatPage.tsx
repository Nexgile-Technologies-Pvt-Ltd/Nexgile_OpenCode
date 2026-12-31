/** `/o/:orgSlug/agents/shared/:sharedChatId` (SHW-4, docs/cloud/share-a-chat.md): one shared chat, for whom it is shared with. */
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { Notice } from '../../pages/page-parts'
import { SettingsLoading } from '../../settings/components/SettingsLoading'
import { useLoaded } from '../../settings/components/use-loaded'
import { shortName } from '../../shell/display'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { ShellLink } from '../../shell/ShellLink'
import type { VisitClient } from '../published/visit'
import { sharedChatsPath } from './paths'
import { CAN_KEYS, sharedProblem, untilWords } from './shared-model'

export function SharedChatPage({ client, sharedChatId }: { client: VisitClient; sharedChatId: string }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const { orgId, slug } = useCurrentOrg()
  const heading = usePageHeadingFocus()
  const { state } = useLoaded(`shared-chat:${orgId}:${sharedChatId}`, () => client.call('sharedChats.open', { params: { orgId, sharedChatId } }))
  const share = state.status === 'ready' ? state.data : null
  const problem = state.status === 'error' ? sharedProblem(state.error) : null
  return (
    <div className="mx-auto flex w-full max-w-5xl min-w-0 flex-col gap-4 px-4 pt-4 pb-8 font-sans text-foreground sm:px-8 sm:pt-6" data-shared-chat={sharedChatId}>
      <ShellLink href={sharedChatsPath(slug)} className={`${PROJECT_BACK} self-start`}><ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />{t('web.titles.sharedChats')}</ShellLink>
      <h1 ref={heading} tabIndex={-1} className={`${PAGE_TITLE} wrap-anywhere`}>{share ? shortName(share.title || t('cloud.sharedChat.untitled'), 200) : t('web.titles.sharedChat')}</h1>
      {state.status === 'loading' && <SettingsLoading />}
      {problem && !problem.silent && <Notice>{t(problem.key, problem.values)}</Notice>}
      {share && (
        <p className="text-label-sm text-secondary wrap-anywhere">
          {t('cloud.sharedChat.reader.sharedBy', { name: shortName(share.sharedBy.name || t('cloud.sharedChat.unnamed'), 60) })}{' '}{t(CAN_KEYS[share.can])}, {untilWords(share.until, locale, t)}.
        </p>
      )}
    </div>
  )
}
