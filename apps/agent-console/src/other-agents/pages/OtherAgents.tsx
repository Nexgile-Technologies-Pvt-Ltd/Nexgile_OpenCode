/** The agents of other platforms of an area: all of them, one of them (`connections/a2a/<name>`), or the form for a further one (`connections/new-a2a`). */
import type { ReactNode } from 'react'
import { mayConnect } from '../../http-services/address.ts'
import type { ConsolePageProps } from '../../pages/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { agentsPath } from '../address.ts'
import type { CopiedAgent } from './AddAgent.tsx'
import { AgentList } from './AgentList.tsx'

/** Whoever reads the list needs no form. */
const ADD = { path: 'connections/a2a/new', load: async () => (await import('./AddAgent.tsx')).AddAgent }
const SAVED = { path: 'connections/a2a/one', load: async () => (await import('./AgentPage.tsx')).SavedAgent }
const READ = { path: 'connections/a2a/read', load: async () => (await import('./AgentPage.tsx')).ReadAgent }

/** `lists`: the way to the other lists of this page. `copied`: what a new one begins with. */
export function OtherAgents({ area, me, rest: [part, name], lists, copied }: ConsolePageProps & { lists?: ReactNode; copied?: CopiedAgent }) {
  const known = useAnswer('other_agents.list', { params: { area: area.id } })
  if (part === undefined) return <AgentList area={area} known={known} above={lists} />
  const back = <Back area={area.id} />
  if (part === 'new-a2a' || name === undefined) return <OpenPage page={ADD} area={area} me={me} known={known} above={back} {...(copied && { copied })} />
  const one = { area, me, name, all: known, above: back }
  return mayConnect(area, 'other_agents.save') ? <OpenPage key={name} page={SAVED} {...one} /> : <OpenPage key={name} page={READ} {...one} />
}

function Back({ area }: { area: string }) {
  const { t } = useTexts()
  return (
    <Link to={agentsPath(area)} className="mb-2 inline-flex min-h-8 items-center text-label underline underline-offset-2 pointer-coarse:min-h-11">
      {t('connections.agents')}
    </Link>
  )
}
