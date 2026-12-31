/**
 * The file of an app that names its bot by its number, so that it is there only once the bot is connected (Microsoft Teams, DOR-6). Until the bot is in the first
 * channel it stands open on the card: without it nobody finds the bot. There is no secret in it, and each press makes it anew.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Download, ExternalLink } from 'lucide-react'
import type { ChatProgram } from '@nexgile/platform-client'
import { safeLinkUrl } from '../../account/git-account-links'
import { SecondaryButton } from '../../pages/page-parts'
import { saveBlobAs } from '../../settings/audit-export'
import { LoadFailed } from '../../settings/components/LoadFailed'
import { SettingsLoading } from '../../settings/components/SettingsLoading'
import { useLoaded } from '../../settings/components/use-loaded'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { OUTSIDE } from './ConnectDialog'

const bytesIn = (base64: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(base64), (sign) => sign.charCodeAt(0))

export function AppFile({ program: { id, kind, way, title } }: { program: ChatProgram }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const heading = useId()
  const { state, reload } = useLoaded(`chat-app-file:${id}:${way}`, () => platform.call('chatPrograms.prepare', { params: { orgId }, body: { kind, way, programId: id } }))
  const file = state.status === 'ready' ? state.data.file : null
  const place = state.status === 'ready' ? safeLinkUrl(state.data.link ?? '') : null
  return (
    <section aria-labelledby={heading} className="flex min-w-0 flex-col gap-3 rounded-md border border-border bg-background p-3 text-label-sm sm:p-4" data-chat-app-file="">
      <h3 id={heading} className="font-semibold">{t('web.chatPrograms.file.title', { title })}</h3>
      <ol className="flex min-w-0 list-decimal flex-col gap-1 pl-5 wrap-anywhere">
        <li>{t('web.chatPrograms.file.upload')}</li>
        <li>{t('web.chatPrograms.file.add')}</li>
        <li>{t('web.chatPrograms.file.mention')}</li>
      </ol>
      {state.status === 'loading' && <SettingsLoading />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} />}
      {file && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
          <SecondaryButton className="min-h-9 gap-1.5 !px-3 !text-label-sm max-sm:min-h-11" onClick={() => saveBlobAs(new Blob([file.isBase64 ? bytesIn(file.text) : file.text], { type: file.type }), file.name)} data-chat-file=""><Download aria-hidden="true" className="size-4 shrink-0" />{t('web.chatPrograms.file.download')}</SecondaryButton>
          {place && <a href={place} target="_blank" rel="noopener noreferrer" className={`inline-flex min-h-9 items-center gap-1.5 max-sm:min-h-11 ${OUTSIDE}`} data-chat-app-place=""><ExternalLink aria-hidden="true" className="size-4 shrink-0" />{t('web.chatPrograms.file.open')}</a>}
        </div>
      )}
      <p className="text-secondary wrap-anywhere">{t('web.chatPrograms.file.refused')}</p>
    </section>
  )
}
