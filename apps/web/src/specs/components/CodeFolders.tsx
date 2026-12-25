/**
 * **Folders that are not counted** on the Repositories tab of a project's settings (CIX-5): for each connected
 * repository the folders whose files are not its own code (copied libraries, generated files), with the reason, and
 * the project's choices: **Count this folder**, **Leave this folder out**, and back to the rules. A choice changes the
 * code coverage at its next read, the drift lists at the next check and the code index at its next refresh.
 *
 * A project with one repository shows its folders at once; with more, each is read when it is opened (the read may ask
 * GitHub). Another folder is left out by its path. A repository that cannot be read shows its choices alone and says
 * why. The Design page's note about a changed figure links here (`#code-folders`).
 *
 * Folder names come from the repository: they are React text, never HTML.
 */
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { CODE_RULE_LIMITS, type CodeCoverageError, type CodeRuleChoice, type CodeRuleFolder, type CodeRules, type SpecProjectRepository } from '@nexgile/platform-client'
import { focusSoon, isFocusLost } from '@nexgile/ui/focus-soon'
import { formatNumber } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { codeOf, reasonOf } from '../../shell/errors'
import { HOST_ACCESS_REASONS, hostNameKey } from '../../shell/git-host-name'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { CODE_FOLDERS_ANCHOR } from '../paths'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { SkeletonRows, SpecsProblemNotice } from './parts'
import { PROJECT_SETTINGS_SECTION } from './ProjectSettingsParts'

/** Why a folder's files are not counted, or that a choice counts them: a string's key. */
export function folderReasonKey(f: CodeRuleFolder): string {
  switch (f.cause) {
    case 'setting':
      return f.choice === 'count' || f.reason === null ? 'specs.codeFolders.reason.counted' : 'specs.codeFolders.reason.leftOut'
    case 'always':
      return 'specs.codeFolders.reason.always'
    case 'ignore_file':
      return 'specs.codeFolders.reason.ignoreFile'
    case 'attributes':
      return f.reason === 'dependency' ? 'specs.codeFolders.reason.attributesCopied' : 'specs.codeFolders.reason.attributesGenerated'
    case 'file_name':
      return 'specs.codeFolders.reason.fileName'
    case 'header':
      return 'specs.codeFolders.reason.header'
    case 'folder':
      if (f.sign === 'library_list') return 'specs.codeFolders.reason.libraryList'
      if (f.sign === 'libraries') return 'specs.codeFolders.reason.libraries'
      if (f.sign === 'minified') return 'specs.codeFolders.reason.minified'
      return f.sign === 'built' ? 'specs.codeFolders.reason.built' : 'specs.codeFolders.reason.name'
  }
}

/** The choices a row offers; none where a choice could not hold or would change nothing. */
export function folderActions(f: CodeRuleFolder): Array<CodeRuleChoice | null> {
  // the ignore file holds: a choice made before it can only be taken back
  if (f.cause === 'ignore_file') return f.choice ? [null] : []
  if (f.choice === 'count') return ['leave_out', null]
  if (f.choice === 'leave_out') return ['count', null]
  const ruled = f.cause === 'folder' || f.cause === 'attributes' || f.cause === 'file_name' || f.cause === 'header'
  return ruled && f.path !== '' && f.code > 0 ? ['count'] : []
}

/** Why the folders are not listed: a string's key; the ones the Git host may answer later offer to try again. */
export const FOLDERS_ERROR_KEYS: Record<CodeCoverageError, string> = {
  paused: 'specs.codeFolders.unread.paused',
  not_supported: 'specs.codeFolders.unread.notSupported',
  github_unavailable: 'specs.codeFolders.unread.hostUnavailable',
  host_unavailable: 'specs.codeFolders.unread.hostUnavailable',
  rate_limited: 'specs.codeFolders.unread.hostUnavailable',
  installation_suspended: 'specs.codeFolders.unread.installation',
  installation_removed: 'specs.codeFolders.unread.installation',
  repository_removed: 'specs.codeFolders.unread.repositoryRemoved',
  access_refused: 'specs.codeFolders.unread.accessRefused',
  missing_scope: 'specs.codeFolders.unread.missingScope',
  reading_files: 'specs.codeFolders.unread.readingFiles',
}
export const RETRYABLE: ReadonlySet<CodeCoverageError> = new Set(['github_unavailable', 'host_unavailable', 'rate_limited', 'reading_files'])

/** The words of a refused choice: its own reasons, else the usual ones. */
export function folderProblem(error: unknown): SpecsProblem {
  const code = codeOf(error)
  if (code === 'conflict') {
    const reason = reasonOf(error)
    if (reason === 'folder_not_found') return { key: 'specs.codeFolders.error.notFound' }
    if (reason === 'never_counted') return { key: 'specs.codeFolders.error.neverCounted' }
    if (reason === 'ignore_file') return { key: 'specs.codeFolders.error.ignoreFile' }
    if (reason === 'repository_removed') return { key: FOLDERS_ERROR_KEYS.repository_removed }
    // GitLab's and Azure DevOps': the credential is refused, or it may not read the repository
    if (reason && HOST_ACCESS_REASONS.has(reason)) return { key: 'specs.codeFolders.error.accessRefused' }
    if (reason === 'missing_scope') return { key: 'specs.codeFolders.error.missingScope' }
  }
  if (code === 'validation_failed') return { key: 'specs.codeFolders.error.invalid' }
  if (code === 'limit_reached') return { key: 'specs.codeFolders.error.tooMany', values: { max: CODE_RULE_LIMITS.choices } }
  return specsProblem(error)
}

const ACTION_KEYS: Record<CodeRuleChoice | 'rules', { label: string; of: string; done: string }> = {
  count: { label: 'specs.codeFolders.count', of: 'specs.codeFolders.countOf', done: 'specs.codeFolders.counted' },
  leave_out: { label: 'specs.codeFolders.leaveOut', of: 'specs.codeFolders.leaveOutOf', done: 'specs.codeFolders.leftOut' },
  rules: { label: 'specs.codeFolders.useRules', of: 'specs.codeFolders.useRulesOf', done: 'specs.codeFolders.rulesAgain' },
}

/** A choice that was refused: of a folder's row, or (`typed`) of the field below them. */
export interface RefusedChoice {
  folder: string
  typed: boolean
  problem: SpecsProblem
}

/** The folders of one repository, as rows. A refusal is said in its row: a list of a hundred folders is long. */
export function FolderList({ rules, busy, refused = null, onChoose }: { rules: CodeRules; busy: boolean; refused?: RefusedChoice | null; onChoose(folder: string, choice: CodeRuleChoice | null): void }) {
  const { t } = useTranslation()
  if (rules.folders.length === 0) return rules.error ? null : <p className="text-label-sm text-foreground/70" data-code-folders-empty="">{t('specs.codeFolders.none')}</p>
  return (
    <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border bg-background">
      {rules.folders.map(f => {
        const name = f.path === '' ? t('specs.codeFolders.root') : f.path
        return (
          <li key={`${f.cause}:${f.reason}:${f.path}`} className="flex min-w-0 flex-col gap-2 p-3 @lg:flex-row @lg:items-start @lg:justify-between" data-code-folder={f.path} data-code-folder-state={f.reason ?? 'counted'}>
            <div className="min-w-0">
              <p className={`break-all text-label-sm font-medium ${f.path === '' ? '' : 'font-mono'}`}>{name}</p>
              <p className="text-label-sm text-foreground/70">
                {t(folderReasonKey(f))}
                {rules.error === null && (
                  <>
                    {' '}
                    {t(f.partial ? 'specs.codeFolders.someFiles' : 'specs.codeFolders.files', { count: f.files, files: formatNumber(f.files) })}
                  </>
                )}
              </p>
              {refused && !refused.typed && refused.folder === f.path && <SpecsProblemNotice problem={refused.problem} />}
            </div>
            {rules.enabled && (
              <div className="flex shrink-0 flex-wrap gap-2">
                {folderActions(f).map(choice => {
                  const keys = ACTION_KEYS[choice ?? 'rules']
                  return (
                    <SecondaryButton key={choice ?? 'rules'} disabled={busy} onClick={() => onChoose(f.path, choice)} aria-label={t(keys.of, { folder: name })} data-code-folder-action={choice ?? 'rules'}>
                      {t(keys.label)}
                    </SecondaryButton>
                  )
                })}
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** **Leave another folder out**, by its path. What is wrong with the path, or why it was refused, is said below the field. */
export function AnotherFolder({ rules, value, busy, missing, refused, onType, onChoose }: { rules: CodeRules; value: string; busy: boolean; missing: boolean; refused: RefusedChoice | null; onType(value: string): void; onChoose(choice: CodeRuleChoice): void }) {
  const { t } = useTranslation()
  const id = useId()
  const problem = refused?.typed ? refused.problem : null
  const isWrong = missing || problem !== null
  return (
    <form
      noValidate
      onSubmit={(event: FormEvent) => {
        event.preventDefault()
        onChoose('leave_out')
      }}
      className="flex min-w-0 flex-col gap-1.5"
      data-leave-out-folder=""
    >
      <label htmlFor={`${id}-path`} className="text-label-sm font-medium">{t('specs.codeFolders.another')}</label>
      <div className="flex min-w-0 flex-wrap gap-2">
        <input
          id={`${id}-path`}
          value={value}
          readOnly={busy}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={CODE_RULE_LIMITS.folderChars}
          aria-invalid={isWrong ? true : undefined}
          aria-describedby={isWrong ? `${id}-path-error` : `${id}-path-hint`}
          onChange={event => onType(event.target.value)}
          className={`h-9 min-w-0 flex-1 basis-48 rounded-md border bg-background px-3 font-mono text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${isWrong ? 'border-destructive' : 'border-border'}`}
        />
        <SecondaryButton type="submit" disabled={busy}>{t('specs.codeFolders.leaveOut')}</SecondaryButton>
        {/* where not every folder is listed, one can be counted by its path too */}
        {(rules.error !== null || rules.foldersTruncated || rules.truncated) && <SecondaryButton disabled={busy} onClick={() => onChoose('count')}>{t('specs.codeFolders.count')}</SecondaryButton>}
      </div>
      {isWrong ? (
        <div id={`${id}-path-error`}>
          {problem ? <SpecsProblemNotice problem={problem} /> : <p className="text-label-sm text-destructive">{t('specs.codeFolders.error.invalid')}</p>}
        </div>
      ) : (
        <p id={`${id}-path-hint`} className="text-label-sm text-foreground/70">{t('specs.codeFolders.anotherHint')}</p>
      )}
    </form>
  )
}

type State = { status: 'closed' } | { status: 'loading' } | { status: 'ready'; rules: CodeRules } | { status: 'error'; error: unknown }

function RepositoryFolders({ orgId, projectId, repository, client, openFirst }: { orgId: string; projectId: string; repository: SpecProjectRepository; client: Pick<SpecsClient, 'call'>; openFirst: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const [state, setState] = useState<State>({ status: 'closed' })
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [refused, setRefused] = useState<RefusedChoice | null>(null)
  const [folder, setFolder] = useState('')
  const [missing, setMissing] = useState(false)
  const round = useRef(0)
  const saving = useRef(false)
  const noticeRef = useRef<HTMLDivElement>(null)
  const params = { orgId, projectId, repositoryId: repository.id }

  const load = useCallback(async () => {
    const mine = ++round.current
    setState({ status: 'loading' })
    try {
      const rules = await client.call('specs.codeRules.get', { params: { orgId, projectId, repositoryId: repository.id } })
      if (mine === round.current) setState({ status: 'ready', rules })
    } catch (error) {
      if (mine === round.current) setState({ status: 'error', error })
    }
  }, [client, orgId, projectId, repository.id])
  useEffect(() => {
    if (openFirst) void load()
    return () => {
      round.current += 1
    }
  }, [load, openFirst])
  // the pressed button is gone with its row's new state: the outcome takes the focus as soon as it is on the page
  useEffect(() => {
    if (notice) noticeRef.current?.focus()
  }, [notice])

  async function choose(path: string, choice: CodeRuleChoice | null, typed = false): Promise<boolean> {
    if (saving.current) return false
    saving.current = true
    setBusy(true)
    setRefused(null)
    setNotice(null)
    const mine = ++round.current
    const pressed = document.activeElement
    try {
      const rules = await client.call('specs.codeRules.set', { params, body: { folder: path, choice } })
      if (mine !== round.current) return true
      setState({ status: 'ready', rules })
      setNotice(t(ACTION_KEYS[choice ?? 'rules'].done, { folder: path }))
      return true
    } catch (error) {
      if (mine === round.current) setRefused({ folder: path, typed, problem: folderProblem(error) })
      // the buttons were off while the choice was saved, which takes the focus from the pressed one
      focusSoon(() => (isFocusLost() && pressed instanceof HTMLElement && pressed.isConnected ? pressed : null))
      return false
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  async function chooseTyped(choice: CodeRuleChoice) {
    // as the server keeps it, so that the outcome names the row's folder
    const path = folder.trim().replace(/\\/g, '/').replace(/^(?:\.\/)+|\/+$/g, '')
    setMissing(path === '')
    if (path !== '' && (await choose(path, choice, true))) setFolder('')
  }

  const open = state.status !== 'closed'
  const rules = state.status === 'ready' ? state.rules : null
  return (
    <section aria-labelledby={`${id}-name`} className="flex min-w-0 flex-col gap-3" data-code-folders-of={repository.fullName}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 id={`${id}-name`} className="min-w-0 break-all font-mono text-label-sm font-medium">{repository.fullName}</h4>
        {!openFirst && (
          <SecondaryButton
            aria-expanded={open}
            aria-controls={open ? `${id}-folders` : undefined}
            aria-label={t(open ? 'specs.codeFolders.hideOf' : 'specs.codeFolders.showOf', { name: repository.fullName })}
            onClick={() => {
              if (!open) return void load()
              round.current += 1
              setState({ status: 'closed' })
              setNotice(null)
              setRefused(null)
            }}
            data-code-folders-toggle=""
          >
            {t(open ? 'specs.codeFolders.hide' : 'specs.codeFolders.show')}
          </SecondaryButton>
        )}
      </div>
      {open && (
        <div id={`${id}-folders`} className="flex min-w-0 flex-col gap-3">
          {state.status === 'loading' && <SkeletonRows rows={2} label={t('specs.codeFolders.loading')} />}
          {state.status === 'error' && <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void load()} />}
          {rules && (
            <>
              {!rules.enabled && <Notice tone="info">{t('specs.codeFolders.off')}</Notice>}
              {rules.error && (
                <div className="flex flex-col items-start gap-2" data-code-folders-error={rules.error}>
                  <p className="text-label-sm">{t(FOLDERS_ERROR_KEYS[rules.error], { host: t(hostNameKey(rules.provider)) })}</p>
                  {RETRYABLE.has(rules.error) && <SecondaryButton onClick={() => void load()}>{t('specs.project.retry')}</SecondaryButton>}
                </div>
              )}
              {notice && (
                <div ref={noticeRef} tabIndex={-1} className="outline-none" data-code-folders-notice="">
                  <Notice tone="info">{notice}</Notice>
                </div>
              )}
              <FolderList rules={rules} busy={busy} refused={refused} onChoose={(path, choice) => void choose(path, choice)} />
              {rules.foldersTruncated && <p className="text-label-sm text-foreground/70">{t('specs.codeFolders.truncated', { shown: formatNumber(rules.folders.length) })}</p>}
              {rules.enabled && (
                <AnotherFolder
                  rules={rules}
                  value={folder}
                  busy={busy}
                  missing={missing}
                  refused={refused}
                  onType={value => {
                    setFolder(value)
                    setMissing(false)
                    if (refused?.typed) setRefused(null)
                  }}
                  onChoose={choice => void chooseTyped(choice)}
                />
              )}
            </>
          )}
        </div>
      )}
    </section>
  )
}

export function CodeFolders({ orgId, projectId, repositories, client }: { orgId: string; projectId: string; repositories: readonly SpecProjectRepository[]; client: Pick<SpecsClient, 'call'> }) {
  const { t } = useTranslation()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    // the note of the Design page leads here
    if (window.location.hash !== `#${CODE_FOLDERS_ANCHOR}`) return
    heading.current?.scrollIntoView({ block: 'start' })
    heading.current?.focus({ preventScroll: true })
  }, [])
  return (
    <section aria-labelledby={CODE_FOLDERS_ANCHOR} className={`${PROJECT_SETTINGS_SECTION} @container flex flex-col gap-4`} data-code-folders="">
      <div className="flex flex-col gap-1">
        <h3 ref={heading} id={CODE_FOLDERS_ANCHOR} tabIndex={-1} className="text-label font-medium outline-none">{t('specs.codeFolders.title')}</h3>
        <p className="text-label-sm text-foreground/70">{t('specs.codeFolders.description')}</p>
      </div>
      {repositories.map(repository => (
        <RepositoryFolders key={repository.id} orgId={orgId} projectId={projectId} repository={repository} client={client} openFirst={repositories.length === 1} />
      ))}
    </section>
  )
}
