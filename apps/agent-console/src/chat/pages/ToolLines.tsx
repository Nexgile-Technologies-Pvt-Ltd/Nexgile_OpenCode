/** What the agent used for an answer: one line that says how much it was, and behind it a line for each tool, with what it was asked and what came back. */
import { useState } from 'react'
import { withLateTexts } from '../../i18n/index.ts'
import { lengthIn } from '../../runs/lengths.ts'
import type { Times } from '../../runs/times.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useTexts } from '../../state/console.tsx'
import { type AnswerMessage, type Part, partsOf } from '../talk.ts'
import { toolTitle, usedInWords } from '../words.ts'
import type { TalkPlace } from './Card.tsx'

/** Loaded when somebody opens a line: few do. */
const BEHIND = { path: 'chat/behind-tool', load: async () => (await withLateTexts(import('./BehindTool.tsx'), 'chat', 'files', 'inbox.data', 'inbox.files', 'inbox.values')).BehindTool }
/** Loaded with the first answer about tables. */
export const TABLE = { path: 'chat/table', load: async () => (await withLateTexts(import('./TableCard.tsx'), 'chat', 'figures')).TableCard }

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
  const waiting = new Set<string | null>([...partsOf(answer, 'approval'), ...partsOf(answer, 'question')].flatMap(({ state, call }) => (state === 'open' ? [call] : [])))
  return (
    <details className="min-w-0 text-label">
      <summary className="min-h-6 cursor-pointer text-secondary pointer-coarse:min-h-11">{words}</summary>
      <ul className="mt-1 divide-y divide-subtle rounded-lg border border-subtle px-3">
        {partsOf(answer, 'tool').map((tool, index) => (
          <li key={tool.call ?? tool.id ?? index} className="py-2">
            <ToolLine place={place} conversation={conversation} tool={tool} waits={waiting.has(tool.call)} times={times} />
          </li>
        ))}
      </ul>
    </details>
  )
}

function ToolLine({ place, conversation, tool, waits, times }: Omit<ToolLinesProps, 'answer'> & { tool: Part<'tool'>; /** Somebody has to answer first. */ waits: boolean }) {
  const texts = useTexts()
  const { t, language } = texts
  const [isOpen, setOpen] = useState(false)
  const { kind } = tool.tool
  const state = tool.state === 'read' ? null : t(waits ? 'chat.tool.waits' : `chat.tool.${tool.state}`)
  // the name of a file is known when it has been read
  const isUnread = kind === 'file' && tool.state !== 'read'
  const line = (
    <>
      <span className="font-medium break-words">{isUnread ? t('chat.tool.file') : toolTitle(texts, tool)}</span>
      <span className="text-secondary">
        {[kind === 'read' || kind === 'action' || kind === 'code' || kind === 'write' || kind === 'sheet' || isUnread ? null : t(`chat.tool.kind.${kind}`), state, tool.ms === null ? null : lengthIn(language, tool.ms)].filter((part) => part !== null).map((part) => ` · ${part}`)}
      </span>
    </>
  )
  // of a rule, a helper or a piece of know-how nothing more is kept than that it was used, and a file stands below the answer
  if (tool.id === null || (kind !== 'read' && kind !== 'action' && kind !== 'code')) return <p>{line}</p>
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="min-h-6 cursor-pointer pointer-coarse:min-h-11">{line}</summary>
      {isOpen && (tool.ofTables ? <OpenPage page={TABLE} area={place.area.id} conversation={conversation} id={tool.id} /> : <OpenPage page={BEHIND} area={place.area.id} conversation={conversation} id={tool.id} times={times} />)}
    </details>
  )
}
