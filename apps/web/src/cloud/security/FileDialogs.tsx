/** The list as a file, and a file of another scanner taken into it (SCN-1). */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CODE_FINDING_LIMITS as L, type Repository, type TakenCodeFindingFile } from '@nexgile/platform-client'
import { formatBytes, formatList, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { saveBlobAs } from '../../settings/audit-export'
import { repositoryChoices } from '../../shell/repository-choices'
import { spreadsheetQuery } from '../../specs/spreadsheet'
import { filterOf, type Asked } from './asked'
import { FIELD, Refused } from './parts'
import { Labelled } from '../Labelled'
import { useStep } from '../use-step'
import { useAnswer } from '../use-answer'
import type { SecurityClient } from './use-findings'

const REPOSITORY_PAGES = 20
export type Choice = Pick<Repository, 'id' | 'defaultBranch'> & { name: string }
export async function repositoriesOf(client: Pick<SecurityClient, 'call'>, orgId: string, signal: AbortSignal): Promise<Choice[]> {
  const all: Repository[] = []
  for (let cursor: string | undefined, page = 0; page < REPOSITORY_PAGES; page++) {
    const { items, nextCursor } = await client.call('repositories.list', { params: { orgId }, query: { limit: 100, ...(cursor && { cursor }) } }, { signal })
    all.push(...items)
    if (!nextCursor || nextCursor === cursor) break
    cursor = nextCursor
  }
  return repositoryChoices(all, new Set())
}

const fileNameOf = (answer: Response, otherwise: string): string => /filename="([^"]+)"/.exec(answer.headers.get('content-disposition') ?? '')?.[1] ?? otherwise

export function WriteFile({ client, orgId, asked, total, onClose }: { client: SecurityClient; orgId: string; asked: Asked; total: number; onClose(): void }) {
  const { t } = useTranslation()
  const { busy, error, run } = useStep()
  const [format, setFormat] = useState<'sarif' | 'csv'>('csv')
  const count = Math.min(total, L.perFile)
  return (
    <SettingsDialog
      name="findings-write-file" wide busy={busy} title={t('web.security.write.title')} onClose={onClose}
      description={<p>{t(total > L.perFile ? 'web.security.write.aboutFirst' : 'web.security.write.about', { count, number: formatNumber(count) })}</p>}
      onSubmit={() => run(async () => {
        const answer = await client.download('security.file.get', { params: { orgId }, query: { ...filterOf(asked), format, ...(format === 'csv' && spreadsheetQuery()) } })
        saveBlobAs(await answer.blob(), fileNameOf(answer, `security-findings.${format}`))
        onClose()
      })}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy} data-save="">{busy ? t('web.security.write.writing') : t('web.security.write.save')}</PrimaryButton></>}
    >
      <fieldset className="flex min-w-0 flex-col gap-2" disabled={busy}>
        <legend className="mb-1 text-label-sm font-medium">{t('web.security.write.as')}</legend>
        {(['csv', 'sarif'] as const).map((one) => (
          <label key={one} className="flex min-h-9 cursor-pointer items-start gap-2 text-label">
            <input type="radio" name="format" value={one} checked={format === one} onChange={() => setFormat(one)} className="mt-1 size-4 accent-[color:var(--accent-solid)]" />
            <span className="min-w-0">{t(`web.security.write.${one}`)}<span className="block text-label-sm text-secondary">{t(`web.security.write.${one}Hint`)}</span></span>
          </label>
        ))}
      </fieldset>
      <Refused error={error} />
    </SettingsDialog>
  )
}

/** What came in, in one or two sentences. */
function Taken({ taken }: { taken: TakenCodeFindingFile }) {
  const { t } = useTranslation()
  const line = (key: string, count: number) => count > 0 && <li>{t(key, { count, number: formatNumber(count) })}</li>
  return (
    <Notice tone="info">
      <p className="font-medium" data-taken={taken.added}>{t('web.security.take.done', { count: taken.found, number: formatNumber(taken.found), sources: formatList(taken.sources) })}</p>
      <ul className="mt-1 list-disc ps-5">
        {line('web.security.take.added', taken.added)}
        {line('web.security.take.back', taken.back)}
        {line('web.security.take.gone', taken.gone)}
        {line('web.security.take.quiet', taken.quiet)}
        {line('web.security.take.leftOut', taken.leftOut)}
        {taken.added === 0 && taken.back === 0 && <li>{t('web.security.take.nothingNew')}</li>}
      </ul>
    </Notice>
  )
}

export function TakeFile({ client, orgId, repositoryId, onClose, onTaken }: { client: SecurityClient; orgId: string; repositoryId: string | null; onClose(): void; onTaken(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { value: repositories, error: notRead } = useAnswer('repositories', (signal) => repositoriesOf(client, orgId, signal))
  const [chosen, setChosen] = useState(repositoryId ?? '')
  const [branch, setBranch] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [isWhole, setWhole] = useState(false)
  const [isTouched, setTouched] = useState(false)
  const [taken, setTaken] = useState<TakenCodeFindingFile | null>(null)
  const { busy, error, run, clear } = useStep()
  const closing = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (taken) closing.current?.focus()
  }, [taken])
  const repository = repositories?.find((one) => one.id === chosen) ?? (repositories?.length === 1 ? repositories[0]! : null)
  const isTooLarge = file !== null && file.size > L.fileBytes
  const problems = {
    repository: isTouched && !repository && repositories !== null ? t('web.security.take.repositoryMissing') : null,
    file: isTooLarge ? t('web.security.take.fileTooLarge', { size: formatBytes(L.fileBytes) }) : isTouched && !file ? t('web.security.take.fileMissing') : null,
  }
  const save = () => {
    if (taken) return onClose()
    setTouched(true)
    if (!repository || !file || isTooLarge) return
    run(async () => {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const answer = await client.call('security.file.take', { params: { orgId }, query: { repositoryId: repository.id, ...(branch.trim() && { branch: branch.trim() }), whole: isWhole ? 'true' : 'false' } }, { rawBody: { contentType: 'application/sarif+json', bytes } })
      setTaken(answer)
      onTaken()
    })
  }
  return (
    <SettingsDialog
      name="findings-take-file" wide busy={busy} title={t('web.security.take.title')} description={<p>{t('web.security.take.about')}</p>} onClose={onClose} onSubmit={save}
      actions={taken
        ? <PrimaryButton ref={closing} type="submit" data-close="">{t('web.security.take.close')}</PrimaryButton>
        : <><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy || repositories === null} data-save="">{busy ? t('web.security.take.taking') : t('web.security.take.save')}</PrimaryButton></>}
    >
      {taken ? <Taken taken={taken} /> : (
        <>
          {repositories?.length === 0 ? <Notice tone="info">{t('web.security.take.noRepository')}</Notice> : (
            <Labelled id={`${id}-repository`} label={t('web.security.take.repository')} hint={repositories === null && !notRead ? t('web.security.take.reading') : undefined} problem={problems.repository}>
              <select id={`${id}-repository`} value={repository?.id ?? ''} disabled={busy || repositories === null} aria-invalid={problems.repository ? true : undefined} onChange={({ target }) => setChosen(target.value)} className={`${FIELD} h-9 w-full`} data-take-repository="">
                <option value="">{t('web.security.take.choose')}</option>
                {repositories?.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
              </select>
            </Labelled>
          )}
          <Labelled id={`${id}-file`} label={t('web.security.take.file')} hint={t('web.security.take.fileHint', { size: formatBytes(L.fileBytes) })} problem={problems.file}>
            <input
              id={`${id}-file`} type="file" accept=".sarif,.json,application/sarif+json,application/json" disabled={busy} aria-invalid={problems.file ? true : undefined}
              aria-describedby={[`${id}-file-hint`, problems.file && `${id}-file-problem`].filter(Boolean).join(' ')} onChange={({ target }) => { setFile(target.files?.[0] ?? null); clear() }}
              className={`${FIELD} w-full py-1.5 file:me-3 file:rounded file:border-0 file:bg-sunken file:px-2 file:py-1 file:text-label-sm file:font-medium file:text-foreground`} data-take-file=""
            />
          </Labelled>
          <Labelled id={`${id}-branch`} label={t('web.security.take.branch')} hint={t('web.security.take.branchHint', { branch: repository?.defaultBranch ?? 'main' })}>
            <input id={`${id}-branch`} type="text" value={branch} maxLength={255} readOnly={busy} spellCheck={false} autoCapitalize="off" aria-describedby={`${id}-branch-hint`} onChange={({ target }) => setBranch(target.value)} className={`${FIELD} h-9 w-full`} data-take-branch="" />
          </Labelled>
          <label className="flex cursor-pointer items-start gap-2 text-label">
            <input type="checkbox" checked={isWhole} disabled={busy} onChange={({ target }) => setWhole(target.checked)} className="mt-1 size-4 accent-[color:var(--accent-solid)]" data-take-whole="" />
            <span className="min-w-0">{t('web.security.take.whole')}<span className="block text-label-sm text-secondary">{t('web.security.take.wholeHint')}</span></span>
          </label>
          <Refused error={error ?? notRead} />
        </>
      )}
    </SettingsDialog>
  )
}
