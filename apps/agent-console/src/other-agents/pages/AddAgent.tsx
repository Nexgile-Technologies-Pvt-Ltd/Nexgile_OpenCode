/** `connections/new-a2a`: an administrator looks at the card of an agent, chooses what of it may be used, and saves the connection. */
import type { ReactNode } from 'react'
import { mayConnect } from '../../http-services/address.ts'
import { type ConsolePageProps, maySee } from '../../pages/index.ts'
import { useSettings } from '../../settings/pages/state.ts'
import { type Shown, useConsole, useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Page } from '../../ui/Page.tsx'
import { agentPath } from '../address.ts'
import { type Agents, formOfAgents } from '../words.ts'
import { AgentForm } from './AgentForm.tsx'

type Props = Pick<ConsolePageProps, 'area' | 'me'> & { known: Shown<Agents>; above: ReactNode }

export function AddAgent({ area, known, above, ...rest }: Props) {
  const { t } = useTexts()
  const isOpen = mayConnect(area, 'other_agents.save')
  return (
    <Page title={t('a2a.add')} of={t('connections.title')} above={above} known={isOpen ? known : undefined}>
      <p className="-mt-3 mb-4 max-w-prose text-secondary sm:-mt-5">{t('a2a.add.more')}</p>
      {!isOpen ? <Notice>{t(maySee({ needs: 'other_agents.save' }, area.roles) ? 'connect.closed.off' : 'connect.closed')}</Notice> : known.data && <NewOne {...rest} area={area} data={known.data} />}
    </Page>
  )
}

function NewOne({ area, me, data }: Pick<Props, 'area' | 'me'> & { data: Agents }) {
  const { address } = useConsole()
  const { known, settings, proposals } = useSettings(area, me, () => {})
  return (
    <AgentForm
      area={area} me={me} form={formOfAgents(data)} hosts={data.hosts} held={null} name={null} settings={settings} proposals={proposals} at={known.at}
      refresh={() => void known.refresh()} onSaved={(name) => address.go(agentPath(area.id, name))}
    />
  )
}
