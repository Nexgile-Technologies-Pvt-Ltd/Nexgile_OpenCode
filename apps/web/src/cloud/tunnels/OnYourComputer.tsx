/** CLI-4: how to get into this workspace with the editor and the terminal of the person's own computer, and the link that opens VS Code there. */
import { useId } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { ExternalLink } from 'lucide-react'
import type { HostEditorPlace } from '@/host/types'
import { Command } from '../../account/Command'
import { PRIMARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { LINK } from '../looks'
import { sshName, vsCodeLink } from './computer-editor'

export interface OnYourComputerProps { workspace: { id: string; name: string }; place: HostEditorPlace; onClose(): void }

export default function OnYourComputer({ workspace, place, onClose }: OnYourComputerProps) {
  const { t } = useTranslation()
  const id = useId()
  const name = sshName(workspace)
  return (
    <SettingsDialog name="on-your-computer" wide title={t('cloud.tunnels.open.title')} description={<p>{t('cloud.tunnels.open.about')}</p>} onClose={onClose} actions={<SecondaryButton onClick={onClose}>{t('cloud.tunnels.open.close')}</SecondaryButton>}>
      <section aria-labelledby={`${id}-once`} className="flex min-w-0 flex-col gap-2">
        <h3 id={`${id}-once`} className="text-label font-semibold">{t('cloud.tunnels.open.once')}</h3>
        <p className="text-label-sm text-secondary"><Trans i18nKey="cloud.tunnels.open.onceText" components={[<a href="/account/terminal" target="_blank" rel="noopener" className={LINK} />]} /></p>
        <Command line="nexgile cloud ssh-config" name="ssh-config" />
      </section>
      <section aria-labelledby={`${id}-editor`} className="flex min-w-0 flex-col items-start gap-2">
        <h3 id={`${id}-editor`} className="text-label font-semibold">{t('cloud.tunnels.open.editor')}</h3>
        <p className="text-label-sm text-secondary">{t('cloud.tunnels.open.editorText')}</p>
        <a href={vsCodeLink(name, place)} className={`${PRIMARY_BUTTON_CLASS} gap-2`} data-open-vscode=""><ExternalLink aria-hidden="true" className="size-4" />{t('cloud.tunnels.open.openEditor')}</a>
      </section>
      <section aria-labelledby={`${id}-terminal`} className="flex min-w-0 flex-col gap-2">
        <h3 id={`${id}-terminal`} className="text-label font-semibold">{t('cloud.tunnels.open.terminal')}</h3>
        <Command line={`ssh ${name}`} name="ssh" />
      </section>
    </SettingsDialog>
  )
}
