/**
 * "Add CSV or Excel" (DAT-6, docs/agents/questions.md, "Tables from files"): a person chooses a file, sees what was found in each of its sheets, says who sees the
 * rows and which agents may be asked, and adds the tables as one new version of the project. The file itself goes nowhere.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type DragEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { FileUp } from 'lucide-react'
import type { ReadResult } from '@nexgile/agent-spec/files'
import { PACKAGE_LIMITS, type BusinessObject } from '@nexgile/agent-spec/schema'
import { formatBytes, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { placesOf } from '../changes/both'
import { Reading } from '../changes/parts'
import { today } from '../edit/new-things'
import type { StudioClient } from '../home-store'
import { usePress } from '../meanwhile'
import { useOnce } from '../once'
import { Refused } from '../try/parts'
import { tryProblem } from '../try/words'
import { roleWords } from '../words'
import { headingsOf, SheetCard } from './SheetCard'
import type { HowMeant, SeenColumn, SeenTable } from './table-file'
import { askersOf, fieldsIn, howAsBefore, proposedUse, rolesIn, rowFiles, tableBefore, takeIn, zoneIn, type ColumnUse, type SheetToTake } from './take-in'
import { MOST_TABLE_BYTES, TABLE_KINDS, useTableFile, type ColumnsOfSheets } from './use-table-file'
import { whyWords } from './words'

export interface AddTablesProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  read: ReadResult
  /** The newest version: the tables become a new one after it. */
  version: number
  /** Who is chosen at first: the agent and the role on the page. */
  agent: string | null
  role: string | null
  onClose(): void
  onAdded(tables: number): void
  /** Somebody else was faster: the page reads the project again. */
  onReload(): Promise<void>
}

const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files')
const NO_USES: Readonly<Record<string, ColumnUse>> = {}
const NOTHING: HowMeant = {}
const with_ = <Value,>(all: ReadonlyMap<number, Value>, at: number, value: Value): ReadonlyMap<number, Value> => new Map([...all, [at, value]])

export function AddTables({ client, params, read, version, agent, role, onClose, onAdded, onReload }: AddTablesProps) {
  const { t } = useTranslation()
  const id = useId()
  const { model } = read.package
  /** What the person says, each by the number of the sheet. */
  const [said, setSaid] = useState<ReadonlyMap<number, HowMeant>>(new Map())
  const [uses, setUses] = useState<ReadonlyMap<number, Readonly<Record<string, ColumnUse>>>>(new Map())
  const [left, setLeft] = useState<ReadonlyMap<number, boolean>>(new Map())
  const [news, setNews] = useState<ReadonlyMap<number, boolean>>(new Map())
  const [isOver, setOver] = useState(false)

  const howFor = useCallback((name: string, columns: ColumnsOfSheets) => {
    const all: Record<number, HowMeant> = Object.fromEntries(said)
    for (const [at, { sheet, columns: found }] of columns) {
      const before = news.get(at) ? null : tableBefore(model, name, sheet)
      if (!before) continue
      const own = howAsBefore(before, found)
      all[at] = { ...own, ...all[at], types: { ...all[at]?.types, ...own.types } }
    }
    return all
  }, [said, news, model])
  const file = useTableFile(zoneIn(model, agent), howFor)

  const roles = useMemo(() => rolesIn(model), [model])
  const agents = useMemo(() => Object.values(model.agents).sort((one, other) => one.title.localeCompare(other.title) || (one.id < other.id ? -1 : 1)), [model])
  const already = useMemo(() => new Set(askersOf(model).map((one) => one.id)), [model])
  const [seeing, setSeeing] = useState<ReadonlySet<string>>(() => new Set(roles.filter((one) => roles.length === 1 || roleWords(one) === role)))
  const [asked, setAsked] = useState<ReadonlySet<string>>(() => new Set(agents.map((one) => one.id).filter((one) => already.has(one) || agents.length === 1 || one === agent)))

  const sheets = (file.seen?.sheets ?? []).map((sheet) => {
    const before = tableBefore(model, file.name ?? '', sheet.sheet)
    const asNew = news.get(sheet.at) ?? false
    const kept = before && !asNew ? before : null
    const columns = sheet.ok ? sheet.table.columns : []
    const found = kept ? fieldsIn(kept, columns) : null
    return {
      sheet, before, asNew, kept, fields: found?.byLetter ?? new Map<string, string>(), isTaken: sheet.ok && !(left.get(sheet.at) ?? false),
      blocked: sheet.ok && kept ? whyBlocked(kept, sheet.table, found!.missing) : null,
    }
  })
  function whyBlocked(kept: BusinessObject, { columns, keyProblem }: SeenTable, missing: readonly string[]): string | null {
    const { title } = kept
    if (missing.length > 0) return t('studio.ownTables.sheet.missing', { title, columns: missing.map((one) => `"${one}"`).join(', ') })
    if (!keyProblem) return null
    const { byLetter } = fieldsIn(kept, columns)
    const key = headingsOf({ columns }, columns.filter(({ letter }) => kept.key.includes(byLetter.get(letter) ?? '')).map(({ name }) => name))
    const [first, second] = keyProblem.lines.map((line) => formatNumber(line))
    return keyProblem.code === 'same' ? t('studio.ownTables.sheet.sameKey', { title, key, first, second }) : t('studio.ownTables.sheet.emptyKey', { title, key, line: first })
  }
  const taken = sheets.filter(({ isTaken }) => isTaken)
  const isReady = taken.length > 0 && !file.isReading && taken.every(({ blocked }) => blocked === null)
  const isNew = taken.some(({ kept }) => kept === null)

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const once = useOnce()
  const press = usePress(tryProblem)
  const chosenUse = (at: number, column: SeenColumn): ColumnUse => uses.get(at)?.[column.letter] ?? proposedUse(column)
  const changed = () => { setError(null); setProblem(null) }
  const take = (chosen: FileList | null) => {
    const one = chosen?.[0]
    if (!one || busy) return
    changed()
    for (const forget of [setSaid, setUses, setLeft, setNews]) forget(new Map())
    void file.take(one)
  }

  const save = async () => {
    if (!isReady || busy || file.name === null) return
    changed()
    const made = takeIn(t, read.package, {
      name: file.name, roles: roles.filter((one) => seeing.has(one)), agents: agents.map((one) => one.id).filter((one) => asked.has(one)), day: today(),
      sheets: taken.map(({ sheet, kept }): SheetToTake => ({ at: sheet.at, sheet: sheet.sheet, table: (sheet as { table: SeenTable }).table, uses: uses.get(sheet.at) ?? NO_USES, before: kept })),
    })
    if (!made.ok) return setProblem(made.code === 'refused' ? made.message : t('studio.ownTables.tooMany', { max: formatNumber(made.most) }))
    const now = press()
    setBusy(true)
    try {
      const how = howFor(file.name, file.columns)
      const texts = await file.write(made.tables.map(({ at, names }) => ({ at, names, how: how[at] ?? NOTHING })))
      if (texts === null) throw new Error('The file could not be read again.')
      const before = read.package.files
      const rows = made.tables.map(({ id: table }, index) => rowFiles(before, table, texts[index]!))
      const words = new TextDecoder()
      const files = [...[...made.files].flatMap(([path, bytes]) => (before.get(path) === bytes ? [] : [{ path, content: words.decode(bytes) }])), ...rows.flatMap(({ set }) => set)]
      const deleted = rows.flatMap(({ gone }) => gone)
      const size = sizeAfter(before, files, deleted)
      if (size > PACKAGE_LIMITS.packageBytes) {
        setProblem(t('studio.ownTables.tooLarge', { size: formatBytes(size), max: formatBytes(PACKAGE_LIMITS.packageBytes) }))
        return setBusy(false)
      }
      const body = { base: version, message: t('studio.ownTables.message', { file: file.name }).slice(0, 200), files, deleted }
      await once(body, (idempotencyKey) => client.call('studio.versions.save', { params, body }, { idempotencyKey }))
      onAdded(made.tables.length)
    } catch (caught) {
      if (placesOf(caught)) {
        // with the newest version below them, the same tables can be added at the next press
        await onReload().catch(() => undefined)
        setProblem(t('studio.ownTables.meanwhile'))
        return setBusy(false)
      }
      setError(caught)
      setBusy(false)
      now.failed(caught)
    }
  }

  // below twelve sheets nobody would see why nothing was added
  const why = useRef<HTMLDivElement>(null)
  useEffect(() => { if (problem !== null || error !== null) why.current?.scrollIntoView({ block: 'nearest' }) }, [problem, error])

  const picker = useRef<HTMLInputElement>(null)
  return (
    <SettingsDialog
      name="add-tables" wide="xl" scrollBody title={t('studio.ownTables.title')} description={<p>{t('studio.ownTables.about')}</p>} onClose={onClose} onSubmit={() => void save()} busy={busy}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('studio.ownTables.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !isReady} data-add-tables="">{busy ? t('studio.ownTables.saving') : t('studio.ownTables.save', { count: Math.max(taken.length, 1), number: formatNumber(Math.max(taken.length, 1)) })}</PrimaryButton>
        </>
      }
    >
      <div
        className={`flex min-w-0 flex-wrap items-center gap-3 rounded-lg border border-dashed border-border p-3 ${isOver ? 'outline-2 outline-offset-2 outline-dashed outline-accent' : ''}`}
        onDragOver={(event) => {
          if (!hasFiles(event)) return
          event.preventDefault()
          event.dataTransfer.dropEffect = 'copy'
          setOver(true)
        }}
        onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false) }}
        onDrop={(event) => {
          setOver(false)
          if (!hasFiles(event)) return
          event.preventDefault()
          take(event.dataTransfer.files)
        }}
        data-table-file={file.name ?? ''}
      >
        <SecondaryButton onClick={() => picker.current?.click()} disabled={busy} className="gap-1.5" data-choose-table-file=""><FileUp aria-hidden="true" className="size-4 shrink-0" />{t(file.name === null ? 'studio.ownTables.file.choose' : 'studio.ownTables.file.another')}</SecondaryButton>
        <p className="min-w-0 flex-1 basis-56 text-label-sm text-secondary wrap-anywhere">{file.name === null ? t('studio.ownTables.file.hint', { max: formatBytes(MOST_TABLE_BYTES) }) : <bdi className="font-medium text-foreground">{file.name}</bdi>}</p>
        <input
          ref={picker} type="file" accept={TABLE_KINDS.join(',')} hidden tabIndex={-1} data-table-file-input=""
          onChange={({ target }) => {
            take(target.files)
            // the same file can be chosen again, after it was repaired
            target.value = ''
          }}
        />
      </div>
      {file.refused && <Notice><span dir="auto" className="wrap-anywhere" data-file-refused={file.refused.why}>{whyWords(t, file.refused)}</span></Notice>}
      {file.name !== null && file.seen === null && <Reading text={t('studio.ownTables.file.reading')} />}
      {file.seen && (
        <>
          <ul role="list" aria-label={t('studio.ownTables.sheets')} aria-busy={file.isReading} className="flex min-w-0 flex-col gap-3" data-sheets={sheets.length}>
            {sheets.map(({ sheet, before, asNew, fields, blocked, isTaken }) => (
              <SheetCard
                key={sheet.at} sheet={sheet} isOnly={sheets.length === 1} isTaken={isTaken} before={before} asNew={asNew} fields={fields} blocked={blocked} how={said.get(sheet.at) ?? NOTHING} disabled={busy}
                chosenUse={(column) => chosenUse(sheet.at, column)}
                onTake={(isIt) => { changed(); setLeft((now) => with_(now, sheet.at, !isIt)) }}
                onAsNew={(isIt) => { changed(); setNews((now) => with_(now, sheet.at, isIt)) }}
                onHow={(how) => { changed(); setSaid((now) => with_(now, sheet.at, how)) }}
                onUse={(letter, use) => { changed(); setUses((now) => with_(now, sheet.at, { ...now.get(sheet.at), [letter]: use })) }}
              />
            ))}
          </ul>
          {file.seen.more > 0 && <p className="text-label-sm text-secondary" data-more-sheets={file.seen.more}>{t('studio.ownTables.more', { count: file.seen.more, number: formatNumber(file.seen.more) })}</p>}
          {isNew && (
            <Choices id={`${id}-roles`} name="roles" title={t('studio.ownTables.roles.title')} about={t(roles.length === 0 ? 'studio.ownTables.roles.none' : 'studio.ownTables.roles.about')} disabled={busy}
              items={roles.map((one) => ({ id: one, words: roleWords(one) }))} chosen={seeing} onChange={(next) => { changed(); setSeeing(next) }} nobody={t('studio.ownTables.roles.nobody')} />
          )}
          <Choices id={`${id}-agents`} name="agents" title={t('studio.ownTables.agents.title')} about={agents.length === 0 ? t('studio.ownTables.agents.none') : null} disabled={busy}
            items={agents.map((one) => ({ id: one.id, words: one.title, ...(already.has(one.id) && { fixed: t('studio.ownTables.agents.already') }) }))} chosen={asked} onChange={(next) => { changed(); setAsked(next) }} nobody={t('studio.ownTables.agents.nobody')} />
          {isNew && <p className="text-label-sm text-secondary">{t('studio.ownTables.draft')}</p>}
        </>
      )}
      <div ref={why} className="empty:hidden">
        {problem !== null && <Notice><span dir="auto" className="wrap-anywhere" data-not-added="">{problem}</span></Notice>}
        <Refused error={error} />
      </div>
    </SettingsDialog>
  )
}

function sizeAfter(before: ReadonlyMap<string, Uint8Array>, files: readonly { path: string; content: string }[], deleted: readonly string[]): number {
  const size = new TextEncoder()
  const sizes = new Map([...before].map(([path, bytes]) => [path, bytes.length]))
  for (const { path, content } of files) sizes.set(path, size.encode(content).length)
  for (const path of deleted) sizes.delete(path)
  return [...sizes.values()].reduce((sum, one) => sum + one, 0)
}

interface ChoicesProps {
  id: string
  name: string
  title: string
  about: string | null
  items: ReadonlyArray<{ id: string; words: string; /** Why it is chosen in any case. */ fixed?: string }>
  chosen: ReadonlySet<string>
  /** What it means when nothing is chosen. */
  nobody: string
  disabled: boolean
  onChange(chosen: ReadonlySet<string>): void
}
function Choices({ id, name, title, about, items, chosen, nobody, disabled, onChange }: ChoicesProps) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby={about === null ? undefined : `${id}-about`} data-choices={name}>
      <legend className="text-label font-semibold">{title}</legend>
      {about !== null && <p id={`${id}-about`} className="text-label-sm text-secondary">{about}</p>}
      {items.length > 0 && (
        <div className="flex min-w-0 flex-wrap gap-x-5 gap-y-2">
          {items.map(({ id: one, words, fixed }) => (
            <label key={one} className="flex min-w-0 items-start gap-2 text-label-sm">
              <input
                type="checkbox" checked={chosen.has(one)} disabled={disabled || fixed !== undefined} className="mt-0.5 size-4 shrink-0 accent-accent" data-choice={one}
                onChange={({ target }) => { const next = new Set(chosen); if (target.checked) next.add(one); else next.delete(one); onChange(next) }}
              />
              <span className="min-w-0"><span dir="auto" className="wrap-anywhere">{words}</span>{fixed !== undefined && <span className="text-secondary">{`, ${fixed}`}</span>}</span>
            </label>
          ))}
        </div>
      )}
      {items.length > 0 && chosen.size === 0 && <Notice tone="info"><span data-nobody={name}>{nobody}</span></Notice>}
    </fieldset>
  )
}
