/** What a person does with a branch (BLD-8): make one, give it another name, say who changes it and whether it may be released, and delete it. */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_BRANCH_LIMITS as L, type StudioBranch, type StudioBranches, type StudioBranchOutside } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { RequestError } from '../../notifications/RequestError'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import type { StudioClient } from '../home-store'
import { usePress, type ProblemOf } from '../meanwhile'
import { useOnce } from '../once'
import { untilGone } from '../studio-errors'
import { isTyped, keepUnsent, unsentOf } from '../unsent'
import { branchProblem, nameFault } from './words'

export interface BranchDialogProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  onClose(): void
  /** It is done, and the list is another one. `said`: what a screen reader says. */
  onDone(said: string, branch: StudioBranch | null): void
}

const problemOf: ProblemOf = (_, error) => branchProblem(error)
const SELECT = 'h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label outline-none focus-visible:ring-2 focus-visible:ring-accent'
const LABEL = 'text-label-sm font-medium'

/** The field of a name, with what is wrong with it. It is looked at when somebody wants to go on, and from then on with each letter. */
function useName(first: string, others: readonly StudioBranch[], isWrong = false) {
  const { t } = useTranslation()
  const [name, setName] = useState(first)
  const [isTouched, setTouched] = useState(isWrong)
  const field = useRef<HTMLInputElement>(null)
  const fault = nameFault(name, others)
  return {
    name, setName,
    /** The name as it is sent, or null, and then the field has the focus. */
    asked: (): string | null => {
      setTouched(true)
      if (fault === null) return name.trim()
      field.current?.focus()
      return null
    },
    props: { ref: field, value: name, error: isTouched && fault ? t(fault.key, fault.values) : null, dir: 'ltr' as const, autoComplete: 'off', spellCheck: false, autoCapitalize: 'none', maxLength: L.name + 50, className: 'min-w-0 font-mono' },
  }
}

export function MakeBranchDialog({ client, params, here, branches, onClose, onDone }: BranchDialogProps & { /** The branch on which the person is. */ here: StudioBranch; branches: readonly StudioBranch[] }) {
  const { t } = useTranslation()
  const id = useId()
  // for all branches of the project: whoever comes back stands perhaps on another one
  const place = `branch.${branches[0]?.id ?? params.projectId}`
  const { name, setName, asked, props } = useName(unsentOf(place, isTyped)?.name ?? '', branches)
  const [from, setFrom] = useState(here.id)
  const source = branches.find((branch) => branch.id === from) ?? here
  const [version, setVersion] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const once = useOnce()
  const press = usePress(problemOf)
  const wanted = version.trim() === '' ? source.version : Number(version.normalize('NFKC'))
  const isVersion = Number.isSafeInteger(wanted) && wanted >= 1 && wanted <= source.version
  const [isVersionAsked, setVersionAsked] = useState(false)
  const versionField = useRef<HTMLInputElement>(null)
  const submit = async () => {
    if (busy) return
    const typed = asked()
    setVersionAsked(true)
    if (typed === null) return
    if (!isVersion) return versionField.current?.focus()
    const now = press()
    setBusy(true)
    setError(null)
    try {
      const body = { name: typed, from: source.id, version: wanted }
      const branch = await once(body, (idempotencyKey) => client.call('studio.branches.make', { params, body }, { idempotencyKey }))
      keepUnsent(place, null)
      onDone(t('studio.branches.done.made', { name: branch.name }), branch)
    } catch (caught) {
      setError(caught)
      setBusy(false)
      now.failed(caught)
    }
  }
  const problem = error === null ? null : branchProblem(error)
  return (
    <SettingsDialog
      name="studio-make-branch" title={t('studio.branches.make.title')} description={<p>{t('studio.branches.make.about')}</p>} wide busy={busy} onClose={onClose} onSubmit={() => void submit()}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy}>{t(busy ? 'studio.branches.make.busy' : 'studio.branches.make.button')}</PrimaryButton></>}
    >
      <TextField id={`${id}-name`} label={t('studio.branches.name.label')} hint={t('studio.branches.name.hint')} autoFocus disabled={busy} {...props} onChange={(event) => { setName(event.target.value); keepUnsent(place, event.target.value === '' ? null : { name: event.target.value }); setError(null) }} data-branch-name="" />
      <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_9rem]">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-from`} className={LABEL}>{t('studio.branches.make.from')}</label>
          <select id={`${id}-from`} value={from} disabled={busy} onChange={(event) => { setFrom(event.target.value); setVersion('') }} className={SELECT} data-branch-from="">
            {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
          </select>
        </div>
        <TextField
          ref={versionField} id={`${id}-version`} label={t('studio.branches.make.version')} inputMode="numeric" autoComplete="off" placeholder={formatNumber(source.version)} value={version} disabled={busy}
          error={isVersionAsked && !isVersion ? t('studio.branches.make.versionWrong', { version: formatNumber(source.version) }) : null} onChange={(event) => setVersion(event.target.value)} data-branch-version=""
        />
      </div>
      <p className="text-label-sm text-secondary">{t('studio.branches.make.takes')}</p>
      {problem && !problem.silent && <div data-branch-refused={problem.key}><RequestError problem={problem} /></div>}
    </SettingsDialog>
  )
}

export function RenameBranchDialog({ client, params, branch, branches, isInGit, onClose, onDone }: BranchDialogProps & { branch: StudioBranch; branches: readonly StudioBranch[]; isInGit: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const { setName, asked, props } = useName(branch.name, branches.filter((one) => one.id !== branch.id))
  const [opened] = useState(branch.name)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const press = usePress(problemOf)
  const submit = async () => {
    if (busy) return
    const name = asked()
    if (name === null) return
    if (name === opened) return onClose()
    const now = press()
    setBusy(true)
    setError(null)
    try {
      const renamed = await client.call('studio.branches.rename', { params: { ...params, branchId: branch.id }, body: { name, was: opened } })
      onDone(t('studio.branches.done.renamed', { name: renamed.name }), renamed)
    } catch (caught) {
      setError(caught)
      setBusy(false)
      now.failed(caught)
    }
  }
  const problem = error === null ? null : branchProblem(error)
  return (
    <SettingsDialog
      name="studio-rename-branch" title={t('studio.branches.rename.title', { name: opened })} wide busy={busy} onClose={onClose} onSubmit={() => void submit()}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy}>{t('studio.branches.rename.button')}</PrimaryButton></>}
    >
      <TextField id={`${id}-name`} label={t('studio.branches.name.label')} hint={t(isInGit ? 'studio.branches.rename.hintGit' : 'studio.branches.name.hint')} autoFocus disabled={busy} {...props} onChange={(event) => { setName(event.target.value); setError(null) }} data-branch-name="" />
      {problem && !problem.silent && <div data-branch-refused={problem.key}><RequestError problem={problem} /></div>}
    </SettingsDialog>
  )
}

export function BranchRulesDialog({ client, params, branch, onClose, onDone }: BranchDialogProps & { branch: StudioBranch }) {
  const { t } = useTranslation()
  const [was] = useState({ protected: branch.protected, mayRelease: branch.mayRelease })
  const [rules, setRules] = useState(was)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const press = usePress(problemOf)
  const submit = async () => {
    if (busy) return
    if (rules.protected === was.protected && rules.mayRelease === was.mayRelease) return onClose()
    const now = press()
    setBusy(true)
    setError(null)
    try {
      const changed = await client.call('studio.branches.rules', { params: { ...params, branchId: branch.id }, body: { ...rules, was } })
      onDone(t('studio.branches.done.rules', { name: changed.name }), changed)
    } catch (caught) {
      setError(caught)
      setBusy(false)
      now.failed(caught)
    }
  }
  const problem = error === null ? null : branchProblem(error)
  const rule = (name: 'protected' | 'mayRelease', label: string, hint: string) => (
    <label className="flex min-w-0 items-start gap-2.5 text-label">
      <input type="checkbox" className="mt-1 size-4 shrink-0" checked={rules[name]} disabled={busy} onChange={(event) => setRules({ ...rules, [name]: event.target.checked })} data-branch-rule={name} />
      <span className="min-w-0">{label}<span className="block text-label-sm text-secondary">{hint}</span></span>
    </label>
  )
  return (
    <SettingsDialog
      name="studio-branch-rules" title={t('studio.branches.rules.title', { name: branch.name })} wide busy={busy} onClose={onClose} onSubmit={() => void submit()}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy}>{t('studio.branches.rules.button')}</PrimaryButton></>}
    >
      {rule('protected', t('studio.branches.rules.protected'), t('studio.branches.rules.protectedHint'))}
      {rule('mayRelease', t('studio.branches.rules.release'), t('studio.branches.rules.releaseHint'))}
      {problem && !problem.silent && <div data-branch-refused={problem.key}><RequestError problem={problem} /></div>}
    </SettingsDialog>
  )
}

/** Takes in a branch that is in the repository alone. It can have another name here, and has to when its own cannot be one or is taken. */
export function TakeInDialog({ client, params, outside, branches, onClose, onDone }: BranchDialogProps & { outside: StudioBranchOutside; branches: readonly StudioBranch[] }) {
  const { t } = useTranslation()
  const id = useId()
  const { setName, asked, props } = useName(outside.name, branches, outside.why === 'name' || outside.why === 'name_taken')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const once = useOnce()
  const press = usePress(problemOf)
  const submit = async () => {
    if (busy) return
    const name = asked()
    if (name === null) return
    const now = press()
    setBusy(true)
    setError(null)
    try {
      const body = { name: outside.name, ...(name !== outside.name && { as: name }) }
      const branch = await once(body, (idempotencyKey) => client.call('studio.branches.takeIn', { params, body }, { idempotencyKey }))
      onDone(t('studio.branches.done.takenIn', { name: branch.name }), branch)
    } catch (caught) {
      setError(caught)
      setBusy(false)
      now.failed(caught)
    }
  }
  const problem = error === null ? null : branchProblem(error)
  return (
    <SettingsDialog
      name="studio-take-in-branch" title={t('studio.branches.outside.dialog', { name: outside.name })} description={<p>{t('studio.branches.outside.text')}</p>} wide busy={busy} onClose={onClose} onSubmit={() => void submit()}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy}>{t(busy ? 'studio.branches.outside.busy' : 'studio.branches.outside.takeIn')}</PrimaryButton></>}
    >
      <TextField id={`${id}-name`} label={t('studio.branches.outside.nameHere')} hint={t('studio.branches.rename.hintGit')} autoFocus disabled={busy} {...props} onChange={(event) => { setName(event.target.value); setError(null) }} data-branch-name="" />
      {problem && !problem.silent && <div data-branch-refused={problem.key}><RequestError problem={problem} /></div>}
    </SettingsDialog>
  )
}

export function DeleteBranchDialog({ client, params, branch, onClose, onDone }: BranchDialogProps & { branch: StudioBranch }) {
  const { t } = useTranslation()
  const [isThereToo, setThereToo] = useState(false)
  const isInGit = branch.git !== null && branch.git.state !== 'gone'
  // what the person saw: a version that somebody saves meanwhile is not deleted with it
  const [{ version, ahead }] = useState(branch)
  const press = usePress(problemOf)
  return (
    <ConfirmDialog
      name="studio-delete-branch" title={t('studio.branches.delete.title', { name: branch.name })} confirmLabel={t('studio.branches.delete.button')} busyLabel={t('studio.branches.delete.busy')} danger describe={branchProblem} onClose={onClose}
      description={<>
        {ahead > 0 && <p className="font-medium" data-not-merged={ahead}>{t('studio.branches.delete.notMerged', { count: ahead, number: formatNumber(ahead) })}</p>}
        <p>{t('studio.branches.delete.text')}</p>
      </>}
      onConfirm={() => press().watch((async () => {
        await untilGone(client.call('studio.branches.delete', { params: { ...params, branchId: branch.id }, query: { version, ...(isInGit && isThereToo && { git: 'true' }) } }))
        onDone(t('studio.branches.done.deleted', { name: branch.name }), null)
      })())}
    >
      {isInGit && (
        <label className="flex min-w-0 items-start gap-2.5 text-label">
          <input type="checkbox" className="mt-1 size-4 shrink-0" checked={isThereToo} onChange={(event) => setThereToo(event.target.checked)} data-delete-in-git="" />
          <span className="min-w-0 wrap-anywhere">{t('studio.branches.delete.gitToo', { name: branch.git!.branch })}<span className="block text-label-sm text-secondary">{t('studio.branches.delete.gitTooHint')}</span></span>
        </label>
      )}
    </ConfirmDialog>
  )
}

/** What one of these dialogs is about. */
export type BranchAction = { do: 'make' } | { do: 'takeIn'; branch: StudioBranchOutside } | { do: 'rename' | 'rules' | 'delete'; id: string }

/** The dialog that is open. A branch that somebody deleted meanwhile closes it. */
export function BranchDialog({ action, list, here, isInGit, ...props }: BranchDialogProps & { action: BranchAction; list: StudioBranches; here: StudioBranch; isInGit: boolean }) {
  // a list that is read again behind the dialog does not take away what the person looks at
  const [first] = useState(list)
  if (action.do === 'make') return <MakeBranchDialog {...props} here={here} branches={list.branches} />
  if (action.do === 'takeIn') return <TakeInDialog {...props} outside={action.branch} branches={list.branches} />
  const branch = list.branches.find(({ id }) => id === action.id) ?? first.branches.find(({ id }) => id === action.id)
  if (!branch) return null
  if (action.do === 'rename') return <RenameBranchDialog {...props} branch={branch} branches={list.branches} isInGit={isInGit} />
  return action.do === 'rules' ? <BranchRulesDialog {...props} branch={branch} /> : <DeleteBranchDialog {...props} branch={branch} />
}
