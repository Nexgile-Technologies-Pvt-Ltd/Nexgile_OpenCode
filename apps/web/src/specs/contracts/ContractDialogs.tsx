/**
 * The dialogs of a spec's API contracts (DSI-1): add one (a file or pasted text, an API file of a connected
 * repository, or a small file to start from), replace its text with a file, rename it, say which repository file it is
 * compared with, and delete it. Values stay after a failure; a new contract is sent with one `Idempotency-Key` per
 * submission (`Submitter`), so a double click or a retry makes one.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { CreateContractBody, SpecContract, SpecProjectRepository, UpdateContractBody } from '@nexgile/platform-client'
import { contractNameFor, sniffContractFormat, type ContractFormat } from '@nexgile/spec-model/contracts/files'
import { unlessGone } from '../specs-errors'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useOpened } from '../../shell/opened'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { NotRead, useChoices, type Choices } from '../components/choices'
import { SpecsProblemNotice } from '../components/parts'
import { BothChanged, useOpenedWith } from '../components/SavedMeanwhile'
import { hostedRepositories } from '../database/model'
import { allRepositories } from '../every-page'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { Submitter } from '../submission'
import { contractProblem, fieldWords, nameFault, nameOfFile, nameOfPicked, pathFault, readPickedFile, type ContractRequestProblem } from './model'

const FIELD = 'h-9 w-full rounded-md border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent'
const FILE_INPUT = 'w-full text-label-sm file:mr-3 file:rounded-md file:border file:border-border file:bg-background file:px-3 file:py-1.5'
const ACCEPT = '.yaml,.yml,.json,application/yaml,application/json'
/** A name or path typed past its limit still shows, so its fault can be said. */
const NAME_INPUT_MAX = 160
const PATH_INPUT_MAX = 500
/** The largest text the box shows; a longer file is sent as it is and only named. */
const PASTE_MAX_CHARS = 200_000

function useOpen(): { readonly current: boolean } {
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  return open
}

/** The project's connected repositories, those that left their installation without. */
const useRepositories = (client: SpecsClient, orgId: string, projectId: string): Choices<SpecProjectRepository> =>
  useChoices('repositories', useCallback(async () => hostedRepositories(await allRepositories(client, { orgId, projectId })).filter((r) => !r.removed), [client, orgId, projectId]))

function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error: string | null; children(attrs: { id: string; 'aria-invalid'?: true; 'aria-describedby'?: string }): ReactNode }) {
  const described = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(' ')
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-label-sm font-medium">{label}</label>
      {children({ id, ...(error ? { 'aria-invalid': true as const } : {}), ...(described ? { 'aria-describedby': described } : {}) })}
      {hint && <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{hint}</p>}
      {error && <p id={`${id}-error`} className="text-label-sm text-destructive" data-contract-field-error="">{error}</p>}
    </div>
  )
}

function NameField({ id, value, error, busy, autoFocus = false, onChange }: { id: string; value: string; error: string | null; busy: boolean; autoFocus?: boolean; onChange(value: string): void }) {
  const { t } = useTranslation()
  return (
    <Field id={id} label={t('specs.contracts.name.label')} hint={t('specs.contracts.name.hint')} error={error}>
      {(attrs) => (
        <input {...attrs} name="name" autoFocus={autoFocus} autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={NAME_INPUT_MAX} value={value} disabled={busy} onChange={(event) => onChange(event.target.value)} className={`${FIELD} font-mono ${error ? 'border-destructive' : 'border-border'}`} data-contract-name="" />
      )}
    </Field>
  )
}

export interface RepositoryFileValue {
  repositoryId: string
  path: string
}

function RepositoryFileFields({ id, repositories, value, error, busy, onChange }: { id: string; repositories: readonly SpecProjectRepository[]; value: RepositoryFileValue; error: string | null; busy: boolean; onChange(value: RepositoryFileValue): void }) {
  const { t } = useTranslation()
  return (
    <>
      <Field id={`${id}-repository`} label={t('specs.contracts.path.repository')} error={null}>
        {(attrs) => (
          <select {...attrs} value={value.repositoryId} disabled={busy} onChange={(event) => onChange({ ...value, repositoryId: event.target.value })} className="h-9 w-full rounded-md border border-border bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent" data-contract-repository="">
            {repositories.map((r) => <option key={r.id} value={r.id}>{r.fullName}</option>)}
          </select>
        )}
      </Field>
      <Field id={`${id}-path`} label={t('specs.contracts.path.label')} hint={t('specs.contracts.path.hint')} error={error}>
        {(attrs) => (
          <input {...attrs} name="path" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={PATH_INPUT_MAX} placeholder={t('specs.contracts.path.placeholder')} value={value.path} disabled={busy} onChange={(event) => onChange({ ...value, path: event.target.value })} className={`${FIELD} font-mono ${error ? 'border-destructive' : 'border-border'}`} data-contract-path="" />
        )}
      </Field>
    </>
  )
}

const wordsOfProblem = (problem: ContractRequestProblem | null, field: ContractRequestProblem['field'], t: (key: string, values?: Record<string, unknown>) => string): string | null => (problem && problem.field === field ? t(problem.key, problem.values) : null)
/** A problem that has no field of the form to stand under. */
const formProblem = (problem: ContractRequestProblem | null) => (problem && problem.field === undefined ? { ...problem, field: undefined } : null)

// ── a new contract ──────────────────────────────────────────────────────────

type Way = 'file' | 'repository' | 'start'

export interface AddContractDialogProps {
  client: SpecsClient
  orgId: string
  projectId: string
  spec: { id: string; title: string }
  /** The names the spec's contracts have, to suggest one that is free. */
  taken: readonly string[]
  onClose(): void
  onAdded(contract: SpecContract): void
}

export function AddContractDialog({ client, orgId, projectId, spec, taken, onClose, onAdded }: AddContractDialogProps) {
  const { t } = useTranslation()
  const id = useId()
  const open = useOpen()
  const choices = useRepositories(client, orgId, projectId)
  const repositories = choices.items
  const [way, setWay] = useState<Way>('file')
  const [format, setFormat] = useState<ContractFormat>('openapi')
  const [name, setName] = useState('')
  const [named, setNamed] = useState(false)
  const [picked, setPicked] = useState<{ name: string; text: string } | null>(null)
  const [pasted, setPasted] = useState('')
  const [file, setFile] = useState<RepositoryFileValue>({ repositoryId: '', path: '' })
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ContractRequestProblem | null>(null)
  const submitter = useMemo(
    () => new Submitter<CreateContractBody, SpecContract>((body, idempotencyKey) => client.call('specs.contracts.create', { params: { orgId, specId: spec.id }, body }, { idempotencyKey })),
    [client, orgId, spec.id],
  )
  const text = picked?.text ?? pasted
  const repositoryId = file.repositoryId || repositories?.[0]?.id || ''

  /** The name that fits what was chosen, until the person writes one. */
  const suggested = useMemo(() => {
    const lower = new Set(taken.map((one) => one.toLowerCase()))
    const free = (wanted: string) => {
      if (wanted === '' || !lower.has(wanted.toLowerCase())) return wanted
      const dot = /\.(?:openapi|asyncapi)?\.?(?:yaml|yml|json)$/.exec(wanted)?.index ?? wanted.lastIndexOf('.')
      for (let n = 2; n < 20; n++) {
        const next = `${wanted.slice(0, dot)}-${n}${wanted.slice(dot)}`
        if (!lower.has(next.toLowerCase())) return next
      }
      return wanted
    }
    if (way === 'file' && picked) return free(nameOfPicked(picked, spec.title))
    if (way === 'repository') return free(nameOfFile(file.path))
    const kind = way === 'start' ? format : (sniffContractFormat(text) ?? 'openapi')
    return free(contractNameFor(spec.title, kind, way === 'file' && /^\s*\{/.test(text) ? 'json' : 'yaml'))
  }, [file.path, format, picked, spec.title, taken, text, way])
  const value = named ? name : suggested

  const faults = {
    name: nameFault(value),
    path: way === 'repository' ? pathFault(file.path) : null,
    text: way === 'file' && text === '' ? 'specs.contracts.add.textRequired' : null,
  }
  const errorOf = (field: 'name' | 'path' | 'text') => {
    const words = fieldWords(field, touched ? faults[field] : null, problem)
    return words && t(words.key, words.values)
  }

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const chosen = event.target.files?.[0]
    setProblem(null)
    if (!chosen) {
      setPicked(null)
      return
    }
    const read = await readPickedFile(chosen)
    if (!open.current) return
    if (read.ok) setPicked({ name: chosen.name, text: read.text })
    else {
      setPicked(null)
      event.target.value = ''
      setProblem({ key: read.key, values: read.values, field: 'text' })
    }
  }

  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (submitter.busy) return
    setTouched(true)
    if (faults.name || faults.path || faults.text) return
    setBusy(true)
    setProblem(null)
    const outcome = await submitter.submit({
      name: value.trim(),
      ...(way === 'file' ? { text } : way === 'repository' ? { repository: { repositoryId, path: file.path.trim() } } : { format }),
    })
    if (!open.current) return
    setBusy(false)
    if (outcome.kind === 'done') onAdded(outcome.value)
    else if (outcome.kind === 'failed') setProblem(contractProblem(outcome.error))
  }

  const ways: Way[] = repositories && repositories.length > 0 ? ['file', 'repository', 'start'] : ['file', 'start']
  const failed = formProblem(problem)
  return (
    <SettingsDialog
      name="add-contract"
      title={t('specs.contracts.add.title')}
      description={t('specs.contracts.add.intro')}
      busy={busy}
      wide
      scrollBody
      onClose={onClose}
      onSubmit={(event) => void submit(event)}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-contract-add="">{busy ? t('specs.contracts.add.adding') : t('specs.contracts.add.submit')}</PrimaryButton>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 text-label-sm font-medium">{t('specs.contracts.add.from')}</legend>
          {ways.map((one) => (
            <label key={one} className="flex items-start gap-2 text-label-sm">
              <input
                type="radio"
                name={`${id}-way`}
                className="mt-0.5"
                checked={way === one}
                disabled={busy}
                onChange={() => {
                  setWay(one)
                  setTouched(false)
                  setProblem(null)
                }}
                data-contract-way={one}
              />
              <span>
                {t(`specs.contracts.add.way.${one}`)}
                <span className="block text-foreground/70">{t(`specs.contracts.add.hint.${one}`)}</span>
              </span>
            </label>
          ))}
          <NotRead choices={choices} />
        </fieldset>
        {way === 'file' && (
          <>
            <Field id={`${id}-file`} label={t('specs.contracts.add.file')} error={null}>
              {(attrs) => <input {...attrs} type="file" accept={ACCEPT} disabled={busy} onChange={(event) => void choose(event)} className={FILE_INPUT} data-contract-file="" />}
            </Field>
            {picked ? (
              <p className="break-words text-label-sm" role="status" data-contract-picked={picked.name}>
                {t('specs.contracts.add.picked', { name: picked.name, count: picked.text.split('\n').length })}
              </p>
            ) : (
              <Field id={`${id}-text`} label={t('specs.contracts.add.paste')} error={errorOf('text')}>
                {(attrs) => (
                  <textarea {...attrs} dir="ltr" rows={6} maxLength={PASTE_MAX_CHARS} spellCheck={false} autoCapitalize="none" value={pasted} disabled={busy} onChange={(event) => { setPasted(event.target.value); if (problem?.field === 'text') setProblem(null) }} className={`w-full rounded-md border bg-background px-3 py-2 font-mono text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${errorOf('text') ? 'border-destructive' : 'border-border'}`} data-contract-text="" />
                )}
              </Field>
            )}
          </>
        )}
        {way === 'repository' && repositories && <RepositoryFileFields id={id} repositories={repositories} value={{ ...file, repositoryId }} error={errorOf('path')} busy={busy} onChange={setFile} />}
        {way === 'start' && (
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1 text-label-sm font-medium">{t('specs.contracts.add.format')}</legend>
            {(['openapi', 'asyncapi'] as const).map((one) => (
              <label key={one} className="flex items-start gap-2 text-label-sm">
                <input type="radio" name={`${id}-format`} className="mt-0.5" checked={format === one} disabled={busy} onChange={() => setFormat(one)} data-contract-format={one} />
                {t(`specs.contracts.add.formats.${one}`)}
              </label>
            ))}
          </fieldset>
        )}
        <NameField
          id={`${id}-name`}
          value={value}
          error={errorOf('name')}
          busy={busy}
          onChange={(next) => {
            setNamed(true)
            setName(next)
            if (problem?.field === 'name') setProblem(null)
          }}
        />
        <SpecsProblemNotice problem={failed} onRetry={failed?.retryable ? () => void submit() : undefined} retrying={busy} />
      </div>
    </SettingsDialog>
  )
}

// ── changing one ────────────────────────────────────────────────────────────

interface ContractDialogProps {
  client: SpecsClient
  orgId: string
  contract: SpecContract
  onClose(): void
}

/** A small form over one contract: `send` answers when it is done, or says what is wrong. */
function ContractForm({ name, title, description, submitLabel, busyLabel, disabled = false, faults, send, onClose, children }: {
  name: string
  title: string
  description?: ReactNode
  submitLabel: string
  busyLabel: string
  disabled?: boolean
  /** True when a value cannot be sent. */
  faults: boolean
  send(): Promise<void>
  onClose(): void
  children(state: { busy: boolean; touched: boolean; problem: ContractRequestProblem | null; clear(): void }): ReactNode
}) {
  const { t } = useTranslation()
  const open = useOpen()
  const sending = useRef(false)
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ContractRequestProblem | null>(null)
  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (sending.current || disabled) return
    setTouched(true)
    if (faults) return
    sending.current = true
    setBusy(true)
    setProblem(null)
    try {
      await send()
    } catch (error) {
      if (open.current) setProblem(contractProblem(error))
    } finally {
      sending.current = false
      if (open.current) setBusy(false)
    }
  }
  const failed = formProblem(problem)
  return (
    <SettingsDialog
      name={name}
      title={title}
      description={description}
      busy={busy}
      wide
      onClose={onClose}
      onSubmit={(event) => void submit(event)}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || disabled} aria-disabled={busy || disabled} data-contract-submit="">{busy ? busyLabel : submitLabel}</PrimaryButton>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {children({ busy, touched, problem, clear: () => setProblem(null) })}
        <SpecsProblemNotice problem={failed} onRetry={failed?.retryable ? () => void submit() : undefined} retrying={busy} />
      </div>
    </SettingsDialog>
  )
}

/** Saves the name or the file. What somebody else wrote there meanwhile is not replaced: `heard` takes what stands there now, and the form shows it. */
async function changeContract({ client, orgId, contract }: Pick<ContractDialogProps, 'client' | 'orgId' | 'contract'>, body: UpdateContractBody, heard: (error: unknown) => boolean): Promise<SpecContract> {
  try {
    return await client.call('specs.contracts.update', { params: { orgId, documentId: contract.id }, body })
  } catch (error) {
    heard(error)
    throw error
  }
}

export function RenameContractDialog({ client, orgId, contract, onClose, onChanged }: ContractDialogProps & { onChanged(contract: SpecContract): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [name, setName] = useState(contract.name)
  const fault = nameFault(name)
  const { opened, theirs, heard } = useOpened({ name: contract.name })
  return (
    <ContractForm
      name="rename-contract"
      title={t('specs.contracts.rename.title')}
      submitLabel={t('specs.contracts.rename.submit')}
      busyLabel={t('specs.contracts.saving')}
      disabled={name.trim() === opened.name}
      faults={fault !== null}
      send={() => changeContract({ client, orgId, contract }, { name: name.trim(), was: opened }, heard).then(onChanged)}
      onClose={onClose}
    >
      {({ busy, touched, problem, clear }) => (
        <>
          <NameField
            id={`${id}-name`}
            value={name}
            error={touched && fault ? t(fault) : wordsOfProblem(problem, 'name', t)}
            busy={busy}
            autoFocus
            onChange={(next) => {
              setName(next)
              clear()
            }}
          />
          {theirs?.name !== undefined && <BothChanged fields={[[t('specs.contracts.name.label'), theirs.name]]} />}
        </>
      )}
    </ContractForm>
  )
}

/** Which API file of a connected repository the contract is compared with (the Changes view, and the drift check). */
export function RepositoryFileDialog({ client, orgId, contract, onClose, onChanged }: ContractDialogProps & { onChanged(contract: SpecContract): void }) {
  const { t } = useTranslation()
  const id = useId()
  const choices = useRepositories(client, orgId, contract.projectId)
  const repositories = choices.items
  const [file, setFile] = useState<RepositoryFileValue>({ repositoryId: contract.repository?.repositoryId ?? '', path: contract.repository?.path ?? '' })
  const { opened, theirs, heard } = useOpened({ repository: contract.repository })
  const repositoryId = file.repositoryId || repositories?.[0]?.id || ''
  const empty = file.path.trim() === ''
  const fault = empty ? null : pathFault(file.path)
  const none = repositories !== null && repositories.length === 0
  return (
    <ContractForm
      name="contract-repository-file"
      title={t('specs.contracts.path.title')}
      description={t('specs.contracts.path.intro')}
      submitLabel={t('specs.contracts.save')}
      busyLabel={t('specs.contracts.saving')}
      disabled={repositories === null || none || (empty && contract.repository === null)}
      faults={fault !== null}
      send={() => changeContract({ client, orgId, contract }, { repository: empty ? null : { repositoryId, path: file.path.trim() }, was: opened }, heard).then(onChanged)}
      onClose={onClose}
    >
      {({ busy, touched, problem, clear }) =>
        none ? (
          <Notice tone="info">{t('specs.contracts.path.noRepository')}</Notice>
        ) : choices.problem ? (
          <NotRead choices={choices} />
        ) : (
          <>
            <RepositoryFileFields
              id={id}
              repositories={repositories ?? []}
              value={{ ...file, repositoryId }}
              error={touched && fault ? t(fault) : wordsOfProblem(problem, 'path', t)}
              busy={busy || repositories === null}
              onChange={(next) => {
                setFile(next)
                clear()
              }}
            />
            {contract.repository && <p className="text-label-sm text-foreground/70">{t('specs.contracts.path.emptyHint')}</p>}
            {theirs?.repository !== undefined && <BothChanged fields={[[t('specs.contracts.path.label'), theirs.repository?.path ?? '']]} />}
          </>
        )
      }
    </ContractForm>
  )
}

/**
 * The whole text from a file. The version before it stays in the History, so it can be taken back; `revision` is the
 * one the page showed when the dialog opened, so a change someone made meanwhile is never lost (409 `stale_revision`:
 * `onStale` reads it again, and the next press replaces that one).
 */
export function ReplaceContractDialog({ client, orgId, contract, onClose, onReplaced, onStale }: ContractDialogProps & { onReplaced(changed: boolean): void; onStale(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [picked, setPicked] = useState<{ name: string; text: string } | null>(null)
  const [fault, setFault] = useState<{ key: string; values?: Record<string, number> } | null>(null)
  const opened = useOpenedWith(contract.revision)
  return (
    <ContractForm
      name="replace-contract"
      title={t('specs.contracts.replace.title', { name: contract.name })}
      description={t('specs.contracts.replace.intro')}
      submitLabel={t('specs.contracts.replace.submit')}
      busyLabel={t('specs.contracts.replace.replacing')}
      faults={picked === null}
      send={async () => {
        try {
          const done = await opened.send((revision) => client.call('specs.contracts.replace', { params: { orgId, documentId: contract.id }, body: { text: picked!.text, revision } }))
          onReplaced(done.beforeVersionId !== null)
        } catch (error) {
          if (contractProblem(error).stale) onStale()
          throw error
        }
      }}
      onClose={onClose}
    >
      {({ busy, touched, problem, clear }) => (
        <>
          <Field id={`${id}-file`} label={t('specs.contracts.add.file')} error={fault ? t(fault.key, fault.values) : touched && !picked ? t('specs.contracts.replace.fileRequired') : wordsOfProblem(problem, 'text', t)}>
            {(attrs) => (
              <input
                {...attrs}
                type="file"
                accept={ACCEPT}
                disabled={busy}
                onChange={(event) => {
                  const input = event.target
                  const chosen = input.files?.[0]
                  clear()
                  setFault(null)
                  setPicked(null)
                  if (!chosen) return
                  void readPickedFile(chosen).then((read) => {
                    if (read.ok) setPicked({ name: chosen.name, text: read.text })
                    else {
                      input.value = ''
                      setFault(read)
                    }
                  })
                }}
                className={FILE_INPUT}
                data-contract-file=""
              />
            )}
          </Field>
          {picked && <p className="break-words text-label-sm" role="status" data-contract-picked={picked.name}>{t('specs.contracts.add.picked', { name: picked.name, count: picked.text.split('\n').length })}</p>}
        </>
      )}
    </ContractForm>
  )
}

export function DeleteContractDialog({ client, orgId, contract, onClose, onDeleted }: ContractDialogProps & { onDeleted(): void }) {
  const { t } = useTranslation()
  return (
    <ConfirmDialog
      name="delete-contract"
      title={t('specs.contracts.delete.title', { name: contract.name })}
      description={t('specs.contracts.delete.description')}
      confirmLabel={t('specs.contracts.delete.submit')}
      busyLabel={t('specs.contracts.delete.deleting')}
      danger
      describe={(error) => {
        const { field: _, ...problem } = contractProblem(error)
        return problem
      }}
      onConfirm={async () => {
        await unlessGone(client.call('specs.contracts.delete', { params: { orgId, documentId: contract.id } }))
        onDeleted()
      }}
      onClose={onClose}
    />
  )
}
