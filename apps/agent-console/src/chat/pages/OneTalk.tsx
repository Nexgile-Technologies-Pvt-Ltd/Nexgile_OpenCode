/** The page of one conversation: its name, how long it is kept, what the person can do with it, and what was said. The same at `/work` and in the Console. */
import { useEffect, useId, useRef, useState, type ReactNode, type MutableRefObject } from 'react'
import { addressOf, type Answer, ApiError } from '../../api/client.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { workPath } from '../../state/address.ts'
import { type Shown, useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { ButtonLink } from '../../ui/Button.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { refusalWords } from '../words.ts'
import { TalkView, useTalk } from './TalkView.tsx'

type Conversation = Answer<'conversations.get'>

const DAY_MS = 86_400_000
/** So many days it stays after its last message. */
const daysOf = ({ lastAt, until }: Conversation): number => Math.max(1, Math.round((Date.parse(until) - Date.parse(lastAt)) / DAY_MS))

export interface OneTalkProps {
  area: AreaOfMe
  me: { id: string; name: string }
  id: string
  /** The way back to all of them, where they do not stand beside it. */
  above?: ReactNode
  isFirst?: boolean
  /** Its name has changed, or a message came, so a list that has it is old. */
  onChange?(): void
  onKnown?(conversation: Conversation): void
}

export function OneTalk({ area, me, id, above, isFirst, onChange, onKnown }: OneTalkProps) {
  const { t } = useTexts()
  const { address, voice } = useConsole()
  const about = useAnswer('conversations.get', { params: { area: area.id, conversation: id } })
  const { talk, state } = useTalk(area.id, id)
  const known = { data: about.data && state.at !== null ? about.data : undefined, at: about.at, error: about.error ?? state.error, refresh: async () => void (await Promise.all([about.refresh(), talk.refresh()])) }
  useEffect(() => {
    if (about.data) onKnown?.(about.data)
  }, [about.data?.package, about.data?.agent])
  // the state in the list comes from the messages: a new one, an answer that is there, a question to somebody
  const news = `${state.messages.at(-1)?.number} ${state.messages.map((one) => (one.role === 'agent' ? one.state : '')).join()}`
  const last = useRef<string | null>(null)
  useEffect(() => {
    if (state.at === null) return
    const isNew = last.current !== null && last.current !== news
    last.current = news
    if (!isNew) return
    void about.refresh()
    onChange?.()
  }, [news, state.at === null])
  const gone = (): void => {
    voice.say(t('chat.delete.done'))
    address.go(workPath(area.id, 'chat'), { replace: true })
    onChange?.()
  }
  /** The person wants it deleted, and the answer to that got lost. When it is not there any more, it was done. */
  const isUnsure = useRef(false)
  const isGone = known.error instanceof ApiError && known.error.code === 'not_found'
  useEffect(() => {
    if (isGone && isUnsure.current) gone()
  }, [isGone])
  const title = about.data?.title ? visible(about.data.title) : t('chat.title')
  return (
    <Page title={title} known={known} above={above} actions={about.data && !known.error && <Actions area={area.id} about={about.data} shown={about} onChange={onChange} isUnsure={isUnsure} onGone={gone} />}>
      {about.data && <TalkView place={{ area, me }} about={about.data} onChange={about.refresh} talk={talk} state={state} isFirst={isFirst} />}
    </Page>
  )
}

interface ActionsProps extends Pick<OneTalkProps, 'onChange'> {
  area: string
  about: Conversation
  shown: Shown<Conversation>
  isUnsure: MutableRefObject<boolean>
  onGone(): void
}

function Actions({ area, about, shown, onChange, isUnsure, onGone }: ActionsProps) {
  const { t, language } = useTexts()
  const { client, address } = useConsole()
  const params = { area, conversation: about.id }
  const id = useId()
  /** What the person writes, and the name in whose place it comes. */
  const [draft, setDraft] = useState({ title: '', instead: '' })
  const wanted = draft.title.trim()
  const failed = ({ error, isHeard }: Failure): ReactNode => <Failed error={error} isHeard={isHeard} />
  const download = (format: 'markdown' | 'json'): string => address.base + addressOf('conversations.export', params, { format, language })
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 print:hidden">
      <p className="me-1 text-label text-secondary">{t('chat.kept', { count: daysOf(about) })}</p>
      <ReasonDialog
        label={t('chat.rename')}
        title={t('chat.rename.title')}
        confirm={t('chat.rename.save')}
        confirmLook="main"
        reasonLabel={null}
        isForm
        onOpen={() => setDraft({ title: about.title ?? '', instead: about.title ?? '' })}
        isReady={() => wanted !== ''}
        send={() => client('conversations.rename', { params, body: { title: wanted } })}
        failed={failed}
        refresh={() => void shown.refresh()}
        at={shown.at}
        hasArrived={() => about.title === wanted}
        said={() => t('chat.rename.done')}
        onDone={() => {
          void shown.refresh()
          onChange?.()
        }}
      >
        <label htmlFor={`${id}-title`} className="block text-label font-medium">
          {t('chat.rename.field')}
        </label>
        <input id={`${id}-title`} required maxLength={200} autoComplete="off" value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} className={FIELD} />
        {(about.title ?? '') !== draft.instead && <Notice>{t('chat.rename.other', { title: visible(about.title ?? '') })}</Notice>}
      </ReasonDialog>
      <Export markdown={download('markdown')} json={download('json')} />
      <Delete area={area} about={about} shown={shown} failed={failed} isUnsure={isUnsure} onGone={onGone} />
    </div>
  )
}

const Failed = ({ error, isHeard }: Pick<Failure, 'error' | 'isHeard'>) => {
  const texts = useTexts()
  if (error === null) return <Notice kind="bad">{texts.t(isHeard ? 'shell.notDone' : 'chat.unsure')}</Notice>
  const words = refusalWords(texts, error)
  return words === null ? <ErrorWords error={error} /> : <Notice kind="bad">{words}</Notice>
}

/** Two files are offered: one to read, and one for another program. */
function Export({ markdown, json }: { markdown: string; json: string }) {
  const { t } = useTexts()
  const box = useRef<HTMLDetailsElement>(null)
  const close = (): void => box.current?.removeAttribute('open')
  useEffect(() => {
    const away = ({ target }: Event): void => {
      if (!box.current?.contains(target as Node)) close()
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('focusin', away)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('focusin', away)
    }
  }, [])
  return (
    <details
      ref={box}
      className="relative"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !box.current?.open) return
        event.stopPropagation()
        close()
        box.current.querySelector('summary')?.focus()
      }}
    >
      <summary className="inline-flex min-h-9 cursor-pointer list-none items-center rounded-lg border border-subtle bg-paper px-3 py-1.5 text-label-sm font-semibold hover:bg-fill-hover pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">{t('chat.export')}</summary>
      <div className="absolute start-0 z-20 mt-1 flex w-60 max-w-[calc(100vw-2rem)] flex-col gap-1 rounded-lg border border-subtle bg-floating p-2 shadow-elev-3 sm:start-auto sm:end-0">
        <ButtonLink href={markdown} download onClick={close} className="justify-start border-transparent">
          {t('chat.export.text')}
        </ButtonLink>
        <ButtonLink href={json} download onClick={close} className="justify-start border-transparent">
          {t('chat.export.json')}
        </ButtonLink>
      </div>
    </details>
  )
}

function Delete({ area, about, shown, failed, isUnsure, onGone }: Omit<ActionsProps, 'onChange'> & { failed(failure: Failure): ReactNode }) {
  const { t } = useTexts()
  const { client } = useConsole()
  return (
    <ReasonDialog
      label={t('chat.delete')}
      look="usual"
      confirmLook="danger"
      title={t('chat.delete.title')}
      confirm={t('chat.delete.do')}
      reasonLabel={null}
      send={() =>
        client('conversations.delete', { params: { area, conversation: about.id } }).catch((error: unknown) => {
          // the first request did it, and only its answer was lost
          if (isUnsure.current && error instanceof ApiError && error.code === 'not_found') return
          isUnsure.current = !(error instanceof ApiError)
          throw error
        })
      }
      failed={failed}
      refresh={() => void shown.refresh()}
      at={shown.at}
      said={() => null}
      onDone={onGone}
    >
      <p className="text-label">{t('chat.delete.what')}</p>
      <p className="text-label text-secondary">{t('chat.delete.stays')}</p>
    </ReasonDialog>
  )
}
