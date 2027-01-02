/**
 * "Share this chat" (SHW-4, docs/cloud/share-a-chat.md): with whom, what leaves the workspace, and what the other person sees. It stands beside the chat
 * (`ShareChatPane` of the app) and in the pane of a thread.
 *
 * Before the first person is added what is left out waits here (`draftOf`). Afterwards each choice counts at once, for everybody who reads.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Eye, Pencil } from 'lucide-react'
import type { SharedChat, SharedChatCan, SharedChatHides, SharedChatPerson, SharedChatRule } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { reasonOf } from '../../shell/errors'
import { shortName } from '../../shell/display'
import type { AgentsProblem } from '../agents/agents-errors'
import { Face } from './Face'
import { LookCard } from './LookCard'
import { END_KEYS, type EndChoice, dayField, endDays, firstPerson, idOfTo, isAskable, untilOf } from './panel-model'
import { sharedChatPath } from './paths'
import { CAN_KEYS, sharedProblem, untilWords, whoWords } from './shared-model'
import type { ChatShareStore } from './share-store'
import { FIELD, type Whom, WhomInput } from './WhomInput'

export interface SharePlace {
  orgSlug: string
  orgName: string
}

const TINY_FIELD = 'min-h-8 shrink-0 rounded-lg border border-[color:var(--border-control)] bg-background px-2 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent max-sm:min-h-11 pointer-coarse:min-h-11'
const SMALL = 'min-h-8 px-3 text-label-sm max-sm:min-h-11 pointer-coarse:min-h-11'
const CARD = 'flex min-w-0 flex-col gap-2 rounded-xl border border-border p-3'
const PILL = 'shrink-0 rounded-full border border-border px-2.5 py-0.5 text-caption font-medium'

/** What went wrong with sharing, in words of whoever shares. */
function shareProblem(error: unknown): AgentsProblem {
  const reason = reasonOf(error)
  if (reason === 'changed_meanwhile') return { key: 'cloud.sharedChat.problem.changed' }
  if (reason === 'workspace_outdated') return { key: 'cloud.sharedChat.share.problem.outdated' }
  if (reason === 'workspace_starting') return { key: 'cloud.sharedChat.share.problem.starting' }
  if (reason === 'shared_chat_rule') return { key: 'cloud.sharedChat.share.problem.rule' }
  if (reason === 'own_rows') return { key: 'cloud.sharedChat.share.problem.ownRows' }
  const problem = sharedProblem(error)
  return problem.key === 'cloud.sharedChat.problem.over' ? { key: 'cloud.sharedChat.share.problem.gone' } : problem
}

export default function SharePanel({ chatId, isWorking, share, most, store, place }: { chatId: string; isWorking: boolean; share: SharedChat | null; most: SharedChatRule; store: ChatShareStore; place: SharePlace }) {
  const { t } = useTranslation()
  const [problem, setProblem] = useState<AgentsProblem | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  /** Whom somebody chose and did not add yet: the last card says already what they would see. */
  const [draft, setDraft] = useState<{ whom: Whom; can: SharedChatCan } | null>(null)
  const [seenTitle, setSeenTitle] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  /** One change after the other. True: it was done. */
  const run = useCallback(async (act: () => Promise<unknown>, done: string | null): Promise<boolean> => {
    setProblem(null)
    setSaid(null)
    try {
      await act()
      setSaid(done)
      return true
    } catch (error) {
      setProblem(shareProblem(error))
      return false
    }
  }, [])

  const hides = share?.hides ?? store.draftOf(chatId)
  const onHides = useCallback(async (next: SharedChatHides, revision: number | null): Promise<number | null | 'refused'> => {
    if (revision === null) {
      store.keepDraft(chatId, next)
      return null
    }
    let kept: SharedChat | null = null
    return (await run(async () => { kept = await store.hide(chatId, next, revision) }, null)) ? (kept as SharedChat | null)?.revision ?? null : 'refused'
  }, [chatId, run, store])

  const people = share?.people ?? []
  const canNow = people[0]?.can ?? draft?.can ?? 'read'
  const nameNow = firstPerson(people) ?? (people.length === 0 && draft ? firstPerson([draft.whom]) : null)
  const giver = people[0]?.givenByName
  const title = (share ? share.title : seenTitle) || t(share || seenTitle !== null ? 'cloud.sharedChat.untitled' : 'cloud.sharedChat.share.sees.thisChat')

  return (
    <div className="flex min-w-0 flex-col gap-3" data-share-panel={share ? 'shared' : 'new'}>
      <section className={CARD} aria-label={t('cloud.sharedChat.share.with')}>
        {most === 'nobody'
          ? <p className="text-label text-secondary" data-share-rule="">{t('cloud.sharedChat.share.problem.rule')}</p>
          : <AddForm chatId={chatId} orgName={place.orgName} most={most} share={share} store={store} run={run} inputRef={inputRef} onDraft={setDraft} />}
        {people.length > 0 && (
          <ul className="flex min-w-0 flex-col" aria-label={t('cloud.sharedChat.share.with')}>
            {people.map((person) => (
              <PersonRow
                key={person.id}
                person={person}
                chatId={chatId}
                most={most}
                store={store}
                run={run}
                onEnd={async () => {
                  const name = whoWords(person, t)
                  if (await run(() => store.take(chatId, share!, person.id), t('cloud.sharedChat.share.ended', { name }))) setTimeout(() => { if (isFocusLost()) inputRef.current?.focus() }, 0)
                }}
              />
            ))}
          </ul>
        )}
        {share && <LinkRow url={`${window.location.origin}${sharedChatPath(place.orgSlug, share.id)}`} />}
        <p role="status" data-press-result="" className={said ? 'text-label-sm text-secondary' : 'sr-only'} data-share-said="">{said}</p>
        {problem && <p role="alert" className="text-label-sm text-destructive wrap-anywhere" data-share-problem="">{t(problem.key, problem.values)}</p>}
      </section>
      {(most !== 'nobody' || share) && <LookCard key={share?.id ?? 'new'} chatId={chatId} isWorking={isWorking} hides={hides} revision={share?.revision ?? null} onHides={onHides} isAskable={isAskable(share, draft?.can ?? null)} store={store} problemOf={shareProblem} onTitle={setSeenTitle} />}
      <section className="flex min-w-0 flex-col gap-1.5 rounded-xl bg-sunken p-3" data-share-sees="">
        <h3 className="text-label-sm font-medium text-secondary">{nameNow ? t('cloud.sharedChat.share.sees.title', { name: shortName(nameNow, 40) }) : t('cloud.sharedChat.share.sees.titleMany')}</h3>
        <div className="flex min-w-0 items-center gap-2">
          <Eye aria-hidden="true" className="size-4 shrink-0 text-accent" />
          <span className="min-w-0 flex-1 truncate text-label font-medium" title={title}>{title}</span>
          <span className={`${PILL} bg-background`}>{t(CAN_KEYS[canNow])}</span>
        </div>
        <p className="text-label-sm text-secondary wrap-anywhere">
          {giver && <>{t('cloud.sharedChat.share.sees.by', { name: shortName(giver, 40) })} </>}
          {t('cloud.sharedChat.share.sees.nothingElse')} {t(canNow === 'write' ? 'cloud.sharedChat.share.sees.writes' : 'cloud.sharedChat.share.sees.sleeps')}
        </p>
      </section>
    </div>
  )
}

/** Until when: no end, a week, a month, or a day. */
function EndFields({ choice, day, onChange }: { choice: EndChoice; day: string; onChange(choice: EndChoice, day: string): void }) {
  const { t } = useTranslation()
  const days = endDays(new Date(serverNow()))
  return (
    <>
      <select aria-label={t('cloud.sharedChat.share.until.label')} value={choice} onChange={(event) => onChange(event.target.value as EndChoice, day)} className={TINY_FIELD} data-share-until="">
        {(Object.keys(END_KEYS) as EndChoice[]).map((one) => <option key={one} value={one}>{t(END_KEYS[one])}</option>)}
      </select>
      {choice === 'day' && <input type="date" aria-label={t('cloud.sharedChat.share.until.dayLabel')} value={day} min={days.min} max={days.max} onChange={(event) => onChange(choice, event.target.value)} className={TINY_FIELD} data-share-until-day="" />}
    </>
  )
}

function CanSelect({ value, most, isSmall = false, onChange }: { value: SharedChatCan; most: SharedChatRule; isSmall?: boolean; onChange(can: SharedChatCan): void }) {
  const { t } = useTranslation()
  return (
    <select aria-label={t('cloud.sharedChat.share.can')} value={value} onChange={(event) => onChange(event.target.value as SharedChatCan)} className={isSmall ? TINY_FIELD : `${FIELD} shrink-0`} data-share-can="">
      <option value="read">{t(CAN_KEYS.read)}</option>
      <option value="write" disabled={most !== 'write'}>{t(CAN_KEYS.write)}</option>
    </select>
  )
}

type Run = (act: () => Promise<unknown>, done: string | null) => Promise<boolean>

function AddForm({ chatId, orgName, most, share, store, run, inputRef, onDraft }: { chatId: string; orgName: string; most: SharedChatRule; share: SharedChat | null; store: ChatShareStore; run: Run; inputRef: React.RefObject<HTMLInputElement>; onDraft(draft: { whom: Whom; can: SharedChatCan } | null): void }) {
  const { t } = useTranslation()
  const [whom, setWhom] = useState<Whom | null>(null)
  const [can, setCan] = useState<SharedChatCan>('read')
  const [end, setEnd] = useState<{ choice: EndChoice; day: string }>({ choice: 'none', day: '' })
  const [fault, setFault] = useState<string | null>(null)
  const [isBusy, setBusy] = useState(false)
  const busy = useRef(false)
  const chosenCan = most === 'write' ? can : 'read'
  useEffect(() => { onDraft(whom ? { whom, can: chosenCan } : null) }, [chosenCan, onDraft, whom])
  const exclude = useMemo(() => new Set((share?.people ?? []).map(({ to }) => idOfTo(to))), [share])

  const add = async () => {
    if (busy.current) return
    const until = untilOf(end.choice, end.day, new Date(serverNow()))
    if (!whom) {
      setFault(t('cloud.sharedChat.share.whom.choose'))
      inputRef.current?.focus()
      return
    }
    if (until === undefined) return setFault(t('cloud.sharedChat.share.until.wrong'))
    busy.current = true
    setBusy(true)
    const isDone = await run(() => store.give(chatId, { to: whom.to, can: chosenCan, until, was: null, ...(!share && { hides: store.draftOf(chatId) }) }), t('cloud.sharedChat.share.added', { name: whoWords(whom, t) }))
    busy.current = false
    setBusy(false)
    if (!isDone) return
    setWhom(null)
    setCan('read')
    inputRef.current?.focus()
  }

  return (
    <div className="flex min-w-0 flex-wrap items-start gap-2" data-share-add="">
      <WhomInput chatId={chatId} orgName={orgName} store={store} value={whom} exclude={exclude} problem={fault} inputRef={inputRef} onChange={(next) => { setWhom(next); setFault(null) }} onEnter={() => void add()} />
      <CanSelect value={chosenCan} most={most} onChange={setCan} />
      <PrimaryButton className="min-h-9 px-4 text-label max-sm:min-h-11 pointer-coarse:min-h-11" disabled={isBusy} onClick={() => void add()} data-share-give="">{t(isBusy ? 'cloud.sharedChat.share.adding' : 'cloud.sharedChat.share.add')}</PrimaryButton>
      <div className="flex min-w-0 basis-full flex-wrap items-center gap-2 text-label-sm text-secondary">
        <span aria-hidden="true">{t('cloud.sharedChat.share.until.label')}</span>
        <EndFields {...end} onChange={(choice, day) => { setEnd({ choice, day: day || endDays(new Date(serverNow())).min }); setFault(null) }} />
      </div>
      {most === 'read' && <p className="basis-full text-label-sm text-secondary" data-share-rule="">{t('cloud.sharedChat.share.onlyRead')}</p>}
    </div>
  )
}

function PersonRow({ person, chatId, most, store, run, onEnd }: { person: SharedChatPerson; chatId: string; most: SharedChatRule; store: ChatShareStore; run: Run; onEnd(): Promise<void> }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const [edit, setEdit] = useState<{ can: SharedChatCan; choice: EndChoice; day: string; fault: boolean } | null>(null)
  const [busy, setBusy] = useState<'end' | 'save' | null>(null)
  const changeRef = useRef<HTMLButtonElement>(null)
  const name = whoWords(person, t)
  const close = () => {
    setEdit(null)
    setTimeout(() => changeRef.current?.focus(), 0)
  }
  const save = async () => {
    if (!edit || busy) return
    const until = person.until !== null && edit.choice === 'day' && edit.day === dayField(new Date(person.until)) ? person.until : untilOf(edit.choice, edit.day, new Date(serverNow()))
    if (until === undefined) return setEdit({ ...edit, fault: true })
    setBusy('save')
    const isDone = await run(() => store.give(chatId, { to: person.to, can: edit.can, until, was: { can: person.can, until: person.until } }), t('cloud.sharedChat.share.changed', { name }))
    setBusy(null)
    if (isDone) close()
  }
  return (
    <li className="flex min-w-0 flex-col gap-2 border-b border-subtle py-2.5" data-share-person={idOfTo(person.to)}>
      <div className="flex min-w-0 items-center gap-2.5">
        <Face name={person.name} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-label font-medium" title={name}>{name}</span>
          <span className="text-label-sm text-secondary">{t(CAN_KEYS[person.can])} · {untilWords(person.until, locale, t)}</span>
        </span>
        {!edit && most !== 'nobody' && (
          <button ref={changeRef} type="button" aria-label={t('cloud.sharedChat.share.change', { name })} title={t('cloud.sharedChat.share.change', { name })} disabled={busy !== null} onClick={() => setEdit({ can: person.can, choice: person.until ? 'day' : 'none', day: person.until ? dayField(new Date(person.until)) : '', fault: false })} className="flex size-8 shrink-0 items-center justify-center rounded-lg text-secondary hover:bg-fill-hover focus-visible:outline-2 focus-visible:outline-focus max-sm:size-11 pointer-coarse:size-11" data-share-change="">
            <Pencil aria-hidden="true" className="size-4" />
          </button>
        )}
        <SecondaryButton
          className={SMALL}
          disabled={busy !== null}
          aria-label={t('cloud.sharedChat.share.endOf', { name })}
          onClick={() => {
            setBusy('end')
            void onEnd().finally(() => setBusy(null))
          }}
          data-share-end=""
        >
          {t(busy === 'end' ? 'cloud.sharedChat.end.busy' : 'cloud.sharedChat.end.button')}
        </SecondaryButton>
      </div>
      {edit && (
        <div
          role="group"
          aria-label={t('cloud.sharedChat.share.change', { name })}
          className="flex min-w-0 flex-wrap items-center gap-2"
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return
            event.preventDefault()
            event.stopPropagation()
            close()
          }}
          data-share-edit=""
        >
          <CanSelect isSmall value={edit.can} most={person.can === 'write' ? 'write' : most} onChange={(can) => setEdit({ ...edit, can })} />
          <EndFields choice={edit.choice} day={edit.day} onChange={(choice, day) => setEdit({ ...edit, choice, day: day || endDays(new Date(serverNow())).min, fault: false })} />
          <PrimaryButton className={SMALL} disabled={busy !== null} onClick={() => void save()} data-share-save="">{t('common.save')}</PrimaryButton>
          <SecondaryButton className={SMALL} disabled={busy !== null} onClick={close}>{t('common.cancel')}</SecondaryButton>
          {edit.fault && <p role="alert" className="basis-full text-label-sm text-destructive">{t('cloud.sharedChat.share.until.wrong')}</p>}
        </div>
      )}
    </li>
  )
}

/** The address, for somebody who was not told of it, or lost it. */
function LinkRow({ url }: { url: string }) {
  const { t } = useTranslation()
  const [said, setSaid] = useState<'copied' | 'failed' | null>(null)
  const field = useRef<HTMLInputElement>(null)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url)
      setSaid('copied')
    } catch {
      setSaid('failed')
      setTimeout(() => field.current?.select(), 0)
    }
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 pt-1">
      <SecondaryButton className={SMALL} onClick={() => void copy()} data-share-copy="">{t('cloud.sharedChat.share.copy')}</SecondaryButton>
      <span role="status" className="min-w-0 flex-1 basis-40 text-label-sm text-secondary">{t(said === 'copied' ? 'cloud.sharedChat.share.copied' : said === 'failed' ? 'cloud.sharedChat.share.notCopied' : 'cloud.sharedChat.share.onlyThese')}</span>
      {said === 'failed' && <input ref={field} readOnly value={url} aria-label={t('cloud.sharedChat.share.address')} className={`${FIELD} w-full`} data-share-address="" />}
    </div>
  )
}
