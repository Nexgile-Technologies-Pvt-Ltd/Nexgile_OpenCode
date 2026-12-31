/**
 * What comes after a system was connected where each person signs in: whoever connected it signs in there first, for only then does
 * its server say what the agent can do. `ConnectionToolsDialog.tsx` follows with that. A place for meetings asks for the same, and is asked for
 * meetings alone.
 *
 * It can wait: the card has the same button, and the first person who signs in on a project's Knowledge page does as well.
 */
import { useTranslation } from 'react-i18next'
import type { KnowledgeConnection } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { isBusy, SystemSignInNotes } from '../../system-sign-in/SystemSignInParts'
import type { SignInSaid } from '../../system-sign-in/use-system-sign-in'
import { SettingsDialog } from '../components/SettingsDialog'
import { signInWords } from './connection-model'

export function ConnectionSignInDialog({ connection, said, onSignIn, onClose }: { connection: Pick<KnowledgeConnection, 'name' | 'kind'>; said: SignInSaid | null; onSignIn(): void; onClose(): void }) {
  const { t } = useTranslation()
  const words = signInWords(connection.kind)
  return (
    <SettingsDialog
      name="connection-sign-in"
      title={t(words.title, { name: connection.name })}
      description={
        <>
          <p>{t(words.help)}</p>
          <p>{t(words.kept)}</p>
        </>
      }
      onClose={onClose}
      onSubmit={onSignIn}
      actions={
        <>
          <SecondaryButton onClick={onClose}>{t('web.settings.connections.mcp.signInLater')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={isBusy(said)} data-connection-sign-in="">{t('web.systemSignIn.signIn')}</PrimaryButton>
        </>
      }
    >
      <SystemSignInNotes said={said} onStartOver={onSignIn} />
    </SettingsDialog>
  )
}
