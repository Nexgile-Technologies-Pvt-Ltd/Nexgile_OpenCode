/**
 * Install for me (SAG-03 step 7): under a Skills Library entry in Settings, Skills, Organisation skills, the active
 * skills of that organisation's library, each with an Install for me switch for the person's own desktop apps. A
 * skill that is for everyone already loads, so it has no switch; one with no approved version waits for one. The list
 * is read when opened (`skills:libraryCatalog`, with this computer's cloud account); a change is sent at once
 * (`skills:libraryInstallForMe`), after which the library entries sync and the section reads its state again.
 * The web app leaves it out: there a skill's page of the Skills Library installs it for the person.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { Spinner } from '@nexgile/ui'
import { useHostCapabilities } from '@/host'
import type { LibraryCatalogSkill, LibraryInstallErrorCode } from '@nexgile/shared/skills/library-install-types'

/** The entry id of an organisation's library (`library-<orgId>`, SAG-03 step 6), or null for a git entry. */
export function libraryOrgId(entryId: string): string | null {
  const m = /^library-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(entryId)
  return m ? m[1]!.toLowerCase() : null
}

/** Each refusal's words (keys named in full for the i18n lints). */
export const LIBRARY_INSTALL_ERROR_KEYS: Record<LibraryInstallErrorCode, string> = {
  not_signed_in: 'settings.skills.library.error.notSignedIn',
  not_found: 'settings.skills.library.error.notFound',
  forbidden: 'settings.skills.library.error.forbidden',
  feature_disabled: 'settings.skills.library.error.disabled',
  deprecated: 'settings.skills.library.error.deprecated',
  unreachable: 'settings.skills.library.error.unreachable',
  failed: 'settings.skills.library.error.failed',
}

type ListState = { status: 'closed' } | { status: 'loading' } | { status: 'ready'; skills: LibraryCatalogSkill[] } | { status: 'error'; code: LibraryInstallErrorCode }

export function LibraryInstallList({ orgId, orgName, onChanged }: { orgId: string; orgName: string; onChanged: () => Promise<void> }) {
  const { t } = useTranslation()
  const offered = useHostCapabilities().isMethodAvailable('getLibraryCatalog')
  const listId = React.useId()
  const [state, setState] = React.useState<ListState>({ status: 'closed' })
  const [busy, setBusy] = React.useState<string | null>(null)
  const [problem, setProblem] = React.useState<{ skill: string; code: LibraryInstallErrorCode } | null>(null)

  const load = React.useCallback(async () => {
    setState({ status: 'loading' })
    try {
      const answer = await window.electronAPI.getLibraryCatalog(orgId)
      setState(answer.ok ? { status: 'ready', skills: answer.skills } : { status: 'error', code: answer.code })
    } catch {
      setState({ status: 'error', code: 'failed' })
    }
  }, [orgId])

  const open = state.status !== 'closed'
  const toggle = () => {
    if (open) setState({ status: 'closed' })
    else void load()
  }

  const change = async (skill: LibraryCatalogSkill, installed: boolean) => {
    setBusy(skill.id)
    setProblem(null)
    try {
      const answer = await window.electronAPI.setLibraryInstallForMe(orgId, skill.id, installed)
      if (!answer.ok) {
        setProblem({ skill: skill.id, code: answer.code })
        return
      }
      setState(current => current.status === 'ready'
        ? { status: 'ready', skills: current.skills.map(s => (s.id === skill.id ? { ...s, installedForMe: answer.installed } : s)) }
        : current)
      await onChanged()
    } catch {
      setProblem({ skill: skill.id, code: 'failed' })
    } finally {
      setBusy(null)
    }
  }

  if (!offered) return null
  return (
    <div className="mt-1.5" data-library-install-list={orgId}>
      <button
        type="button"
        className="inline-flex items-center gap-1 rounded-sm text-label-sm font-medium text-secondary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        aria-expanded={open}
        aria-controls={listId}
        onClick={toggle}
        data-testid="library-install-toggle"
      >
        {open ? <ChevronDown className="size-3.5" aria-hidden /> : <ChevronRight className="size-3.5" aria-hidden />}
        {t('settings.skills.library.installForMe')}
      </button>
      <div id={listId} hidden={!open}>
        {state.status === 'loading' && (
          <div className="mt-1.5 flex items-center gap-2 text-label-sm text-tertiary" role="status">
            <Spinner className="text-[0.625rem]" />
            {t('settings.skills.library.loading')}
          </div>
        )}
        {state.status === 'error' && (
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-label-sm text-destructive" role="alert" data-library-install-error={state.code}>
            <span>{t(LIBRARY_INSTALL_ERROR_KEYS[state.code])}</span>
            <button type="button" className="underline underline-offset-2" onClick={() => void load()}>{t('settings.skills.library.retry')}</button>
          </div>
        )}
        {state.status === 'ready' && state.skills.length === 0 && (
          <p className="m-0 mt-1.5 text-label-sm text-tertiary" data-library-install-empty>{t('settings.skills.library.empty', { org: orgName })}</p>
        )}
        {state.status === 'ready' && state.skills.length > 0 && (
          <ul className="mt-1.5 space-y-1.5" aria-label={t('settings.skills.library.listLabel', { org: orgName })}>
            {state.skills.map(skill => {
              const switchId = `${listId}-${skill.id}`
              return (
                <li key={skill.id} className="flex items-start gap-2" data-library-install-skill={skill.name} data-installed={skill.installedForMe ? 'yes' : 'no'}>
                  <div className="min-w-0 flex-1">
                    <span className="font-mono text-label-sm text-primary [overflow-wrap:anywhere]">{skill.name}</span>
                    {skill.description && <div className="text-label-sm text-tertiary [overflow-wrap:anywhere]">{skill.description}</div>}
                    {skill.approvedVersion === null && <div className="text-label-sm text-tertiary">{t('settings.skills.library.notApproved')}</div>}
                    {problem?.skill === skill.id && (
                      <div className="text-label-sm text-destructive" role="alert" data-library-install-error={problem.code}>{t(LIBRARY_INSTALL_ERROR_KEYS[problem.code])}</div>
                    )}
                  </div>
                  {skill.forEveryone ? (
                    <span className="shrink-0 rounded-sm bg-fill-selected px-1.5 py-0.5 text-[0.6875rem] font-medium text-secondary">{t('settings.skills.library.forEveryone')}</span>
                  ) : (
                    <input
                      id={switchId}
                      type="checkbox"
                      role="switch"
                      className="mt-0.5 size-4 shrink-0 accent-accent"
                      checked={skill.installedForMe}
                      disabled={busy !== null}
                      aria-label={t('settings.skills.library.installSkill', { name: skill.name })}
                      onChange={event => { void change(skill, event.target.checked) }}
                      data-testid="library-install-switch"
                    />
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}
