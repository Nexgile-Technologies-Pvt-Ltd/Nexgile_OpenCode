/** The first page of a project without a workflow whose agents people talk with (#2087). It needs none, so nobody is told that one is missing. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { MessagesSquare } from 'lucide-react'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { written } from '@nexgile/agent-spec/signs'
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { EmptyState } from '../EmptyState'
import { UseItLink } from '../programs/UseItLink'

export type Talking = AgentPackage['agents'][string]

/** `model`: of a draft, in which a part can be missing. */
export const talkingIn = (model: Partial<Pick<AgentPackage, 'agents'>>): Talking[] => Object.values(model.agents ?? {}).filter((agent) => agent?.chat !== undefined)

/** The page of a project that people talk with has a button for so many of its agents. All of them are among its parts. */
export const MOST_OPENED = 3

export function TalkInstead({ agents, projectId, tryPath, children }: { projectId: string; agents: readonly Talking[]; /** Null: this organisation cannot try a talk yet (`studio.gaps.cht`), and the link would lead to a form without a chat. */ tryPath: string | null; /** More to do with them, behind "Try it". */ children?: ReactNode }) {
  const { t } = useTranslation()
  const names = agents.map(({ title }) => written(title)).join(', ')
  return (
    <EmptyState icon={MessagesSquare} data-talks={agents.length}>
      <h2 tabIndex={-1} dir="auto" className="text-label-lg font-semibold outline-none wrap-anywhere">{t('studio.canvas.talk.title', { names })}</h2>
      <p className="max-w-md text-label text-secondary">{t('studio.canvas.talk.about', { count: agents.length })}</p>
      <div className="flex flex-wrap items-center justify-center gap-2">
        {tryPath && <ShellLink href={tryPath} className={PRIMARY_BUTTON_CLASS} data-talk-try="">{t('studio.canvas.talk.try')}</ShellLink>}
        {children}
        {agents.slice(0, MOST_OPENED).map(({ id, title }) => <UseItLink key={id} projectId={projectId} kind="agent" id={id} {...(agents.length > 1 && { name: written(title) })} className={`${SECONDARY_BUTTON_CLASS} gap-1.5 wrap-anywhere`} />)}
      </div>
    </EmptyState>
  )
}
