/** The first step of "Bring in a model that you have" (DRF-4): files, a folder or an archive of this computer, or a folder of a connected repository, and what the model is called here. */
import { FileUp } from 'lucide-react'
import { useId, useMemo, useRef, useState, type ReactNode, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import { useNoneWords } from '../../cloud/repository-rights/my-rights'
import { formatDate, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { settingsPath } from '../../settings/registry'
import { LoadingStatus } from '../../shell/LoadingState'
import { ShellLink } from '../../shell/ShellLink'
import { filesOfDrop, filesOfField, type Pick as Picked } from '../../specs/knowledge/adding/pick'
import { useBranches, useRepositories } from '../../studio/git/ConnectForm'
import { choicesOf, cleanFolder } from '../../studio/git/model'
import type { StudioClient } from '../../studio/home-store'
import { FIELD, LABEL, LINK, Problem } from '../../studio/ontology/parts'
import { isText, isTyped, keepUnsent, unsentOf } from '../../studio/unsent'
import { nameProblem, type ChosenFile, type ModelSnapshot, type ModelStore } from './model-store'
import { countWords, FORMATS, formatWord, modelProblem, namesWords, refusedWords } from './model-words'

export const WHERE = ['files', 'repository'] as const
type Where = (typeof WHERE)[number]
interface Kept { [field: string]: string; where: string; repository: string; branch: string; path: string }
const isKept = (kept: unknown): kept is Kept => isTyped(kept) && isText(kept.where) && isText(kept.repository) && isText(kept.branch) && isText(kept.path)
const NOTHING: Kept = { where: 'files', repository: '', branch: '', path: '' }
const MOST_PATH = 1_000

const chosenOf = ({ files }: Picked): ChosenFile[] => files.map(({ file, path }) => ({ path: [...(path ?? []), file.name].join('/'), size: file.size, arrayBuffer: () => file.slice(0, file.size).arrayBuffer() }))

export interface FilesStepProps {
  store: ModelStore
  snapshot: ModelSnapshot
  client: StudioClient
  org: { orgId: string; slug: string }
  heading: Ref<HTMLHeadingElement>
  /** A newer file of a model that came out of a repository: its place is filled in. */
  first: { repository: string; branch: string; path: string } | null
  onNext(): void
}

export function FilesStep({ store, snapshot, client, org, heading, first, onNext }: FilesStepProps) {
  const { t } = useTranslation()
  const id = useId()
  const { reading, notRead, taken, name, isLooking, error } = snapshot
  const place = `map.company.${org.orgId}.model`
  const [kept, setKept] = useState<Kept>(() => (first ? { where: 'repository', ...first } : unsentOf(place, isKept) ?? NOTHING))
  const keep = (next: Kept) => { setKept(next); keepUnsent(place, JSON.stringify(next) === JSON.stringify(NOTHING) ? null : next) }
  const where: Where = kept.where === 'repository' ? 'repository' : 'files'
  const [wrong, setWrong] = useState<string | null>(null)
  const nameField = useRef<HTMLInputElement>(null)
  const before = store.before()
  const next = () => {
    const problem = nameProblem(name)
    setWrong(problem && t(`companyMap.model.name.${problem}`))
    if (problem) return nameField.current?.focus()
    onNext()
  }
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-4" data-model-step="1">
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend><h3 id={`${id}-title`} ref={heading} tabIndex={-1} className="mb-2 text-label-lg font-semibold outline-none">{t('companyMap.model.from.title')}</h3></legend>
        {WHERE.map((one) => (
          <label key={one} className="flex min-h-7 items-center gap-2 pointer-coarse:min-h-11">
            <input type="radio" name={`${id}-where`} checked={where === one} disabled={reading !== null || isLooking} onChange={() => keep({ ...kept, where: one })} className="size-4 accent-[var(--accent-solid)]" data-model-from={one} />
            {t(`companyMap.model.from.${one}`)}
          </label>
        ))}
      </fieldset>
      {where === 'files' ? <FromFiles store={store} busy={reading !== null || isLooking} isRead={taken !== null} /> : <FromRepository store={store} busy={reading !== null || isLooking} client={client} org={org} kept={kept} onKeep={keep} />}
      <div role="status" className="empty:sr-only">{reading !== null && <LoadingStatus>{t(`companyMap.model.reading.${reading}`)}</LoadingStatus>}</div>
      <NotRead notRead={notRead} />
      {taken && (
        <div className="flex min-w-0 flex-col gap-4 border-t border-border pt-4" data-model-read={taken.read.format}>
          <div role="status" className="flex min-w-0 flex-col gap-1">
            <p className="font-medium">{t('companyMap.model.read.line', { format: formatWord(t, taken.read.format), files: countWords(t, 'files', taken.read.files), tables: countWords(t, 'tables', taken.read.tables), numbers: countWords(t, 'numbers', taken.read.numbers) })}</p>
            {taken.others > 0 && <p className="text-label-sm text-secondary" data-model-others={taken.others}>{t('companyMap.model.read.others', { count: taken.others, number: formatNumber(taken.others) })}</p>}
            {taken.unread.length > 0 && <p className="text-label-sm text-secondary wrap-anywhere" data-model-unread={taken.unread.length}>{t('companyMap.model.read.unread', { names: namesWords(t, taken.unread) })}</p>}
          </div>
          <div className="max-w-xl">
            <TextField
              ref={nameField} id={`${id}-name`} dir="auto" autoComplete="off" enterKeyHint="go" label={t('companyMap.model.name.label')} hint={t('companyMap.model.name.hint')} error={wrong} value={name} disabled={isLooking} list={`${id}-models`}
              onChange={({ target }) => { setWrong(null); store.setName(target.value) }} onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); next() } }} data-model-name=""
            />
            <datalist id={`${id}-models`}>{(snapshot.models ?? []).map((model) => <option key={model.name} value={model.name} />)}</datalist>
          </div>
          <div role="status" className="empty:sr-only">{before && <Notice tone="info">{t('companyMap.model.name.known', { name: written(before.name), date: formatDate(before.takenAt) })}</Notice>}</div>
          <Problem error={error} problemOf={modelProblem} />
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <PrimaryButton onClick={next} aria-disabled={isLooking || undefined} data-model-next="">{t(error === null ? 'companyMap.model.next' : 'companyMap.model.nextAgain')}</PrimaryButton>
            <div role="status" className="empty:sr-only">{isLooking && <LoadingStatus>{t('companyMap.model.looking')}</LoadingStatus>}</div>
          </div>
        </div>
      )}
    </section>
  )
}

/** `isRead`: the files are there already, so the page makes room for what comes next. */
function FromFiles({ store, busy, isRead }: { store: ModelStore; busy: boolean; isRead: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const files = useRef<HTMLInputElement>(null)
  const folder = useRef<HTMLInputElement | null>(null)
  const [isOver, setOver] = useState(false)
  const take = (picked: Picked) => void store.readFiles(chosenOf(picked), picked.hidden)
  const field = (input: HTMLInputElement) => { take(filesOfField(input.files ?? [])); input.value = '' }
  return (
    <div
      className={`flex min-w-0 flex-col items-center gap-3 rounded-xl border border-dashed p-5 text-center ${isOver ? 'border-accent bg-accent-tint' : 'border-[color:var(--border-control)]'}`} data-model-drop=""
      onDragOver={(event) => { event.preventDefault(); if (!busy) setOver(true) }} onDragLeave={() => setOver(false)}
      onDrop={(event) => { event.preventDefault(); setOver(false); if (!busy) void Promise.resolve(filesOfDrop(event.dataTransfer)).then(take) }}
    >
      <FileUp aria-hidden="true" className="size-6 text-secondary" />
      <p className="max-sm:hidden">{t('companyMap.model.files.drop')}</p>
      <div className="flex min-w-0 flex-wrap justify-center gap-2">
        <SecondaryButton disabled={busy} onClick={() => files.current?.click()} aria-describedby={`${id}-which`} data-model-files="">{t('companyMap.model.files.choose')}</SecondaryButton>
        <SecondaryButton disabled={busy} onClick={() => folder.current?.click()} aria-describedby={`${id}-which`} data-model-folder="">{t('companyMap.model.files.folder')}</SecondaryButton>
      </div>
      <input ref={files} type="file" multiple hidden accept=".yml,.yaml,.json,.tmdl,.bim,.pbit,.pbix,.sql,.zip,.tar,.tgz,.gz" onChange={({ target }) => field(target)} data-model-input="files" />
      <input ref={(input) => { folder.current = input; input?.setAttribute('webkitdirectory', '') }} type="file" multiple hidden onChange={({ target }) => field(target)} data-model-input="folder" />
      <ul id={`${id}-which`} hidden={isRead} className="flex max-w-2xl min-w-0 flex-col gap-1 text-start text-label-sm text-secondary [&[hidden]]:hidden">
        {FORMATS.map((format) => <li key={format}><span className="font-medium">{formatWord(t, format)}</span>: {t(`companyMap.model.which.${format}`)}</li>)}
      </ul>
      <p className="text-label-sm text-secondary">{t('companyMap.model.files.stays')}</p>
    </div>
  )
}

function FromRepository({ store, busy, client, org, kept, onKeep }: { store: ModelStore; busy: boolean; client: StudioClient; org: FilesStepProps['org']; kept: Kept; onKeep(next: Kept): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [search, setSearch] = useState('')
  const { shown, error, again } = useRepositories(client, org.orgId, search)
  const choices = useMemo(() => shown && choicesOf(shown.repositories, null).filter(({ refused }) => refused !== 'plain'), [shown])
  const branches = useBranches(client, org.orgId, kept.repository || undefined)
  const [isMissing, setMissing] = useState(false)
  const forThem = useNoneWords(org.orgId)
  const chosen = choices?.find((one) => one.id === kept.repository)
  const read = () => {
    setMissing(!chosen)
    if (chosen && !busy) void store.readFolder({ repositoryId: chosen.id, branch: kept.branch.trim(), path: cleanFolder(kept.path) }, chosen.name)
  }
  if (!choices) return error === null ? <LoadingStatus>{t('studio.git.form.reading')}</LoadingStatus> : <Problem error={error} onRetry={again} />
  if (choices.length === 0 && !shown!.isLong) return <Notice tone="info">{forThem ? t(forThem.sentence) : <>{t('studio.git.form.none')} <ShellLink href={settingsPath(org.slug, 'git')} className={LINK}>{t('studio.git.form.settings')}</ShellLink></>}</Notice>
  return (
    <div className="flex min-w-0 max-w-3xl flex-col gap-4" onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.target instanceof HTMLInputElement) { event.preventDefault(); read() } }} data-model-repository="">
      {shown!.isLong && (
        <TextField id={`${id}-search`} type="search" label={t('studio.git.form.search')} hint={error === null ? t('studio.git.form.searchHint', { count: choices.length }) : undefined} error={error === null ? null : t('studio.git.form.searchFailed')} value={search} onChange={({ target }) => setSearch(target.value)} />
      )}
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-repository`} className={LABEL}>{t('studio.git.form.repository')}</label>
        <select id={`${id}-repository`} value={chosen?.id ?? ''} disabled={busy} aria-invalid={isMissing || undefined} aria-describedby={isMissing ? `${id}-missing` : undefined} onChange={({ target }) => { setMissing(false); onKeep({ ...kept, repository: target.value, branch: '' }) }} className={`${FIELD} h-9 w-full`} data-choose-repository="">
          <option value="">{t('studio.git.form.choose')}</option>
          {choices.map(({ id: one, name }) => <option key={one} value={one}>{name}</option>)}
        </select>
        {isMissing && <p id={`${id}-missing`} role="alert" className="text-label-sm text-destructive">{t('studio.git.form.repositoryMissing')}</p>}
      </div>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <TextField id={`${id}-path`} label={t('companyMap.model.repository.path')} hint={t('companyMap.model.repository.pathHint')} value={kept.path} maxLength={MOST_PATH} disabled={busy} autoComplete="off" spellCheck={false} dir="ltr" onChange={({ target }) => onKeep({ ...kept, path: target.value })} data-model-path="" />
        <div className="min-w-0">
          <TextField id={`${id}-branch`} label={t('studio.git.form.branch')} hint={chosen?.defaultBranch ? t('studio.git.form.branchHint', { branch: chosen.defaultBranch }) : t('studio.git.form.branchHintNone')} value={kept.branch} maxLength={300} disabled={busy} autoComplete="off" spellCheck={false} dir="ltr" list={`${id}-branches`} onChange={({ target }) => onKeep({ ...kept, branch: target.value })} />
          <datalist id={`${id}-branches`}>{branches.map(({ name }) => <option key={name} value={name} />)}</datalist>
        </div>
      </div>
      <div><SecondaryButton onClick={read} aria-disabled={busy || undefined} data-model-fetch="">{t('companyMap.model.repository.read')}</SecondaryButton></div>
    </div>
  )
}

/** One sentence, and where in which file, when that is known. */
export function NotRead({ notRead }: { notRead: ModelSnapshot['notRead'] }) {
  const { t } = useTranslation()
  if (notRead === null) return null
  if (notRead.by === 'call') return <Problem error={notRead.error} problemOf={modelProblem} />
  const lines: ReactNode[] = []
  if (notRead.by === 'files') {
    const { file, line, message, code } = notRead
    if (file !== null) lines.push(<span className="block wrap-anywhere">{line === null ? t('companyMap.model.refused.file', { file }) : t('companyMap.model.refused.line', { file, line: formatNumber(line) })}</span>)
    // what the reader says more than the sentence above, such as which part is not there
    if (message !== null && (code === 'not_readable' || code === 'other_version' || code === 'not_a_model') && message !== t(`companyMap.model.refused.${code}`, { lng: 'en' })) lines.push(<span dir="auto" lang="en" className="mt-1 block text-label-sm text-secondary wrap-anywhere">{message}</span>)
  }
  return <div data-model-refused={notRead.by === 'files' ? notRead.code : 'worker'}><Notice>{t(notRead.by === 'files' ? `companyMap.model.refused.${notRead.code}` : 'companyMap.model.refused.worker')}{lines.map((line, at) => <span key={at}>{line}</span>)}</Notice></div>
}
