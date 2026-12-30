/** The first page of a project without a workflow whose agents people talk with (#2087). It needs none, so nobody is told that one is missing. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { MessagesSquare } from 'lucide-react'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { written } from '@nexgile/agent-spec/signs'
import { PRIMARY_BUTTON_CLASS } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { EmptyState } from '../EmptyState'

export type Talking = AgentPackage['agents'][string]

/** `model`: of a draft, in which a part can be missing. */
export const talkingIn = (model: Partial<Pick<AgentPackage, 'agents'>>): Talking[] => Object.values(model.agents ?? {}).filter((agent) => agent?.chat !== undefined)

export function TalkInstead({ agents, tryPath, children }: { agents: readonly Talking[]; /** Null: this organisation cannot try a talk yet (`studio.gaps.cht`), and the link would lead to a form without a chat. */ tryPath: string | null; /** More to do with them, behind "Try it". */ children?: ReactNode }) {
  const { t } = useTranslation()
  const names = agents.map(({ title }) => written(title)).join(', ')
  return (
    <EmptyState icon={MessagesSquare} data-talks={agents.length}>
      <h2 tabIndex={-1} dir="auto" className="text-label-lg font-semibold outline-none wrap-anywhere">{t('studio.canvas.talk.title', { names })}</h2>
      <p className="max-w-md text-label text-secondary">{t('studio.canvas.talk.about', { count: agents.length })}</p>
      <div className="flex flex-wrap items-center justify-center gap-2">
        {tryPath && <ShellLink href={tryPath} className={PRIMARY_BUTTON_CLASS} data-talk-try="">{t('studio.canvas.talk.try')}</ShellLink>}
        {children}
      </div>
    </EmptyState>
  )
}
