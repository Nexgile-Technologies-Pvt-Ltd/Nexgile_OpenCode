/**
 * The "Test accounts" tab of a project's settings (#793, ADR 0016 option (c); the project's admins: `tests.manage`,
 * the same people as `project.manage`): what lets the test agent sign in to the test environment.
 *
 * - **The file**: the project's agent workspace reads `.nexgile/browser.json` from the project's repositories. **Check
 *   the file** reads it there (`specs.testAccounts.file`) and shows its environments, accounts (the name the agent
 *   types and where each value comes from, never a value; an entry that is not valid is not shown), sites and
 *   commands, and where it stands: approved, not approved, changed since the approval, nothing to approve, no file,
 *   no repository, or no agent workspace yet. **Approve this file** sends the digest of what the admin read: a file
 *   that changed meanwhile is refused (409 `test_accounts_file_changed`) and read again. **Revoke approval** after a
 *   confirmation. Until a file is approved the agent types only values that are not secret. **How to write this file**
 *   opens the guide with examples (docs/specs/test-accounts-file.md, #1740).
 * - **Secret values**: the values the file's `secret:<key>` entries name. Write-only: set (a password field, cleared
 *   after it is saved), replace and delete (after a confirmation). The keys the file names without a value are listed
 *   with **Set value**. At most 200 values of at most 4 KB each.
 *
 * One request at a time for each button (a double click sends one); a refusal (403) reads the project again.
 */
import { KEY_FIELD } from '@nexgile/ui/key-field'
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  TEST_ACCOUNT_KEY_PATTERN,
  TEST_ACCOUNT_LIMITS,
  type SpecProjectDetail,
  type TestAccountsAnswer,
  type TestAccountsFile,
  type TestAccountsFileAnswer,
  type TestAccountsFileField,
  type TestAccountsFileState,
} from '@nexgile/platform-client'
import { cloudSecretKeyFor, isCloudSecretKey } from '@nexgile/shared/config/browser-secret-key'
import { formatNumber } from '../../format'
import { guidePath } from '../../guides/guides'
import { DangerButton, Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { formatShortDateTime } from '../../settings/format'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { codeOf, detailString, reasonOf } from '../../shell/errors'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { PROJECT_SETTINGS_SECTION, ProjectSettingsHeading } from '../components/ProjectSettingsParts'
import { useAnswerOrder } from '../hooks/answer-order'
import { useChangedSettings } from '../hooks/use-changed-settings'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useUnsavedSettings } from '../hooks/useUnsaved'
import { useFocusWhenFree } from '../knowledge/useRowForm'
import { specsProblem, type SpecsProblem } from '../specs-errors'

const LINK = 'rounded-sm font-medium text-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

/** Where the file stands, as this tab says it. */
export const FILE_STATE_KEYS: Readonly<Record<TestAccountsFileState, string>> = {
  approved: 'specs.tests.accounts.state.approved',
  not_approved: 'specs.tests.accounts.state.notApproved',
  changed: 'specs.tests.accounts.state.changed',
  allows_nothing: 'specs.tests.accounts.state.allowsNothing',
  missing: 'specs.tests.accounts.state.missing',
  no_repositories: 'specs.tests.accounts.state.noRepositories',
  no_agent_workspace: 'specs.tests.accounts.state.noAgentWorkspace',
}

/** The file as it was read, once its approval is revoked: a file that was approved, or changed since, is not approved. */
export const withoutApproval = (answer: TestAccountsFileAnswer): TestAccountsFileAnswer => ({
  ...answer,
  state: answer.state === 'approved' || answer.state === 'changed' ? 'not_approved' : answer.state,
  approval: null,
})

/** The file as it was read here, with the approval as it is now: somebody else may have given it or taken it back since. */
export function withApproval(answer: TestAccountsFileAnswer, approval: TestAccountsFileAnswer['approval']): TestAccountsFileAnswer {
  if (approval?.digest === answer.approval?.digest) return { ...answer, approval }
  if (!approval) return withoutApproval(answer)
  // a file without anything to approve, or no file, stays that
  const stands = answer.state === 'approved' || answer.state === 'changed' || answer.state === 'not_approved'
  return { ...answer, state: !stands ? answer.state : approval.digest === answer.file?.digest ? 'approved' : 'changed', approval }
}

const FIELD_KEYS: Readonly<Record<TestAccountsFileField['field'], string>> = {
  email: 'specs.tests.accounts.field.email',
  username: 'specs.tests.accounts.field.username',
  password: 'specs.tests.accounts.field.password',
  authenticator: 'specs.tests.accounts.field.authenticator',
}

const KIND_KEYS: Readonly<Record<TestAccountsFile['environments'][number]['kind'], string>> = {
  local: 'specs.tests.accounts.kind.local',
  dev: 'specs.tests.accounts.kind.dev',
  staging: 'specs.tests.accounts.kind.staging',
  preview: 'specs.tests.accounts.kind.preview',
  production: 'specs.tests.accounts.kind.production',
}

const SOURCE_KEYS: Readonly<Record<TestAccountsFileField['source'], string>> = {
  secret: 'specs.tests.accounts.source.secret',
  env: 'specs.tests.accounts.source.env',
  op: 'specs.tests.accounts.source.op',
  vault: 'specs.tests.accounts.source.vault',
  seed: 'specs.tests.accounts.source.seed',
  generate: 'specs.tests.accounts.source.generate',
  literal: 'specs.tests.accounts.source.literal',
  invalid: 'specs.tests.accounts.source.invalid',
}

/** The states in which **Approve this file** shows. */
const APPROVABLE: readonly TestAccountsFileState[] = ['not_approved', 'changed']

export interface SecretFaults {
  key?: string
  value?: string
}

/** What is wrong with a key and a value before they are sent (the service checks the same), as i18n keys. */
export function checkSecretInput(input: { key: string; value: string }): SecretFaults {
  const out: SecretFaults = {}
  if (!input.key) out.key = 'specs.tests.accounts.errors.keyRequired'
  else if (!TEST_ACCOUNT_KEY_PATTERN.test(input.key)) out.key = 'specs.tests.accounts.errors.keyRule'
  if (!input.value) out.value = 'specs.tests.accounts.errors.valueRequired'
  else if (new TextEncoder().encode(input.value).length > TEST_ACCOUNT_LIMITS.valueBytes) out.value = 'specs.tests.accounts.errors.valueTooLong'
  return out
}

/** The `secret:<key>` keys the file names, in the file's order, once each. */
export function secretKeysOfFile(file: TestAccountsFile | null): string[] {
  const keys: string[] = []
  for (const environment of file?.environments ?? []) {
    for (const account of environment.accounts) {
      for (const field of account.fields) {
        const key = field.source === 'secret' && field.ref?.startsWith('secret:') ? field.ref.slice('secret:'.length) : null
        if (key && !keys.includes(key)) keys.push(key)
      }
    }
  }
  return keys
}

/**
 * What stands beside a stored key that no account names. An account with a mistake, or its whole environment, is left
 * out of what is read: its keys look unused too, and somebody who believes that deletes a password that is needed.
 */
export function unnamedKeySentence(file: TestAccountsFile | null): string {
  return file && file.errors.length > 0 ? 'specs.tests.accounts.notNamedYet' : 'specs.tests.accounts.notNamed'
}

/**
 * The accounts that an approved file still does not sign in with, as `staging.admin`: a `secret:` without a value, or a
 * value from where a test run in the cloud cannot read it. The agent opens no production environment, and does not reach
 * a `local` one, so theirs are not named.
 */
export function accountsNotReady(file: TestAccountsFile | null, secretKeys: ReadonlySet<string>): string[] {
  const ready = (field: TestAccountsFileField) => {
    if (field.source === 'secret') return !!field.ref && secretKeys.has(field.ref.slice('secret:'.length))
    return field.source === 'literal' || field.source === 'generate' || field.source === 'env'
  }
  return (file?.environments ?? [])
    .filter((environment) => environment.kind !== 'production' && environment.kind !== 'local')
    .flatMap((environment) => environment.accounts.filter((account) => !account.fields.every(ready)).map((account) => `${environment.name}.${account.name}`))
}

export interface TestAccountsProblem extends SpecsProblem {
  /** 409 `test_accounts_file_changed`: the file is read again. */
  fileChanged?: boolean
  /** The value field the sentence belongs under. */
  valueField?: boolean
}

/** A refusal as this tab says it. */
export function testAccountsProblem(error: unknown): TestAccountsProblem {
  const code = codeOf(error)
  if (code === 'test_accounts_file_changed') return { key: 'specs.tests.accounts.errors.fileChanged', fileChanged: true }
  if (code === 'test_accounts_nothing_to_approve') return { key: 'specs.tests.accounts.errors.nothingToApprove' }
  if (code === 'invalid_test_account') {
    const rule = detailString(error, 'rule')
    if (rule === 'too_many') return { key: 'specs.tests.accounts.errors.full', values: { max: TEST_ACCOUNT_LIMITS.secretsPerProject } }
    if (rule === 'value_bytes') return { key: 'specs.tests.accounts.errors.valueTooLong', values: { max: formatNumber(TEST_ACCOUNT_LIMITS.valueBytes) }, valueField: true }
    if (rule === 'required') return { key: 'specs.tests.accounts.errors.valueRequired', valueField: true }
    return { key: 'specs.tests.accounts.errors.invalid' }
  }
  if (code === 'validation_failed') return { key: 'specs.tests.accounts.errors.keyRule' }
  if (code === 'unavailable' && reasonOf(error)?.startsWith('runner_')) return { key: 'specs.tests.accounts.errors.workspaceUnavailable', retryable: true }
  return specsProblem(error)
}

type Load<T> = { status: 'loading' } | { status: 'ready'; value: T } | { status: 'error'; error: unknown }
type FileLoad = { status: 'idle' } | Load<TestAccountsFileAnswer>

const shortDigest = (digest: string) => digest.slice(0, 12)
/** A key as the file writes it (`secret:<key>`): code, not words. */
const secretRef = (key: string) => `secret:${key}`

export function TestAccountsSettings({ org, project, client, onNotAllowed }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; onNotAllowed(): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const params = { orgId: org.orgId, projectId: project.id }
  const [accounts, setAccounts] = useState<Load<TestAccountsAnswer>>({ status: 'loading' })
  const order = useAnswerOrder()
  const [file, setFile] = useState<FileLoad>({ status: 'idle' })
  const [approving, setApproving] = useState<{ busy: boolean; problem: TestAccountsProblem | null }>({ busy: false, problem: null })
  const [revoking, setRevoking] = useState(false)
  /** The row whose value is being replaced. */
  const [replacing, setReplacing] = useState<string | null>(null)
  /** The add form: its key (Set value fills it in), a new form after each save, and the field to focus. */
  const [adding, setAdding] = useState<{ key: string; round: number; focus: 'key' | 'value' | null }>({ key: '', round: 0, focus: null })
  const root = useRef<HTMLDivElement>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const reading = useRef(false)
  const approveRunning = useRef(false)

  const refused = (error: unknown): TestAccountsProblem => {
    const problem = testAccountsProblem(error)
    if (problem.notAllowed) onNotAllowed()
    return problem
  }

  const loadAccounts = useCallback(async () => {
    const counts = order.ask()
    try {
      const answer = await client.call('specs.testAccounts.get', { params: { orgId: org.orgId, projectId: project.id } })
      if (!counts()) return
      setAccounts({ status: 'ready', value: answer })
      setFile((f) => (f.status === 'ready' ? { status: 'ready', value: withApproval(f.value, answer.approval) } : f))
    } catch (error) {
      setAccounts((s) => (s.status === 'ready' ? s : { status: 'error', error }))
    }
  }, [client, order, org.orgId, project.id])
  useEffect(() => {
    void loadAccounts()
  }, [loadAccounts])
  useChangedSettings(org.orgId, project.id, ['specs.test_accounts.'], () => void loadAccounts())

  const readFile = useCallback(async () => {
    if (reading.current) return
    reading.current = true
    setFile({ status: 'loading' })
    try {
      const answer = await client.call('specs.testAccounts.file', { params: { orgId: org.orgId, projectId: project.id } })
      setFile({ status: 'ready', value: answer })
      // the approval may have changed in another tab meanwhile
      setAccounts((s) => (s.status === 'ready' ? { status: 'ready', value: { ...s.value, approval: answer.approval } } : s))
    } catch (error) {
      if (testAccountsProblem(error).notAllowed) onNotAllowed()
      setFile({ status: 'error', error })
    } finally {
      reading.current = false
    }
  }, [client, org.orgId, project.id, onNotAllowed])

  /** After a replace form closes, the row's Replace button takes the focus back (keyboard). */
  const replaced = useRef('')
  const focusButton = useFocusWhenFree(replacing !== null, () => root.current?.querySelector<HTMLElement>(`[data-test-account-replace="${CSS.escape(replaced.current)}"]`) ?? null)
  const focusReplace = (key: string) => {
    replaced.current = key
    focusButton()
  }

  const answered = (answer: TestAccountsAnswer) => {
    order.changed()
    setAccounts({ status: 'ready', value: answer })
    if (!answer.mayManage) onNotAllowed()
  }

  const approve = async (digest: string) => {
    if (approveRunning.current) return
    approveRunning.current = true
    setApproving({ busy: true, problem: null })
    try {
      const answer = await client.call('specs.testAccounts.approve', { params, body: { digest } })
      answered(answer)
      setApproving({ busy: false, problem: null })
      setFile((f) => (f.status === 'ready' ? { status: 'ready', value: { ...f.value, state: 'approved', approval: answer.approval } } : f))
      setAnnouncement(t('specs.tests.accounts.approved'))
    } catch (error) {
      const problem = refused(error)
      setApproving({ busy: false, problem })
      if (problem.fileChanged) void readFile()
    } finally {
      approveRunning.current = false
    }
  }

  if (accounts.status === 'loading') return <SkeletonRows rows={3} label={t('specs.tests.accounts.loading')} />
  if (accounts.status === 'error') return <SpecsProblemNotice problem={testAccountsProblem(accounts.error)} onRetry={() => void loadAccounts()} />
  const { approval, secrets, mayManage } = accounts.value
  const read = file.status === 'ready' ? file.value : null
  const named = secretKeysOfFile(read?.file ?? null)
  const setKeys = new Set(secrets.map((s) => s.key))
  const missing = named.filter((key) => !setKeys.has(key))
  const full = secrets.length >= TEST_ACCOUNT_LIMITS.secretsPerProject
  const person = (p: { name: string | null } | null) => p?.name ?? t('specs.tests.assignee.former')

  return (
    <div ref={root} className="grid min-w-0 items-start gap-5 @4xl:grid-cols-2" data-test-accounts="">
      <div className="col-span-full">
        <ProjectSettingsHeading title={t('specs.project.settings.testAccounts')} description={t('specs.tests.accounts.intro')} />
      </div>
      <p className="sr-only" role="status">{announcement}</p>

      <section aria-labelledby="test-accounts-file" className={`${PROJECT_SETTINGS_SECTION} flex flex-col gap-3`}>
        <h3 id="test-accounts-file" className="text-label font-semibold">{t('specs.tests.accounts.fileTitle')}</h3>
        <p className="text-label-sm" data-test-accounts-approval={approval ? 'approved' : 'none'}>
          {approval
            ? t('specs.tests.accounts.approvedBy', { name: person(approval.approvedBy), when: formatShortDateTime(approval.approvedAt, locale) ?? approval.approvedAt, digest: shortDigest(approval.digest) })
            : t('specs.tests.accounts.noApproval')}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <SecondaryButton onClick={() => void readFile()} disabled={file.status === 'loading'} aria-disabled={file.status === 'loading'} data-test-accounts-check="">
            {file.status === 'loading' ? t('specs.tests.accounts.checking') : file.status === 'idle' ? t('specs.tests.accounts.check') : t('specs.tests.accounts.checkAgain')}
          </SecondaryButton>
          {approval && mayManage && (
            <DangerButton onClick={() => setRevoking(true)} data-test-accounts-revoke="">
              {t('specs.tests.accounts.revoke')}
            </DangerButton>
          )}
        </div>
        {file.status === 'idle' && <p className="text-label-sm text-foreground/70">{t('specs.tests.accounts.checkHint')}</p>}
        <p className="text-label-sm">
          <a href={guidePath('test-accounts')} target="_blank" rel="noreferrer noopener" className={LINK} data-test-accounts-guide="">
            {t('specs.tests.accounts.guide')}
          </a>
        </p>
        {file.status === 'loading' && <p role="status" className="text-label-sm text-foreground/70">{t('specs.tests.accounts.checkingHint')}</p>}
        {file.status === 'error' && <SpecsProblemNotice problem={testAccountsProblem(file.error)} />}
        {read && (
          <FileView
            answer={read}
            secretKeys={setKeys}
            mayManage={mayManage}
            approving={approving}
            onApprove={(digest) => void approve(digest)}
          />
        )}
      </section>

      <section aria-labelledby="test-accounts-secrets" className={`${PROJECT_SETTINGS_SECTION} flex flex-col gap-3`}>
        <h3 id="test-accounts-secrets" className="text-label font-semibold">{t('specs.tests.accounts.secretsTitle')}</h3>
        <p className="text-label-sm text-foreground/70">{t('specs.tests.accounts.secretsIntro')}</p>
        {secrets.length === 0 ? (
          <p className="text-label-sm" data-test-accounts-secrets-none="">{t('specs.tests.accounts.secretsNone')}</p>
        ) : (
          <ul className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border bg-raised" aria-label={t('specs.tests.accounts.secretsTitle')}>
            {secrets.map((s) => (
              <li key={s.key} className="flex flex-col gap-2 p-3" data-test-account-secret={s.key}>
                <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
                  <code className="min-w-0 break-all font-mono text-label-sm">{secretRef(s.key)}</code>
                  <span className="text-label-sm text-foreground/70">
                    {t('specs.tests.accounts.setBy', { name: person(s.updatedBy), when: formatShortDateTime(s.updatedAt, locale) ?? s.updatedAt })}
                  </span>
                </div>
                {read && !named.includes(s.key) && <p className="text-label-sm text-foreground/70" data-test-account-unused="">{t(unnamedKeySentence(read.file))}</p>}
                {replacing === s.key ? (
                  <SecretForm
                    name="replace"
                    fixedKey={s.key}
                    focus="value"
                    submitLabel={t('specs.tests.accounts.saveNew')}
                    client={client}
                    params={params}
                    refused={refused}
                    onCancel={() => {
                      setReplacing(null)
                      focusReplace(s.key)
                    }}
                    onSaved={(answer, key) => {
                      answered(answer)
                      setReplacing(null)
                      setAnnouncement(t('specs.tests.accounts.saved', { key }))
                      focusReplace(key)
                    }}
                  />
                ) : (
                  mayManage && (
                    <div className="flex flex-wrap gap-2">
                      <SecondaryButton onClick={() => setReplacing(s.key)} aria-label={t('specs.tests.accounts.replaceNamed', { key: s.key })} data-test-account-replace={s.key}>
                        {t('specs.tests.accounts.replace')}
                      </SecondaryButton>
                      <DangerButton onClick={() => setDeleting(s.key)} aria-label={t('specs.tests.accounts.deleteNamed', { key: s.key })} data-test-account-delete={s.key}>
                        {t('specs.tests.accounts.delete')}
                      </DangerButton>
                    </div>
                  )
                )}
              </li>
            ))}
          </ul>
        )}

        {missing.length > 0 && (
          <div className="flex flex-col gap-2" data-test-accounts-missing="">
            <h4 className="text-label-sm font-semibold">{t('specs.tests.accounts.missingTitle')}</h4>
            <ul className="flex flex-col gap-2">
              {missing.map((key) => (
                <MissingKey key={key} name={key} onSet={mayManage && !full ? () => setAdding((a) => ({ key, round: a.round + 1, focus: 'value' })) : null} />
              ))}
            </ul>
          </div>
        )}

        {mayManage && (
          <div className="flex flex-col gap-3 border-t border-border pt-4" data-test-accounts-add="">
            <h4 className="text-label-sm font-semibold">{t('specs.tests.accounts.addTitle')}</h4>
            {full ? (
              <p className="text-label-sm" role="status">{t('specs.tests.accounts.errors.full', { max: TEST_ACCOUNT_LIMITS.secretsPerProject })}</p>
            ) : (
              <SecretForm
                key={adding.round}
                name="add"
                initialKey={adding.key}
                focus={adding.focus}
                submitLabel={t('specs.tests.accounts.save')}
                client={client}
                params={params}
                refused={refused}
                onSaved={(answer, key) => {
                  answered(answer)
                  // a new, empty form; the focus stays in it for the next value
                  setAdding((a) => ({ key: '', round: a.round + 1, focus: 'key' }))
                  setAnnouncement(t('specs.tests.accounts.saved', { key }))
                }}
              />
            )}
          </div>
        )}
      </section>

      {revoking && (
        <ConfirmDialog
          name="revoke-test-accounts"
          danger
          title={t('specs.tests.accounts.revokeTitle')}
          description={t('specs.tests.accounts.revokeBody')}
          confirmLabel={t('specs.tests.accounts.revokeConfirm')}
          busyLabel={t('specs.tests.accounts.revoking')}
          describe={(error) => {
            const problem = refused(error)
            return { key: problem.key, ...(problem.values ? { values: problem.values } : {}), ...(problem.silent ? { silent: true } : {}) }
          }}
          onClose={() => setRevoking(false)}
          onConfirm={async () => {
            const answer = await client.call('specs.testAccounts.revoke', { params })
            answered(answer)
            setRevoking(false)
            setFile((f) => (f.status === 'ready' ? { status: 'ready', value: withoutApproval(f.value) } : f))
            setAnnouncement(t('specs.tests.accounts.revoked'))
          }}
        />
      )}
      {deleting && (
        <ConfirmDialog
          name="delete-test-account"
          danger
          title={t('specs.tests.accounts.deleteTitle', { key: deleting })}
          description={t('specs.tests.accounts.deleteBody')}
          confirmLabel={t('specs.tests.accounts.delete')}
          busyLabel={t('specs.tests.accounts.deleting')}
          describe={(error) => {
            const problem = refused(error)
            return { key: problem.key, ...(problem.values ? { values: problem.values } : {}), ...(problem.silent ? { silent: true } : {}) }
          }}
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            const key = deleting
            try {
              answered(await client.call('specs.testAccounts.deleteSecret', { params: { ...params, key } }))
            } catch (error) {
              // already deleted (another tab): the list is read again
              if (!specsProblem(error).gone) throw error
              void loadAccounts()
              setAccounts((s) => (s.status === 'ready' ? { status: 'ready', value: { ...s.value, secrets: s.value.secrets.filter((x) => x.key !== key) } } : s))
            }
            if (replacing === key) setReplacing(null)
            setDeleting(null)
            setAnnouncement(t('specs.tests.accounts.deleted', { key }))
          }}
        />
      )}
    </div>
  )
}

/** A `secret:` name of the file without a value: **Set value**, or, for a name the cloud cannot keep (one with a slash), how to write it. */
export function MissingKey({ name, onSet }: { name: string; onSet: (() => void) | null }) {
  const { t } = useTranslation()
  const refused = !isCloudSecretKey(name)
  return (
    <li className="flex flex-wrap items-center gap-2" data-test-account-missing={name}>
      <code className="min-w-0 break-all font-mono text-label-sm">{secretRef(name)}</code>
      {refused ? (
        <p className="basis-full text-label-sm text-destructive" data-test-account-refused="">
          {t('cloud.browser.testAccountKeyRefused', { detail: name, suggestion: cloudSecretKeyFor(name) })}
        </p>
      ) : (
        onSet && (
          <SecondaryButton onClick={onSet} aria-label={t('specs.tests.accounts.setNamed', { key: name })} data-test-account-set={name}>
            {t('specs.tests.accounts.set')}
          </SecondaryButton>
        )
      )}
    </li>
  )
}

export function FileView({ answer, secretKeys, mayManage, approving, onApprove }: { answer: TestAccountsFileAnswer; secretKeys: ReadonlySet<string>; mayManage: boolean; approving: { busy: boolean; problem: TestAccountsProblem | null }; onApprove(digest: string): void }) {
  const { t } = useTranslation()
  const { state, file } = answer
  const approvable = APPROVABLE.includes(state) && !!file?.digest
  const production = file?.environments.some((e) => e.kind === 'production') ?? false
  const notReady = state === 'approved' ? accountsNotReady(file, secretKeys) : []
  return (
    <div className="flex flex-col gap-4" data-test-accounts-file={state}>
      <Notice tone={state === 'changed' ? 'error' : 'info'}>{notReady.length > 0 ? t('specs.tests.accounts.state.approvedSome', { accounts: notReady.join(', ') }) : t(FILE_STATE_KEYS[state])}</Notice>
      {file && file.exists && (
        <>
          <p className="min-w-0 break-all text-label-sm" data-test-accounts-path="">
            {file.repository ? t('specs.tests.accounts.fileIn', { repository: file.repository, path: file.path }) : file.path}
            {file.digest && <span className="text-foreground/70"> · {t('specs.tests.accounts.fingerprint', { digest: shortDigest(file.digest) })}</span>}
          </p>
          {file.errors.length > 0 && (
            <div className="flex flex-col gap-1" data-test-accounts-errors="">
              <h4 className="text-label-sm font-semibold">{t('specs.tests.accounts.errorsTitle')}</h4>
              <ul className="list-disc pl-5 text-label-sm text-destructive">
                {file.errors.map((message, index) => <li key={index} className="break-words">{message}</li>)}
              </ul>
            </div>
          )}
          {file.warnings.length > 0 && (
            <div className="flex flex-col gap-1" data-test-accounts-warnings="">
              <h4 className="text-label-sm font-semibold">{t('specs.tests.accounts.warningsTitle')}</h4>
              <ul className="list-disc pl-5 text-label-sm">
                {file.warnings.map((message, index) => <li key={index} className="break-words">{message}</li>)}
              </ul>
            </div>
          )}
          {file.environments.map((environment) => (
            <div key={environment.name} className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-raised p-3" data-test-accounts-environment={environment.name}>
              <div className="flex min-w-0 flex-wrap items-baseline gap-2">
                <span className="text-label font-medium">{environment.name}</span>
                <span className="rounded bg-foreground/[0.06] px-1.5 text-label-sm">{t(KIND_KEYS[environment.kind])}</span>
                {environment.url && <span className="min-w-0 break-all text-label-sm text-foreground/70">{environment.url}</span>}
              </div>
              {environment.siteSignIn && <p className="text-label-sm text-foreground/70">{t('specs.tests.accounts.siteSignIn')}</p>}
              {environment.accounts.length === 0 ? (
                <p className="text-label-sm text-foreground/70">{t('specs.tests.accounts.noAccounts')}</p>
              ) : (
                environment.accounts.map((account) => (
                  <div key={account.name} className="flex flex-col gap-1" data-test-accounts-account={`${environment.name}.${account.name}`}>
                    <h5 className="text-label-sm font-semibold">{account.name}</h5>
                    <ul className="flex flex-col gap-1">
                      {account.fields.map((field) => (
                        <li key={field.field} className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-label-sm" data-test-accounts-field={field.fillName}>
                          <span className="font-medium">{t(FIELD_KEYS[field.field])}</span>
                          <code className="break-all font-mono">{field.fillName}</code>
                          <SourceText field={field} secretKeys={secretKeys} />
                        </li>
                      ))}
                    </ul>
                  </div>
                ))
              )}
              {environment.sites.length > 0 && <p className="min-w-0 break-all text-label-sm">{t('specs.tests.accounts.environmentSites', { sites: environment.sites.join(', ') })}</p>}
            </div>
          ))}
          {file.sites.length > 0 && <p className="min-w-0 break-all text-label-sm" data-test-accounts-sites="">{t('specs.tests.accounts.sites', { sites: file.sites.join(', ') })}</p>}
          {file.block.length > 0 && <p className="min-w-0 break-all text-label-sm">{t('specs.tests.accounts.block', { sites: file.block.join(', ') })}</p>}
          {file.commands.length > 0 && (
            <div className="flex flex-col gap-1" data-test-accounts-commands="">
              <h4 className="text-label-sm font-semibold">{t('specs.tests.accounts.commandsTitle')}</h4>
              <ul className="flex flex-col gap-1">
                {file.commands.map((command, index) => <li key={index}><code className="break-all font-mono text-label-sm">{command}</code></li>)}
              </ul>
            </div>
          )}
        </>
      )}
      {approvable && mayManage && (
        <div className="flex flex-col items-start gap-2">
          {production && <Notice>{t('specs.tests.accounts.production')}</Notice>}
          <p className="text-label-sm text-foreground/70">{t('specs.tests.accounts.approveHint')}</p>
          <PrimaryButton onClick={() => onApprove(file!.digest!)} disabled={approving.busy} aria-disabled={approving.busy} data-test-accounts-approve="">
            {approving.busy ? t('specs.tests.accounts.approving') : t('specs.tests.accounts.approve')}
          </PrimaryButton>
        </div>
      )}
      {approving.problem && <SpecsProblemNotice problem={approving.problem} />}
    </div>
  )
}

function SourceText({ field, secretKeys }: { field: TestAccountsFileField; secretKeys: ReadonlySet<string> }) {
  const { t } = useTranslation()
  if (field.source === 'secret' && field.ref) {
    const key = field.ref.slice('secret:'.length)
    const set = secretKeys.has(key)
    return (
      <span className="min-w-0 break-all">
        <code className="font-mono">{field.ref}</code>{' '}
        <span className={set ? 'text-foreground/70' : 'font-medium text-destructive'} data-test-accounts-value={set ? 'set' : 'missing'}>
          {t(set ? 'specs.tests.accounts.valueSet' : 'specs.tests.accounts.valueMissing')}
        </span>
      </span>
    )
  }
  return <span className="min-w-0 break-words text-foreground/70">{t(SOURCE_KEYS[field.source], { ref: field.ref ?? '' })}</span>
}

function SecretForm({ name, fixedKey, initialKey = '', focus = null, submitLabel, client, params, refused, onSaved, onCancel }: {
  name: 'add' | 'replace'
  fixedKey?: string
  initialKey?: string
  /** The field that takes the focus when the form appears (none: the page keeps it). */
  focus?: 'key' | 'value' | null
  submitLabel: string
  client: SpecsClient
  params: { orgId: string; projectId: string }
  refused(error: unknown): TestAccountsProblem
  onSaved(answer: TestAccountsAnswer, key: string): void
  onCancel?: () => void
}) {
  const { t } = useTranslation()
  const id = useId()
  const [key, setKey] = useState(fixedKey ?? initialKey)
  const [value, setValue] = useState('')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<TestAccountsProblem | null>(null)
  const running = useRef(false)
  useUnsavedSettings(value !== '' && !busy)
  const valueRef = useRef<HTMLInputElement>(null)
  const keyRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (focus === 'value') valueRef.current?.focus()
    else if (focus === 'key') keyRef.current?.focus()
    // only when the form appears
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const faults = touched ? checkSecretInput({ key, value }) : {}
  const max = formatNumber(TEST_ACCOUNT_LIMITS.valueBytes)
  const keyError = faults.key ? t(faults.key) : problem && !problem.valueField && problem.key === 'specs.tests.accounts.errors.keyRule' ? t(problem.key) : null
  const valueError = faults.value ? t(faults.value, { max }) : problem?.valueField ? t(problem.key, problem.values) : null

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setTouched(true)
    if (running.current || Object.keys(checkSecretInput({ key, value })).length > 0) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      const answer = await client.call('specs.testAccounts.setSecret', { params: { ...params, key }, body: { value } })
      setValue('')
      onSaved(answer, key)
    } catch (error) {
      setProblem(refused(error))
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  return (
    <form className="flex flex-col gap-3" onSubmit={(event) => void submit(event)} noValidate data-test-account-form={name}>
      {!fixedKey && (
        <TextField
          ref={keyRef}
          id={`${id}-key`}
          label={t('specs.tests.accounts.key')}
          hint={keyError ? undefined : t('specs.tests.accounts.keyHint')}
          error={keyError}
          value={key}
          maxLength={TEST_ACCOUNT_LIMITS.keyChars + 20}
          autoComplete="off"
          spellCheck={false}
          disabled={busy}
          onChange={(event) => setKey(event.target.value.replace(/^secret:/, ''))}
          data-test-account-field="key"
        />
      )}
      <TextField
        ref={valueRef}
        id={`${id}-value`}
        type="password"
        label={fixedKey ? t('specs.tests.accounts.newValueOf', { key: fixedKey }) : t('specs.tests.accounts.value')}
        hint={valueError ? undefined : t('specs.tests.accounts.valueHint', { max })}
        error={valueError}
        value={value}
        {...KEY_FIELD}
        disabled={busy}
        onChange={(event) => setValue(event.target.value)}
        data-test-account-field="value"
      />
      {problem && !problem.valueField && problem.key !== 'specs.tests.accounts.errors.keyRule' && <SpecsProblemNotice problem={problem} />}
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-test-account-save={name}>
          {busy ? t('specs.tests.accounts.saving') : submitLabel}
        </PrimaryButton>
        {onCancel && (
          <SecondaryButton onClick={onCancel} disabled={busy}>
            {t('specs.project.cancel')}
          </SecondaryButton>
        )}
      </div>
    </form>
  )
}
