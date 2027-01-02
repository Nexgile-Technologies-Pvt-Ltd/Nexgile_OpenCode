/**
 * People who ask an administrator for something, above the members while there are any: each gets it or is declined, or
 * everybody who asks at once. When they cannot be read, this says so: nobody would know that somebody waits. `JoinRequests.tsx`: to be let in. `RoleRequests.tsx`: for the role Editor.
 */
import { useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { LoaderCircle, type LucideIcon } from 'lucide-react'
import { accountInitials } from '../../cloud/agents/new-workspace'
import { formatRelative } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { focusPlace } from '../components/focus-place'
import { LoadFailed } from '../components/LoadFailed'
import type { PagedList, PagedListSnapshot } from '../components/paged-list'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsCard } from '../components/SettingsCard'
import { ListCount } from '../components/SettingsList'
import type { MembersProblem } from './members-model'
import type { AllAccepted } from './requests-model'
import { useDrawnEachMinute } from '../../shell/use-now'

export interface PersonRequest {
  id: string
  name: string | null
  email: string | null
  note: string | null
  createdAt: string
}

export interface RequestsCardProps<R extends PersonRequest> {
  /** Of the heading and of the list, such as `join-requests`. */
  id: string
  icon: LucideIcon
  title: string
  description: string
  requests: PagedListSnapshot<R>
  list: PagedList<R>
  words: { accept: string; acceptOf(name: string): string; declineOf(name: string): string; all: string; allRunning(done: number): string }
  /** Before the buttons of a request, and before the one for everybody. `disabled`: something is being decided. */
  before?(request: R, name: string, disabled: boolean): ReactNode
  beforeAll?(disabled: boolean): ReactNode
  accept(request: R, name: string): Promise<void>
  decline(request: R, name: string): Promise<void>
  acceptAll(onDone: (count: number) => void): Promise<AllAccepted>
  problemOf(error: unknown): MembersProblem
}

export function RequestsCard<R extends PersonRequest>({ id, icon, title, description, requests, list, words, before, beforeAll, accept, decline, acceptAll, problemOf }: RequestsCardProps<R>) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const [busy, setBusy] = useState<string | null>(null)
  const [done, setDone] = useState(0)
  const [problem, setProblem] = useState<MembersProblem | null>(null)
  const running = useRef(false)
  const items = requests.items
  if (items.length === 0) {
    if (requests.status !== 'error') return null
    return (
      <SettingsCard id={`settings-${id}`} icon={icon} title={title} subtitle={description}>
        <LoadFailed error={requests.error} onRetry={() => void list.load()} name={id} />
      </SettingsCard>
    )
  }

  /** One decision at a time; the row goes away with it, so the focus goes to the one that takes its place. */
  async function decide(what: string, act: () => Promise<void>) {
    if (running.current) return
    running.current = true
    const pressed = focusPlace(document.activeElement)
    setBusy(what)
    setDone(0)
    setProblem(null)
    try {
      await act()
      pressed.restore()
    } catch (error) {
      const found = problemOf(error)
      setProblem(found)
      if (found.gone) void list.refresh()
    } finally {
      running.current = false
      setBusy(null)
    }
  }
  const one = (request: R, act: (request: R, name: string) => Promise<void>) =>
    decide(request.id, async () => {
      await act(request, nameOf(request))
      list.update(all => all.filter(other => other.id !== request.id))
    })
  const everybody = () =>
    decide('all', async () => {
      const { stopped } = await acceptAll(setDone)
      if (stopped) setProblem(stopped)
      await list.refresh()
    })

  return (
    <SettingsCard
      id={`settings-${id}`}
      icon={icon}
      title={<>{title}<ListCount count={items.length} more={requests.hasMore} /></>}
      subtitle={description}
      toolbar={items.length > 1 ? (
        <div className="flex flex-wrap items-center gap-2">
          {beforeAll?.(busy !== null)}
          <SecondaryButton disabled={busy !== null} onClick={() => void everybody()} className="min-h-9 gap-2" data-request-all="">
            {busy === 'all' && <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />}
            {busy === 'all' ? words.allRunning(done) : words.all}
          </SecondaryButton>
        </div>
      ) : undefined}
    >
      <ProblemNotice problem={problem} />
      <ul role="list" className="flex min-w-0 flex-col divide-y divide-border" data-requests={id}>
        {items.map(request => {
          const name = nameOf(request)
          return (
            <li key={request.id} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-3 py-3" data-request={request.email}>
              <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-accent-tint text-label-sm font-semibold text-accent">{accountInitials(name)}</span>
              <div className="min-w-0 flex-1 basis-56 text-label-sm [overflow-wrap:anywhere]">
                <p className="font-medium" dir="auto">{name}</p>
                <p className="text-secondary">{request.name && request.email ? `${request.email} · ` : ''}{t('web.settings.joinRequests.asked', { when: formatRelative(request.createdAt, serverNow()) })}</p>
                {request.note && <p className="mt-1 text-foreground" dir="auto" data-request-note="">{request.note}</p>}
              </div>
              <div className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:[&>button]:flex-1">
                {before?.(request, name, busy !== null)}
                <PrimaryButton className="min-h-9" disabled={busy !== null} onClick={() => void one(request, accept)} aria-label={words.acceptOf(name)}>{words.accept}</PrimaryButton>
                <SecondaryButton className="min-h-9" disabled={busy !== null} onClick={() => void one(request, decline)} aria-label={words.declineOf(name)}>{t('web.settings.joinRequests.decline')}</SecondaryButton>
              </div>
            </li>
          )
        })}
      </ul>
      {requests.hasMore && <SecondaryButton className="mt-3 min-h-9" onClick={() => void list.loadMore()}>{t('web.settings.table.loadMore')}</SecondaryButton>}
    </SettingsCard>
  )
}

const nameOf = (request: PersonRequest) => request.name || request.email || ''
