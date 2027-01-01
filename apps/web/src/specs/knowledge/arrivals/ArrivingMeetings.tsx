/**
 * KNW-6: **Meetings that arrive** in a project's Knowledge (docs/specs/meetings-arrive.md): the meetings that wait for a word of the reader,
 * the places where they have meetings with what they chose there, and what became of the last ones. All of it is the reader's own.
 *
 * - No place is connected: who connects one, and the way there for who may.
 * - The switch is off: nothing can be chosen or taken; what was chosen can be stopped, and a sign-in ended.
 * - `ArrivingMeetingsEntry` is the one line about them where the project's Knowledge begins.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CalendarClock } from 'lucide-react'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { MEETING_CONNECTION_KINDS, type ArrivingMeeting, type ArrivingMeetingAnswer, type ArrivingMeetingPlace, type MeetingChoice } from '@nexgile/platform-client'
import { formatDate, formatRelative } from '../../../format'
import { guidePath } from '../../../guides/guides'
import { SecondaryButton } from '../../../pages/page-parts'
import { nameProps } from '../../../shell/display'
import { useOpenSystems, useSetFlag } from '../../../shell/flags'
import { SystemSignInButton, SystemSignInNotes } from '../../../system-sign-in/SystemSignInParts'
import { useSystemSignIn } from '../../../system-sign-in/use-system-sign-in'
import { EmptyWays } from '../../components/EmptyWays'
import type { RowWords } from '../../components/ListRow'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../../components/parts'
import { RowList } from '../../components/RowList'
import { SPECS_BADGE, SPECS_LINK, SPECS_LINK_WRAP, SPECS_LIST, SPECS_PANEL } from '../../components/specs-styles'
import { arrivingMeetingsPath, knowledgeFilePath } from '../../paths'
import { ChangeChoiceDialog, DisconnectMeetingsDialog, StopChoiceDialog } from './ArrivalDialogs'
import { ChooseMeetingsDialog } from './ChooseMeetingsDialog'
import { ARRIVING_FLAG, canChoose, canDisconnect, canSignIn, choiceName, choiceSaid, entryWords, meetingSaid, placeOfKind, placeTrouble } from './model'
import { useArrivals, type ArrivalsClient } from './use-arrivals'
import { WaitingMeeting } from './WaitingMeeting'

export interface ArrivalsPlace {
  client: ArrivalsClient
  orgId: string
  orgSlug: string
  projectId: string
  projectKey: string
}

/** Where an Owner or Admin connects a place: the form is open with a kind that is on, and the others that are stand beside it. */
const connectPlacePath = (orgSlug: string, isKindOn: (kind: string) => boolean): string => `/o/${encodeURIComponent(orgSlug)}/settings/connections?connect=${MEETING_CONNECTION_KINDS.find(isKindOn) ?? MEETING_CONNECTION_KINDS[0]}`

type Open = { is: 'choose' | 'disconnect'; place: ArrivingMeetingPlace } | { is: 'change' | 'stop'; choice: MeetingChoice }

export function ArrivingMeetings({ client, orgId, orgSlug, projectId, projectKey, onFilesChanged }: ArrivalsPlace & { onFilesChanged?(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { data, problem, load } = useArrivals(client, orgId, projectId)
  const [open, setOpen] = useState<Open | null>(null)
  const [said, setSaid] = useState('')
  const top = useRef<HTMLParagraphElement>(null)
  const signing = useSystemSignIn({
    client, orgId, onChanged: load,
    askAt: useCallback((connectionId: string) => client.call('specs.arrivals.signIn', { params: { orgId, connectionId } }), [client, orgId]),
  })

  /** Reads again what a press changed, says it, and keeps the focus on the page when its button is gone. */
  const changed = async (words: string) => {
    await load()
    setSaid(words)
    requestAnimationFrame(() => {
      if (isFocusLost()) top.current?.focus()
    })
  }

  // files that came or went stand in the tree beside this page
  const files = data ? [...data.recent.flatMap((m) => m.fileId ?? []), ...data.places.map((p) => p.files)].join() : null
  const filesBefore = useRef<string | null>(null)
  const told = useRef(onFilesChanged)
  told.current = onFilesChanged
  useEffect(() => {
    if (files === null) return
    if (filesBefore.current !== null && filesBefore.current !== files) told.current?.()
    filesBefore.current = files
  }, [files])

  const systems = useOpenSystems(orgId)
  const places = useMemo(() => new Map((data?.places ?? []).map((p) => [p.id, p.name])), [data])
  if (!data) return problem ? <SpecsProblemNotice problem={problem} onRetry={() => void load()} /> : <SkeletonRows rows={4} label={t('specs.knowledge.arrivals.loading')} />
  /** A role that reads alone brings none; what was chosen before can still be ended. */
  const canBring = data.mayAdd || data.mayKeep
  const isOn = data.enabled && canBring
  const offWords = t(canBring ? 'specs.knowledge.arrivals.off' : 'specs.knowledge.arrivals.readOnly')
  const guide = <a href={guidePath('meetings-arrive')} target="_blank" rel="noopener" className={`${SPECS_LINK} text-accent`} data-arrivals-guide="">{t('specs.knowledge.arrivals.guide')}</a>
  const answer = async (meeting: ArrivingMeeting, given: ArrivingMeetingAnswer) => {
    await client.call('specs.arrivals.answer', { params: { orgId, projectId, meetingId: meeting.id }, body: given })
    await changed(t(given.answer === 'take' ? 'specs.knowledge.arrivals.waiting.taken' : 'specs.knowledge.arrivals.waiting.left', { name: meeting.name }))
  }
  return (
    <div className="flex min-w-0 flex-col gap-6 font-sans text-foreground" data-arrivals={isOn ? 'on' : 'off'}>
      <p ref={top} tabIndex={-1} role="status" data-press-result="" className={`rounded text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${said === '' ? 'sr-only' : ''}`} data-arrivals-said="">{said}</p>
      {data.places.length > 0 && <p className="text-label text-foreground/75">{t('specs.knowledge.arrivals.intro')} {guide}</p>}
      {!isOn && (data.places.length > 0 || !canBring) && <p className="rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-label-sm" data-arrivals-off="">{offWords}</p>}
      <SpecsProblemNotice problem={problem} />

      {data.places.length === 0 && canBring && (
        <EmptyWays
          icon={CalendarClock}
          heading={t('specs.knowledge.arrivals.none.title')}
          sentence={t('specs.knowledge.arrivals.none.sentence')}
          note={data.mayConnect && isOn ? undefined : isOn ? t('specs.knowledge.arrivals.none.ask') : offWords}
          {...(data.mayConnect && isOn
            ? { main: { label: t('specs.knowledge.arrivals.none.connect'), href: connectPlacePath(orgSlug, systems.isOn) }, others: [{ label: t('specs.knowledge.arrivals.guide'), href: guidePath('meetings-arrive') }] as const }
            : { main: { label: t('specs.knowledge.arrivals.guide'), href: guidePath('meetings-arrive') } })}
        />
      )}

      {data.waiting.length > 0 && (
        <section aria-labelledby={`${id}-waiting`} className={`${SPECS_PANEL} flex min-w-0 flex-col`} data-arrivals-waits={data.waiting.length}>
          <h2 id={`${id}-waiting`} className="px-4 pt-4 text-label-lg font-semibold">{t('specs.knowledge.arrivals.waiting.title')}</h2>
          <ul className="flex min-w-0 flex-col divide-y divide-border">
            {data.waiting.map((meeting) => (
              <WaitingMeeting key={meeting.id} meeting={meeting} place={places.get(meeting.connectionId) ?? ''} mayAdd={data.mayAdd} isOn={isOn} onAnswer={(given) => answer(meeting, given)} />
            ))}
          </ul>
        </section>
      )}

      {data.places.map((place, index) => {
        const isPlaceOn = isOn && !place.isOff
        const trouble = place.isOff ? 'specs.knowledge.arrivals.off' : placeTrouble(place)
        const here = data.choices.filter((c) => c.connectionId === place.id)
        const signingIn = signing.of(place.id)
        return (
          <section key={place.id} aria-labelledby={`${id}-place-${index}`} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4`} data-arrivals-place={place.kind} data-arrivals-sign-in={place.signIn}>
            <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
              <div className="flex min-w-0 flex-1 basis-64 flex-col gap-0.5">
                <h2 id={`${id}-place-${index}`} className="min-w-0 text-label-lg font-semibold wrap-anywhere" {...nameProps(place.name)} />
                <p className="text-label-sm text-foreground/75 wrap-anywhere" data-arrivals-trouble={trouble ?? ''}>
                  {trouble ? t(trouble, { place: placeOfKind(place.kind) }) : place.lookedAt ? t('specs.knowledge.arrivals.place.looked', { when: formatRelative(place.lookedAt) }) : t(here.length > 0 ? 'specs.knowledge.arrivals.place.notYet' : 'specs.knowledge.arrivals.place.nothingChosen')}
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {canSignIn(place, isPlaceOn) && <SystemSignInButton mine={place.signIn === 'done' ? 'ended' : place.signIn} name={place.name} said={signingIn} onSignIn={() => signing.signIn(place.id, null)} onSignOut={() => undefined} />}
                {canChoose(place, isPlaceOn) && <SecondaryButton className="!px-3 !text-label-sm" aria-label={t('specs.knowledge.arrivals.place.chooseAt', { place: place.name })} onClick={() => setOpen({ is: 'choose', place })} data-arrivals-choose-at="">{t('specs.knowledge.arrivals.place.choose')}</SecondaryButton>}
                {canDisconnect(place) && <SecondaryButton className="!px-3 !text-label-sm" aria-label={t('specs.knowledge.arrivals.place.disconnectFrom', { place: place.name })} onClick={() => setOpen({ is: 'disconnect', place })} data-arrivals-disconnect="">{t('specs.knowledge.arrivals.place.disconnect')}</SecondaryButton>}
              </div>
            </div>
            <SystemSignInNotes said={signingIn} onStartOver={() => signing.signIn(place.id, null)} endings={{ denied: t('specs.knowledge.arrivals.place.denied', { place: placeOfKind(place.kind) }), error: t('specs.knowledge.arrivals.place.signInFailed', { place: placeOfKind(place.kind) }) }} />
            {here.length > 0 && (
              <ul aria-label={t('specs.knowledge.arrivals.choice.label', { place: place.name })} className={SPECS_LIST}>
                {here.map((choice) => <ChoiceRow key={choice.id} choice={choice} isOn={isPlaceOn} onChange={() => setOpen({ is: 'change', choice })} onStop={() => setOpen({ is: 'stop', choice })} />)}
              </ul>
            )}
          </section>
        )
      })}

      {data.recent.length > 0 && (
        <section aria-labelledby={`${id}-recent`} className="flex min-w-0 flex-col gap-2" data-arrivals-recent={data.recent.length}>
          <h2 id={`${id}-recent`} className="text-label font-semibold">{t('specs.knowledge.arrivals.recent')}</h2>
          <ul className={SPECS_LIST}>
            {data.recent.map((meeting) => <RecentMeeting key={meeting.id} meeting={meeting} href={meeting.fileId === null ? null : knowledgeFilePath(orgSlug, projectKey, meeting.fileId)} />)}
          </ul>
        </section>
      )}

      {open?.is === 'choose' && (
        <ChooseMeetingsDialog
          place={open.place} orgId={orgId} projectId={projectId} mayAdd={data.mayAdd} client={client}
          onChosen={() => changed(t('specs.knowledge.arrivals.choose.done'))}
          onClose={() => setOpen(null)}
        />
      )}
      {open?.is === 'disconnect' && (
        <DisconnectMeetingsDialog
          place={open.place} orgId={orgId} client={client}
          onDone={({ deleted, kept }) => changed([t('specs.knowledge.arrivals.disconnect.done', { place: open.place.name }), ...(deleted > 0 ? [t('specs.knowledge.arrivals.disconnect.deleted', { count: deleted })] : []), ...(kept > 0 ? [t('specs.knowledge.arrivals.disconnect.kept', { count: kept })] : [])].join(' '))}
          onClose={() => setOpen(null)}
        />
      )}
      {open?.is === 'change' && <ChangeChoiceDialog choice={open.choice} orgId={orgId} projectId={projectId} client={client} mayAdd={data.mayAdd} onDone={() => changed(t('specs.knowledge.arrivals.change.done'))} onClose={() => setOpen(null)} />}
      {open?.is === 'stop' && <StopChoiceDialog choice={open.choice} orgId={orgId} projectId={projectId} client={client} onDone={() => changed(t('specs.knowledge.arrivals.stop.done'))} onClose={() => setOpen(null)} />}
    </div>
  )
}

function ChoiceRow({ choice, isOn, onChange, onStop }: { choice: MeetingChoice; isOn: boolean; onChange(): void; onStop(): void }) {
  const { t } = useTranslation()
  const words = choiceName(choice)
  const name = typeof words === 'string' ? words : t(words.key, words.values)
  const said = choiceSaid(choice)
  return (
    <li className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 p-3 text-label-sm" data-arrivals-choice={choice.kind} data-arrivals-brought={choice.meetings}>
      <span className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="min-w-0 text-label font-medium wrap-anywhere" data-arrivals-choice-name="">{name}</span>
          {choice.isPrivate && <span className={`${SPECS_BADGE} border-border`} data-arrivals-only-you="">{t('specs.knowledge.arrivals.choice.onlyYou')}</span>}
        </span>
        <span className="text-foreground/70 wrap-anywhere">{t(said.key, said.values)}{choice.meetings > 0 && <> · {t('specs.knowledge.arrivals.choice.came', { count: choice.meetings })}</>}</span>
      </span>
      <span className="flex shrink-0 gap-2">
        {isOn && (
          <SecondaryButton className="!px-3 !text-label-sm" aria-label={t('specs.knowledge.arrivals.choice.changeOf', { name })} onClick={onChange} data-arrivals-change="">
            {t('specs.knowledge.arrivals.choice.change')}
          </SecondaryButton>
        )}
        <SecondaryButton className="!px-3 !text-label-sm" aria-label={t('specs.knowledge.arrivals.choice.stopOf', { name })} onClick={onStop} data-arrivals-stop="">
          {t('specs.knowledge.arrivals.choice.stop')}
        </SecondaryButton>
      </span>
    </li>
  )
}

/** What became of one; it leads to its file once there is one. */
function RecentMeeting({ meeting, href }: { meeting: ArrivingMeeting; href: string | null }) {
  const { t } = useTranslation()
  const said = meetingSaid(meeting)
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2 text-label-sm" data-arrivals-meeting={meeting.state} data-arrivals-reason={meeting.reason ?? undefined}>
      {href === null ? <span className="min-w-0 text-label wrap-anywhere" {...nameProps(meeting.name)} /> : <ShellLink href={href} className={`${SPECS_LINK_WRAP} text-label text-accent`} {...nameProps(meeting.name)} />}
      {meeting.isPrivate && <span className={`${SPECS_BADGE} border-border`}>{t('specs.knowledge.arrivals.choice.onlyYou')}</span>}
      <span className="min-w-0 flex-1 basis-40 text-foreground/70 wrap-anywhere">{t(said.key, said.values)}</span>
      <span className="shrink-0 text-foreground/70">{formatDate(meeting.endedAt)}</span>
    </li>
  )
}

/** The line that leads there; nothing while the switch is off, and nothing where no place is connected for who cannot connect one. */
export function ArrivingMeetingsEntry({ client, orgId, orgSlug, projectId, projectKey }: ArrivalsPlace) {
  const { t } = useTranslation()
  const id = useId()
  const isOn = useSetFlag(ARRIVING_FLAG, orgId)
  const { data, problem } = useArrivals(client, orgId, isOn ? projectId : null)
  const row = useCallback(({ words }: { words: ReturnType<typeof entryWords> }): RowWords => ({
    id: 'arriving-meetings',
    name: t('specs.knowledge.arrivals.title'),
    second: t(words.key, words.values),
    symbol: <CalendarClock aria-hidden="true" className="size-4" />,
    href: arrivingMeetingsPath(orgSlug, projectKey),
  }), [t, orgSlug, projectKey])
  if (isOn && !data && !problem) return <div data-answer-waits="" />
  if (!isOn || !data?.enabled || (data.places.length === 0 && !data.mayConnect)) return null
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2" data-arrivals-entry={data.waiting.length}>
      <h2 id={id} className="text-label font-semibold">{t('specs.knowledge.arrivals.entry.title')}</h2>
      <RowList items={[{ words: entryWords(data) }]} rowOf={row} labelledBy={id} />
    </section>
  )
}
