/**
 * Settings > Browser (BRW-01, issue #127): the parts that belong to the workspace's folder.
 *
 * - Sites > "This project's .nexgile/browser.json": its state (approved, not approved yet,
 *   changed since you approved it…), what it allows, blocks and may run, and Review and approve. In a cloud
 *   workspace only its owner approves: everybody else reads the same details and whose approval it waits for.
 *   A cloud workspace with several repositories lists each of them with its state; the chosen one is what the card,
 *   the test accounts and the saved sign-ins are about (#1280).
 * - Test accounts: the accounts of the approved file's environments, where each value comes from,
 *   and the keychain value of each `secret:` ref (Set… / Change… / Remove).
 * - Saved sign-ins: the sign-ins kept for this folder's environments (Forget / Forget all). In the web app (WEB-08)
 *   they are kept in the workspace for every member, not in the person's keychain, and the section says so.
 */

import { KEY_FIELD } from '@nexgile/ui/key-field'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BROWSER_PROJECT_WORKSPACE_PLACE } from '@nexgile/shared/config/browser-project-file'
import { cloudSecretKeyFor, isCloudSecretKey } from '@nexgile/shared/config/browser-secret-key'
import { Button } from '@/components/ui/button'
import { useAppShellContext } from '@/context/AppShellContext'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { useHostCapabilities, useRoleAllows } from '@/host'
import { openSettingsFile } from '@/lib/settings-file'
import { cn } from '@/lib/utils'
import type { BrowserProjectFileInfo, BrowserSavedSignIn, ElectronAPI } from '../../../shared/types'
import { SettingsCard, SettingsCardFooter, SettingsMenuSelectRow, SettingsRow, SettingsSection } from '@/components/settings'
import { settingsUI } from '@/components/settings/SettingsUIConstants'
import { environmentReviewLines } from './browser-file-review'
import { useUnchangedSince } from '@/hooks/useTypedOn'

function useProjectFile() {
  const { activeWorkspaceId } = useAppShellContext()
  const [info, setInfo] = useState<BrowserProjectFileInfo | null | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  // The repository chosen in the workspace that is open; undefined: the one whose file applies in its folder
  const [chosen, setChosen] = useState<{ workspaceId: string | null; place: string } | null>(null)
  const place = chosen && chosen.workspaceId === activeWorkspaceId ? chosen.place : undefined
  // Only the last question's answer counts: two quick choices may be answered in the other order
  const asked = useRef(0)

  const reload = useCallback(async () => {
    const question = ++asked.current
    if (!activeWorkspaceId) {
      setInfo(null)
      return
    }
    try {
      const answer = await window.electronAPI.browserSettings.getProjectFile(activeWorkspaceId, place)
      if (question === asked.current) setInfo(answer)
    } catch (err) {
      if (question !== asked.current) return
      setError(err instanceof Error ? err.message : String(err))
      // The chosen repository left the workspace: back to the file that applies
      if (place !== undefined) setChosen(null)
    }
  }, [activeWorkspaceId, place])

  useEffect(() => { void reload() }, [reload])

  // The file is edited outside the app (an editor, git pull): read it again when the window regains focus.
  useEffect(() => {
    const onFocus = () => { void reload() }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [reload])

  // An action is about the file on the screen, also when the person never chose one
  const shown = place ?? info?.place
  const run = useCallback(async (action: (workspaceId: string, place?: string) => Promise<BrowserProjectFileInfo | string>) => {
    if (!activeWorkspaceId) return
    setError(null)
    const question = ++asked.current
    try {
      const result = await action(activeWorkspaceId, shown)
      if (typeof result !== 'string' && question === asked.current) setInfo(result)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      void reload()
    }
  }, [activeWorkspaceId, shown, reload])

  const choose = useCallback((next: string) => {
    setError(null)
    setChosen({ workspaceId: activeWorkspaceId, place: next })
  }, [activeWorkspaceId])

  return { workspaceId: activeWorkspaceId, info, error, reload, run, place: shown, choose }
}

type ProjectFile = ReturnType<typeof useProjectFile>

type ProjectFileOpener = Pick<ElectronAPI, 'openFile'> & { browserSettings: Pick<ElectronAPI['browserSettings'], 'openProjectFile'> }

const appOpener = (): ProjectFileOpener => ({
  browserSettings: window.electronAPI.browserSettings,
  openFile: async path => openSettingsFile(path),
})

/**
 * "Open file": the desktop opens it in the person's editor; in the browser the runner answers its path and the web
 * app's editor opens it (WEB-09). Answers the path, so the card's details stay as they are.
 */
export async function openBrowserProjectFile(workspaceId: string, api: ProjectFileOpener = appOpener(), place?: string): Promise<string> {
  const opened = await api.browserSettings.openProjectFile(workspaceId, place)
  if (typeof opened === 'string') return opened
  await api.openFile(opened.path)
  return opened.path
}

/** The state of the file in words: whoever cannot approve it reads that it waits for the workspace's owner. */
export function projectFileStateKey(state: BrowserProjectFileInfo['state'], mayApprove: boolean): string {
  const waits = state === 'untrusted' || state === 'stale'
  return `settings.browser.sites.fileState.${state}${waits && !mayApprove ? '-owner' : ''}`
}

/** A place's name as the page writes it: the repository, or the workspace's own folder. */
function usePlaceName() {
  const { t } = useTranslation()
  return (id: string) => id === BROWSER_PROJECT_WORKSPACE_PLACE ? t('settings.browser.sites.workspaceFolder') : id
}

/** "Shown here: acme/web, as chosen under Sites.", for the sections above that follow the repository chosen under Sites. */
function useShownPlace(info: BrowserProjectFileInfo | null | undefined): string {
  const { t } = useTranslation()
  const nameOf = usePlaceName()
  return info?.places && info.place ? ` ${t('settings.browser.shownPlace', { name: nameOf(info.place) })}` : ''
}

/** "This project's .nexgile/browser.json", inside the Sites section. */
export function BrowserProjectFileCard({ project }: { project: ProjectFile }) {
  const { t } = useTranslation()
  const { info, error, run, choose } = project
  const nameOf = usePlaceName()
  const [reviewPressed, setReviewing] = useState(false)
  const mayApprove = useRoleAllows(RPC_CHANNELS.browserSettings.APPROVE_PROJECT_FILE)
  const mayEdit = useRoleAllows(RPC_CHANNELS.browserSettings.CREATE_PROJECT_FILE)

  useEffect(() => { setReviewing(false) }, [info?.digest, info?.state, info?.place])

  if (info === undefined) return null
  if (info === null) {
    return (
      <SettingsCard>
        <SettingsRow label={t('settings.browser.sites.projectFile')} description={t('settings.browser.sites.noFolder')} />
      </SettingsCard>
    )
  }

  const needsApproval = info.state === 'untrusted' || info.state === 'stale'
  // Without the button to press, what waits for the owner's approval is there to read
  const reviewing = reviewPressed || (needsApproval && !mayApprove)
  const environments = info.environments.map(e => t('settings.browser.sites.environment', { name: e.name, kind: t(`settings.browser.sites.kind.${e.kind}`) }))

  return (
    <SettingsCard>
      {info.places && (
        <SettingsMenuSelectRow
          label={t('settings.browser.sites.repository')}
          description={t('settings.browser.sites.repositoryHint')}
          value={info.place ?? ''}
          onValueChange={choose}
          options={info.places.map(p => ({ value: p.id, label: nameOf(p.id), description: t(`settings.browser.sites.placeState.${p.state}`) }))}
        />
      )}
      <SettingsRow
        label={t('settings.browser.sites.projectFile')}
        description={info.path}
      >
        <span role="status" aria-label={t('settings.browser.sites.projectFile')} className={cn('block max-w-80 text-label-sm @min-[449px]/panel:text-right', info.state === 'trusted' ? 'font-medium text-success' : needsApproval ? 'font-medium text-info' : 'text-secondary')}>
          {t(projectFileStateKey(info.state, mayApprove))}
        </span>
      </SettingsRow>
      {info.exists && (
        <div className={`${settingsUI.cardPadding} space-y-1 text-label-sm text-secondary`}>
          {info.sites.length > 0 && <p>{t('settings.browser.sites.fileSites', { sites: info.sites.join(', ') })}</p>}
          {info.block.length > 0 && <p>{t('settings.browser.sites.fileBlock', { sites: info.block.join(', ') })}</p>}
          {info.groups.length > 0 && <p>{t('settings.browser.sites.fileGroups', { groups: info.groups.join(', ') })}</p>}
          {environments.length > 0 && <p>{t('settings.browser.sites.environments')}: {environments.join(', ')}</p>}
          {info.environments.some(e => e.kind === 'production') && <p>{t('settings.browser.sites.productionRules')}</p>}
          {reviewing && info.environments.length > 0 && (
            <div data-testid="browser-file-review" className="text-foreground">
              <p>{t(mayApprove ? 'settings.browser.sites.reviewIntro' : 'settings.browser.sites.reviewIntroOwner')}</p>
              <ul className="list-disc pl-4">
                {environmentReviewLines(info.environments, t).map(line => <li key={line} className="break-all">{line}</li>)}
              </ul>
            </div>
          )}
          {reviewing && info.commands.length > 0 && <p>{t('settings.browser.sites.fileCommands', { commands: info.commands.join('; ') })}</p>}
          {info.errors.length > 0 && (
            <ul aria-label={t('settings.browser.sites.fileProblems')} className="list-disc pl-4 text-destructive">
              {info.errors.map(problem => <li key={problem}>{problem}</li>)}
            </ul>
          )}
          {info.warnings.length > 0 && (
            <ul className="list-disc pl-4 text-info">
              {info.warnings.map(warning => <li key={warning}>{warning}</li>)}
            </ul>
          )}
        </div>
      )}
      <SettingsCardFooter>
        {error && <span className="mr-auto text-label-sm text-destructive">{error}</span>}
        {!info.exists && mayEdit && (
          <Button variant="secondary" size="md" onClick={() => { void run((id, place) => window.electronAPI.browserSettings.createProjectFile(id, place)) }}>
            {t('settings.browser.sites.createFile')}
          </Button>
        )}
        {info.exists && mayEdit && (
          <Button variant="ghost" size="md" onClick={() => { void run((id, place) => openBrowserProjectFile(id, undefined, place)) }}>
            {t('settings.browser.sites.openFile')}
          </Button>
        )}
        {info.state === 'trusted' && mayApprove && (
          <Button variant="ghost" size="md" onClick={() => { void run((id, place) => window.electronAPI.browserSettings.revokeProjectFile(id, place)) }}>
            {t('settings.browser.sites.revoke')}
          </Button>
        )}
        {needsApproval && mayApprove && !reviewing && (
          <Button variant="primary" size="md" onClick={() => setReviewing(true)}>
            {t('settings.browser.sites.review')}
          </Button>
        )}
        {needsApproval && mayApprove && reviewing && info.digest && (
          <Button variant="primary" size="md" onClick={() => { void run((id, place) => window.electronAPI.browserSettings.approveProjectFile(id, info.digest!, place)) }}>
            {t('settings.browser.sites.approve')}
          </Button>
        )}
      </SettingsCardFooter>
    </SettingsCard>
  )
}

function SecretControls({ secretKey, saved, onChanged }: { secretKey: string; saved: boolean; onChanged: () => void }) {
  const { t } = useTranslation()
  const mayChange = useRoleAllows(RPC_CHANNELS.browserSettings.SET_SECRET)
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)

  const valueSince = useUnchangedSince(value)
  const save = async () => {
    setError(null)
    const isValueOfThen = valueSince()
    try {
      await window.electronAPI.browserSettings.setSecret(secretKey, value)
      if (isValueOfThen()) {
        setEditing(false)
        setValue('')
      }
      onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const remove = async () => {
    setError(null)
    try {
      await window.electronAPI.browserSettings.deleteSecret(secretKey)
      onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }
  // Under the controls: beside them it would take the row's width from the account's name
  const problem = error && <span role="alert" className="max-w-80 text-right text-label-sm text-destructive [overflow-wrap:anywhere]">{error}</span>

  if (editing) {
    return (
      <span className="flex flex-col items-end gap-1">
        <span className="flex items-center gap-2">
          <input
            type="password" {...KEY_FIELD}
            autoFocus
            aria-label={t('settings.browser.testAccounts.valueFor', { key: secretKey })}
            className="h-7 w-40 rounded border border-[color:var(--border-control)] bg-background px-2 text-label-sm"
            value={value}
            onChange={e => setValue(e.target.value)}
            enterKeyHint="done"
            onKeyDown={e => { if (e.key === 'Enter' && value) void save() }}
          />
          <Button variant="primary" size="sm" disabled={!value} onClick={() => { void save() }}>{t('common.save')}</Button>
          <Button variant="ghost" size="sm" onClick={() => { setEditing(false); setValue(''); setError(null) }}>{t('common.cancel')}</Button>
        </span>
        {problem}
      </span>
    )
  }
  return (
    <span className="flex flex-col items-end gap-1">
      <span className="flex items-center gap-2">
        <span className="text-label-sm text-tertiary">{saved ? t('settings.browser.testAccounts.saved') : t('settings.browser.testAccounts.notSaved')}</span>
        {mayChange && <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
          {saved ? t('settings.browser.testAccounts.change') : t('settings.browser.testAccounts.set')}
        </Button>}
        {saved && mayChange && (
          <Button variant="ghost" size="sm" onClick={() => { void remove() }}>
            {t('settings.browser.testAccounts.remove')}
          </Button>
        )}
      </span>
      {problem}
    </span>
  )
}

/** Settings > Browser > Test accounts. */
export function BrowserTestAccountsSection({ project }: { project: ProjectFile }) {
  const { t } = useTranslation()
  // The web app's values are the workspace's; only the desktop app has a system keychain
  const inWorkspace = useHostCapabilities().kind === 'web'
  const mayApprove = useRoleAllows(RPC_CHANNELS.browserSettings.APPROVE_PROJECT_FILE)
  const { info } = project
  const shownPlace = useShownPlace(info)
  const accounts = useMemo(() => info?.environments.flatMap(environment => environment.accounts.map(account => ({ environment, account }))) ?? [], [info])
  const secretKeys = useMemo(() => accounts.flatMap(({ account }) => account.fields.filter(f => f.source === 'secret').map(f => f.ref.slice('secret:'.length))), [accounts])
  const [saved, setSaved] = useState<string[]>([])

  const loadSaved = useCallback(async () => {
    if (secretKeys.length === 0 || info?.state !== 'trusted') return setSaved([])
    setSaved(await window.electronAPI.browserSettings.getSavedSecrets(secretKeys))
  }, [secretKeys, info?.state])
  useEffect(() => { void loadSaved() }, [loadSaved])

  const accountNames = accounts.map(({ environment, account }) => `${environment.name}.${account.name}`).join(', ')
  let message: string | null = null
  if (info === null) message = t('settings.browser.testAccounts.notReady')
  else if (info && accounts.length === 0) message = t('settings.browser.testAccounts.none')
  else if (info?.state === 'stale') message = t(mayApprove ? 'settings.browser.testAccounts.waitingChanged' : 'settings.browser.testAccounts.waitingChangedOwner', { accounts: accountNames })
  else if (info && info.state !== 'trusted') message = t(mayApprove ? 'settings.browser.testAccounts.waiting' : 'settings.browser.testAccounts.waitingOwner', { accounts: accountNames })

  return (
    <SettingsSection title={t('settings.browser.testAccounts.label')} description={`${t('settings.browser.testAccounts.description')}${shownPlace}`}>
      <SettingsCard>
        {message ? (
          <SettingsRow label={message} />
        ) : (
          accounts.map(({ environment, account }) => (
            <div role="group" key={`${environment.name}.${account.name}`} aria-label={`${environment.name}.${account.name}`}>
              <SettingsRow
                label={`${account.name} · ${t('settings.browser.testAccounts.environment', { name: environment.name, kind: t(`settings.browser.sites.kind.${environment.kind}`) })}`}
                description={environment.siteSignIn ? t('settings.browser.testAccounts.siteSignInHint') : undefined}
              />
              {account.fields.map(field => {
                const detail = field.source === 'secret' ? field.ref.slice('secret:'.length)
                  : field.source === 'env' ? field.ref.slice('env:'.length)
                    : field.source === 'vault' ? field.ref.slice('vault:'.length)
                      : field.ref
                // A name the cloud cannot keep: the row says what to write instead of asking for a password first
                const refused = inWorkspace && field.source === 'secret' && !isCloudSecretKey(detail)
                return (
                  <SettingsRow
                    key={field.field}
                    label={`${t(`settings.browser.testAccounts.field.${field.field}`)} · ${t('settings.browser.testAccounts.fillNameHint')}: ${field.fillName}`}
                    description={refused ? t('cloud.browser.testAccountKeyRefused', { detail, suggestion: cloudSecretKeyFor(detail) })
                      : inWorkspace && field.source === 'secret' ? t('cloud.browser.testAccountSecret', { detail })
                      : inWorkspace && field.source === 'env' ? t('cloud.browser.testAccountEnv', { detail })
                      : inWorkspace && (field.source === 'op' || field.source === 'vault') ? t('cloud.browser.testAccountNotInCloud', { detail })
                        : t(`settings.browser.testAccounts.source.${field.source}`, { detail })}
                  >
                    {field.source === 'secret' && !refused && (
                      <SecretControls secretKey={detail} saved={saved.includes(detail)} onChanged={() => { void loadSaved() }} />
                    )}
                  </SettingsRow>
                )
              })}
            </div>
          ))
        )}
      </SettingsCard>
    </SettingsSection>
  )
}

/** Settings > Browser > Saved sign-ins. */
export function BrowserSavedSignInsSection({ project }: { project: ProjectFile }) {
  const { t, i18n } = useTranslation()
  const { workspaceId, info, place } = project
  const shownPlace = useShownPlace(info)
  const [signIns, setSignIns] = useState<BrowserSavedSignIn[] | null>(null)
  const inWorkspace = useHostCapabilities().kind === 'web'

  useEffect(() => {
    if (!workspaceId) return
    let live = true
    const show = (list: BrowserSavedSignIn[]) => { if (live) setSignIns(list) }
    void window.electronAPI.browserSettings.listSignIns(workspaceId, place).then(show).catch(() => show([]))
    return () => { live = false }
  }, [workspaceId, place])

  const mayForget = useRoleAllows(RPC_CHANNELS.browserSettings.FORGET_SIGN_IN)
  const date = (ms: number) => new Date(ms).toLocaleDateString(i18n.resolvedLanguage)

  return (
    <SettingsSection title={t('settings.browser.signIns.label')} description={`${inWorkspace ? t('cloud.browser.signInsDescription') : t('settings.browser.signIns.description')}${shownPlace}`}>
      <SettingsCard>
        {info === null ? (
          <SettingsRow label={t('settings.browser.signIns.notReady')} />
        ) : signIns === null ? (
          <SettingsRow label={t('settings.browser.signIns.loading')} />
        ) : signIns.length === 0 ? (
          <SettingsRow label={t('settings.browser.signIns.none')} />
        ) : (
          signIns.map(signIn => (
            <SettingsRow
              key={`${signIn.environment}|${signIn.session}`}
              label={t('settings.browser.signIns.environment', { name: signIn.environment, kind: t(`settings.browser.sites.kind.${signIn.kind}`) })}
              description={[
                signIn.session !== 'main' ? t('settings.browser.signIns.session', { name: signIn.session }) : null,
                t('settings.browser.signIns.saved', { date: date(signIn.savedAt) }),
                t('settings.browser.signIns.keptUntil', { date: date(signIn.expiresAt) }),
                t('settings.browser.signIns.contents', {
                  cookies: t('settings.browser.signIns.cookies', { count: signIn.cookies }),
                  sites: t('settings.browser.signIns.sites', { count: signIn.sites.length }),
                }),
              ].filter(Boolean).join(' · ')}
            >
              {mayForget && <Button variant="ghost" size="sm" onClick={() => { if (workspaceId) void window.electronAPI.browserSettings.forgetSignIn(workspaceId, signIn.environment, signIn.session, place).then(setSignIns) }}>
                {t('settings.browser.signIns.forget')}
              </Button>}
            </SettingsRow>
          ))
        )}
        {signIns && signIns.length > 1 && mayForget && (
          <SettingsCardFooter>
            <Button variant="ghost" size="md" onClick={() => { if (workspaceId) void window.electronAPI.browserSettings.forgetAllSignIns(workspaceId, place).then(setSignIns) }}>
              {t('settings.browser.signIns.forgetAll')}
            </Button>
          </SettingsCardFooter>
        )}
      </SettingsCard>
    </SettingsSection>
  )
}

export { useProjectFile }
