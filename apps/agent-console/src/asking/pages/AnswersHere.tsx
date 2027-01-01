/** The questions that somebody has asked on this page, and the answers with how each was found. It is the conversation itself, only smaller. */
import { useCallback, useMemo, useRef, useState } from 'react'
import { daysAbove, entriesOf } from '../../chat/entries.ts'
import type { Opened } from '../../chat/held.ts'
import type { TalkPlace } from '../../chat/pages/Card.tsx'
import { Composer } from '../../chat/pages/Composer.tsx'
import { DayAbove, Stop, TalkEntry } from '../../chat/pages/TalkEntry.tsx'
import { useNewsHeard, useTalk } from '../../chat/pages/TalkView.tsx'
import { isOver, partsOf, type PersonMessage, textOf } from '../../chat/talk.ts'
import type { FileRules } from '../../files/FileField.tsx'
import { withLateTexts } from '../../i18n/index.ts'
import { useTimes } from '../../runs/pages/useTimes.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useNow, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { LinkButton } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'

/** The same code as beside a conversation. */
const SOURCE = { path: 'chat/source', load: async () => (await withLateTexts(import('../../chat/pages/SourcePanel.tsx'), 'chat', 'inbox.data', 'inbox.problem', 'inbox.values', 'onPaper', 'sentences')).SourcePanel }

export function AnswersHere({ place, id, isBegun, files, onNew }: { place: TalkPlace; id: string; /** The person has begun it just now. */ isBegun: boolean; files: FileRules | null; onNew(): void }) {
  const { t } = useTexts()
  const { address, client } = useConsole()
  const about = useAnswer('conversations.get', { params: { area: place.area.id, conversation: id } })
  const { talk, state: { messages, at, error, hasEarlier } } = useTalk(place.area.id, id)
  const times = useTimes(messages[0]?.at, messages.at(-1)?.at)
  const entries = useMemo(() => entriesOf(messages), [messages])
  const days = daysAbove(entries, times, useNow(60_000))
  const title = about.data ? visible(about.data.agentTitle) : ''
  useNewsHeard(messages, about.data?.agentTitle ?? '', place, isBegun)
  const [source, setSource] = useState<Opened | null>(null)
  const mark = useRef<HTMLElement | null>(null)
  const openSource = useCallback((one: Opened, button: HTMLElement): void => {
    mark.current = button
    setSource(one)
  }, [])
  const whole = areaPath(place.area.id, 'conversations', id)
  // a chart or a document of its own needs more room than there is here
  const sheets = useMemo(() => ({ about: undefined, open: null, onOpen: () => address.go(whole) }), [address, whole])
  const newest = messages.findLast((one): one is PersonMessage => one.role === 'person')
  const isAtWork = messages.some((one) => one.role === 'agent' && !isOver(one) && one.state !== 'waits')
  const known = { data: about.data && at !== null ? about.data : undefined, at: about.at, error: about.error ?? error, refresh: async () => void (await Promise.all([about.refresh(), talk.refresh()])) }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="min-w-0 text-title wrap-anywhere">{title || t('asking.ask')}</h2>
        <div className="flex flex-wrap gap-2">
          <LinkButton to={whole}>{t('asking.ask.whole')}</LinkButton>
          <Button onClick={onNew}>{t('asking.ask.new')}</Button>
        </div>
      </div>
      <KnownPart known={known} isSecond>
        {about.data && (
          <>
            {hasEarlier && <p className="text-label text-secondary">{t('asking.ask.earlier')}</p>}
            <ol aria-label={t('chat.messages')} className="space-y-6">
              {entries.map((entry) => (
                <li key={entry.key} className="min-w-0">
                  <DayAbove day={days.get(entry.key)} />
                  <TalkEntry entry={entry} place={place} conversation={id} agent={title} asked={entry.by === 'agent' && !entry.isFirst ? textOf(messages.find((one) => one.role === 'person' && one.turn === entry.message.turn) ?? { parts: [] }) : ''} talk={talk} times={times} onSource={openSource} sheets={sheets} judged={undefined} />
                </li>
              ))}
            </ol>
            {about.data.state === 'ended' ? <p className="text-label text-secondary">{t('chat.ended')}</p> : (
              <Composer
                area={place.area.id}
                agent={title}
                files={files}
                draft={id}
                newest={newest ? { number: newest.number, text: textOf(newest), files: partsOf(newest, 'file').length } : null}
                at={at}
                send={(message, key) => client('conversations.send', { params: { area: place.area.id, conversation: id }, body: message }, { idempotencyKey: key })}
                onFailed={() => void known.refresh()}
                onTaken={() => void talk.refresh()}
              >
                {isAtWork && <Stop place={place} conversation={id} talk={talk} text="chat.stop" />}
              </Composer>
            )}
          </>
        )}
      </KnownPart>
      {source && (
        <OpenPage
          page={SOURCE} place={place} conversation={id} source={source} times={times} isBeside={false} onOpen={setSource}
          onClose={() => {
            setSource(null)
            mark.current?.focus({ preventScroll: true })
          }}
        />
      )}
    </div>
  )
}
