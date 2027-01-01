/** The page of one conversation: its name, how long it is kept, what the person can do with it, and what was said. The same at `/work` and in the Console. */
import { useEffect, useId, useRef, useState, type ReactNode, type MutableRefObject } from 'react'
import { addressOf, type Answer, ApiError } from '../../api/client.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { workPath } from '../../state/address.ts'
import { type Shown, useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { FileMenu } from '../../ui/FileMenu.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Page } from '../../ui/Page.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { refusalWords } from '../refusal.ts'
import { draftOfNew, hasDraft, moveDraft } from './Composer.tsx'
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
  const hasLeft = useRef(false)
  const gone = (): void => {
    // the page knew it before the answer came, and has said it
    if (hasLeft.current) return
    hasLeft.current = true
    voice.say(t('chat.delete.done'))
    address.go(workPath(area.id, 'chat'), { replace: true })
    onChange?.()
  }
  /** The person deletes it. The news that it is gone can come before the answer, or instead of it. */
  const isLeaving = useRef(false)
  const isGone = known.error instanceof ApiError && known.error.code === 'not_found'
  useEffect(() => {
    if (isGone && isLeaving.current) gone()
  }, [isGone])
  /** As this page has shown it last. */
  const shown = useRef<Conversation | null>(null)
  if (about.data) shown.current = about.data
  const title = about.data?.title ? visible(about.data.title) : t('chat.title')
  if (isGone && !isLeaving.current && shown.current) return <Gone area={area.id} was={shown.current} above={above} onChange={onChange} />
  return (
    <Page title={title} known={isGone && isLeaving.current ? undefined : known} above={above} actions={about.data && !known.error && <Actions area={area.id} about={about.data} shown={about} onChange={onChange} isLeaving={isLeaving} onGone={gone} />}>
      {about.data && <TalkView place={{ area, me }} about={about.data} onChange={about.refresh} talk={talk} state={state} isFirst={isFirst} />}
    </Page>
  )
}

/**
 * It was here, and is not any more: deleted in another window, or its time was over while the page stood open. Where somebody has turned the chat off, the Runtime
 * answers in the same way, and nothing is deleted. So this asks first which parts are on, and the page goes to `PartOff` by itself when this one is not.
 */
function Gone({ area, was, above, onChange }: Pick<OneTalkProps, 'above' | 'onChange'> & { area: string; was: Conversation }) {
  const { t } = useTexts()
  const { address } = useConsole()
  const hasWords = useRef(hasDraft(was.id)).current
  const { refresh } = useAnswer('me.get')
  const [isSure, setSure] = useState(false)
  useEffect(() => {
    onChange?.()
    void refresh().then(() => setSure(true))
  }, [])
  const begin = (): void => {
    moveDraft(was.id, draftOfNew(was))
    address.go(workPath(area, 'chat', 'new', was.package, was.agent))
  }
  return (
    <Page title={was.title ? visible(was.title) : t('chat.title')} above={above}>
      {isSure && (
        <div role="alert" className="max-w-prose space-y-4">
          <Notice>{t('chat.gone')}{hasWords && ` ${t('chat.gone.words')}`}</Notice>
          <Button look="main" onClick={begin}>
            {t('chat.gone.new')}
          </Button>
        </div>
      )}
    </Page>
  )
}

interface ActionsProps extends Pick<OneTalkProps, 'onChange'> {
  area: string
  about: Conversation
  shown: Shown<Conversation>
  isLeaving: MutableRefObject<boolean>
  onGone(): void
}

function Actions({ area, about, shown, onChange, isLeaving, onGone }: ActionsProps) {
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
      <FileMenu label={t('chat.export')} files={[{ href: download('markdown'), name: t('chat.export.text') }, { href: download('json'), name: t('chat.export.json') }]} />
      <Delete area={area} about={about} shown={shown} failed={failed} isLeaving={isLeaving} onGone={onGone} />
    </div>
  )
}

const Failed = ({ error, isHeard }: Pick<Failure, 'error' | 'isHeard'>) => {
  const texts = useTexts()
  if (error === null) return <Notice kind="bad">{texts.t(isHeard ? 'shell.notDone' : 'chat.unsure')}</Notice>
  const words = refusalWords(texts, error)
  return words === null ? <ErrorWords error={error} /> : <Notice kind="bad">{words}</Notice>
}

function Delete({ area, about, shown, failed, isLeaving, onGone }: Omit<ActionsProps, 'onChange'> & { failed(failure: Failure): ReactNode }) {
  const { t } = useTexts()
  const { client } = useConsole()
  /** No answer came the last time. */
  const isUnsure = useRef(false)
  return (
    <ReasonDialog
      label={t('chat.delete')}
      look="usual"
      confirmLook="danger"
      title={t('chat.delete.title')}
      confirm={t('chat.delete.do')}
      reasonLabel={null}
      send={() => {
        isLeaving.current = true
        return client('conversations.delete', { params: { area, conversation: about.id } }).catch((error: unknown) => {
          // the first request did it, and only its answer was lost
          if (isUnsure.current && error instanceof ApiError && error.code === 'not_found') return
          isLeaving.current = isUnsure.current = !(error instanceof ApiError)
          throw error
        })
      }}
      failed={failed}
      refresh={() => void shown.refresh()}
      at={shown.at}
      said={() => null}
      onDone={onGone}
    >
      <p className="text-label">{t('chat.delete.what')}</p>
      {about.outside && <p className="text-label">{t('chat.delete.alsoAt', { service: visible(about.outside.service) })}</p>}
      <p className="text-label text-secondary">{t('chat.delete.stays')}</p>
    </ReasonDialog>
  )
}
