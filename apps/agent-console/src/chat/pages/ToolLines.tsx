/** What the agent used for an answer: one line that says how much it was, and behind it a line for each tool, with what it was asked and what came back. */
import { useState } from 'react'
import { Values } from '../../inbox/pages/Values.tsx'
import { lengthIn } from '../../runs/find-words.ts'
import type { Times } from '../../runs/times.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { ErrorNotice } from '../../ui/ErrorNotice.tsx'
import { visible } from '../../ui/outside.ts'
import { Waiting } from '../../ui/Page.tsx'
import { type AnswerMessage, type Part, partsOf } from '../talk.ts'
import { usedInWords } from '../words.ts'
import type { TalkPlace } from './Card.tsx'

export interface ToolLinesProps {
  place: TalkPlace
  conversation: string
  answer: AnswerMessage
  times: Times
}

export function ToolLines({ place, conversation, answer, times }: ToolLinesProps) {
  const texts = useTexts()
  const words = usedInWords(texts, answer)
  if (words === null) return null
  return (
    <details className="min-w-0 text-label">
      <summary className="min-h-6 cursor-pointer text-secondary pointer-coarse:min-h-11">{words}</summary>
      <ul className="mt-1 divide-y divide-subtle rounded-lg border border-subtle px-3">
        {partsOf(answer, 'tool').map((tool, index) => (
          <li key={tool.call ?? tool.id ?? index} className="py-2">
            <ToolLine place={place} conversation={conversation} tool={tool} times={times} />
          </li>
        ))}
      </ul>
    </details>
  )
}

function ToolLine({ place, conversation, tool, times }: Omit<ToolLinesProps, 'answer'> & { tool: Part<'tool'> }) {
  const { t, language } = useTexts()
  const [isOpen, setOpen] = useState(false)
  const { kind } = tool.tool
  const state = tool.state === 'read' ? null : t(`chat.tool.${tool.state}`)
  const line = (
    <>
      <span className="font-medium break-words">{visible(tool.title)}</span>
      <span className="text-secondary">
        {[kind === 'read' || kind === 'action' ? null : t(`chat.tool.kind.${kind}`), state, tool.ms === null ? null : lengthIn(language, tool.ms)].filter((part) => part !== null).map((part) => ` · ${part}`)}
      </span>
    </>
  )
  // of a rule, a helper or a piece of know-how nothing more is kept than that it was used
  if (tool.id === null || (kind !== 'read' && kind !== 'action')) return <p>{line}</p>
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="min-h-6 cursor-pointer pointer-coarse:min-h-11">{line}</summary>
      {isOpen && <Behind place={place} conversation={conversation} id={tool.id} times={times} />}
    </details>
  )
}

/** It is read when somebody looks at it. What an agent has read with the access of the company is not for everybody who talks with it. */
function Behind({ place, conversation, id, times }: Omit<ToolLinesProps, 'answer'> & { id: string }) {
  const { t } = useTexts()
  const { data, error } = useAnswer('conversations.tool', { params: { area: place.area.id, conversation, tool: id } })
  if (error) return <ErrorNotice error={error} />
  if (!data) return <Waiting />
  const isAction = data.tool.kind === 'action'
  return (
    <div className="mt-2 space-y-3">
      {data.question !== null && (
        <div>
          <p className="font-medium">{t(isAction ? 'chat.tool.with' : 'chat.tool.asked')}</p>
          <Values value={data.question} fields={data.questionFields} times={times} />
        </div>
      )}
      {data.documents.length > 0 && (
        <div>
          <p className="font-medium">{t('chat.tool.documents')}</p>
          <ul className="space-y-1">
            {data.documents.map((one, index) => (
              <li key={index} className="break-words">
                <Document title={one.title} address={one.address} />
                <span className="text-secondary">
                  {one.changedAt !== null && ` · ${t('chat.tool.changed', { at: times.moment(one.changedAt) })}`}
                  {!one.isUsed && ` · ${t('chat.tool.notUsed')}`}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div>
        <p className="font-medium">{t('chat.tool.said')}</p>
        {data.values === 'shown' ? <Values value={data.data} fields={data.fields} times={times} /> : <p className="text-secondary">{t(`chat.tool.values.${data.values}`)}</p>}
      </div>
    </div>
  )
}

function Document({ title, address }: { title: string; address: string }) {
  if (!/^https?:\/\//.test(address)) return <bdi>{visible(title)}</bdi>
  return (
    <a href={address} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
      <bdi>{visible(title)}</bdi>
    </a>
  )
}
