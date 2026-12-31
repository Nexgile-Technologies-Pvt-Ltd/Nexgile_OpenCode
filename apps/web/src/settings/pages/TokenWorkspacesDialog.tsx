/**
 * The workspaces of a service token (DOR-2, `docs/cloud/api-threads.md`): it starts and reads threads only in those, with the rights of whoever
 * chose them here, and only as long as they work there themselves. Saving puts the whole choice in the name of the person who saves,
 * which the dialog says when somebody else chose before.
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ApiToken, ApiTokenWorkspaces } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useSession } from '../../shell/session'
import { LoadFailed } from '../components/LoadFailed'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsDialog } from '../components/SettingsDialog'
import { SettingsTableSkeleton } from '../components/SettingsLoading'
import { useLoaded } from '../components/use-loaded'
import { formatDate } from '../format'
import { settingsProblem, type SettingsProblem } from '../settings-errors'

type Named = ApiTokenWorkspaces['workspaces'][number]

/** The named ones that the person cannot keep: they do not work in them. */
export const notMine = (answer: Pick<ApiTokenWorkspaces, 'workspaces' | 'mine'>): Named[] => answer.workspaces.filter(({ id }) => !answer.mine.some(w => w.id === id))
/** What is ticked when the dialog opens. */
export const tickedAtFirst = (answer: Pick<ApiTokenWorkspaces, 'workspaces' | 'mine'>): string[] => answer.mine.filter(({ id }) => answer.workspaces.some(w => w.id === id)).map(({ id }) => id)

export function WorkspaceChoice({ answer, me, ticked, busy, onTick }: { answer: ApiTokenWorkspaces; me: string | null; ticked: readonly string[]; busy: boolean; onTick(id: string, on: boolean): void }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const { namedBy, namedAt, mine } = answer
  const lost = notMine(answer)
  const byAnother = namedBy !== null && namedBy.userId !== me
  return (
    <div className="flex min-w-0 flex-col gap-3 text-label-sm">
      {namedAt && (
        <p className="text-secondary wrap-anywhere" data-token-workspaces-by="">
          {namedBy?.name ? t('web.settings.apiTokens.workspaces.namedBy', { name: namedBy.name, date: formatDate(namedAt, i18n.language || 'en') ?? '' }) : t('web.settings.apiTokens.workspaces.namedOn', { date: formatDate(namedAt, i18n.language || 'en') ?? '' })}
          {byAnother && ` ${t('web.settings.apiTokens.workspaces.takesOver')}`}
        </p>
      )}
      {mine.length === 0 && <p data-token-workspaces-none="">{t('web.settings.apiTokens.workspaces.none')}</p>}
      {mine.length > 0 && (
        <fieldset disabled={busy} className="flex min-w-0 flex-col gap-1">
          <legend className="mb-1.5 font-medium">{t('web.settings.apiTokens.workspaces.legend')}</legend>
          {mine.map(w => (
            <label key={w.id} htmlFor={`${id}-${w.id}`} className="flex min-h-9 min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 hover:bg-fill-hover">
              <input type="checkbox" id={`${id}-${w.id}`} checked={ticked.includes(w.id)} onChange={event => onTick(w.id, event.target.checked)} className="size-4 shrink-0 accent-[var(--accent-solid)]" data-token-workspace={w.id} />
              <span dir="auto" className="min-w-0 wrap-anywhere">{w.name}</span>
            </label>
          ))}
        </fieldset>
      )}
      {lost.length > 0 && (
        <ul className="flex min-w-0 flex-col gap-1" data-token-workspaces-lost={lost.length}>
          {lost.map(w => (
            <li key={w.id} className="wrap-anywhere">
              <span dir="auto" className="font-medium">{w.name}</span>{' '}
              <span className="text-secondary">{t(w.works ? 'web.settings.apiTokens.workspaces.notMine' : 'web.settings.apiTokens.workspaces.ended')}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function TokenWorkspacesDialog({ token, onClose }: { token: ApiToken; onClose(): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { session } = useSession()
  const [ticked, setTicked] = useState<string[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const running = useRef(false)
  const params = { orgId: org.orgId, tokenId: token.id }
  const { state, reload } = useLoaded(`token-workspaces:${token.id}`, () => platform.call('orgs.apiTokens.workspaces.read', { params }))
  const now = state.status === 'ready' ? (ticked ?? tickedAtFirst(state.data)) : []

  async function save() {
    if (running.current || state.status !== 'ready') return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await platform.call('orgs.apiTokens.workspaces.set', { params, body: { workspaceIds: now } })
      onClose()
    } catch (error) {
      const found = settingsProblem(error)
      setProblem(found.fields ? { key: 'web.settings.apiTokens.workspaces.changed' } : found)
      setBusy(false)
    } finally {
      running.current = false
    }
  }

  return (
    <SettingsDialog
      name="token-workspaces"
      wide
      scrollBody
      title={t('web.settings.apiTokens.workspaces.title', { name: token.name })}
      description={<p>{t('web.settings.apiTokens.workspaces.body')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void save()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || state.status !== 'ready'} data-token-workspaces-save="">{t(busy ? 'web.settings.apiTokens.workspaces.saving' : 'web.settings.apiTokens.workspaces.save')}</PrimaryButton>
        </>
      }
    >
      {state.status === 'loading' && <SettingsTableSkeleton />}
      {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} />}
      {state.status === 'ready' && <WorkspaceChoice answer={state.data} me={session?.user.id ?? null} ticked={now} busy={busy} onTick={(id, on) => setTicked(on ? [...now, id] : now.filter(one => one !== id))} />}
      <ProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
