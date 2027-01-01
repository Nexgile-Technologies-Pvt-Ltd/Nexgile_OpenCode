/** The conversations of a project of the last 30 days (CHT-6): the one with the newest message first, older ones after a press, and those whose first message holds some words. */
import { useCallback, useDeferredValue, useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { PackageModel } from '@nexgile/agent-spec/files'
import type { StudioTryChatLine } from '@nexgile/platform-client'
import { formatDateTime } from '../../../format'
import { usePeriodicRefresh } from '../../../settings/components/use-periodic-refresh'
import { ShellLink } from '../../../shell/ShellLink'
import { LINK, MoreButton, Problem, Reading, SaidHere } from '../../changes/parts'
import { useOlder } from '../../changes/use-pages'
import { useFindInAddress } from '../../find-in-address'
import type { StudioClient } from '../../home-store'
import { dollars } from '../../runtimes/runtime-words'
import { useKept } from '../../tests/use-kept'
import { FIELD } from '../../tests/parts'
import { whoWords } from '../../who'
import { Section } from '../parts'
import type { TryPlace } from '../place'

/** The list goes on behind the newest message of its last conversation, and that is what names a line in it. */
interface Line { id: string; chat: StudioTryChatLine }
const lineOf = (chat: StudioTryChatLine): Line => ({ id: chat.last, chat })
/** A conversation that went on while the page is open stands at the top, and no second time where it was. */
export const eachOnce = (lines: readonly Line[]): StudioTryChatLine[] => [...new Map(lines.map(({ chat }) => chat).toReversed().map((chat) => [chat.id, chat])).values()].reverse()

/** So long the person types before the list is asked. */
const TYPING_MS = 250

export function ChatList({ client, params, model, refreshMs, hrefOf, onMove, onRead }: { client: StudioClient; params: { orgId: string; projectId: string }; model: PackageModel; refreshMs: number; hrefOf(to: Partial<TryPlace>): string; onMove(): void; onRead(): void }) {
  const [typed, setTyped] = useFindInAddress('find')
  const [asked, setAsked] = useState(typed)
  useEffect(() => {
    const wait = setTimeout(() => setAsked(typed.trim()), TYPING_MS)
    return () => clearTimeout(wait)
  }, [typed])
  const { t } = useTranslation()
  const id = useId()
  const [has, setHas] = useState(false)
  return (
    <Section title={t('studio.try.chat.list.title')} name="chats">
      {(has || typed !== '') && (
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={id} className="sr-only">{t('studio.try.chat.list.search')}</label>
          <input id={id} type="search" dir="auto" maxLength={200} value={typed} onChange={({ target }) => setTyped(target.value)} placeholder={t('studio.try.chat.list.search')} className={`${FIELD} h-9 w-full max-w-sm`} data-search-chats="" />
        </div>
      )}
      <Lines key={asked} {...{ client, params, model, refreshMs, hrefOf, onMove }} asked={asked} onRead={(count) => { if (count > 0) setHas(true); onRead() }} />
    </Section>
  )
}

function Lines({ client, params, model, asked, refreshMs, hrefOf, onMove, onRead }: Omit<Parameters<typeof ChatList>[0], 'onRead'> & { asked: string; onRead(count: number): void }) {
  const { t } = useTranslation()
  const ask = useCallback(async (before: string | undefined, signal: AbortSignal) => {
    const { chats, more } = await client.call('studio.tries.chats', { params, query: { ...(asked !== '' && { q: asked }), ...(before !== undefined && { before }) } }, { signal })
    return { items: chats.map(lineOf), more }
  }, [client, params, asked])
  const first = useKept(useCallback((signal: AbortSignal) => ask(undefined, signal), [ask]))
  const { items, more, reading, readMore, error, again } = useOlder(`chats.${asked}`, first.value, ask)
  usePeriodicRefresh(() => { if (!first.reading) first.again() }, refreshMs)
  const count = items?.length ?? null
  useEffect(() => { if (count !== null) onRead(count) }, [count]) // eslint-disable-line react-hooks/exhaustive-deps -- once for each length
  const chats = useDeferredValue(useMemo(() => eachOnce(items ?? []), [items]))
  return (
    <>
      {first.error !== null && <Problem error={first.error} onRetry={first.again} />}
      {!items && first.error === null && <Reading text={t('studio.try.chat.list.reading')} />}
      <SaidHere>{items?.length === 0 && <p className="text-secondary" data-no-chats="">{asked === '' ? t('studio.try.chat.list.none') : t('studio.try.chat.list.notFound', { words: asked })}</p>}</SaidHere>
      {chats.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col gap-2" data-chats={chats.length}>
          {chats.map((chat) => (
            <li key={chat.id} className="flex min-w-0 flex-col gap-0.5 rounded-md border border-border p-3" data-chat-line={chat.id}>
              <h3 dir="auto" className="line-clamp-2 wrap-anywhere"><ShellLink href={hrefOf({ chat: chat.id })} onClick={onMove} className={LINK.replace('text-label-sm ', '')}>{written(chat.title) || t('studio.try.chat.list.onlyFile')}</ShellLink></h3>
              <p className="text-label-sm text-secondary wrap-anywhere">
                {t('studio.try.chat.list.about', { agent: Object.hasOwn(model.agents, chat.agent) ? model.agents[chat.agent]!.title : chat.agent, name: whoWords(t, chat.startedBy, t('studio.try.chat.list.somebody')), time: formatDateTime(chat.lastAt) })}
              </p>
              <p className="text-label-sm">
                {t('studio.try.chat.list.messages', { count: chat.messages })}{chat.models.length > 1 && `, ${t('studio.try.chat.list.models', { count: chat.models.length })}`}{Number(chat.costUsd ?? 0) > 0 && `, ${dollars(chat.costUsd!)}`}
                {chat.isOpen && <span className="font-medium"> · {t('studio.try.chat.list.isOpen')}</span>}
              </p>
            </li>
          ))}
        </ul>
      )}
      {more && error === null && <MoreButton onMore={readMore} reading={reading} className="self-start" data-more-chats="">{t('studio.try.chat.list.more')}</MoreButton>}
      {error !== null && <Problem error={error} onRetry={again} />}
    </>
  )
}
