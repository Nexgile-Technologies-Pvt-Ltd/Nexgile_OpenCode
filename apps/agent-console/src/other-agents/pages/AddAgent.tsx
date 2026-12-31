/** `connections/new-a2a`: an administrator looks at the card of an agent, chooses what of it may be used, and saves the connection. */
import { type ReactNode, useMemo, useState } from 'react'
import { useTaken } from '../../connections/names.ts'
import { mayConnect } from '../../http-services/address.ts'
import { draftOf } from '../../http-services/form.ts'
import { SettingsOff } from '../../new-parts/SettingsOff.tsx'
import { type ConsolePageProps, maySee } from '../../pages/index.ts'
import { useSettings } from '../../settings/pages/state.ts'
import { type Shown, useConsole, useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { Page } from '../../ui/Page.tsx'
import { agentPath } from '../address.ts'
import { type Agents, formOfAgents } from '../words.ts'
import { AgentForm } from './AgentForm.tsx'

/** Of a connection of another area. */
export interface CopiedAgent {
  name: string
  settings: Readonly<Record<string, unknown>>
  /** Where it comes from, and what did not come along. */
  said: ReactNode
}
type Props = Pick<ConsolePageProps, 'area' | 'me'> & { known: Shown<Agents>; above: ReactNode; copied?: CopiedAgent }

export function AddAgent({ area, known, above, copied, ...rest }: Props) {
  const { t } = useTexts()
  const isOpen = mayConnect(area, 'other_agents.save')
  return (
    <Page title={t('a2a.add')} of={t('connections.title')} above={above} known={isOpen ? known : undefined}>
      <p className="-mt-3 mb-4 max-w-prose text-secondary sm:-mt-5">{t('a2a.add.more')}</p>
      {!isOpen ? <Notice>{maySee({ needs: 'other_agents.save' }, area.roles) ? <SettingsOff area={area} says="connect.closed.off" /> : t('connect.closed')}</Notice> : known.data && (
        <>
          {copied?.said}
          <NewOne {...rest} area={area} data={known.data} {...(copied && { copied })} />
        </>
      )}
    </Page>
  )
}

function NewOne({ area, me, data, copied }: Pick<Props, 'area' | 'me' | 'copied'> & { data: Agents }) {
  const { address } = useConsole()
  const { known, settings, proposals } = useSettings(area, me, () => {})
  const taken = useTaken(area.id, settings)
  const form = useMemo(() => formOfAgents(data), [data])
  const [start] = useState(() => copied && { name: copied.name, draft: draftOf(form, copied.settings, false) })
  return (
    <AgentForm
      area={area} me={me} form={form} hosts={data.hosts} held={null} name={null} settings={settings} taken={taken} proposals={proposals} at={known.at} {...(start && { start })}
      refresh={() => void known.refresh()} onSaved={(name) => address.go(agentPath(area.id, name))}
    />
  )
}
