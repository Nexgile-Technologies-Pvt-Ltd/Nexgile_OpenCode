/** What holds in one channel (DOR-4): the repository of its threads, who may start one, and what its messages show. */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CHAT_PROGRAM_LIMITS, CHAT_ROOM_WHO, type ChatRoom } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { Choice } from '../../settings/components/form-fields'
import { LoadFailed } from '../../settings/components/LoadFailed'
import { ProblemNotice } from '../../settings/components/ProblemNotice'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SettingsLoading } from '../../settings/components/SettingsLoading'
import { useLoaded } from '../../settings/components/use-loaded'
import { platform } from '../../shell/platform'
import { changeOf, chatProblem, type ChatProblemSaid, draftOf, nameOf, namesNobody, type RoomDraft } from './model'

const FIELD = 'h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent max-sm:h-11'
const WHO: Readonly<Record<ChatRoom['who'], { label: string; hint?: string }>> = {
  linked: { label: 'web.chatPrograms.who.linked', hint: 'web.chatPrograms.who.linkedHint' },
  editors: { label: 'web.chatPrograms.who.editorsLong' },
  people: { label: 'web.chatPrograms.who.some' },
}
const SHOWS = [
  { what: 'reports', label: 'web.chatPrograms.shows.reports', hint: 'web.chatPrograms.shows.reportsHint' },
  { what: 'code', label: 'web.chatPrograms.shows.code', hint: 'web.chatPrograms.shows.codeHint' },
  { what: 'cost', label: 'web.chatPrograms.shows.cost', hint: 'web.chatPrograms.shows.costHint' },
  { what: 'data', label: 'web.chatPrograms.shows.data', hint: 'web.chatPrograms.shows.dataHint' },
] as const

export function RoomDialog({ orgId, room, personal, onClose, onSaved }: { orgId: string; room: ChatRoom; personal: boolean; onClose(): void; onSaved(room: ChatRoom): void }) {
  const { t } = useTranslation()
  const id = useId()
  const params = { orgId, roomId: room.id }
  const { state, reload } = useLoaded(`chat-room:${room.id}`, () => platform.call('chatPrograms.readRoom', { params }))
  const [draft, setDraft] = useState<RoomDraft | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ChatProblemSaid | null>(null)
  const add = useRef<HTMLSelectElement>(null)
  const details = state.status === 'ready' ? state.data : null
  const now = draft ?? (details ? draftOf(details.item) : null)
  const change = (patch: Partial<RoomDraft>) => {
    if (!now) return
    setProblem(null)
    setDraft({ ...now, ...patch })
  }
  const body = details && now ? changeOf(details.item, now) : null
  const isNobody = now !== null && namesNobody(now)
  const save = async () => {
    if (busy || !body || isNobody) return
    setBusy(true)
    setProblem(null)
    try {
      onSaved((await platform.call('chatPrograms.updateRoom', { params, body })).item)
    } catch (error) {
      const found = chatProblem(error)
      setProblem(found)
      setBusy(false)
      // what somebody else saved is shown, and nothing of it is overwritten
      if (found.stale) {
        setDraft(null)
        reload()
      }
    }
  }
  const personOf = (userId: string) => {
    const known = details && [...details.people, ...details.item.people].find((p) => p.userId === userId)
    return known ? nameOf(known, t) : t('web.chatPrograms.person.noName')
  }
  const kept = details?.item.repository
  return (
    <SettingsDialog
      name="chat-room" wide scrollBody title={t('web.chatPrograms.room.title', { name: room.name ?? t('web.chatPrograms.room.noName') })} description={<p>{t('web.chatPrograms.rooms.hint')}</p>} busy={busy} onClose={onClose} onSubmit={() => void save()}
      actions={
        <>
          <SecondaryButton disabled={busy} onClick={onClose}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !body || isNobody} data-chat-save="">{t(busy ? 'web.chatPrograms.saving' : 'web.chatPrograms.save')}</PrimaryButton>
        </>
      }
    >
      {state.status === 'loading' && <SettingsLoading />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} />}
      {details && now && (
        <div className="flex min-w-0 flex-col gap-5">
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={`${id}-repository`} className="text-label-sm font-medium">{t('web.chatPrograms.column.repository')}</label>
            <select id={`${id}-repository`} value={now.repositoryId ?? ''} disabled={busy} onChange={(event) => change({ repositoryId: event.target.value || null })} className={FIELD} aria-describedby={`${id}-repository-hint`} data-chat-repository="">
              <option value="">{t('web.chatPrograms.room.asks')}</option>
              {/* one that is gone from the list, and still set here */}
              {kept && !details.repositories.some((r) => r.id === kept.id) && <option value={kept.id}>{kept.fullName}</option>}
              {details.repositories.map((r) => <option key={r.id} value={r.id}>{r.fullName}</option>)}
            </select>
            <p id={`${id}-repository-hint`} className="text-label-sm text-secondary">{t('web.chatPrograms.room.repositoryHint')}</p>
          </div>
          {!personal && (
            <div className="flex min-w-0 flex-col gap-2">
              <Choice legend={t('web.chatPrograms.column.who')} name="who" value={now.who} busy={busy} options={CHAT_ROOM_WHO.map((who) => ({ value: who, label: t(WHO[who].label), ...(WHO[who].hint && { hint: t(WHO[who].hint) }) }))} onPick={(who) => change({ who })} />
              {now.who === 'people' && (
                <div className="flex min-w-0 flex-col gap-1.5 ps-6">
                  {now.people.length > 0 && (
                    <ul className="flex flex-col gap-1" aria-label={t('web.chatPrograms.who.named')} data-chat-named={now.people.length}>
                      {now.people.map((userId) => (
                        <li key={userId} className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm">
                          <bdi className="min-w-0 wrap-anywhere">{personOf(userId)}</bdi>
                          <SecondaryButton
                            className="!min-h-8 !px-2.5 !text-label-sm max-sm:!min-h-11" disabled={busy} aria-label={t('web.chatPrograms.who.removeOf', { name: personOf(userId) })}
                            onClick={() => {
                              change({ people: now.people.filter((one) => one !== userId) })
                              // the button goes with its person
                              add.current?.focus()
                            }}
                          >
                            {t('web.chatPrograms.who.remove')}
                          </SecondaryButton>
                        </li>
                      ))}
                    </ul>
                  )}
                  <label htmlFor={`${id}-add`} className="text-label-sm">{t('web.chatPrograms.who.add')}</label>
                  <select ref={add} id={`${id}-add`} value="" disabled={busy || now.people.length >= CHAT_PROGRAM_LIMITS.named} onChange={(event) => event.target.value && change({ people: [...now.people, event.target.value] })} className={FIELD} aria-describedby={isNobody ? `${id}-nobody` : undefined} data-chat-add-person="">
                    <option value="">{t('web.chatPrograms.who.choose')}</option>
                    {details.people.filter((p) => !now.people.includes(p.userId)).map((p) => <option key={p.userId} value={p.userId}>{nameOf(p, t)}</option>)}
                  </select>
                  {isNobody && <p id={`${id}-nobody`} className="text-label-sm text-destructive" data-chat-nobody="">{t('web.chatPrograms.who.nobodyYet')}</p>}
                </div>
              )}
            </div>
          )}
          <fieldset className="flex min-w-0 flex-col gap-2">
            <legend className="mb-1.5 text-label-sm font-medium">{t('web.chatPrograms.shows.title')}</legend>
            {details.item.isShared && <Notice tone="info">{t('web.chatPrograms.shows.sharedHint')}</Notice>}
            {SHOWS.filter(({ what }) => now.shows[what] !== undefined).map(({ what, label, hint }) => (
              <div key={what} className="relative isolate flex items-start gap-2 text-label-sm max-sm:min-h-10 pointer-coarse:min-h-10">
                <input type="checkbox" id={`${id}-${what}`} className="relative z-1 mt-0.5 size-4 shrink-0 accent-[var(--accent-solid)]" checked={now.shows[what] === true} disabled={busy} aria-describedby={`${id}-${what}-hint`} onChange={(event) => change({ shows: { ...now.shows, [what]: event.target.checked } })} data-chat-shows-switch={what} />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <label htmlFor={`${id}-${what}`} className="cursor-pointer max-sm:after:absolute max-sm:after:inset-0 pointer-coarse:after:absolute pointer-coarse:after:inset-0">{t(label)}</label>
                  <span id={`${id}-${what}-hint`} className="text-secondary">{t(hint)}</span>
                </span>
              </div>
            ))}
            <p className="text-label-sm text-secondary">{t('web.chatPrograms.shows.everybody')}</p>
          </fieldset>
          <ProblemNotice problem={problem} />
        </div>
      )}
    </SettingsDialog>
  )
}
