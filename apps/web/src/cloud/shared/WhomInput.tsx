/** SHW-4: finds a person or a group of the organisation by a part of the name while somebody types (`sharedChats.whom`), as a combobox with a list box. */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { SHARED_CHAT_LIMITS, type SharedChatWhom } from '@nexgile/platform-client'
import { useListRoom } from '@nexgile/ui/use-list-room'
import { useSettled } from '../../settings/components/use-settled'
import { Face } from './Face'
import { idOfTo } from './panel-model'
import { sharedProblem, whoWords } from './shared-model'
import type { ChatShareStore } from './share-store'

const SEARCH_MS = 200
export type Whom = SharedChatWhom['found'][number]
export const FIELD = 'min-h-9 min-w-0 rounded-lg border border-[color:var(--border-control)] bg-background px-3 text-label outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50 max-sm:min-h-11 pointer-coarse:min-h-11'

interface WhomInputProps {
  chatId: string
  orgName: string
  store: ChatShareStore
  value: Whom | null
  /** Those that it is shared with already. */
  exclude: ReadonlySet<string>
  problem: string | null
  inputRef: RefObject<HTMLInputElement>
  /** `typed`: whether there are words in the field that are nobody yet. */
  onChange(whom: Whom | null, typed: boolean): void
  /** Enter with nothing to pick. */
  onEnter(): void
}

export function WhomInput({ chatId, orgName, store, value, exclude, problem, inputRef, onChange, onEnter }: WhomInputProps) {
  const { t } = useTranslation()
  const id = useId()
  const [text, setText] = useState('')
  const [isOpen, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [answer, setAnswer] = useState<{ words: string; found?: SharedChatWhom; error?: unknown } | null>(null)
  const typed = value === null ? text.trim() : ''
  const words = useSettled(typed, SEARCH_MS)
  const [turn, setTurn] = useState(0)
  useEffect(() => {
    if (words === '') return
    let isOver = false
    store.whom(chatId, words).then((found) => { if (!isOver) setAnswer({ words, found }) }, (error: unknown) => { if (!isOver) setAnswer({ words, error }) })
    return () => { isOver = true }
  }, [chatId, store, words, turn])

  // Taken away from outside, because it was added: the field is empty for the next one
  const [was, setWas] = useState(value)
  if (was !== value) {
    setWas(value)
    if (value === null) setText('')
  }

  const isList = isOpen && typed !== ''
  const isKnown = isList && answer !== null && answer.words === typed
  const matches = isKnown ? (answer.found?.found ?? []).filter(({ to }) => !exclude.has(idOfTo(to))) : []
  const at = Math.min(active, matches.length - 1)
  const list = useRef<HTMLDivElement>(null)
  useListRoom(list, isList, at)
  const pick = (whom: Whom) => {
    setOpen(false)
    setText(whoWords(whom, t))
    onChange(whom, false)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setOpen(true)
      setActive(Math.max(0, Math.min(matches.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1))))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (matches[at]) pick(matches[at])
      else if (!isList || isKnown) onEnter()
    } else if (event.key === 'Escape' && isList) {
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
    }
  }
  const nobody = !isKnown || matches.length > 0 ? null
    : answer.error ? sharedProblem(answer.error)
      : { key: answer.found!.found.length > 0 ? 'cloud.sharedChat.share.whom.allThere' : 'cloud.sharedChat.share.whom.nobody', values: { orgName } }

  return (
    <div className="relative min-w-0 flex-1 basis-44">
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-label={t('cloud.sharedChat.share.whom.label')}
        placeholder={t('cloud.sharedChat.share.whom.label')}
        aria-autocomplete="list"
        aria-expanded={isList}
        aria-controls={isList ? `${id}-list` : undefined}
        aria-activedescendant={matches[at] ? `${id}-${at}` : undefined}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? `${id}-problem` : undefined}
        autoComplete="off"
        spellCheck={false}
        maxLength={SHARED_CHAT_LIMITS.words}
        enterKeyHint="done"
        value={text}
        onChange={(event) => {
          setText(event.target.value)
          setWas(null)
          setActive(0)
          setOpen(true)
          onChange(null, event.target.value.trim() !== '')
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
        className={`${FIELD} w-full`}
        data-share-whom=""
      />
      {isList && (
        <div ref={list} className="absolute inset-x-0 top-full z-10 mt-1 max-h-72 overflow-y-auto rounded-lg border border-border bg-background p-1 shadow-modal-small">
          <ul id={`${id}-list`} role="listbox" aria-label={t('cloud.sharedChat.share.whom.label')}>
            {matches.map((whom, index) => (
              // The field keeps the focus: the press is taken before it would go
              <li
                key={idOfTo(whom.to)}
                id={`${id}-${index}`}
                role="option"
                aria-selected={index === at}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => pick(whom)}
                onMouseMove={() => setActive(index)}
                className={`flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-label max-sm:min-h-11 pointer-coarse:min-h-11 ${index === at ? 'bg-fill-hover' : ''}`}
                data-share-found={idOfTo(whom.to)}
              >
                <Face name={whom.name} />
                <span className="min-w-0 truncate" title={whoWords(whom, t)}>{whoWords(whom, t)}</span>
              </li>
            ))}
          </ul>
          {!isKnown && <p role="status" className="px-2 py-1.5 text-label-sm text-secondary">{t('cloud.sharedChat.share.whom.looking')}</p>}
          {nobody && (
            <p role="status" className="flex flex-wrap items-center gap-x-2 px-2 py-1.5 text-label-sm text-secondary" data-share-nobody="">
              {t(nobody.key, nobody.values)}
              {!!answer?.error && <button type="button" className="font-medium text-accent underline-offset-2 hover:underline" onMouseDown={(event) => event.preventDefault()} onClick={() => { setAnswer(null); setTurn((n) => n + 1) }}>{t('common.retry')}</button>}
            </p>
          )}
          {isKnown && answer.found?.hasMore && <p className="px-2 py-1.5 text-label-sm text-secondary">{t('cloud.sharedChat.share.whom.more')}</p>}
        </div>
      )}
      {problem && <p id={`${id}-problem`} role="alert" className="mt-1 text-label-sm text-destructive" data-share-whom-problem="">{problem}</p>}
    </div>
  )
}
