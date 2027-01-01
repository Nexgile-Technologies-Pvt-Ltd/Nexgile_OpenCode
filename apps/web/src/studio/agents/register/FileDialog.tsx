/**
 * Takes notes about agents in from a file (BLD-3). First the service looks at it and says what it found: which rows are right, what is wrong with the
 * others, and what would be different. Nothing is written before the person presses "Take in", and then nothing else than what they saw.
 */
import { endOf } from '@nexgile/agent-spec/cut'
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { FileUp } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_VALUES_LIMITS as V, type StudioRowProblem, type StudioValuesFileLooked } from '@nexgile/platform-client'
import { formatBytes, formatNumber } from '../../../format'
import { RequestError } from '../../../notifications/RequestError'
import { Notice, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { codeOf, reasonOf } from '../../../shell/errors'
import { Reading } from '../../changes/parts'
import type { StudioClient } from '../../home-store'
import { useOnce } from '../../once'
import { useStep } from '../../release/parts'
import { conflictOf, registryProblem } from './registry-words'

/** Why the service cannot read a file at all. */
const FILE_WORDS: ReadonlySet<string> = new Set(['unreadable', 'empty', 'one_column', 'old_excel', 'locked', 'too_large', 'no_rows', 'too_many_rows', 'too_many_columns', 'too_long', 'no_agent_column'])
export const fileProblem = (t: TFunction, error: unknown): string | null => {
  const reason = reasonOf(error)
  if (codeOf(error) === 'payload_too_large') return t('studio.registry.file.why.too_large', { max: formatBytes(V.fileBytes) })
  return codeOf(error) === 'validation_failed' && reason !== undefined && FILE_WORDS.has(reason) ? t(`studio.registry.file.why.${reason}`, { max: formatBytes(V.fileBytes), rows: formatNumber(V.fileRows), columns: V.fileColumns }) : null
}
export const rowWords = (t: TFunction, problem: StudioRowProblem): string => (['no_number', 'no_day', 'no_choice', 'one_choice', 'no_member'].includes(problem) ? t(`studio.registry.misfit.${problem}`) : t(`studio.registry.file.row.${problem}`))

async function base64Of(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let text = ''
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  return btoa(text)
}

interface Chosen { fileName: string; content: string }

export function FileDialog({ client, orgId, onRead, onDone, onClose }: { client: StudioClient; orgId: string; onRead(): void; onDone(words: string): void; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const picker = useRef<HTMLInputElement>(null)
  const [isOver, setOver] = useState(false)
  const [file, setFile] = useState<Chosen | null>(null)
  const [refused, setRefused] = useState<string | null>(null)
  const [looked, setLooked] = useState<StudioValuesFileLooked | null>(null)
  /** The columns that a person has just chosen, until the service has said what they change. */
  const [wanted, setWanted] = useState<readonly string[] | null>(null)
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, registryProblem)

  const look = (chosen: Chosen, columns?: readonly string[]) => run('look', async ({ isThere }) => {
    setWanted(columns ?? null)
    try {
      const said = await client.call('studio.registry.lookValuesFile', { params: { orgId }, body: { ...chosen, ...(columns && { columns: [...columns] }) } })
      if (isThere()) setLooked(said)
    } catch (caught) {
      if (isThere()) setLooked(null)
      throw caught
    } finally {
      if (isThere()) setWanted(null)
    }
  })
  const choose = (files: FileList | null) => {
    const [one] = files ?? []
    if (!one || busy !== null) return
    setLooked(null)
    setFile(null)
    setRefused(one.size > V.fileBytes ? t('studio.registry.file.why.too_large', { max: formatBytes(V.fileBytes) }) : one.size === 0 ? t('studio.registry.file.why.empty') : null)
    if (one.size > V.fileBytes || one.size === 0) return
    void base64Of(one).then(
      (content) => { const chosen = { fileName: endOf(one.name, 255), content }; setFile(chosen); return look(chosen) },
      () => setRefused(t('studio.registry.file.why.unreadable')),
    )
  }
  const taken = looked?.columns.filter(({ isTaken }) => isTaken).map(({ name }) => name) ?? []
  const take = () => {
    if (!file || !looked?.seen || busy !== null) return
    const body = { ...file, columns: taken, seen: looked.seen }
    void run('take', async ({ isThere }) => {
      try {
        const { changed, agents } = await once(body, (idempotencyKey) => client.call('studio.registry.takeValuesFile', { params: { orgId }, body }, { idempotencyKey }))
        onRead()
        onDone(t('studio.registry.file.done', { count: agents, notes: formatNumber(changed), number: formatNumber(agents) }))
      } catch (caught) {
        // What the person saw is not true any more: the next look says what is
        const conflict = conflictOf(caught)
        if (conflict?.reason === 'other_values' || conflict?.reason === 'changed') setLooked(null)
        throw caught
      }
      if (isThere()) onClose()
    })
  }
  const isBusy = busy !== null
  const why = error === null ? null : fileProblem(t, error)
  const problem = error !== null && why === null ? registryProblem(t, error) : null
  const notes = looked?.columns.filter(({ is }) => is === 'note' || is === 'new') ?? []
  const left = looked?.columns.filter(({ is }) => is === 'not_yours' || is === 'no_name') ?? []
  return (
    <SettingsDialog
      name="registry-file" wide="xl" scrollBody title={t('studio.registry.file.title')} busy={busy === 'take'} onClose={onClose} onSubmit={take} description={<p>{t('studio.registry.file.about')}</p>}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy === 'take'}>{t('common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={isBusy || !looked?.seen} data-take-in="">{busy === 'take' ? t('studio.registry.note.busy') : looked && looked.changes > 0 ? t('studio.registry.file.take', { count: looked.changes, number: formatNumber(looked.changes) }) : t('studio.registry.file.takeIn')}</PrimaryButton>
        </>
      }
    >
      <div
        className={`flex min-w-0 flex-wrap items-center gap-3 rounded-lg border border-dashed border-border p-3 ${isOver ? 'outline-2 outline-offset-2 outline-dashed outline-accent' : ''}`} data-registry-file={file?.fileName ?? ''}
        onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setOver(true) } }}
        onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false) }}
        onDrop={(event) => { setOver(false); if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); choose(event.dataTransfer.files) } }}
      >
        <SecondaryButton autoFocus onClick={() => picker.current?.click()} aria-disabled={isBusy} className="gap-1.5" data-choose-file=""><FileUp aria-hidden="true" className="size-4 shrink-0" />{t(file ? 'studio.registry.file.other' : 'studio.registry.file.choose')}</SecondaryButton>
        <p className="min-w-0 flex-1 basis-56 text-label-sm text-secondary wrap-anywhere">{file ? <bdi className="font-medium text-foreground">{written(file.fileName)}</bdi> : t('studio.registry.file.hint', { max: formatBytes(V.fileBytes), rows: formatNumber(V.fileRows) })}</p>
        <input ref={picker} type="file" accept=".xlsx,.csv,.tsv,.txt" aria-label={t('studio.registry.file.choose')} hidden tabIndex={-1} data-file-input="" onChange={({ target }) => { choose(target.files); /* the same file can be chosen again, after it was repaired */ target.value = '' }} />
      </div>
      {(refused ?? why) && <Notice><p data-file-refused="">{refused ?? why}</p></Notice>}
      {problem && ('text' in problem ? <Notice><p data-registry-refused="">{problem.text}</p></Notice> : problem.silent ? null : <RequestError problem={problem} />)}
      {error !== null && why === null && file && !looked && busy === null && <SecondaryButton onClick={() => void look(file, taken.length > 0 ? taken : undefined)} className="self-start" data-look-again="">{t('studio.registry.file.lookAgain')}</SecondaryButton>}
      {busy === 'look' && <Reading text={t('studio.registry.file.looking')} />}
      {looked && file && (
        <>
          {notes.length > 0 && (
            <fieldset className="flex min-w-0 flex-col gap-2" disabled={isBusy}>
              <legend className="mb-1 text-label-sm font-medium">{t('studio.registry.file.columns')}</legend>
              <div className="flex min-w-0 flex-wrap gap-x-5 gap-y-1">
                {notes.map(({ name, is, isTaken }) => (
                  <label key={name} className="inline-flex min-h-8 min-w-0 items-center gap-2 text-label-sm max-sm:min-h-10">
                    <input type="checkbox" checked={wanted?.includes(name) ?? isTaken} onChange={({ target }) => void look(file, target.checked ? [...taken, name] : taken.filter((one) => one !== name))} className="size-4 shrink-0" data-file-column={name} />
                    <span dir="auto" className="min-w-0 wrap-anywhere">{written(name)}</span>{is === 'new' && <span className="text-secondary">{t('studio.registry.file.new')}</span>}
                  </label>
                ))}
              </div>
              {notes.some(({ is, isTaken }) => is === 'new' && !isTaken) && <p className="text-label-sm text-secondary" data-file-new="">{t('studio.registry.file.newOff')}</p>}
            </fieldset>
          )}
          {left.length > 0 && <ul role="list" className="flex min-w-0 flex-col gap-1 text-label-sm text-secondary" data-file-left={left.length}>{left.map(({ name, is }) => <li key={name} dir="auto" className="wrap-anywhere">{t(is === 'not_yours' ? 'studio.registry.file.notYours' : 'studio.registry.file.noName', { name: written(name) })}</li>)}</ul>}
          <div role="status" data-press-result="" className="flex min-w-0 flex-col gap-1 text-label" data-file-rows={looked.rows} data-file-right={looked.right} data-file-wrong={looked.wrong} data-file-changes={looked.changes}>
            <p className="font-medium">{t('studio.registry.file.found', { count: looked.right, right: formatNumber(looked.right), rows: formatNumber(looked.rows) })}</p>
            <p className="text-label-sm">{looked.changes === 0 ? t('studio.registry.file.nothing') : t('studio.registry.file.changes', { count: looked.changes, number: formatNumber(looked.changes), agents: formatNumber(looked.agents) })}{looked.writesOver > 0 && ` ${t('studio.registry.file.writesOver', { count: looked.writesOver, number: formatNumber(looked.writesOver) })}`}</p>
          </div>
          {looked.wrong > 0 && (
            <section aria-labelledby={`${id}-wrong`} className="flex min-w-0 flex-col gap-2">
              <h3 id={`${id}-wrong`} className="text-label font-semibold text-destructive">{t('studio.registry.file.wrong', { count: looked.wrong, number: formatNumber(looked.wrong) })}</h3>
              <ul role="list" className="flex max-h-60 min-w-0 flex-col divide-y divide-border overflow-y-auto rounded-lg border border-border px-3" tabIndex={0} aria-labelledby={`${id}-wrong`}>
                {looked.wrongRows.map(({ row, agent, column, value, problem: what }, index) => (
                  <li key={`${row} ${column ?? ''} ${index}`} dir="auto" className="py-2 text-label-sm wrap-anywhere" data-wrong-row={row} data-wrong={what}>
                    <span className="font-medium">{agent === '' ? t('studio.registry.file.rowOf', { row: formatNumber(row) }) : t('studio.registry.file.rowAgent', { row: formatNumber(row), agent: written(agent) })}</span>{' '}
                    {column !== null && <span>{value === null ? `${written(column)}: ` : t('studio.registry.file.cell', { column: written(column), value: written(value) })} </span>}
                    <span className="text-secondary">{rowWords(t, what)}</span>
                  </li>
                ))}
              </ul>
              {looked.wrong > looked.wrongRows.length && <p className="text-label-sm text-secondary">{t('studio.registry.file.moreWrong', { number: formatNumber(looked.wrongRows.length) })}</p>}
            </section>
          )}
          {looked.first.length > 0 && (
            <section aria-labelledby={`${id}-first`} className="flex min-w-0 flex-col gap-2">
              <h3 id={`${id}-first`} className="text-label font-semibold">{t(looked.changes > looked.first.length ? 'studio.registry.file.first' : 'studio.registry.file.all', { number: formatNumber(looked.first.length) })}</h3>
              <ul role="list" className="flex max-h-72 min-w-0 flex-col divide-y divide-border overflow-y-auto rounded-lg border border-border px-3" tabIndex={0} aria-labelledby={`${id}-first`}>
                {looked.first.map(({ agent, note, before, after }, index) => (
                  <li key={index} dir="auto" className="py-2 text-label-sm wrap-anywhere" data-file-change={agent}>
                    <span className="font-medium">{written(agent)}</span> {before === null ? t('studio.registry.file.writes', { note: written(note), after: written(after) }) : t('studio.registry.file.over', { note: written(note), before: written(before), after: written(after) })}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </SettingsDialog>
  )
}
