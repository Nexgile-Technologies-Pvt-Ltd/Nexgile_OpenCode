/**
 * A card of the first page that changes one setting of the area (SAF-4, SAF-7): a draft, a reason, what will be different in words, and a second
 * administrator when it allows more than now. The page "Changes" shows the same settings as they are written.
 */
import { type ReactNode, useRef, useState } from 'react'
import type { Answer } from '../api/client.ts'
import type { TextKey } from '../i18n/index.ts'
import { NobodyElse } from '../people/NobodyElse.tsx'
import { areaPath } from '../state/address.ts'
import { Answers } from '../state/answers.ts'
import { useAnswer, useConsole, useTexts } from '../state/console.tsx'
import { Button } from '../ui/Button.tsx'
import { ErrorWords } from '../ui/ErrorNotice.tsx'
import { Link } from '../ui/Link.tsx'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { Failed } from '../ui/Page.tsx'
import { type Failure, ReasonDialog } from '../ui/ReasonDialog.tsx'
import { momentIn } from '../ui/time.ts'

type Setting = Answer<'settings.list'>['settings'][number]
type Proposal = Answer<'settings.proposals'>['proposals'][number]

/** The whole value of the setting, and the change that made it. */
interface Held {
  value: unknown
  replaces: number | null
}

interface About<Value> {
  area: string
  /** Of the person who is signed in. */
  me: string
  name: string
  /** What this card changes in the value of the setting. */
  read(value: unknown): Value
  isSame(a: Value, b: Value): boolean
  /** Asks what holds now. */
  refresh(): void
}

export interface SettingDraft<Value> extends About<Value> {
  setting: Setting
  now: Value
  file: Value
  draft: Value | null
  /** Somebody else has changed it since. */
  wasOvertaken: boolean
  waiting: Proposal | null
  wasSaved: boolean
  /** When the page heard last what holds and what waits. */
  at: { settings: number | null; proposals: number | null }
  change(next: Value): void
  undo(): void
  /** A change was sent. `waits`: for a second administrator. */
  sent(waits: boolean): void
  refreshAll(): void
  replaces: number | null
  /** What is sent now replaces this. The card beside this one may have been saved a moment ago, and what holds since is still on its way: that was not somebody else. */
  held(): Promise<Held>
}

/** In the place of the form while there is none: why the setting cannot be changed here. Until somebody knows, what is below waits with it. */
export function WhyNoForm({ isLocked, error }: Omit<ReturnType<typeof useSettingDraft>, 'form'>) {
  const { t } = useTexts()
  if (isLocked) return <p className="mt-2 text-label text-secondary">{t('content.change.locked')}</p>
  return error ? <Failed error={error} /> : <div data-answer-waits="" />
}

/** Null: the setting cannot be changed here, or nobody knows it yet. */
export function useSettingDraft<Value>(about: About<Value>): { form: SettingDraft<Value> | null; isLocked: boolean; error: ReturnType<typeof useAnswer>['error'] } {
  const { area, name, read, isSame, refresh } = about
  const params = { area }
  const settings = useAnswer('settings.list', { params })
  const proposals = useAnswer('settings.proposals', { params })
  /** `base`: what held when the person began, and `replaces` the newest change that they had seen then. */
  const [draft, setDraft] = useState<{ value: Value; base: Value; replaces: number | null } | null>(null)
  const [wasSaved, setSaved] = useState(false)
  const { answers } = useConsole()
  const setting = settings.data?.settings.find((one) => one.name === name)
  if (!setting) return { form: null, isLocked: false, error: settings.error }
  if (setting.may === 'locked' || setting.may === 'unknown') return { form: null, isLocked: true, error: null }

  const number = setting.change?.number ?? null
  const now = read(setting.value)
  const wasOvertaken = draft !== null && !isSame(draft.base, now)
  // a change of something else in this setting, such as in the card beside this one, takes nothing away from the draft
  const replaces = wasOvertaken ? draft.replaces : number
  const refreshAll = (): void => void Promise.all([settings.refresh(), proposals.refresh()]).then(refresh)
  const form: SettingDraft<Value> = {
    ...about, setting, now, file: read(setting.file), draft: draft?.value ?? null, replaces, wasOvertaken,
    waiting: proposals.data?.proposals.find((one) => one.name === name) ?? null, wasSaved, at: { settings: settings.at, proposals: proposals.at }, refreshAll,
    change(next) {
      setSaved(false)
      setDraft(isSame(now, next) ? null : { value: next, base: wasOvertaken ? draft.base : now, replaces })
    },
    undo: () => setDraft(null),
    async held() {
      const key = Answers.key('settings.list', { params })
      if (answers.isAsked(key)) await settings.refresh()
      const is = (answers.get(key).data as typeof settings.data)?.settings.find((one) => one.name === name)
      return is && draft && !wasOvertaken && isSame(draft.base, read(is.value)) ? { value: is.value, replaces: is.change?.number ?? null } : { value: setting.value, replaces }
    },
    sent(waits) {
      setDraft(null)
      setSaved(!waits)
      refreshAll()
    },
  }
  return { form, isLocked: false, error: null }
}

interface SaveProps<Value> {
  form: SettingDraft<Value>
  /** Of the dialog that asks for the reason. */
  title: string
  /** The whole value of the setting with the draft in it. `held`: what it is now. */
  valueWith(draft: Value, held: unknown): unknown
  /** It allows more than now, so another administrator has to agree. */
  needsSecond: boolean
  /** What will be different, in words. */
  children: ReactNode
  /** What comes of it, where these are other words than for the rules of texts: before it is saved, and once it is. */
  words?: { then: string; saved: string }
  /** There when the draft cannot be saved: shows why. */
  onWrong?: (() => void) | undefined
  /** It is saved or thrown away. */
  onDone?(): void
}

/** Below a card, as long as somebody has changed something in it. While another change waits, a card offers no draft, so there is none here. */
export function SaveDraft<Value>({ form, valueWith, needsSecond, title, children, words, onWrong, onDone }: SaveProps<Value>) {
  const { t } = useTexts()
  const { client } = useConsole()
  const outcome = useRef<'changed' | 'waits' | null>(null)
  const { area, name, setting, now, draft, isSame, at, replaces, refreshAll } = form
  if (draft === null) return form.wasSaved ? <p className="mt-2 text-label font-medium text-success">{words?.saved ?? t('content.change.saved')}</p> : null // the dialog has said it aloud already
  const send = async (reason: string): Promise<void> => {
    outcome.current = null
    const held = await form.held()
    outcome.current = (await client('settings.set', { params: { area, name }, body: { value: valueWith(draft, held.value) as never, replaces: held.replaces, reason } })).state
  }
  const hasArrived = (): boolean => (setting.change?.number ?? null) !== replaces && isSame(now, draft)
  return (
    <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-subtle pt-4">
      {onWrong ? (
        <Button look="main" onClick={onWrong}>
          {t('content.change.save')}
        </Button>
      ) : (
        <ReasonDialog
          label={t('content.change.save')}
          look="main"
          title={title}
          confirm={t('content.change.save')}
          reasonLabel={t('content.change.reason')}
          send={send}
          failed={(failure) => <NotSaved failure={failure} />}
          refresh={refreshAll}
          at={at.settings === null || at.proposals === null ? null : Math.min(at.settings, at.proposals)}
          hasArrived={hasArrived}
          said={() => (outcome.current === 'waits' ? t('content.change.waits') : (words?.saved ?? t('content.change.saved')))}
          onDone={() => {
            form.sent(outcome.current === 'waits')
            onDone?.()
          }}
          stays
        >
          {children}
          <p className="text-label text-secondary">{words?.then ?? t(needsSecond ? 'content.change.save.second' : 'content.change.save.atOnce')}</p>
        </ReasonDialog>
      )}
      <Button
        onClick={() => {
          form.undo()
          onDone?.()
        }}
      >
        {t('content.change.undo')}
      </Button>
      {form.wasOvertaken && (
        <div role="alert" className="basis-full">
          <Notice kind="bad">{t('content.change.behind')}</Notice>
        </div>
      )}
    </div>
  )
}

interface WaitingProps<Value> {
  form: SettingDraft<Value>
  /** Whether a difference is one that this card shows in words. */
  isHere(path: readonly string[]): boolean
  /** What will be different, in words. */
  changes(is: Value): ReactNode
}

/** A change that more would go through with. Another administrator agrees or refuses, and whoever made it can take it back. */
export function WaitingChange<Value>({ form, isHere, changes }: WaitingProps<Value>) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const { area, me, waiting: proposal, file, at, refreshAll } = form
  if (proposal === null) return null
  const params = { area, proposal: proposal.id }
  const others = proposal.differences.filter(({ path }) => !isHere(path))
  if (others.length === proposal.differences.length) {
    return (
      <p className="mt-4 text-label">
        {t('content.change.waits.other')}{' '}
        <Link to={areaPath(area, 'changes')} className="underline underline-offset-2">
          {t('content.change.waits.look')}
        </Link>
      </p>
    )
  }
  const isMine = me === proposal.by.id
  const is = proposal.value === null ? file : form.read(proposal.value)
  const shared = { failed: (failure: Failure) => <NotSaved failure={failure} />, refresh: refreshAll, at: at.proposals, onDone: refreshAll, goesAway: true }
  return (
    <div className="mt-4">
      <Notice title={t('content.change.waits')}>
        <p>{t('content.change.waits.by', { who: proposal.by.name === null ? t('shell.somebody') : visible(proposal.by.name), at: momentIn(language, Date.parse(proposal.at)) })}</p>
        <blockquote className="my-2 border-s-2 border-control ps-3 break-words whitespace-pre-line">
          <bdi>{visible(proposal.reason)}</bdi>
        </blockquote>
        {changes(is)}
        {others.length > 0 && (
          <>
            <p className="mt-2">{t('content.change.waits.more')}</p>
            <ul className="ms-4 list-disc font-mono text-mono-ui break-all">
              {others.map(({ path, before, after }) => (
                <li key={path.join('.')}>{`${visible(path.join('.'))}: ${visible(JSON.stringify(before) ?? '–')} → ${visible(JSON.stringify(after) ?? '–')}`}</li>
              ))}
            </ul>
          </>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {!isMine && !proposal.more && (
            <ReasonDialog
              label={t('content.change.agree')}
              look="main"
              title={t('content.change.agree.title')}
              confirm={t('content.change.agree')}
              reasonLabel={null}
              send={() => client('settings.approve', { params, body: { digest: proposal.digest } })}
              said={() => t('content.change.saved')}
              {...shared}
            >
              {changes(is)}
              <p className="text-label text-secondary">{t('content.change.save.atOnce')}</p>
            </ReasonDialog>
          )}
          <ReasonDialog
            label={t(isMine ? 'content.change.takeBack' : 'content.change.refuse')}
            title={t(isMine ? 'content.change.takeBack.title' : 'content.change.refuse.title')}
            confirm={t(isMine ? 'content.change.takeBack' : 'content.change.refuse')}
            reasonLabel={t('content.change.reason')}
            send={(reason) => client('settings.refuse', { params, body: { reason } })}
            said={() => t('content.change.stays')}
            {...shared}
          >
            <p className="text-label">{t('content.change.stays')}</p>
          </ReasonDialog>
        </div>
      </Notice>
      {isMine && (
        <div className="mt-3 empty:hidden">
          <NobodyElse area={area} role="administrator" />
        </div>
      )}
    </div>
  )
}

const REFUSED: Record<string, TextKey> = {
  behind: 'content.change.behind', waits_already: 'content.change.waitsAlready', unchanged: 'content.change.unchanged', looser: 'content.change.looser', locked: 'content.change.locked', other_value: 'content.change.otherValue',
  own: 'content.change.own', not_there: 'content.change.notThere',
}

function NotSaved({ failure: { error, isHeard } }: { failure: Failure }) {
  const { t } = useTexts()
  if (error === null) return <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'content.change.unsure')}</Notice>
  const words = error.reason === null ? undefined : REFUSED[error.reason]
  if (words === undefined) return <ErrorWords error={error} />
  return <Notice kind="bad" title={t(words)} />
}
