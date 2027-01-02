/**
 * One decision table (STU-9, docs/agents/decision-tables.md): the grid, what is said about it, "Try it", and the bar that saves it as a new
 * version of the project.
 */
import { Suspense, useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, BetweenHorizontalStart, BetweenVerticalStart, ClipboardCheck, ClipboardPaste, Columns3Cog, Copy, FileDown, FileUp, FlaskConical, Plus, Redo2, Rows3, Tag, Trash2, Undo2, type LucideIcon } from 'lucide-react'
import { STUDIO_PROJECT_LIMITS, type StudioProject } from '@nexgile/platform-client'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { hasOrder, type Fits } from '@nexgile/agent-spec/schema'
import { addColumn, besideBasis, changeColumn, choiceOf, changeFits, changeWhole, clarified, goesByPlace, isOfNumbers, looked, partId, paste, readDraft, readSheet, removeColumn, renameRow, sheetOf, sidesOf, wholeIn, writeCondition, writeSheet, writeSheetHtml, type BothChanged, type KeptRow, type TableDraft, type Cases, type ColumnSaid, type Whole, type Writing } from '@nexgile/agent-spec/tables'
import { fetchCode, isLoadFailure, lazyPart } from '@nexgile/ui/lazy-part'
import { formatDateTime, formatList } from '../../format'
import { copyTable } from '../../specs/components/copy-text'
import { useScrollStop } from '../../specs/components/scroll-stop'
import { RequestError } from '../../notifications/RequestError'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { statusOf } from '../../shell/errors'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { guardLeaving, navigateShell } from '../../shell/router'
import { useKnownSession } from '../../shell/session'
import { ShellLink } from '../../shell/ShellLink'
import { FOCUS, LINK, Reading } from '../changes/parts'
import { draftKeeper, type DraftKeeper } from '../code/kept-drafts'
import { isKey } from '../code/keys'
import { useGap } from '../gaps'
import type { StudioClient } from '../home-store'
import { useKeysNowhere } from '../keys-nowhere'
import { LockedSave, useLockEnd } from '../locks/SaveCopy'
import { notNow } from '../not-now'
import { useKeptBar } from '../kept-bar'
import { studioProjectPath } from '../paths'
import { saveAs } from '../save-as'
import { lockedOf, studioProblem } from '../studio-errors'
import { FromLibrary } from '../table-library/FromLibrary'
import type { ProjectLibrary } from '../table-library/use-project-library'
import type { TableQuestion } from './checking'
import { ColumnDialog } from './ColumnDialog'
import { anyWhereEmpty, clear, fillDown, insertRow, newRowOf, otherwiseRowOf, removeRows, rowsIn, shiftRows, textAt, write } from './edits'
import { BothChangedList, Findings } from './Findings'
import { Grid, widthsOf, type GridHandle, type GridProps, type RowMarks } from './Grid'
import { at, within, type Area, type Place } from './keys'
import { OrderEditor } from './OrderEditor'
import { RowNameDialog } from './RowNameDialog'
import { isNew, otherId, pathOfRule, type RuleFile } from './rule-file'
import { TableStore, type KeptTable, type TableVersion } from './table-store'
import { cellWords, columnWords, differenceWords, numbersOf, rowWords } from './table-words'
import { TryIt } from './TryIt'
import type { MapStateOf } from './use-map-states'
import { useTableAnswer } from './use-table-answer'
import { waysFor, wayWords } from './ways'
import { HeldValues, KeptRows, LeftOut, PartHead, RowInAll } from './variants/beside'
import { CompareDialog } from './variants/CompareDialog'
import {
  addVariant, changeVariant, chooseBy, firstCell, heldIn, partView, removeVariant, shownIn, takeBack, takeTheirs, variantIn, withoutKept, withShown, type Held, type Part, type VariantSaid,
} from './variants/edits'
import { PartMistakes } from './variants/PartMistakes'
import type { TakeInDialogProps } from './variants/TakeInDialog'
import { ChoiceDialog, VariantDialog } from './variants/VariantDialog'
import { VariantsCard, type PartNews } from './variants/VariantsCard'
import { WaysPanel } from './WaysPanel'
import { WholeDialog } from './WholeDialog'

/** It comes when somebody asks for it: most people never do. */
const TakeInDialog = lazyPart(() => import('./variants/TakeInDialog').then((all) => ({ default: all.TakeInDialog })))

const LINE = 'flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-3 py-2 text-label-sm sm:px-4'
const NONE_DECIDED: ReadonlySet<string> = new Set()
const NO_RULES: NonNullable<TableEditorProps['rules']> = {}
const NO_MARKS: ReadonlyMap<string, RowMarks> = new Map()

export interface TableEditorProps {
  project: StudioProject
  version: number
  file: RuleFile
  /** The files of this version. */
  files: PackageFiles
  /** The rules of this version, for who approves them. */
  rules?: Readonly<Record<string, { owner?: string }>>
  /** For a table that no version has yet: what the person wrote of it before. */
  begun?: KeptTable
  /** The row that the address names. */
  openRow: string | null
  /** The variant that the address names. Null: the basis. */
  openVariant?: Part
  /** The address of a part of this table, and of a row in it. */
  hrefOf(part: Part, row?: string): string
  mayEdit: boolean
  client: StudioClient
  keeper?: DraftKeeper
  /** What the project has from the library of tables. Null: its switch is off. */
  library?: ProjectLibrary | null
  back: ReactNode
  /** What the business map says about a rule. */
  stateOf: MapStateOf
  onReload(): Promise<void>
  /** The person goes on with their new table under another id. */
  onOtherId(kept: KeptTable): void
}

export function TableEditor({ project, version, file, files, rules = NO_RULES, begun, openRow, openVariant = null, hrefOf, mayEdit, client, keeper, library = null, back, stateOf, onReload, onOtherId }: TableEditorProps) {
  const { t } = useTranslation()
  const id = useId()
  const org = useCurrentOrg()
  const hasAllWays = useGap('flw', org.orgId)
  const userId = useKnownSession().session?.user.id ?? ''
  const grid = useRef<GridHandle>(null)
  const trying = useRef<HTMLElement>(null)
  const beside = useScrollStop<HTMLElement>()
  const params = useMemo(() => ({ orgId: org.orgId, projectId: project.id }), [org.orgId, project.id])
  const first = useRef({ base: { version, ...file }, begun })
  const store = useMemo(() => new TableStore({ client, ...params, keeper: keeper ?? draftKeeper({ userId, ...params }) }, first.current.base), [client, params, userId, keeper])
  const table = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  /** The whole table, with its variants. */
  const { base, columns, draft: entire, isChanged } = table
  const { variants } = entire
  /** The part that is shown. A variant that is gone, also by Undo, shows the basis. */
  const part: Part = variantIn(entire, openVariant) ? openVariant : null
  const shownPart = useRef(part)
  shownPart.current = part
  const view = useMemo(() => partView(), [])
  /** The table that stands in the grid: the basis, or everything that this variant is. */
  const draft = view(entire, part)

  useEffect(() => {
    if (mayEdit) void store.open(first.current.begun)
    return () => store.close()
  }, [store, mayEdit])
  useEffect(() => store.follow({ version, ...file }), [store, version, file])
  /** A cell that somebody writes into is a change too, although the table has it only when they leave the cell. */
  const [isTyping, setTyping] = useState(false)
  const isUnsaved = isChanged || isTyping
  // The tab may be gone a moment after it is out of sight
  useEffect(() => {
    if (!isUnsaved) return
    const keep = () => {
      grid.current?.flush()
      store.keepNow()
    }
    window.addEventListener('beforeunload', keep)
    window.addEventListener('pagehide', keep)
    document.addEventListener('visibilitychange', keep)
    return () => {
      window.removeEventListener('beforeunload', keep)
      window.removeEventListener('pagehide', keep)
      document.removeEventListener('visibilitychange', keep)
    }
  }, [store, isUnsaved])

  // --- The cell with the focus -------------------------------------------------------------------------------------------------------------

  const [asked, setArea] = useState<Area>(() => {
    const row = draft.rows.findIndex(({ id: one }) => one === openRow)
    return row >= 0 ? at(row, 0) : at(...firstCell(columns, entire, part))
  })
  const area = useMemo(() => within(asked, { rows: otherwiseRowOf(draft) + 1, columns: columns.length + 1, page: 1 }), [asked, draft, columns])
  const show = useCallback((next: Area) => {
    setArea(next)
    grid.current?.focus()
  }, [])
  const go = useCallback((place: Place) => show(at(place.row, place.column)), [show])
  const goToRow = useCallback((row: string) => {
    const { draft: last, columns: all } = store.getSnapshot()
    const now = view(last, shownPart.current)
    const index = row === 'otherwise' ? otherwiseRowOf(now) : now.rows.findIndex((one) => one.id === row)
    if (index >= 0) go({ row: index, column: row === 'otherwise' ? all.findIndex(({ kind }) => kind === 'output') : 0 })
  }, [go, store, view])
  /** Where to go once another part is shown. */
  const goTo = useRef<{ part: Part; row: string; column: number } | null>(null)
  const goToCell = (to: Part, row: string, column = 0) => {
    if (to !== part) {
      goTo.current = { part: to, row, column }
      return navigateShell(hrefOf(to))
    }
    const index = row === 'otherwise' ? otherwiseRowOf(draft) : draft.rows.findIndex((one) => one.id === row)
    if (index >= 0) go({ row: index, column })
  }
  const goToFirst = () => setArea(at(...firstCell(columns, entire, part)))
  const from = useRef({ part, row: openRow })
  // Looked at after each drawing: whether the address names another place since then
  useEffect(() => {
    const [before, to] = [from.current, goTo.current]
    from.current = { part, row: openRow }
    if (before.part === part && before.row === openRow) return
    goTo.current = null
    if (to?.part === part) goToCell(part, to.row, to.column)
    else if (openRow !== null) goToRow(openRow)
    // the focus stays on the name of the variant that somebody pressed
    else if (before.part !== part) goToFirst()
  })

  // --- Changes -----------------------------------------------------------------------------------------------------------------------------

  /** What the person said about how this table writes its numbers and days, and what a paste said. */
  const writing = useRef<Partial<Writing>>({})
  /** A count has no results. Whoever goes on to another way without a change has them again, as with the arrow keys in the list. */
  const counted = useRef<{ rule: TableVersion['rule']; draft: TableDraft; before: TableDraft } | null>(null)
  /** What the last paste or press did, for them to read and for a screen reader to say. */
  const [told, setTold] = useState<string | null>(null)
  /** What Undo or Redo did. Whoever sees the table sees it there, and hears it otherwise. */
  const [moved, setMoved] = useState('')
  const now = () => { const { columns: all, draft: last } = store.getSnapshot(); return { columns: all, draft: view(last, shownPart.current) } }
  /** Rows that went out of the basis, and that a variant keeps because it said something about them. */
  const [kept, setKept] = useState<readonly KeptRow[]>([])
  /** Takes over another version of the part that is shown. */
  const change = useCallback((to: TableDraft) => {
    const { columns: all, draft: last } = store.getSnapshot()
    const made = withShown(last, shownPart.current, to, all)
    store.change(made.draft)
    if (made.kept.length > 0) setKept(made.kept)
  }, [store])
  const onWrite = useCallback((place: Place, text: string) => {
    const { columns: all, draft: last } = store.getSnapshot()
    setTold(null)
    change(write({ columns: all, draft: view(last, shownPart.current) }, [{ ...place, text }], store.known, writing.current))
  }, [store, view, change])
  const onPaste = (text: string) => {
    const sheet = readSheet(text)
    if (sheet.length === 0) return
    const { columns: all, draft: last } = now()
    const [row, column] = [Math.min(area.active.row, area.anchor.row), Math.min(area.active.column, area.anchor.column)]
    // The line for all other cases takes one line, and it is no row
    if (row === otherwiseRowOf(last)) return change(write(now(), sheet[0]!.map((cell, index) => ({ row, column: column + index, text: cell })), store.known, writing.current))
    const pasted = paste(all, last, { row, column }, sheet, { writing: writing.current, known: store.known })
    writing.current = pasted.writing
    change(pasted.draft)
    setTold([t('studio.tables.told.pasted', { count: pasted.rows.length }), ...(pasted.leftOut > 0 ? [t('studio.tables.told.leftOut', { count: pasted.leftOut })] : []), ...(pasted.unclear > 0 ? [t('studio.tables.told.unclear', { count: pasted.unclear })] : [])].join(' '))
  }
  const onCommand: GridProps['onCommand'] = (command) => {
    setTold(null)
    switch (command.do) {
      case 'undo':
      case 'redo': {
        const before = now()
        store[command.do]()
        return setMoved(t(command.do === 'undo' ? 'studio.tables.told.undone' : 'studio.tables.told.redone', { what: differenceWords(t, before, now()) }).trim())
      }
      case 'clear': return change(clear(now(), area))
      case 'fill': return change(fillDown(now(), area, store.known))
      case 'shift': {
        const rows = rowsIn(now().draft, area)
        const moved = rows && shiftRows(now().draft, rows, command.by)
        if (!moved || !mayShift) return
        change(moved)
        return show({ ...area, active: { ...area.active, row: area.active.row + command.by }, anchor: { ...area.anchor, row: area.anchor.row + command.by } })
      }
    }
  }
  const press = (command: Parameters<GridProps['onCommand']>[0]) => {
    grid.current?.flush()
    onCommand(command)
  }
  const chosenRows = rowsIn(draft, area)
  const addRow = () => {
    grid.current?.flush()
    const row = Math.min((rowsIn(now().draft, area)?.to ?? newRowOf(now().draft) - 1) + 1, newRowOf(now().draft))
    change(insertRow(now(), row, store.known))
    go({ row, column: 0 })
  }
  const deleteRows = () => {
    grid.current?.flush()
    const rows = rowsIn(now().draft, area)
    if (!rows) return
    const ofBasis = part === null ? 0 : now().draft.rows.slice(rows.from, rows.to + 1).filter((row) => entire.rows.some(({ id: one }) => one === row.id)).length
    change(removeRows(now().draft, rows))
    setTold(ofBasis > 0 ? t('studio.tables.variants.told.leftOut', { count: ofBasis }) : t('studio.tables.told.deleted', { count: rows.to - rows.from + 1 }))
    go({ row: rows.from, column: area.active.column })
  }
  const copyAll = async () => {
    grid.current?.flush()
    try {
      const rows = sheetOf(columns, now().draft)
      // the first column has the names of the rows, and the last one the notes
      await copyTable({ text: writeSheet(rows), html: writeSheetHtml(rows, (column) => column > 0 && column <= columns.length && isOfNumbers(columns[column - 1]!.schema)) })
      setTold(t('studio.tables.told.copied'))
    } catch {
      setTold(t('studio.tables.told.notCopied'))
    }
  }
  /** The table as it stands on the page. With a mistake in it, it would decide something else than what the person sees. */
  const saveDmn = async () => {
    grid.current?.flush()
    const { base, draft: shown } = store.getSnapshot()
    const { table: whole } = readDraft(base.rule, shown, { work: 0 })
    if (!whole) return setTold(t('studio.tables.dmn.told.mistakes'))
    try {
      const { writeDmn } = await fetchCode(() => import('@nexgile/agent-spec/dmn'))
      const { text, formulas } = writeDmn({ ...base.rule, ...sidesOf(base.rule, shown), table: whole })
      saveAs(new Blob([text], { type: 'application/xml' }), `${base.rule.id}.dmn`)
      setTold(formulas.length === 0 ? t('studio.tables.dmn.told.saved') : t('studio.tables.dmn.told.formulas', { count: formulas.length }))
    } catch (error) {
      if (!isLoadFailure(error)) throw error
      setTold(t('studio.tables.dmn.told.notSaved'))
    }
  }
  /** Without Ctrl+V. The browser may ask the person first. */
  const pasteHere = async () => {
    grid.current?.flush()
    try {
      const text = await navigator.clipboard.readText()
      if (readSheet(text).length === 0) setTold(t('studio.tables.told.nothingToPaste'))
      else onPaste(text)
    } catch {
      setTold(t('studio.tables.told.notPasted'))
    }
  }
  const addRowFor = ({ when }: Cases) => {
    const row = newRowOf(now().draft)
    change(insertRow(now(), row, store.known, { cells: columns.map(({ kind, name, schema }) => (kind === 'input' ? writeCondition(name, when[name], schema) : '')) }))
    go({ row, column: Math.max(0, columns.findIndex(({ kind }) => kind === 'output')) })
  }
  /** What a dialog is open for: a new column, one that is there, or the name of a row. */
  const firstColumn = useRef<HTMLButtonElement>(null)
  // Somebody who has just made a new table goes on with its first column
  useEffect(() => firstColumn.current?.focus(), [])
  const [asks, setAsks] = useState<{ column: number | null } | { row: number } | { whole: true } | { variant: Part } | { choice: true } | { compare: true } | { file: true } | null>(null)
  const ask = (about: NonNullable<typeof asks>) => {
    grid.current?.flush()
    setTold(null)
    // the columns are those of the basis, and all variants have them. Only a row that this variant alone has can have another name here
    if (part !== null && 'column' in about) return setTold(t('studio.tables.variants.told.columns'))
    if (part !== null && 'row' in about && !variantIn(entire, part)!.rows.some(({ id: one }) => one === draft.rows[about.row]?.id)) return setTold(t('studio.tables.variants.told.names'))
    setAsks(about)
  }
  // --- Variants ------------------------------------------------------------------------------------------------------------------------------

  /** Where the place of a row does not count, a row of the basis stands where the basis has it. */
  const mayShift = part === null || goesByPlace(draft) || (chosenRows !== null && draft.rows.slice(chosenRows.from, chosenRows.to + 1).every((row) => variantIn(entire, part)?.rows.some(({ id: one }) => one === row.id)))
  const sayVariant = (own: Part, said: VariantSaid, { by, like }: { by: string; like: Part }) => {
    setAsks(null)
    const { draft: last } = store.getSnapshot()
    if (own !== null) return store.change(changeVariant(last, own, said))
    const made = addVariant(last, said, { by, like })
    store.change(made.draft)
    setTold(t('studio.tables.variants.told.added', { variant: said.title }))
    navigateShell(hrefOf(made.id))
  }
  const takeVariants: TakeInDialogProps['onTake'] = (next, { file, count, first }) => {
    setAsks(null)
    store.change(next)
    setTold(count === 0 ? t('studio.tables.variants.told.basisIn', { file }) : t('studio.tables.variants.told.takenIn', { count, file }))
    if (first !== null) navigateShell(hrefOf(first))
  }
  const takeVariant = (own: string) => {
    setAsks(null)
    const { title } = variantIn(entire, own)!
    store.change(removeVariant(store.getSnapshot().draft, own))
    setTold(t('studio.tables.variants.told.removed', { variant: title || own }))
  }
  const held = useMemo(() => heldIn(entire, part), [entire, part])
  const fromBasis = useMemo(() => (part === null ? undefined : besideBasis(entire, part)), [entire, part])
  const keepHeld = ({ variant, row, column }: Held) => store.change(looked(store.getSnapshot().draft, variant, { row, column }))
  const takeHeld = ({ variant, row, column, now: text }: Held) => {
    const { columns: all, draft: last } = store.getSnapshot()
    const shown = shownIn(last, variant)
    const index = row === 'otherwise' ? otherwiseRowOf(shown) : shown.rows.findIndex((one) => one.id === row)
    if (index >= 0) store.change(withShown(last, variant, write({ columns: all, draft: shown }, [{ row: index, column, text }], store.known), all).draft)
  }
  const stillKept = kept.filter(({ variant, row }) => variantIn(entire, variant)?.rows.some((one) => one.id === row))
  const sayColumn = (place: number | null, said: ColumnSaid, goesOn: boolean) => {
    const { columns: all, draft: last } = now()
    if (!goesOn) setAsks(null)
    if (place !== null) {
      store.change(changeColumn(all, last, place, said))
      return go({ row: area.active.row, column: place })
    }
    const added = addColumn(all, last, said, area.active.column)
    store.change(added.draft)
    setTold(t(said.kind === 'input' ? 'studio.tables.columns.told.input' : 'studio.tables.columns.told.output', { column: said.schema.title ?? said.name }))
    // A new result has to be written in every row, and a new condition where it matters. The next column stands behind this one
    if (goesOn) setArea(at(0, added.place))
    else go({ row: 0, column: added.place })
  }
  const takeColumn = (place: number) => {
    const { columns: all, draft: last } = now()
    setAsks(null)
    store.change(removeColumn(all, last, place))
    setTold(t('studio.tables.columns.told.removed', { column: all[place]!.title }))
    go({ row: area.active.row, column: Math.max(0, place - 1) })
  }
  /** The focus stays in the list of ways: whoever looks for one goes through them. */
  const chooseWay = (fits: Fits) => {
    grid.current?.flush()
    const { base: of, draft: last, columns: all } = store.getSnapshot()
    const before = counted.current?.rule === of.rule && counted.current.draft === last ? counted.current.before : last
    const next = changeFits(of.rule, before, fits)
    counted.current = fits === 'count' ? { rule: of.rule, draft: next, before } : null
    store.change(next)
    setTold(fits === 'count' && all.some(({ kind }) => kind === 'output') ? t('studio.tables.told.noResults') : null)
  }
  const nameWhole = (said: Pick<Whole, 'name' | 'schema'>) => {
    setAsks(null)
    store.change(changeWhole(store.getSnapshot().base.rule, now().draft, said))
  }
  const nameRow = (place: number, name: string) => {
    setAsks(null)
    change(renameRow(now().draft, place, name))
    go({ row: place, column: area.active.column })
  }
  const onWriting = (said: Partial<Writing>) => {
    writing.current = { ...writing.current, ...said }
    change(clarified(columns, now().draft, said))
  }
  /** Says what holds in a place that two people changed. The question goes with the answer, and the focus goes to the place. */
  const onBoth = (one: BothChanged, holds: 'theirs' | 'mine') => {
    const { row, column, theirs, variant, part: what } = one
    if (variant !== undefined || what !== undefined) {
      store.settle(one)
      if (holds === 'theirs') store.change(takeTheirs(store.getSnapshot().draft, one))
      if (row !== null) return goToCell(variant ?? null, row, column ?? 0)
      if (variant !== undefined && variant !== part) navigateShell(hrefOf(variant))
      return grid.current?.focus()
    }
    const { draft: basis } = store.getSnapshot()
    const index = row === 'otherwise' ? otherwiseRowOf(basis) : basis.rows.findIndex((other) => other.id === row)
    store.settle(one)
    if (index < 0) return grid.current?.focus()
    if (holds === 'theirs') {
      const to = column !== null ? write({ columns: store.getSnapshot().columns, draft: basis }, [{ row: index, column, text: theirs ?? '' }], store.known)
        : row === 'otherwise' ? { ...basis, otherwise: null } : removeRows(basis, { from: index, to: index })
      const made = withShown(basis, null, to, store.getSnapshot().columns)
      store.change(made.draft)
      if (made.kept.length > 0) setKept(made.kept)
    }
    if (row !== null) goToCell(null, row, column ?? 0)
  }

  // --- What is said about the table ----------------------------------------------------------------------------------------------------------

  const question = useMemo<TableQuestion>(() => ({ rule: base.rule, draft: entire, cases: null, part }), [base.rule, entire, part])
  const answered = useTableAnswer(question)
  // what was found in another part says nothing about the one that is shown now
  const found = answered?.question.part === part ? answered : null
  const isNow = found?.question.draft === entire
  const about = useMemo(() => (found && !isNow ? shownIn(found.question.draft, part) : draft), [found, isNow, part, draft])
  const findings = useMemo(() => found && { ...found.answer.findings, mistakes: found.answer.findings.mistakes.filter(({ variant = null }) => variant === part) }, [found, part])
  /** Each variant as a whole table: that takes longer, and the shown one does not wait for it. */
  const eachQuestion = useMemo<TableQuestion | null>(() => (variants ? { rule: base.rule, draft: entire, cases: null, each: true } : null), [base.rule, entire, variants])
  const each = useTableAnswer(eachQuestion)?.answer.parts ?? null
  const marks = useMemo(() => {
    if (!findings || findings.mistakes.length === 0) return NO_MARKS
    const all = new Map<string, RowMarks>()
    for (const { row, column, severity } of findings.mistakes) {
      const key = row === 'otherwise' ? row : about.rows[row]!.id
      const old = all.get(key) ?? {}
      all.set(key, { ...old, [column]: old[column] === 'error' ? 'error' : severity })
    }
    return all
  }, [findings, about])
  const flagged = useMemo(() => new Set(findings ? [...findings.check.overlaps.flatMap(({ rows }) => rows), ...findings.check.never.map(({ row }) => row)] : []), [findings])
  /** What keeps the table from being saved, in all of its parts. */
  const wrong = useMemo(() => {
    const { mistakes = [], variants: ofVariants = [] } = answered?.answer.findings ?? {}
    return { ...Object.groupBy([...mistakes.flatMap(({ severity, variant = null }) => (severity === 'error' ? [variant ?? ''] : [])), ...ofVariants.map(({ variant }) => variant ?? '')], (one) => one) }
  }, [answered])
  const errors = Object.values(wrong).reduce((sum, one) => sum + (one?.length ?? 0), 0)
  const things = findings ? findings.check.overlaps.length + findings.check.isMore.overlaps + (findings.check.emptyGives === null ? findings.check.gaps.length : 0) + findings.check.never.length + findings.check.spellings.length + (findings.problem ? 1 : 0) : null
  const heldBy = useMemo(() => Object.groupBy(heldIn(entire, null), ({ variant }) => variant), [entire])
  const newsOf = (one: Part): PartNews => ({
    wrong: wrong[one ?? '']?.length ?? 0, things: one === part ? (things ?? 0) : one === null ? 0 : (each?.get(one)?.things ?? 0), held: one === null ? 0 : (heldBy[one]?.length ?? 0),
  })
  const [tried, setTried] = useState<{ rows: ReadonlySet<string>; part: Part }>({ rows: NONE_DECIDED, part: null })
  const onDecided = useCallback((rows: ReadonlySet<string>, by: Part) => setTried({ rows, part: by }), [])
  const decided = tried.part === part ? tried.rows : NONE_DECIDED
  const widths = useMemo(() => widthsOf(columns, draft, fromBasis), [columns, part]) // eslint-disable-line react-hooks/exhaustive-deps -- a column does not become wider while somebody writes into it

  const activeColumn = columns[area.active.column]
  const activeText = textAt({ columns, draft }, area.active)
  const activeKey = area.active.row === otherwiseRowOf(draft) ? 'otherwise' : area.active.row
  const activeMistake = isNow ? findings?.mistakes.find(({ row, column }) => row === activeKey && column === (activeColumn ? area.active.column : 'note')) : undefined
  const activeWords = activeMistake?.message ?? (activeColumn && activeKey !== 'otherwise' && area.active.row < draft.rows.length ? cellWords(t, activeColumn, activeText) : '')

  // --- Saving ------------------------------------------------------------------------------------------------------------------------------

  const [message, setMessage] = useState('')
  const [isRefused, setRefused] = useState(false)
  const bar = useRef<HTMLFormElement | null>(null)
  const barRef = useKeptBar(bar)
  const news = useRef<HTMLParagraphElement>(null)
  const decide = useRef<HTMLHeadingElement>(null)
  const save = async (after?: () => void) => {
    grid.current?.flush()
    if (!store.getSnapshot().isChanged) return
    const isSaved = await store.save(message.trim())
    const { refused, both } = store.getSnapshot()
    // a cell that is not right yet keeps the table from being saved, and the list beside it says which
    setRefused(!isSaved && refused === null && both.length === 0)
    if (isSaved) {
      // what somebody writes about the next one meanwhile stays
      setMessage((now) => (now === message ? '' : now))
      // The bar goes with the last change, and the focus must not go with it: not to the page, and not to `main`, which has it after a second
      // press of a button that waits
      const { activeElement } = document
      if (!activeElement || activeElement.contains(news.current) || bar.current?.contains(activeElement)) news.current?.focus()
    } else if (both.length > 0) decide.current?.focus()
    const why = refused && typeof refused === 'object' ? refused.error : null
    if (isSaved || refused === 'gone' || statusOf(why) === 404 || statusOf(why) === 403 || lockedOf(why)) void onReload()
    if (isSaved) after?.()
  }
  const onKeyDown = (event: Parameters<typeof isKey>[0] & { preventDefault(): void }) => {
    if (!isKey(event, 's')) return
    event.preventDefault()
    if (mayEdit) void save()
  }
  useKeysNowhere(onKeyDown)
  const [leave, setLeave] = useState<{ go(): void; signsOut: boolean } | null>(null)
  useEffect(() => (isUnsaved ? guardLeaving((leaveNow, signsOut) => setLeave({ go: leaveNow, signsOut }), ['rule']) : undefined), [isUnsaved])
  /** The table that goes on under another id. The page moves there when nothing here is a change any more, or it would ask about that first. */
  const [moving, setMoving] = useState<KeptTable | null>(null)
  useEffect(() => { if (moving && !isUnsaved) onOtherId(moving) }, [moving, isUnsaved, onOtherId])
  const saveAndLeave = async () => {
    await save(leave?.go)
    setLeave(null)
  }

  // --- The page ----------------------------------------------------------------------------------------------------------------------------

  const { rule } = base
  const refusedBy = table.refused && typeof table.refused === 'object' ? table.refused.error : null
  const isLocked = lockedOf(refusedBy) !== null
  const problem = refusedBy === null || isLocked ? null : studioProblem(refusedBy)
  useLockEnd(refusedBy, project.locks, () => store.seen())
  const isNewTable = isNew(base)
  const next = otherId(rule.id, files)
  const whole = wholeIn(rule, draft)
  const hasInputs = columns.some(({ kind }) => kind === 'input')
  const tryIt = hasInputs && (
    <section ref={trying} aria-labelledby={`${id}-try`} className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-raised p-4 shadow-lift-1" data-table-try="">
      <h3 id={`${id}-try`} tabIndex={-1} className="flex items-center gap-2 border-b border-border pb-2 text-label font-semibold outline-none"><FlaskConical className="size-4 text-accent" aria-hidden="true" />{t('studio.tables.try.title')}</h3>
      <TryIt client={client} params={params} version={version} rule={rule} draft={entire} part={part} onDecided={onDecided} onShow={(row, by) => goToCell(by, row)} isWide={hasAllWays && !variants} />
    </section>
  )
  const goToTry = () => {
    grid.current?.flush()
    const first = trying.current?.querySelector<HTMLElement>('input, select')
    first?.focus({ preventScroll: true })
    trying.current?.scrollIntoView({ block: 'nearest' })
  }
  const saved = rule.table.variants?.of.find((one) => one.id === part)
  const mapPath = studioProjectPath(org.slug, project.id, 'map', { entry: part !== null && saved ? `variant/${partId(rule.id, part)}` : `rule/${rule.id}` })
  const state = stateOf(rule)
  /** What the business map says about the part that is shown. A variant that no version has yet is not in it. */
  const stateHere = part === null ? state : saved && stateOf({ id: partId(rule.id, part), state: saved.state })
  const isApproved = rule.state === 'approved' && (rule.table.variants?.of ?? []).every((one) => one.state === 'approved')
  const input = useMemo(() => sidesOf(rule, entire).input, [rule, entire])
  /** Variants are added where the switch is on. A table that has them shows them in any case. */
  const mayVary = mayEdit && hasAllWays && hasInputs
  const owners = useMemo(() => {
    const said = [...Object.values(rules).map(({ owner }) => owner), ...(variants?.of.map(({ owner }) => owner) ?? [])]
    return [...new Set(said.filter((one): one is string => typeof one === 'string' && one !== ''))].sort()
  }, [rules, variants])
  const activeRow = activeKey === 'otherwise' ? 'otherwise' : draft.rows[activeKey]?.id
  const basisSays = activeRow === undefined ? null : (fromBasis?.get(activeRow)?.basis[area.active.column] ?? null)
  const toState = stateHere !== undefined && <ShellLink href={mapPath} className={`${LINK} rounded-full bg-accent-tint px-2 py-1`} data-to-map={stateHere}>{t(stateHere === 'asking' || stateHere === 'unknown' ? 'studio.edit.thing.toMap' : `studio.tables.state.${stateHere}`)}</ShellLink>
  return (
    <div className="flex min-w-0 flex-1 flex-col text-label-sm min-[50rem]:min-h-0" onKeyDown={onKeyDown} data-table-editor={rule.id} data-ready={findings ? '' : undefined} data-table-errors={errors} data-table-checked={about === draft && findings !== null ? '' : undefined}>
      <p role="status" className="sr-only" data-table-moved="">{moved}</p>
      <div role="status" className="min-w-0 empty:sr-only">
        {table.saved && (
          <p ref={news} tabIndex={-1} className={`${LINE} bg-fill-selected outline-none`} data-table-saved={table.saved.version}>
            <span>{t(table.saved.joined ? 'studio.code.savedJoined' : 'studio.code.saved', { version: table.saved.version })}</span>
            {!isApproved && <ShellLink href={mapPath} className={LINK}>{t('studio.tables.toApprove')}</ShellLink>}
            {!isApproved && <span className="text-secondary" data-until-approved="">{t('studio.tables.untilApproved')}</span>}
          </p>
        )}
        {told !== null && <p className={LINE} data-table-told="">{told}</p>}
        {table.gaveWay.length > 0 && <p className={`${LINE} bg-fill-selected`} data-gave-way={table.gaveWay.length}>{t('studio.tables.columns.gaveWay', { names: formatList(table.gaveWay) })}</p>}
        {table.brought !== null && table.both.length === 0 && <p className={`${LINE} bg-fill-selected`} data-brought={table.brought}>{t('studio.code.brought', { version: table.brought })}</p>}
        {mayEdit && !table.keeps && isChanged && <p className={LINE} data-not-kept="">{t('studio.code.notKept')}</p>}
        {!mayEdit && <p className={LINE} data-only-read="">{t('studio.tables.onlyRead')}</p>}
      </div>
      {stillKept.length > 0 && mayEdit && <KeptRows kept={stillKept} draft={entire} onSeen={() => { setKept([]); grid.current?.focus() }} onOut={() => { store.change(withoutKept(store.getSnapshot().draft, stillKept)); setKept([]); grid.current?.focus() }} />}
      {!isChanged && table.kept.map((draftOfBefore, nth) => (
        <div key={draftOfBefore.id} className={`${LINE} bg-fill-selected`} data-kept-draft={draftOfBefore.id}>
          <p id={`${id}-kept-${nth}`} className="min-w-0 flex-1 basis-72 wrap-anywhere">{t('studio.tables.kept', { time: formatDateTime(new Date(draftOfBefore.at).toISOString()), version: draftOfBefore.base })}</p>
          <div role="group" aria-labelledby={`${id}-kept-${nth}`} className="flex flex-wrap gap-2">
            <PrimaryButton onClick={() => { store.goOnWith(draftOfBefore); grid.current?.focus() }}>{t('studio.code.kept.goOn')}</PrimaryButton>
            <SecondaryButton onClick={() => { void store.throwAway(draftOfBefore); grid.current?.focus() }}>{t('studio.code.kept.throwAway')}</SecondaryButton>
          </div>
        </div>
      ))}
      <div role="alert" className="min-w-0 empty:hidden">
        {table.refused === 'gone' && <p className={`${LINE} font-medium text-destructive`} data-table-gone="">{t('studio.tables.goneMeanwhile')}</p>}
        {table.refused === 'taken' && (
          <div className={`${LINE} text-foreground`} data-table-taken="">
            <p className="min-w-0 flex-1 basis-72 wrap-anywhere">{t('studio.tables.new.taken', { id: rule.id })}</p>
            <PrimaryButton onClick={() => { grid.current?.flush(); setMoving(store.handOver(next)) }}>{t('studio.tables.new.otherId', { id: next })}</PrimaryButton>
          </div>
        )}
        {isLocked && isChanged && <LockedSave refused={refusedBy} copy={{ client, project, change: () => { grid.current?.flush(); return store.toSave(message.trim()) } }} />}
        {problem && !problem.silent && <div className={LINE} data-studio-problem={problem.key}><RequestError problem={problem} /></div>}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-3 bg-sunken p-3 min-[50rem]:min-h-0 min-[50rem]:overflow-y-auto min-[64rem]:flex-row">
        {variants && (
          <div className="flex min-w-0 flex-col gap-3 min-[64rem]:sticky min-[64rem]:top-0 min-[64rem]:max-h-full min-[64rem]:w-[17rem] min-[64rem]:flex-none min-[64rem]:self-start min-[64rem]:overflow-y-auto">
            <VariantsCard draft={entire} part={part} newsOf={newsOf} hrefOf={hrefOf} mayEdit={mayVary} onChoice={() => ask({ choice: true })} onCompare={() => ask({ compare: true })} />
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <section aria-labelledby={`${id}-title`} className="@container flex min-w-0 flex-1 flex-col rounded-xl border border-border bg-raised shadow-lift-1">
            <header className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 sm:px-4">
              {back}
              <h2 id={`${id}-title`} tabIndex={-1} dir="auto" className="min-w-0 text-label-lg font-semibold outline-none wrap-anywhere">{rule.title}</h2>
              {rule.description && <p dir="auto" className="order-last w-full text-secondary wrap-anywhere">{rule.description}</p>}
              {variants && <p className="rounded-full bg-sunken px-2 py-0.5 text-secondary" data-basis-rows={entire.rows.length}>{t('studio.tables.rows', { count: entire.rows.length })}</p>}
              {isNewTable ? <p className="text-secondary" data-new-table-words="">{t('studio.tables.new.notSaved')}</p> : (
                <p className="ms-auto flex flex-wrap items-center gap-2">
                  {!variants && toState}
                  <ShellLink href={studioProjectPath(org.slug, project.id, 'code', { file: pathOfRule(rule.id) })} className={LINK}>{t('studio.tables.toFile')}</ShellLink>
                </p>
              )}
              {(variants || mayVary) && columns.length > 0 && (
                <div className="flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-2" data-variants-tools="">
                  {variants && (
                    <p className="flex min-w-0 flex-wrap items-center gap-1.5 text-secondary">
                      {t('studio.tables.variants.chosenBy')}
                      {mayVary ? <button type="button" onClick={() => ask({ choice: true })} title={t('studio.tables.variants.choice.title')} className={`min-w-0 rounded-full bg-accent-tint px-2 py-1 font-medium text-accent wrap-anywhere hover:bg-accent-tint-strong ${FOCUS}`} data-chosen-by={variants.by}>{variants.by || t('studio.tables.variants.by.choose')}</button>
                        : <span className="min-w-0 rounded-full bg-sunken px-2 py-1 font-medium text-foreground wrap-anywhere" data-chosen-by={variants.by}>{variants.by}</span>}
                    </p>
                  )}
                  {mayVary && (
                    <span className={`flex flex-wrap items-center gap-2 ${variants ? 'sm:ms-auto' : ''}`}>
                      <SecondaryButton onClick={() => ask({ file: true })} className="h-8 gap-1.5" data-take-in-variants=""><FileUp aria-hidden="true" className="size-4 shrink-0" />{t('studio.tables.variants.file.open')}</SecondaryButton>
                      <VariantButton isMain={variants !== undefined} onPress={() => ask({ variant: null })} />
                    </span>
                  )}
                </div>
              )}
              {columns.length === 0 && mayEdit && (
                <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 py-1" data-no-columns="">
                  <p className="min-w-0 flex-1 basis-72 wrap-anywhere">{t('studio.tables.new.noColumns')}</p>
                  <PrimaryButton onClick={() => ask({ column: null })} ref={firstColumn} data-first-column="">{t('studio.tables.columns.add')}</PrimaryButton>
                </div>
              )}
            </header>
            {variants && (
              <PartHead
                draft={entire} part={part} schema={variants.by === '' ? null : choiceOf({ input }, variants.by)} owner={rule.owner ?? null} things={isNow ? things : null} wrong={wrong[part ?? '']?.length ?? 0} state={toState}
                mayEdit={mayEdit} onEdit={() => ask({ variant: part })}
              />
            )}
            <div className="flex min-w-0 flex-wrap items-center gap-2 border-t border-border px-3 py-2 sm:px-4" role="group" aria-label={t('studio.tables.tools.label')}>
              <label className="flex min-w-0 flex-wrap items-center gap-1.5">
                <span className="text-secondary">{t(hasAllWays ? 'studio.tables.ways.label' : 'studio.tables.fits.label')}</span>
                <select value={draft.fits} disabled={!mayEdit || part !== null} aria-describedby={part === null ? undefined : `${id}-ways`} onChange={(event) => chooseWay(event.target.value as Fits)} className={`min-h-8 min-w-0 max-w-full rounded-lg border border-[color:var(--border-control)] bg-background px-2 py-1 leading-tight ${FOCUS}`} data-table-fits="">
                  {waysFor(hasAllWays, draft.fits).map((fits) => <option key={fits} value={fits}>{wayWords(t, fits, hasAllWays)}</option>)}
                </select>
              </label>
              {part !== null && <p id={`${id}-ways`} className="min-w-0 text-secondary">{t('studio.tables.variants.told.ways')}</p>}
              {hasAllWays && hasInputs && <PrimaryButton onClick={goToTry} className="h-8" data-to-try="">{t('studio.tables.try.title')}</PrimaryButton>}
              {mayEdit && (
                <>
                  <span className="flex min-w-0 flex-wrap items-center gap-1">
                    <Tool icon={Undo2} label={t('studio.tables.tools.undo')} disabled={!table.canUndo} onPress={() => press({ do: 'undo' })} name="undo" />
                    <Tool icon={Redo2} label={t('studio.tables.tools.redo')} disabled={!table.canRedo} onPress={() => press({ do: 'redo' })} name="redo" />
                    <Tool icon={BetweenHorizontalStart} label={t('studio.tables.tools.addRow')} onPress={addRow} name="add-row" withWords />
                    <Tool icon={Trash2} label={t('studio.tables.tools.deleteRows', { count: chosenRows ? chosenRows.to - chosenRows.from + 1 : 1 })} disabled={!chosenRows} onPress={deleteRows} name="delete-rows" withWords />
                    <Tool icon={ArrowUp} label={t('studio.tables.tools.up')} disabled={!chosenRows || !mayShift || chosenRows.from === 0} onPress={() => press({ do: 'shift', by: -1 })} name="row-up" />
                    <Tool icon={ArrowDown} label={t('studio.tables.tools.down')} disabled={!chosenRows || !mayShift || chosenRows.to === draft.rows.length - 1} onPress={() => press({ do: 'shift', by: 1 })} name="row-down" />
                    <Tool icon={Tag} label={t('studio.tables.tools.nameRow')} disabled={!chosenRows} onPress={() => ask({ row: rowsIn(now().draft, area)?.from ?? 0 })} name="name-row" />
                  </span>
                  {part === null && <span className="flex items-center gap-1">
                    <Tool icon={BetweenVerticalStart} label={t('studio.tables.tools.addColumn')} onPress={() => ask({ column: null })} name="add-column" withWords />
                    <Tool icon={Columns3Cog} label={t('studio.tables.tools.changeColumn')} disabled={!activeColumn} onPress={() => ask({ column: area.active.column })} name="change-column" withWords />
                  </span>}
                </>
              )}
              <span className="ms-auto flex min-w-0 flex-wrap items-center gap-1">
                <Tool icon={Copy} label={t('studio.tables.tools.copy')} onPress={() => void copyAll()} name="copy-all" withWords />
                <Tool icon={FileDown} label={t('studio.tables.dmn.save')} onPress={() => void saveDmn()} name="save-dmn" withWords />
                {mayEdit && <Tool icon={ClipboardPaste} label={t('studio.tables.tools.paste')} onPress={() => void pasteHere()} name="paste" withWords />}
              </span>
            </div>
            {hasOrder(draft.fits) && <OrderEditor columns={columns} draft={draft} mayEdit={mayEdit && part === null} onSay={(place, said) => { grid.current?.flush(); store.change(changeColumn(columns, now().draft, place, said)) }} />}
            {whole && !whole.isPlain && (
              <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-border px-3 py-2 sm:px-4" data-table-whole={whole.name}>
                <span dir="auto" className="min-w-0 wrap-anywhere">{t(draft.fits === 'count' ? 'studio.tables.whole.saysCount' : 'studio.tables.whole.saysList', { name: whole.schema.title ?? whole.name })}</span>
                {mayEdit && part === null && <button type="button" onClick={() => ask({ whole: true })} className={`rounded-sm font-medium text-accent underline-offset-2 hover:underline ${FOCUS}`} data-name-whole="">{t('studio.tables.whole.name')}</button>}
              </p>
            )}
            <div className="flex min-w-0 flex-auto flex-col max-[49.99rem]:h-[70dvh] max-[49.99rem]:flex-none">
              <Grid
                ref={grid} label={rule.title} describedBy={`${id}-cell`} columns={columns} widths={widths} draft={draft} marks={marks} flagged={flagged} decided={decided} mayEdit={mayEdit} beside={fromBasis}
                area={area} onArea={setArea} onWrite={onWrite} onTyping={setTyping} onPaste={onPaste} onHead={ask} onCommand={onCommand}
              />
              <div className="flex min-h-14 min-w-0 flex-col gap-0.5 bg-navigator px-3 py-1.5 sm:px-4" data-cell-bar="">
                {/* Whoever may not write in the table cannot open a long cell, and on a phone one line has no room for the place and the words */}
                <p className={`min-w-0 ${mayEdit ? 'max-sm:line-clamp-4 max-sm:wrap-anywhere sm:truncate' : 'line-clamp-4 wrap-anywhere'}`} dir="auto"><span className="text-secondary" data-cell-place="">{t('studio.tables.findings.place', { row: rowWords(t, numbersOf(draft.rows), activeKey === 'otherwise' ? 'otherwise' : (draft.rows[activeKey]?.id ?? '')), column: activeColumn?.title ?? t('studio.tables.column.note') })}{activeColumn && ` (${columnWords(t, activeColumn.schema)})`}</span> <span data-cell-text="">{activeText}</span></p>
                <p id={`${id}-cell`} dir="auto" className={`min-w-0 wrap-anywhere ${activeMistake?.severity === 'error' ? 'text-destructive' : 'text-secondary'}`} data-cell-words="">{activeWords}{basisSays !== null && <span className="text-secondary" data-cell-basis="">{activeWords ? ' · ' : ''}{t('studio.tables.variants.basisSays', { value: basisSays.trim() === '' ? t('studio.tables.variants.nothing') : basisSays })}</span>}</p>
              </div>
              <p className="px-3 py-1.5 text-secondary sm:px-4 pointer-coarse:hidden">{t(mayEdit ? 'studio.tables.grid.keys' : 'studio.tables.grid.keysToRead')}</p>
              <p className="hidden px-3 py-1.5 text-secondary sm:px-4 pointer-coarse:block">{t(mayEdit ? 'studio.tables.grid.touch' : 'studio.tables.grid.touchToRead')}</p>
            </div>
            {variants && <HeldValues held={held} draft={entire} columns={columns} mayEdit={mayEdit} onLook={({ variant, row, column }) => goToCell(variant, row, column)} onKeep={keepHeld} onTake={takeHeld} />}
            {variants && <LeftOut draft={entire} part={part} mayEdit={mayEdit} onTakeBack={(row) => { if (part !== null) store.change(takeBack(store.getSnapshot().draft, part, row)) }} />}
          </section>
          {hasAllWays && !variants && tryIt}
        </div>
        <aside ref={beside} aria-label={t('studio.tables.beside')} className="flex min-w-0 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent flex-col gap-3 min-[64rem]:sticky min-[64rem]:top-0 min-[64rem]:max-h-full min-[64rem]:w-[21rem] min-[64rem]:flex-none min-[64rem]:self-start min-[64rem]:overflow-y-auto">
          {table.both.length > 0 && (
            <section className="flex min-w-0 flex-col gap-2" data-both-changed={table.both.length}>
              <h3 ref={decide} tabIndex={-1} className="font-semibold outline-none">{t('studio.tables.both.title', { version: table.brought ?? base.version })}</h3>
              <BothChangedList both={table.both} columns={columns} draft={entire} onTheirs={(one) => onBoth(one, 'theirs')} onMine={(one) => onBoth(one, 'mine')} onGo={({ row, column }) => goToCell(null, row === otherwiseRowOf(entire) ? 'otherwise' : (entire.rows[row]?.id ?? ''), column)} />
            </section>
          )}
          {variants && activeRow !== undefined && <RowInAll draft={entire} view={draft} columns={columns} part={part} row={activeRow} column={area.active.column} hrefOf={hrefOf} />}
          {variants && tryIt}
          <section className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-raised p-4 shadow-lift-1" data-table-findings="">
            <h3 className="flex items-center gap-2 border-b border-border pb-2 text-label font-semibold"><ClipboardCheck className="size-4 text-accent" aria-hidden="true" />{t('studio.tables.findings.title')}</h3>
            {findings && variants && <PartMistakes draft={entire} part={part} mistakes={findings.variants} mayEdit={mayVary} wrong={wrong} hrefOf={hrefOf} onChoice={() => ask({ choice: true })} onEdit={(one) => ask({ variant: one })} />}
            {findings ? <Findings columns={columns} draft={about} findings={findings} mayEdit={mayEdit} onGo={go} onAddRow={addRowFor} onAny={() => change(anyWhereEmpty(now()))} onWriting={onWriting} /> : <Reading text={t('studio.code.findings.checking')} />}
          </section>
          {hasAllWays ? (
            <section className="flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-raised p-4 shadow-lift-1">
              <h3 className="flex items-center gap-2 border-b border-border pb-2 text-label font-semibold"><Rows3 className="size-4 text-accent" aria-hidden="true" />{t('studio.tables.ways.title')}</h3>
              <WaysPanel fits={draft.fits} />
            </section>
          ) : !variants && tryIt}
          {library && !isNew(file) && <FromLibrary client={client} project={project} version={version} rule={file.rule} library={library} mayEdit={mayEdit} isUnsaved={isUnsaved} onReload={onReload} />}
        </aside>
      </div>
      {isChanged && mayEdit && (
        <form ref={barRef} data-kept-bar="" onSubmit={(event: FormEvent) => { event.preventDefault(); void save() }} aria-label={t('studio.code.saveBar')} className="kept-bar sticky bottom-0 z-[var(--z-sticky)] flex min-w-0 flex-wrap items-end gap-x-3 gap-y-2 border-t border-border bg-background px-3 py-2 sm:px-4" data-save-bar="">
          <p role="status" className={`self-center font-medium ${isRefused && errors > 0 ? 'text-destructive' : ''}`} data-save-words="">{errors > 0 ? t('studio.tables.save.notRight', { count: errors }) : table.both.length > 0 ? t('studio.tables.save.decide', { count: table.both.length }) : variants ? t('studio.tables.variants.saveAgain') : state === 'approved' ? t('studio.tables.save.again') : t('studio.tables.save.changed')}</p>
          <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1 min-[50rem]:flex-row min-[50rem]:items-center min-[50rem]:gap-2">
            <label htmlFor={`${id}-message`} className="shrink-0 text-secondary">{t('studio.code.message')}</label>
            <input id={`${id}-message`} dir="auto" value={message} maxLength={STUDIO_PROJECT_LIMITS.message} onChange={(event) => setMessage(event.target.value)} autoComplete="off" className={`h-8 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 ${FOCUS}`} />
          </div>
          <PrimaryButton type="submit" disabled={table.saving} data-save-table="">{t(table.saving ? 'studio.code.saving' : 'studio.code.save')}</PrimaryButton>
        </form>
      )}
      {asks && 'column' in asks && (
        <ColumnDialog
          key={asks.column ?? `new ${columns.length}`} client={client} params={params} rule={rule.id} files={files} columns={columns} column={asks.column === null ? null : (columns[asks.column] ?? null)}
          onSay={(said, goesOn) => sayColumn(asks.column, said, goesOn)} onRemove={() => { if (asks.column !== null) takeColumn(asks.column) }} onClose={() => setAsks(null)}
        />
      )}
      {asks && 'row' in asks && draft.rows[asks.row] && <RowNameDialog rule={rule.id} files={files} rows={draft.rows} place={asks.row} onSay={(name) => nameRow(asks.row, name)} onClose={() => setAsks(null)} />}
      {asks && 'whole' in asks && whole && <WholeDialog rule={rule.id} files={files} whole={whole} isCount={draft.fits === 'count'} onSay={nameWhole} onClose={() => setAsks(null)} />}
      {asks && 'variant' in asks && <VariantDialog draft={entire} input={input} own={asks.variant} owner={rule.owner ?? null} owners={owners} onSay={(said, more) => sayVariant(asks.variant, said, more)} onRemove={() => { if (asks.variant !== null) takeVariant(asks.variant) }} onAddColumn={() => setAsks({ column: null })} onClose={() => setAsks(null)} />}
      {asks && 'choice' in asks && <ChoiceDialog draft={entire} input={input} onSay={(said) => { setAsks(null); store.change(chooseBy(store.getSnapshot().draft, said)) }} onClose={() => setAsks(null)} />}
      {asks && 'compare' in asks && variants && <CompareDialog draft={entire} columns={columns} part={part} hrefOf={hrefOf} onClose={() => setAsks(null)} />}
      {asks && 'file' in asks && (
        <Suspense fallback={null}>
          <TakeInDialog draft={entire} columns={columns} input={input} onTake={takeVariants} onAddColumn={() => setAsks({ column: null })} onClose={() => setAsks(null)} />
        </Suspense>
      )}
      {leave && (
        <SettingsDialog
          name="leave-table" title={t('studio.code.leave.title')} busy={table.saving} onClose={() => setLeave(null)} onSubmit={() => void saveAndLeave()}
          description={<p>{t(leave.signsOut ? 'studio.code.leave.signsOut' : table.keeps ? 'studio.code.leave.about' : 'studio.code.leave.notKept', { count: 1 })}</p>}
          actions={
            <>
              <SecondaryButton onClick={() => setLeave(null)} disabled={table.saving}>{t('studio.code.leave.stay')}</SecondaryButton>
              <SecondaryButton onClick={leave.go} disabled={table.saving}>{t('studio.code.leave.go')}</SecondaryButton>
              <PrimaryButton type="submit" disabled={table.saving}>{t(table.saving ? 'studio.code.saving' : 'studio.code.leave.save')}</PrimaryButton>
            </>
          }
        />
      )}
    </div>
  )
}

function VariantButton({ isMain, onPress }: { isMain: boolean; onPress(): void }) {
  const { t } = useTranslation()
  const Button = isMain ? PrimaryButton : SecondaryButton
  return <Button onClick={onPress} className="h-8 gap-1.5" data-add-variant=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('studio.tables.variants.add')}</Button>
}

function Tool({ icon: Icon, label, onPress, name, disabled = false, withWords = false }: { icon: LucideIcon; label: string; onPress(): void; name: string; disabled?: boolean; withWords?: boolean }) {
  return (
    <button type="button" {...notNow(disabled, onPress)} aria-label={withWords ? undefined : label} title={label} className={`inline-flex h-8 min-w-8 items-center justify-center gap-1.5 rounded-md border border-border bg-background px-1.5 font-medium hover:bg-accent-tint hover:text-accent aria-disabled:cursor-not-allowed aria-disabled:opacity-50 ${FOCUS}`} data-table-tool={name}>
      <Icon aria-hidden="true" className="size-4 shrink-0" />{withWords && <span className={name.startsWith('add-') ? 'sr-only @[54rem]:not-sr-only' : 'sr-only @[78rem]:not-sr-only'}>{label}</span>}
    </button>
  )
}
