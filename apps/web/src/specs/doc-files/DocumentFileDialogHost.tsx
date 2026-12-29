/** Opens the dialog a button asked for (`openFileDialog`). It stands once in the Specs area; the dialog's code comes with the first press. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { PlatformClient } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { OnItsWay, partCode, useOnDemand } from '../components/on-demand'
import { useFileDialogRequest, type FileDialogRequest } from './request'

const dialogCode = partCode(() => import('./DocumentFileDialog'))

interface OpenDialogProps {
  request: FileDialogRequest
  onClose(): void
  client?: Pick<PlatformClient, 'call'>
}

function OpenDialog({ request, onClose, client }: OpenDialogProps) {
  const { t } = useTranslation()
  const part = useOnDemand(dialogCode)
  if (part.code) return <part.code.DocumentFileDialog orgId={request.orgId} target={request.target} onClose={onClose} {...(client ? { client } : {})} />
  return (
    <SettingsDialog
      name="document-file"
      wide
      title={t('specs.docFiles.title')}
      onClose={onClose}
      onSubmit={(event) => event.preventDefault()}
      actions={<SecondaryButton onClick={onClose} data-document-file-close="">{t('specs.docFiles.cancel')}</SecondaryButton>}
    >
      <OnItsWay part={part} />
    </SettingsDialog>
  )
}

/** `place` is the address in the area, and leaving it closes the dialog. */
export function DocumentFileDialogHost({ place, client }: { place: string; client?: Pick<PlatformClient, 'call'> }) {
  const request = useFileDialogRequest()
  // a request from before this page is not for it
  const [seen, setSeen] = useState(request?.seq ?? 0)
  const [opened, setOpened] = useState<{ request: FileDialogRequest; place: string } | null>(null)
  if (request && request.seq !== seen) {
    setSeen(request.seq)
    setOpened({ request, place })
  }
  if (!opened || opened.place !== place) return null
  return <OpenDialog key={opened.request.seq} request={opened.request} onClose={() => setOpened(null)} {...(client ? { client } : {})} />
}
