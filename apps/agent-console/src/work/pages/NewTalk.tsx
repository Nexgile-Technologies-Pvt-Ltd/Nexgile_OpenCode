/** The page before a conversation: with whom, what happens with the data, and questions to begin with. The first message makes the conversation. */
import { useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { EXAMPLE } from '../../chat/example.ts'
import { Composer, draftOfNew } from '../../chat/pages/Composer.tsx'
import { useChoiceOfTalk } from '../../choices/for-talk.tsx'
import type { AreaOfMe } from '../../pages/index.ts'
import { workPath } from '../../state/address.ts'
import { ForNow } from '../../stopped/ForNow.tsx'
import { OF_A_MESSAGE } from '../../stopped/of-a-message.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import type { Look } from '../work-pages.ts'
import { AboutData } from './AboutData.tsx'
import type { Agent } from './ChooseAgent.tsx'

export interface NewTalkProps {
  area: AreaOfMe
  look: Look
  agent: Agent
  files: Answer<'conversations.agents'>['files']
  /** Which of the questions stands in the field already, from 1 on. */
  example: number
  /** There are other agents to choose from. */
  hasOthers: boolean
  onBegan(conversation: string): void
  onFailed(): void
}

export function NewTalk({ area, look, agent, files, example, hasOthers, onBegan, onFailed }: NewTalkProps) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [wanted, setWanted] = useState(() => (agent.examples[example - 1] === undefined ? null : { text: agent.examples[example - 1]! }))
  const choice = useChoiceOfTalk(agent.connections)
  const title = visible(agent.title)
  return (
    <Page title={title} above={hasOthers && <Link to={workPath(area.id, 'chat')} data-tour-at="to-talks" className="mb-2 inline-flex min-h-9 items-center text-label underline underline-offset-2 pointer-coarse:min-h-11">{t('work.agents.all')}</Link>}>
      <div className="max-w-3xl space-y-6">
        {agent.description !== null && <p className="text-label-lg break-words">{visible(agent.description)}</p>}
        <AboutData area={area} look={look} keepMs={agent.keepMs} />
        {agent.examples.length > 0 && (
          <section aria-label={t('work.examples')}>
            <h2 className="mb-2 text-label font-semibold text-secondary">{t('work.examples')}</h2>
            <ul className="flex flex-col items-start gap-2">
              {agent.examples.map((text) => (
                <li key={text} className="max-w-full">
                  <button type="button" onClick={() => setWanted({ text })} className={EXAMPLE}>
                    {visible(text)}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        <ForNow stopped={agent.stopped} words={OF_A_MESSAGE} />
        {choice.field}
        <Composer
          area={area.id}
          agent={title}
          files={files}
          wanted={wanted}
          isFirst
          isReady={choice.isReady}
          newest={null}
          at={null}
          draft={draftOfNew(agent)}
          send={(message, key) => client('conversations.begin', { params: { area: area.id }, body: { package: agent.package, agent: agent.agent, ...message, ...choice.body } }, { idempotencyKey: key })}
          onTaken={(taken) => taken && onBegan(taken.conversation)}
          // somebody can have changed what there is to choose
          onFailed={onFailed}
        />
      </div>
    </Page>
  )
}
