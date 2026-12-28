/** The first page of the chat: which agents there are, and questions with which somebody can begin. */
import type { Answer } from '../../api/client.ts'
import { AgentTile } from '../../chat/pages/AgentTile.tsx'
import type { AreaOfMe } from '../../pages/index.ts'
import { workPath } from '../../state/address.ts'
import { useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { useFound } from '../useFound.tsx'
import type { Look } from '../work-pages.ts'
import { AboutData } from './AboutData.tsx'

export type Agent = Answer<'conversations.agents'>['agents'][number]

export const EXAMPLE = 'inline-flex min-h-9 max-w-full items-center rounded-full border border-subtle bg-paper px-3 py-1 text-start text-label break-words hover:bg-fill-hover pointer-coarse:min-h-11'

export function ChooseAgent({ area, look, agents }: { area: AreaOfMe; look: Look; agents: readonly Agent[] }) {
  const { t } = useTexts()
  const kept = new Set(agents.map(({ keepMs }) => keepMs))
  const [first] = kept
  const { found, field } = useFound(agents, { textsOf: ({ title, description, examples }) => [title, description, ...examples], label: 'work.agents.search', said: 'work.agents.found' })
  return (
    <Page title={t(agents.length === 0 ? 'work.none' : 'work.choose')}>
      {agents.length === 0 ? (
        <Notice data-tour-at="no-agents">{look?.contact ? t('work.none.ask', { contact: visible(look.contact) }) : t('work.none.askSomebody', { area: visible(area.name) })}</Notice>
      ) : (
        <div className="space-y-6">
          <AboutData area={area} look={look} keepMs={kept.size === 1 ? (first ?? null) : null} />
          {field}
          {found.length === 0 && <Notice>{t('work.agents.notFound')}</Notice>}
          <ul aria-label={t('work.agents')} data-tour-at="agents" className="grid max-w-5xl gap-4 sm:grid-cols-[repeat(auto-fill,minmax(18rem,1fr))]">
            {found.map((agent) => (
              <li key={`${agent.package} ${agent.agent}`} className="flex min-w-0 flex-col gap-3 rounded-xl border border-subtle p-4">
                <div className="flex min-w-0 gap-3">
                  <AgentTile title={agent.title} />
                  <div className="min-w-0">
                    <h2 className="text-label-lg font-semibold break-words">
                      <Link to={workPath(area.id, 'chat', 'new', agent.package, agent.agent)} className="underline-offset-2 hover:underline">
                        {visible(agent.title)}
                      </Link>
                    </h2>
                    {agent.description !== null && <p className="text-label break-words text-secondary">{visible(agent.description)}</p>}
                  </div>
                </div>
                {agent.examples.length > 0 && (
                  <ul aria-label={t('work.examples.of', { agent: visible(agent.title) })} className="flex flex-col items-start gap-2">
                    {agent.examples.map((text, index) => (
                      <li key={text} className="max-w-full">
                        <Link to={`${workPath(area.id, 'chat', 'new', agent.package, agent.agent)}?example=${index + 1}`} className={EXAMPLE}>
                          {visible(text)}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Page>
  )
}
