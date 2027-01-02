/**
 * **New release** and **Change** (SCP-4): what a release or baseline is called and what it holds, planned for later or
 * frozen at once.
 *
 * - The name (unique in the project), the word the team uses (a baseline everybody agreed on, a release that ships), a
 *   day, a note, what it holds (the whole project, some features with everything under them, or some specs) and the
 *   code it stands for: a branch, tag or commit of each connected repository, or a version of uploaded code (RPO-17).
 * - What a freeze would take and warn about now is read each time the choice changes (`specs.releases.check`). Where
 *   the project says so, a warning stops the freeze; planning is never stopped.
 * - A spec or feature deleted since a planned release named it is no longer chosen, and the dialog says so.
 * - Create sends one `Idempotency-Key` per submission (`Submitter`), so a double press makes one release.
 */
import { LoadingStatus } from '../../shell/LoadingState'
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { RELEASE_KINDS, RELEASE_LIMITS, RELEASE_REF_TYPES, codeVersionTag, type CodeImport, type CreateReleaseBody, type Release, type ReleaseAnswer, type ReleaseCheck, type SpecProjectRepository } from '@nexgile/platform-client'
import { saysHalfDate } from '@nexgile/ui/half-dates'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { formatDate } from '../../format'
import { codeOf } from '../../shell/errors'
import { NotRead, useChoices, type Choices as ListOf } from '../components/choices'
import { SpecsProblemNotice } from '../components/parts'
import { BothChanged, CHANGED_MEANWHILE } from '../components/SavedMeanwhile'
import { useLiveForm } from '../edit-version'
import { allRepositories, allSpecs } from '../every-page'
import { sendUnlessSo } from '../hooks/already-so'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { Submitter } from '../submission'
import { VersionChoice } from '../uploads/VersionChoice'
import { branchMissing, emptyRelease, releaseBody, releaseFaults, problemAfterChange, releaseProblem, releaseValues, scopeOf, taggedCode, warningsOf, WARNING_KEYS, type ReleaseFault, type ReleaseProblem, type ReleaseValues } from './model'
import { holdsWords } from '../../shell/find-words'
import { compareNames } from '../by-name'

const LABEL = 'text-label-sm font-medium'
const FIELD = 'rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60'
/** The check runs this long after the last change of what the release holds. */
const CHECK_SETTLE_MS = 300
/** The name of a branch is looked up this long after the last letter. */
const BRANCH_SETTLE_MS = 500
/** The longest start of a name that the list of branches takes. */
const BRANCH_QUERY_CHARS = 100
/** Choices from which the list has a filter. */
const FILTER_FROM = 8

const KIND_CHOICES = {
  baseline: { label: 'specs.releases.kind.baseline', hint: 'specs.releases.form.baselineHint' },
  release: { label: 'specs.releases.kind.release', hint: 'specs.releases.form.releaseHint' },
} as const
const SCOPE_KEYS = { project: 'specs.releases.form.scopeProject', features: 'specs.releases.form.scopeFeatures', specs: 'specs.releases.form.scopeSpecs' } as const
export const REF_KEYS = { branch: 'specs.releases.form.branch', tag: 'specs.releases.form.tag', commit: 'specs.releases.form.commit' } as const

/** What a freeze of this scope would take and what is open in it. */
export function CheckResult({ check, problem, checking }: { check: ReleaseCheck | null; problem: ReleaseProblem | null; checking: boolean }) {
  const { t } = useTranslation()
  if (problem) return <SpecsProblemNotice problem={problem} />
  if (!check) return <p role="status" className="text-label-sm text-foreground/70">{checking ? t('specs.releases.check.checking') : ''}</p>
  const warnings = warningsOf(check)
  const secrets = check.secrets
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border bg-sunken p-3 text-label-sm" role="status" aria-busy={checking} data-release-check={check.blockedBy.length > 0 ? 'stopped' : warnings.length > 0 || secrets.documents > 0 ? 'warned' : 'clear'}>
      <p>{t('specs.releases.check.takes', { documents: t('specs.releases.counts.documents', { count: check.documents }), specs: t('specs.releases.counts.specs', { count: check.specs }) })}</p>
      {check.documents === 0 && <p className="font-medium" data-release-check-empty="">{t('specs.releases.check.nothing')}</p>}
      {warnings.length > 0 && (
        <>
          <p className="font-medium">{t(check.blockedBy.length > 0 ? 'specs.releases.check.stopped' : 'specs.releases.check.open')}</p>
          <ul className="flex list-disc flex-col gap-1 pl-5">
            {warnings.map((w) => (
              <li key={w.warning} data-release-warning={w.warning} data-release-warning-stops={w.stops}>
                {t(WARNING_KEYS[w.warning], { count: w.count })}
                {w.stops && <strong className="font-semibold"> {t('specs.releases.check.stops')}</strong>}
              </li>
            ))}
          </ul>
        </>
      )}
      {secrets.documents > 0 && (
        <>
          <p className="font-medium">{t('specs.releases.check.secretsHeading', { count: secrets.documents })}</p>
          <ul className="flex list-disc flex-col gap-1 pl-5" data-release-secrets={secrets.documents}>
            {secrets.first.map((s) => (
              <li key={s.documentId} className="wrap-anywhere">{secretPlace(t, s)}</li>
            ))}
            {secrets.documents > secrets.first.length && <li>{t('specs.releases.check.secretsMore', { count: secrets.documents - secrets.first.length })}</li>}
          </ul>
        </>
      )}
    </div>
  )
}

/** "“Requirements” of “Pay by card”, line 34: a password or key". Never the text itself: the API does not send it. */
function secretPlace(t: TFunction, s: ReleaseCheck['secrets']['first'][number]): string {
  const key = s.spec
    ? s.line ? 'specs.releases.check.secretsPlaceSpec' : 'specs.releases.check.secretsPlaceSpecNoLine'
    : s.line ? 'specs.releases.check.secretsPlace' : 'specs.releases.check.secretsPlaceNoLine'
  return t(key, { document: s.title, spec: s.spec?.title, line: s.line, kind: s.kind })
}

interface Choice {
  id: string
  title: string
}

function Choices({ label, choices: list, chosen, busy, fault, none, onChange }: { label: string; choices: ListOf<Choice>; chosen: ReadonlySet<string>; busy: boolean; fault: ReleaseFault | undefined; none: string; onChange(next: ReadonlySet<string>): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [filter, setFilter] = useState('')
  const choices = list.items
  // what was chosen before stays chosen, also when nobody sees it now
  const count = <span className="text-label-sm text-foreground/70" aria-live="polite">{t('specs.releases.form.chosen', { count: chosen.size })}</span>
  if (list.problem) return <div className="flex flex-col items-start gap-2" data-release-choices="missing">{chosen.size > 0 && count}<NotRead choices={list} /></div>
  if (choices === null) return <LoadingStatus>{t('specs.releases.form.loadingChoices')}</LoadingStatus>
  if (choices.length === 0) return <p className="text-label-sm text-foreground/70">{none}</p>
  const shown = choices.filter((c) => holdsWords(filter, c.title))
  return (
    <fieldset className="flex min-w-0 flex-col gap-2 border-l-2 border-border pl-3" aria-describedby={fault ? `${id}-fault` : undefined} data-release-choices={fault ? 'faulty' : ''}>
      <legend className="sr-only">{label}</legend>
      <div className="flex flex-wrap items-center gap-2">
        {choices.length >= FILTER_FROM && <input type="search" value={filter} disabled={busy} onChange={(event) => setFilter(event.target.value)} aria-label={t('specs.releases.form.filter')} placeholder={t('specs.releases.form.filter')} className={`${FIELD} h-8 min-w-0 flex-1`} data-release-choices-filter="" />}
        {count}
      </div>
      <ul className="flex max-h-52 min-w-0 flex-col gap-1 overflow-y-auto pr-1">
        {shown.map((c) => (
          <li key={c.id}>
            <label className="flex min-w-0 items-start gap-2 text-label-sm">
              <input
                type="checkbox"
                className="mt-1 size-4 shrink-0"
                checked={chosen.has(c.id)}
                disabled={busy}
                onChange={(event) => {
                  const next = new Set(chosen)
                  if (event.target.checked) next.add(c.id)
                  else next.delete(c.id)
                  onChange(next)
                }}
                data-release-choice={c.id}
              />
              <span className="min-w-0 wrap-anywhere">{c.title}</span>
            </label>
          </li>
        ))}
        {shown.length === 0 && <li className="text-label-sm text-foreground/70">{t('specs.releases.form.noMatch')}</li>}
      </ul>
      {fault && <p id={`${id}-fault`} className="text-label-sm text-destructive">{t(fault.key, fault.values)}</p>}
    </fieldset>
  )
}

/** A repository a release can name, and the upload it is made of when it is on no Git host. */
type CodeChoice = SpecProjectRepository & { upload?: CodeImport }

/** The project's repositories of a Git host, and the uploads that have a version. An imported database is in no release. */
function codeChoices(repositories: readonly SpecProjectRepository[], imports: readonly CodeImport[]): CodeChoice[] {
  return repositories.flatMap((r) => {
    if (r.provider !== 'import') return [r]
    const upload = imports.find((i) => i.kind === 'archive' && i.repositoryId === r.id && i.current !== null)
    return upload ? [{ ...r, upload }] : []
  })
}

/**
 * Says that the repository has no branch of this name, since a frozen release keeps a typing mistake for good. It stops nothing:
 * the branch may be made later, and nothing is said when the Git host does not answer.
 */
function BranchMissing({ orgId, repositoryId, name, client }: { orgId: string; repositoryId: string; name: string; client: SpecsClient }) {
  const { t } = useTranslation()
  const [missing, setMissing] = useState<string | null>(null)
  const wanted = name.trim()
  useEffect(() => {
    if (wanted === '' || wanted.length > BRANCH_QUERY_CHARS) return undefined
    let alive = true
    const timer = setTimeout(() => {
      client.call('repositories.branches.list', { params: { orgId, repositoryId }, query: { query: wanted, limit: 100 } }).then(
        (page) => alive && setMissing(branchMissing(page, wanted) ? wanted : null),
        () => alive && setMissing(null),
      )
    }, BRANCH_SETTLE_MS)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [client, orgId, repositoryId, wanted])
  return (
    <p role="status" className="basis-full text-label-sm text-foreground/70 empty:hidden" data-release-branch-missing="">
      {missing === wanted && wanted !== '' ? t('specs.releases.form.branchMissing') : ''}
    </p>
  )
}

function Repositories({ orgId, projectId, client, repositories, values, busy, faults, missing, onChange }: { orgId: string; projectId: string; client: SpecsClient; repositories: readonly CodeChoice[]; values: ReleaseValues; busy: boolean; missing: NonNullable<ReleaseCheck['codeMissing']>; faults: readonly ReleaseFault[]; onChange(next: ReleaseValues['repositories']): void }) {
  const { t } = useTranslation()
  const id = useId()
  const set = (repositoryId: string, value: { refType: (typeof RELEASE_REF_TYPES)[number]; ref: string } | null) => {
    const next = new Map(values.repositories)
    if (value) next.set(repositoryId, value)
    else next.delete(repositoryId)
    onChange(next)
  }
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" data-release-repositories="">
      <legend className={`${LABEL} mb-1`}>{t('specs.releases.form.code')}</legend>
      <p className="text-label-sm text-foreground/70">{t('specs.releases.form.codeHint')}</p>
      {repositories.map((r) => {
        const value = values.repositories.get(r.id)
        const fault = faults.find((f) => f.repositoryId === r.id)
        return (
          <div key={r.id} className="flex min-w-0 flex-col gap-1.5" data-release-repository={r.id}>
            <label className="flex min-w-0 items-start gap-2 text-label-sm">
              <input type="checkbox" className="mt-1 size-4 shrink-0" checked={value !== undefined} disabled={busy} onChange={(event) => set(r.id, !event.target.checked ? null : r.upload ? { refType: 'tag', ref: codeVersionTag(r.upload.current!.number) } : { refType: 'branch', ref: r.defaultBranch ?? '' })} />
              <span className="min-w-0 wrap-anywhere">{r.upload ? r.upload.name : r.fullName}</span>
            </label>
            {value && r.upload && <VersionChoice orgId={orgId} projectId={projectId} item={r.upload} value={value.ref} disabled={busy} className={`${FIELD} h-9 min-w-0 max-w-full`} client={client} onPick={(ref) => set(r.id, { refType: 'tag', ref })} />}
            {value && !r.upload && (
              <div className="flex min-w-0 flex-wrap gap-2 pl-6">
                <select className={`${FIELD} h-9`} value={value.refType} disabled={busy} aria-label={t('specs.releases.form.refType', { repository: r.fullName })} onChange={(event) => set(r.id, { refType: event.target.value as (typeof RELEASE_REF_TYPES)[number], ref: '' })} data-release-ref-type="">
                  {RELEASE_REF_TYPES.map((type) => <option key={type} value={type}>{t(REF_KEYS[type])}</option>)}
                </select>
                <input
                  className={`${FIELD} h-9 min-w-0 flex-1 basis-40 font-mono ${fault ? 'border-destructive' : ''}`}
                  value={value.ref}
                  disabled={busy}
                  maxLength={RELEASE_LIMITS.refChars + 20}
                  autoComplete="off"
                  spellCheck={false}
                  aria-label={t('specs.releases.form.ref', { repository: r.fullName })}
                  aria-invalid={fault ? true : undefined}
                  aria-describedby={fault ? `${id}-${r.id}` : undefined}
                  onChange={(event) => set(r.id, { ...value, ref: event.target.value })}
                  data-release-ref=""
                />
                {fault && <p id={`${id}-${r.id}`} className="basis-full text-label-sm text-destructive">{t(fault.key)}</p>}
                {value.refType === 'branch' && !fault && <BranchMissing orgId={orgId} repositoryId={r.gitRepositoryId} name={value.ref} client={client} />}
                {value.refType !== 'branch' && !fault && (
                  <p role="status" className="basis-full text-label-sm text-foreground/70 empty:hidden" data-release-code-missing="">
                    {missing.some((m) => m.repositoryId === r.id && m.refType === value.refType && m.ref === value.ref.trim()) ? t(value.refType === 'tag' ? 'specs.releases.form.tagMissing' : 'specs.releases.form.commitMissing') : ''}
                  </p>
                )}
              </div>
            )}
          </div>
        )
      })}
    </fieldset>
  )
}

export interface ReleaseFormProps {
  orgId: string
  projectId: string
  client: SpecsClient
  /** The planned release to change; absent: a new one. */
  release?: Release
  /** Somebody else was faster: the page reads the release again. */
  onStale?(): void
  onClose(): void
  onSaved(answer: ReleaseAnswer): void
}

const valuesOf = (release: Release | undefined): ReleaseValues => (release ? releaseValues(release) : emptyRelease())

export function ReleaseForm({ orgId, projectId, client, release, onStale, onClose, onSaved }: ReleaseFormProps) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const { values, setValues, theirs } = useLiveForm(release, valuesOf)
  const [touched, setTouched] = useState(false)
  const [refused, setRefused] = useState(0)
  const [busy, setBusy] = useState<'plan' | 'freeze' | null>(null)
  const [problem, setProblem] = useState<ReleaseProblem | null>(null)
  const [dropped, setDropped] = useState(0)
  const [check, setCheck] = useState<{ value: ReleaseCheck | null; problem: ReleaseProblem | null; checking: boolean }>({ value: null, problem: null, checking: true })
  const features = useChoices<Choice>('features', useCallback(async () => {
    const list = await client.call('specs.projectDocs.list', { params: { orgId, projectId }, query: { kind: 'feature' } })
    return list.items.map((d) => ({ id: d.id, title: d.title })).sort((a, b) => compareNames(a.title, b.title))
  }, [client, orgId, projectId]))
  // read now and to its end: the list that other pages keep can be from an hour ago, or not further than its first hundred
  const specs = useChoices<Choice>('specs', useCallback(async () => (await allSpecs(client, { orgId, projectId })).map((s) => ({ id: s.id, title: s.title })), [client, orgId, projectId]))
  const code = useChoices<CodeChoice>('repositories', useCallback(async () => {
    const items = await allRepositories(client, { orgId, projectId })
    const imports = items.some((r) => r.provider === 'import') ? (await client.call('specs.codeImports.list', { params: { orgId, projectId } })).items : []
    return codeChoices(items, imports)
  }, [client, orgId, projectId]))
  const repositories = code.items
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])

  // a planned release can name a spec or a feature that was deleted since: it cannot be shown, so it is no longer chosen.
  // A list that could not be read says nothing of the kind: all that was chosen stays
  const pruned = useRef(!release)
  useEffect(() => {
    if (pruned.current || !release) return
    const list = release.scope.type === 'features' ? features.items : release.scope.type === 'specs' ? specs.items : []
    if (list === null) return
    pruned.current = true
    if (release.scope.type === 'project') return
    const live = new Set(list.map((c) => c.id))
    const named = release.scope.type === 'features' ? release.scope.featureIds : release.scope.specIds
    const gone = named.filter((one) => !live.has(one)).length
    if (gone === 0) return
    setDropped(gone)
    setValues((v) => (release.scope.type === 'features' ? { ...v, featureIds: new Set([...v.featureIds].filter((one) => live.has(one))) } : { ...v, specIds: new Set([...v.specIds].filter((one) => live.has(one))) }))
  }, [features.items, release, specs.items, setValues])

  // what a freeze of this choice would take, now
  const scope = JSON.stringify(scopeOf(values))
  // a tag or a commit is looked up with it; a branch says so itself (BranchMissing)
  const tags = JSON.stringify(taggedCode(values, (repositories ?? []).filter((r) => !r.upload)))
  const scopeEmpty = values.scope === 'features' ? values.featureIds.size === 0 : values.scope === 'specs' ? values.specIds.size === 0 : false
  useEffect(() => {
    if (scopeEmpty) {
      setCheck({ value: null, problem: null, checking: false })
      return
    }
    let live = true
    setCheck((c) => ({ ...c, problem: null, checking: true }))
    const timer = setTimeout(() => {
      client.call('specs.releases.check', { params: { orgId, projectId }, body: { scope: JSON.parse(scope), ...(tags !== '[]' && { repositories: JSON.parse(tags) }) } }).then(
        (value) => live && setCheck({ value, problem: null, checking: false }),
        (error) => live && setCheck({ value: null, problem: releaseProblem(error), checking: false }),
      )
    }, CHECK_SETTLE_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [client, tags, orgId, projectId, scope, scopeEmpty])

  const submitter = useMemo(() => new Submitter<CreateReleaseBody, ReleaseAnswer>((body, idempotencyKey) => client.call('specs.releases.create', { params: { orgId, projectId }, body }, { idempotencyKey })), [client, orgId, projectId])
  const sending = useRef(false)
  const faults = touched ? releaseFaults(values) : []
  const fault = (field: ReleaseFault['field']) => faults.find((f) => f.field === field && !f.repositoryId)
  const nameFault = fault('name')
  const nameError = nameFault ? t(nameFault.key, nameFault.values) : problem?.field === 'name' ? t(problem.key, problem.values) : undefined
  const nameTaken = problem?.field === 'name' && busy === null
  // a refused form takes the reader to the first field that needs a change
  useEffect(() => {
    if (refused === 0 && !nameTaken) return
    document.getElementById(`${id}-name`)?.closest('form')?.querySelector<HTMLElement>('[aria-invalid="true"], [data-release-choices="faulty"] input')?.focus()
  }, [id, nameTaken, refused])
  const blocked = (check.value?.blockedBy.length ?? 0) > 0 || check.value?.documents === 0

  async function submit(freeze: boolean) {
    if (sending.current) return
    setTouched(true)
    setProblem(null)
    if (releaseFaults(values).length > 0) {
      setRefused((n) => n + 1)
      return
    }
    sending.current = true
    setBusy(freeze ? 'freeze' : 'plan')
    try {
      if (release) {
        const params = { orgId, releaseId: release.id }
        const body = releaseBody(values)
        onSaved(await sendUnlessSo(body, () => client.call('specs.releases.update', { params, body: { version: release.version, ...body } }), () => client.call('specs.releases.get', { params })))
        return
      }
      const outcome = await submitter.submit({ ...releaseBody(values), ...(freeze ? { freeze: true } : {}) })
      if (!open.current) return
      if (outcome.kind === 'done') onSaved(outcome.value)
      else if (outcome.kind === 'failed') setProblem(releaseProblem(outcome.error))
    } catch (error) {
      const isChanged = codeOf(error) === 'version_conflict'
      if (open.current) setProblem(isChanged ? CHANGED_MEANWHILE : releaseProblem(error))
      if (isChanged) onStale?.()
    } finally {
      sending.current = false
      if (open.current) setBusy(null)
    }
  }

  const running = busy !== null
  const repositoryName = (one: string) => {
    const found = repositories?.find((r) => r.id === one)
    return found?.upload?.name ?? found?.fullName ?? ''
  }
  const scopeWords = (of: Release['scope']): string => {
    const [ids, choices] = of.type === 'features' ? [of.featureIds, features.items] : of.type === 'specs' ? [of.specIds, specs.items] : [[], null]
    return [t(SCOPE_KEYS[of.type]), ...ids.map((one) => choices?.find((c) => c.id === one)?.title ?? '')].filter(Boolean).join('\n')
  }
  const radio = (name: string, checked: boolean, label: ReactNode, onPick: () => void, data: Record<string, string>, hint?: string) => (
    <label className="flex min-w-0 items-start gap-2 text-label-sm">
      <input type="radio" name={`${id}-${name}`} className="mt-1 size-4 shrink-0" checked={checked} disabled={running} onChange={onPick} {...data} />
      <span className="flex min-w-0 flex-col">
        <span className="font-medium">{label}</span>
        {hint && <span className="text-foreground/70">{hint}</span>}
      </span>
    </label>
  )
  return (
    <SettingsDialog
      name={release ? 'change-release' : 'new-release'}
      title={release ? t('specs.releases.form.changeTitle') : t('specs.releases.form.title')}
      description={release ? undefined : <p>{t('specs.releases.form.intro')}</p>}
      busy={running}
      wide="lg"
      onClose={onClose}
      onSubmit={(event: FormEvent) => {
        event.preventDefault()
        // Enter plans; freezing cannot be taken back, so it takes its own button
        void submit(false)
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={running}>{t('specs.project.cancel')}</SecondaryButton>
          {release ? (
            <PrimaryButton type="submit" disabled={running} aria-disabled={running} data-release-save="">{running ? t('specs.releases.form.saving') : t('specs.releases.form.save')}</PrimaryButton>
          ) : (
            <>
              <SecondaryButton type="submit" disabled={running} aria-disabled={running} data-release-plan="">{busy === 'plan' ? t('specs.releases.form.planning') : t('specs.releases.form.plan')}</SecondaryButton>
              <PrimaryButton onClick={(event) => void (!saysHalfDate(event.currentTarget.form) && submit(true))} disabled={running || blocked} aria-disabled={running || blocked} data-release-freeze-now="">{busy === 'freeze' ? t('specs.releases.freeze.busy') : t('specs.releases.form.freeze')}</PrimaryButton>
            </>
          )}
        </>
      }
    >
      <TextField id={`${id}-name`} label={t('specs.releases.form.name')} hint={t('specs.releases.form.nameHint')} value={values.name} error={nameError} disabled={running} maxLength={RELEASE_LIMITS.nameChars + 20} autoComplete="off" autoFocus onChange={(event) => { setValues((v) => ({ ...v, name: event.target.value })); setProblem((was) => problemAfterChange(was, 'name')) }} data-release-name-input="" />
      <fieldset className="flex flex-col gap-2">
        <legend className={`${LABEL} mb-1`}>{t('specs.releases.form.kind')}</legend>
        {RELEASE_KINDS.map((kind) => <div key={kind}>{radio('kind', values.kind === kind, t(KIND_CHOICES[kind].label), () => setValues((v) => ({ ...v, kind })), { 'data-release-kind-input': kind }, t(KIND_CHOICES[kind].hint))}</div>)}
      </fieldset>
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className={`${LABEL} mb-1`}>{t('specs.releases.form.scope')}</legend>
        {(['project', 'features', 'specs'] as const).map((s) => (
          <div key={s} className="flex min-w-0 flex-col gap-2">
            {radio('scope', values.scope === s, t(SCOPE_KEYS[s]), () => setValues((v) => ({ ...v, scope: s })), { 'data-release-scope-input': s })}
            {values.scope === s && s === 'features' && <Choices label={t(SCOPE_KEYS.features)} choices={features} chosen={values.featureIds} busy={running} fault={fault('scope')} none={t('specs.releases.form.noFeatures')} onChange={(featureIds) => setValues((v) => ({ ...v, featureIds }))} />}
            {values.scope === s && s === 'specs' && <Choices label={t(SCOPE_KEYS.specs)} choices={specs} chosen={values.specIds} busy={running} fault={fault('scope')} none={t('specs.releases.form.noSpecs')} onChange={(specIds) => setValues((v) => ({ ...v, specIds }))} />}
          </div>
        ))}
        {dropped > 0 && <p role="status" className="text-label-sm" data-release-dropped="">{t('specs.releases.form.dropped', { count: dropped })}</p>}
      </fieldset>
      {!scopeEmpty && <CheckResult check={check.value} problem={check.problem} checking={check.checking} />}
      <div className="flex max-w-60 flex-col gap-1.5">
        <label htmlFor={`${id}-date`} className={LABEL}>{t('specs.releases.form.date')}</label>
        <input id={`${id}-date`} type="date" className={`${FIELD} h-9`} value={values.date} disabled={running} onChange={(event) => setValues((v) => ({ ...v, date: event.target.value }))} data-release-date-input="" />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-note`} className={LABEL}>{t('specs.releases.form.note')}</label>
        <textarea id={`${id}-note`} rows={3} className={`${FIELD} py-1.5 ${fault('note') ? 'border-destructive' : ''}`} value={values.note} disabled={running} aria-invalid={fault('note') ? true : undefined} aria-describedby={fault('note') ? `${id}-note-fault` : undefined} onChange={(event) => setValues((v) => ({ ...v, note: event.target.value }))} data-release-note-input="" />
        {fault('note') && <p id={`${id}-note-fault`} className="text-label-sm text-destructive">{t(fault('note')!.key, fault('note')!.values)}</p>}
      </div>
      <NotRead choices={code} />
      {repositories !== null && repositories.length > 0 && <Repositories orgId={orgId} projectId={projectId} client={client} repositories={repositories} values={values} busy={running} faults={faults} missing={check.value?.codeMissing ?? []} onChange={(next) => setValues((v) => ({ ...v, repositories: next }))} />}
      {fault('repositories') && <p role="alert" className="text-label-sm text-destructive">{t(fault('repositories')!.key, fault('repositories')!.values)}</p>}
      <BothChanged
        fields={[
          theirs.name !== undefined && [t('specs.releases.form.name'), theirs.name],
          theirs.kind !== undefined && [t('specs.releases.form.kind'), t(KIND_CHOICES[theirs.kind].label)],
          release !== undefined && (theirs.scope ?? theirs.featureIds ?? theirs.specIds) !== undefined && [t('specs.releases.form.scope'), scopeWords(release.scope)],
          theirs.date !== undefined && [t('specs.releases.form.date'), theirs.date && formatDate(`${theirs.date}T00:00:00Z`, { timeZone: 'UTC', locale: i18n.language })],
          theirs.note !== undefined && [t('specs.releases.form.note'), theirs.note],
          theirs.repositories !== undefined && [t('specs.releases.form.code'), [...theirs.repositories].map(([one, { ref }]) => `${repositoryName(one)} ${ref}`.trim()).join('\n')],
        ]}
      />
      {problem && problem.field !== 'name' && <SpecsProblemNotice problem={problem} />}
    </SettingsDialog>
  )
}
