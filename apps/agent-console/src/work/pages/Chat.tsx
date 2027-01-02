/**
 * `work/<area>/chat`: the agents that the person may use, and their conversations. `chat/new/<package>/<agent>`: a new one, with a question to begin with behind
 * `?example=2`. `chat/<id>`: one of them. On a wide window the list stands beside the conversation, and on a phone each has the page for itself.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { OneTalk } from '../../chat/pages/OneTalk.tsx'
import { NoSuchPage } from '../../shell/NoSuchPage.tsx'
import { workPath } from '../../state/address.ts'
import { useAnswer, useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import { useIsWide } from '../../ui/use-is-wide.ts'
import type { WorkPageProps } from '../work-pages.ts'
import { Main } from '../WorkFrame.tsx'
import { type Agent, ChooseAgent } from './ChooseAgent.tsx'
import { NewTalk } from './NewTalk.tsx'
import { TalkList } from './TalkList.tsx'

/** From here on there is room for the list beside a conversation. */
const WIDE = 900

export function Chat({ area, me, look, rest }: WorkPageProps) {
  const isWide = useIsWide(WIDE)
  const { t } = useTexts()
  const { address } = useConsole()
  usePlace()
  const known = useAnswer('conversations.agents', { params: { area: area.id } })
  const agents = known.data?.agents ?? []
  const [changes, setChanges] = useState(0)
  /** The conversation that the person has begun just now: they go on to write there. */
  const began = useRef<string | null>(null)
  /** With whom the open conversation is, for its line in the list of the agents. */
  const [talksWith, setTalksWith] = useState<{ id: string; agent: Pick<Agent, 'package' | 'agent'> } | null>(null)
  const changed = (): void => setChanges((before) => before + 1)

  const [what, ...more] = rest
  const isStart = what === undefined
  const isNew = what === 'new' && more.length === 2
  const id = what !== undefined && what !== 'new' && more.length === 0 ? what : null
  // with one agent there is nothing to choose
  const chosen = isNew ? agents.find((one) => one.package === more[0] && one.agent === more[1]) : isStart && agents.length === 1 ? agents[0] : undefined
  // whoever comes back to it later reads it, as every other one
  useEffect(() => {
    if (id !== began.current) began.current = null
  }, [id])
  const begin = (conversation: string): void => {
    began.current = conversation
    changed()
    address.go(workPath(area.id, 'chat', conversation))
  }

  const page = (): ReactNode => {
    if (id !== null) {
      return (
        <OneTalk
          key={id}
          area={area}
          me={me}
          id={id}
          isFirst={began.current === id}
          above={
            !isWide && (
              <Link to={workPath(area.id, 'chat')} data-tour-at="to-talks" className="mb-2 inline-flex min-h-9 items-center text-label underline underline-offset-2 pointer-coarse:min-h-11">
                {t('chat.all')}
              </Link>
            )
          }
          onChange={changed}
          onKnown={(conversation) => setTalksWith({ id, agent: conversation })}
        />
      )
    }
    if (!isStart && !isNew) return <NoSuchPage />
    return (
      <KnownPart known={known}>
        {chosen ? (
          <NewTalk key={`${chosen.package} ${chosen.agent}`} area={area} look={look} agent={chosen} files={known.data?.files ?? null} example={Number(address.query().get('example') ?? 0)} hasOthers={agents.length > 1} onBegan={begin} onFailed={() => void known.refresh()} />
        ) : isNew && known.data ? (
          <NoSuchPage />
        ) : (
          <ChooseAgent area={area} look={look} agents={agents} />
        )}
      </KnownPart>
    )
  }
  const list = <TalkList key="list" area={area} agents={known} open={id} chosen={chosen ?? (talksWith?.id === id ? talksWith.agent : null)} isWide={isWide} changes={changes} />
  const content = <Main key="page" className="flex flex-col">{page()}</Main>
  // the same place in both, so that a phone that is turned keeps the files that wait to be sent, and the source that is open
  return <div className={isWide ? 'flex flex-1' : 'contents'}>{isWide ? [list, content] : [content, isStart && list]}</div>
}
