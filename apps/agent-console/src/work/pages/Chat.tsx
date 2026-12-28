/**
 * `work/<area>/chat`: the agents that the person may use, and their conversations. `chat/new/<package>/<agent>`: a new one, with a question to begin with behind
 * `?example=2`. `chat/<id>`: one of them. On a wide window the list stands beside the conversation, and on a phone each has the page for itself.
 */
import { NoSuchPage } from '../../shell/NoSuchPage.tsx'
import { useAnswer, useConsole, usePlace } from '../../state/console.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import { useIsWide } from '../../ui/use-is-wide.ts'
import type { WorkPageProps } from '../work-pages.ts'
import { Main } from '../WorkFrame.tsx'
import { ChooseAgent } from './ChooseAgent.tsx'
import { NewTalk } from './NewTalk.tsx'
import { OpenTalk } from './OpenTalk.tsx'
import { TalkList } from './TalkList.tsx'

/** From here on there is room for the list beside a conversation. */
export const WIDE = 900

export function Chat({ area, me, look, rest }: WorkPageProps) {
  const isWide = useIsWide(WIDE)
  const { address } = useConsole()
  usePlace()
  const known = useAnswer('conversations.agents', { params: { area: area.id } })
  const agents = known.data?.agents ?? []
  const [what, ...more] = rest
  const isNew = what === 'new' && more.length === 2
  const id = what !== undefined && what !== 'new' && more.length === 0 ? what : null
  // with one agent there is nothing to choose
  const chosen = isNew ? agents.find((one) => one.package === more[0] && one.agent === more[1]) : rest.length === 0 && agents.length === 1 ? agents[0] : undefined
  const isStart = rest.length === 0

  const page = (): React.ReactNode => {
    if (id !== null) return <OpenTalk key={id} area={area} me={me} id={id} isWide={isWide} />
    if (!isStart && !isNew) return <NoSuchPage />
    return (
      <KnownPart known={known}>
        {chosen ? (
          <NewTalk key={`${chosen.package} ${chosen.agent}`} area={area} look={look} agent={chosen} files={known.data?.files ?? null} example={Number(address.query().get('example') ?? 0)} hasOthers={agents.length > 1} isWide={isWide} />
        ) : isNew && known.data ? (
          <NoSuchPage />
        ) : (
          <ChooseAgent area={area} look={look} agents={agents} />
        )}
      </KnownPart>
    )
  }
  const list = <TalkList key="list" area={area} agents={agents} open={id} chosen={chosen ?? null} isWide={isWide} />
  const content = <Main key="page">{page()}</Main>
  if (!isWide) return <>{[content, isStart && list]}</>
  return <div className="flex flex-1">{[list, content]}</div>
}
