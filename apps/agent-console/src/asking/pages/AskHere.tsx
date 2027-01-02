/**
 * Somebody asks an agent about the database that they have before them. It is a conversation as every other one: with the rights of the person, the limits
 * and the record of the agent, and with the way to say whether an answer was right. What `/work` shows of it is one link away.
 */
import { useEffect, useRef, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { EXAMPLE } from '../../chat/example.ts'
import { Composer, draftOfNew } from '../../chat/pages/Composer.tsx'
import { useChoiceOfTalk } from '../../choices/for-talk.tsx'
import type { ConsolePageProps } from '../../pages/index.ts'
import { useConsole, usePlace, useTexts } from '../../state/console.tsx'
import { ForNow } from '../../stopped/ForNow.tsx'
import { OF_A_MESSAGE } from '../../stopped/of-a-message.ts'
import { CARD } from '../../ui/card.ts'
import { FIELD } from '../../ui/field.ts'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Waiting } from '../../ui/Page.tsx'
import { openedAt, questionsPath } from '../address.ts'
import { type AskedAgent, useAskedAgents } from '../use-agents.ts'
import { AnswersHere } from './AnswersHere.tsx'
import type { OfDatabase } from './AskPage.tsx'

/** A file that the card for JSON hands over to the next message. */
export interface GivenFile { file: File }

export function AskHere({ area, me, connection, database, given, onUsed }: OfDatabase & Pick<ConsolePageProps, 'me'> & { given: GivenFile | null; onUsed(): void }) {
  const { t, language } = useTexts()
  const { address } = useConsole()
  usePlace()
  const { hasTalks, known: { data: known, error, isLost, refresh }, mine } = useAskedAgents(area, database.agents)
  const [wanted, setWanted] = useState<{ text: string } | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  const talk = address.query().get('talk')
  const begun = useRef<string | null>(null)
  const go = (id: string | null): void => address.go(openedAt(questionsPath(area.id, connection), address.query(), { talk: id }), { replace: true })
  const begin = (id: string): void => {
    begun.current = id
    go(id)
  }
  // a file begins a conversation of its own
  useEffect(() => {
    if (given && talk !== null) go(null)
  }, [given])
  // a file needs an agent that takes files, and who only answers out of files is no one to ask about this database
  const fits = ({ tables, takesFiles }: { tables: readonly string[]; takesFiles: boolean }): boolean => (given ? takesFiles : tables.length > 0)
  const mineHere = mine.filter(fits)
  const agent = mineHere.find(({ key }) => key === chosen) ?? mineHere[0] ?? null
  const agents = database.agents.filter(fits)
  const names = new Intl.ListFormat(language).format(agents.map(({ title }) => visible(title)))
  return (
    <section aria-label={t('asking.ask')} data-ask className={`${CARD} space-y-3`}>
      {!hasTalks ? <Notice>{t('asking.ask.off')}</Notice>
        : talk !== null ? <AnswersHere key={talk} place={{ area, me }} id={talk} isBegun={begun.current === talk} files={known?.files ?? null} onNew={() => go(null)} />
          : error ? <ErrorNotice error={error} />
            : known === undefined ? <Waiting isLost={isLost} />
              : agent === null ? (
                <Notice title={t(agents.length === 0 ? 'asking.ask.nobody' : 'asking.ask.notYours')}>
                  <p>{agents.length === 0 ? t('asking.ask.nobody.how') : t('asking.ask.notYours.who', { agents: names, count: agents.length })}</p>
                </Notice>
              ) : (
                <>
                  <h2 className="text-title">{t('asking.ask')}</h2>
                  {mineHere.length > 1 && (
                    <label className="block text-label">
                      <span className="mb-1 block text-secondary">{t('asking.ask.whom')}</span>
                      <select value={agent.key} onChange={(event) => setChosen(event.target.value)} className={FIELD}>
                        {mineHere.map(({ key, title }) => <option key={key} value={key}>{visible(title)}</option>)}
                      </select>
                    </label>
                  )}
                  {agent.tables.length > 0 && agent.own.examples.length > 0 && (
                    <ul aria-label={t('asking.ask.examples')} className="flex flex-col items-start gap-2">
                      {agent.own.examples.map((text) => (
                        <li key={text} className="max-w-full">
                          <button type="button" onClick={() => setWanted({ text })} className={EXAMPLE}>{visible(text)}</button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <FirstQuestion key={agent.key} area={area.id} agent={agent} files={known.files} wanted={wanted} given={given} onUsed={onUsed} onBegun={begin} onRefused={() => void refresh()} />
                </>
              )}
    </section>
  )
}

/** The box for the first question to this agent, and what somebody chooses with it where the area has set up several connections. */
function FirstQuestion({ area, agent, files, wanted, given, onUsed, onBegun, onRefused }: {
  area: string
  agent: AskedAgent
  files: Answer<'conversations.agents'>['files']
  wanted: { text: string } | null
  given: GivenFile | null
  onUsed(): void
  onBegun(conversation: string): void
  onRefused(): void
}) {
  const { client } = useConsole()
  const choice = useChoiceOfTalk(agent.own.connections)
  return (
    <>
      <ForNow stopped={agent.own.stopped} words={OF_A_MESSAGE} />
      {choice.field}
      <Composer
        area={area}
        agent={visible(agent.title)}
        files={files}
        wanted={wanted}
        given={given}
        newest={null}
        at={null}
        draft={draftOfNew(agent.own)}
        isReady={choice.isReady}
        send={(message, key) => client('conversations.begin', { params: { area }, body: { package: agent.package, agent: agent.id, ...message, ...choice.body } }, { idempotencyKey: key })}
        onTaken={(taken) => {
          onUsed()
          if (taken) onBegun(taken.conversation)
        }}
        onFailed={onRefused}
      />
    </>
  )
}
