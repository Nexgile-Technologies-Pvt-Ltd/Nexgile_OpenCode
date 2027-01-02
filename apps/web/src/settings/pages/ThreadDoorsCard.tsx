/**
 * **Ways in for threads** on Settings, API tokens (the epic DOR, `docs/cloud/threads-from-outside.md`): the API, other AI tools and the terminal program,
 * each with a switch for the whole organisation. Shown while `cloud.start_outside` is on, to owners and admins, as the page itself.
 *
 * Chat programs, tickets and comments have their switches on pages of their own, which the last line names. The terminal program stands here while
 * it is on for the organisation, or when somebody closed it.
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DoorOpen } from 'lucide-react'
import { TERMINAL_PROGRAM_FLAG, type ClosableThreadDoor, type ThreadDoor } from '@nexgile/platform-client'
import { guidePath, type GuideId } from '../../guides/guides'
import { useSetFlag } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ShellLink } from '../../shell/ShellLink'
import { LoadFailed } from '../components/LoadFailed'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsCard } from '../components/SettingsCard'
import { SettingsTableSkeleton } from '../components/SettingsLoading'
import { SettingsSwitch } from '../components/SettingsSwitch'
import { useLoaded } from '../components/use-loaded'
import { usePeriodicRefresh } from '../components/use-periodic-refresh'
import { formatDate } from '../format'
import { settingsPath } from '../registry'
import { settingsProblem, type SettingsProblem } from '../settings-errors'

const LINK = 'font-medium whitespace-nowrap text-accent underline underline-offset-4'
const REFRESH_MS = 20_000
export const DOOR_WORDS: Readonly<Record<ClosableThreadDoor, { name: string; hint: string; guide: GuideId }>> = {
  api: { name: 'web.settings.apiTokens.doors.api', hint: 'web.settings.apiTokens.doors.apiHint', guide: 'api-threads' },
  mcp: { name: 'web.settings.apiTokens.doors.mcp', hint: 'web.settings.apiTokens.doors.mcpHint', guide: 'threads-from-tools' },
  cli: { name: 'web.settings.apiTokens.doors.cli', hint: 'web.settings.apiTokens.doors.cliHint', guide: 'terminal-cloud' },
}
/** The ways in with a page of their own, in the order of the settings. */
const ELSEWHERE = [
  { flag: 'cloud.comment_commands', page: 'git', label: 'web.settings.apiTokens.doors.comments' },
  { flag: 'cloud.ticket_agents', page: 'automations', label: 'web.settings.apiTokens.doors.tickets' },
  { flag: 'cloud.chat_programs', page: 'chat-programs', label: 'web.settings.apiTokens.doors.chats' },
] as const

export function DoorRow({ door, busy, onPress }: { door: ThreadDoor; busy: boolean; onPress(isOpen: boolean): void }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const words = DOOR_WORDS[door.door]
  const date = door.closedAt ? formatDate(door.closedAt, i18n.language || 'en') ?? '' : ''
  return (
    <li className="flex min-w-0 items-start justify-between gap-4 border-b border-border py-4 first:pt-0 last:border-b-0 last:pb-0" data-thread-door={door.door} data-open={door.isOpen}>
      <div className="flex min-w-0 flex-col gap-1">
        <h3 id={`${id}-name`} className="text-label font-semibold">{t(words.name)}</h3>
        <p id={`${id}-hint`} className="max-w-prose text-label-sm text-secondary">
          {t(words.hint)}{' '}
          <a href={guidePath(words.guide)} target="_blank" rel="noreferrer noopener" aria-label={t('web.settings.apiTokens.doors.guideOf', { name: t(words.name) })} className={LINK} data-thread-door-guide="">{t('web.settings.apiTokens.doors.guide')}</a>
        </p>
        {!door.isOpen && (
          <p className="text-label-sm font-medium wrap-anywhere" data-thread-door-closed="">
            {door.closedBy?.name ? t('web.settings.apiTokens.doors.closedBy', { name: door.closedBy.name, date }) : t('web.settings.apiTokens.doors.closedOn', { date })}
          </p>
        )}
      </div>
      <SettingsSwitch checked={door.isOpen} aria-disabled={busy} aria-labelledby={`${id}-name`} aria-describedby={`${id}-hint`} onChange={event => onPress(event.target.checked)} data-thread-door-switch={door.door} />
    </li>
  )
}

export function ThreadDoorsCard() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const [busy, setBusy] = useState<ClosableThreadDoor | null>(null)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const [told, setTold] = useState('')
  const running = useRef(false)
  const hasTerminal = useSetFlag(TERMINAL_PROGRAM_FLAG, org.orgId)
  const isOn = { 'cloud.comment_commands': useSetFlag('cloud.comment_commands', org.orgId), 'cloud.ticket_agents': useSetFlag('cloud.ticket_agents', org.orgId), 'cloud.chat_programs': useSetFlag('cloud.chat_programs', org.orgId) }
  const elsewhere = ELSEWHERE.filter(({ flag }) => isOn[flag])
  const { state, reload, refresh, set } = useLoaded(`thread-doors:${org.orgId}`, async () => (await platform.call('threadDoors.list', { params: { orgId: org.orgId } })).doors)
  // what was read while a press was on its way is older than its answer
  usePeriodicRefresh(() => { if (!running.current) void refresh() }, REFRESH_MS)
  const doors = state.status === 'ready' ? state.data : []

  async function press(door: ClosableThreadDoor, isOpen: boolean) {
    if (running.current) return
    running.current = true
    setBusy(door)
    setProblem(null)
    setTold('')
    try {
      const now = await platform.call('threadDoors.set', { params: { orgId: org.orgId, door }, body: { isOpen } })
      set(doors.map(one => (one.door === door ? now : one)))
      setTold(t(now.isOpen ? 'web.settings.apiTokens.doors.opened' : 'web.settings.apiTokens.doors.closed', { name: t(DOOR_WORDS[door].name) }))
    } catch (error) {
      setProblem(settingsProblem(error))
    } finally {
      running.current = false
      setBusy(null)
    }
  }

  return (
    <SettingsCard id={`${id}-title`} icon={DoorOpen} title={t('web.settings.apiTokens.doors.title')} subtitle={<p className="max-w-prose">{t('web.settings.apiTokens.doors.intro')}</p>}>
      {problem && <ProblemNotice problem={problem} inline />}
      {state.status === 'loading' && <SettingsTableSkeleton />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} />}
      {state.status === 'ready' && (
        <ul className="flex min-w-0 flex-col" aria-labelledby={`${id}-title`}>
          {doors.filter(({ door, isOpen }) => door !== 'cli' || hasTerminal || !isOpen).map(door => <DoorRow key={door.door} door={door} busy={busy !== null} onPress={isOpen => void press(door.door, isOpen)} />)}
        </ul>
      )}
      <p role="status" data-press-result="" className={told ? 'text-label-sm text-secondary' : 'sr-only'} data-thread-door-told="">{told}</p>
      {elsewhere.length > 0 && (
        <p className="text-label-sm text-secondary" data-thread-doors-elsewhere="">
          {t('web.settings.apiTokens.doors.elsewhere')}{' '}
          {elsewhere.map(({ page, label }, at) => (
            <span key={page}>{at > 0 && ' · '}<ShellLink href={settingsPath(org.slug, page)} className={LINK}>{t(label)}</ShellLink></span>
          ))}
        </p>
      )}
    </SettingsCard>
  )
}
