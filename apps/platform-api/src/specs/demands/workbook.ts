/**
 * The customer's own Excel file, filled in (SCP-1): which columns of it an answer can go in, and a copy with the answers
 * there. Pure: bytes in, bytes out.
 *
 * Only the cells of the chosen columns change, in the rows of the demands (`fill-sheet.ts`); every other part of the file
 * is copied as it is packed. One thing is added for a workbook with formulas: Excel is asked to work them out when it
 * opens the file, so that a sum over the answers does not show the number from before.
 */
import { DEMAND_LIMITS, EXCEL_COLUMNS_MAX, type DemandFillField, type DemandState, type DemandWorkbook, type DemandWorkbookSheet, type FillDemandWorkbookBody } from '@nexgile/platform-client'
import { partSize, readInPieces } from '@nexgile/file-readers/office-package'
import { replaceParts } from '@nexgile/file-readers/replace-parts'
import { openWorkbookWithin, TableFileFault } from '@nexgile/file-readers/table-file'
import { columnsOf, readBlocks, textAt } from '@nexgile/file-readers/table-text'
import { readWorkbook, type Sheet, type Workbook } from '@nexgile/file-readers/xlsx-sheets'
import { areaOf } from '@nexgile/file-readers/xlsx-workbook'
import { fillSheet, type CellText } from './fill-sheet.ts'
import { DemandsRefused } from './source.ts'

/** The XML of one sheet that is filled in. */
export const FILLED_SHEET_MAX_BYTES = 64 * 1024 * 1024
/** Free columns offered beside the last one the sheet uses. */
const FREE_COLUMNS = 5
const COLUMNS_MAX = 200
const CHOICES_MAX = 50

/** A demand's place in the file: the heading the converter gave its sheet, and its row. */
export interface PlacedDemand {
  headingPath: readonly string[]
  row: number | null
}

/** Opens the file; refused when it is no Excel file that can be read. */
function open(bytes: Uint8Array): Workbook {
  try {
    openWorkbookWithin(bytes, FILLED_SHEET_MAX_BYTES)
    return readWorkbook(bytes)
  } catch (err) {
    throw new DemandsRefused(err instanceof TableFileFault && err.fault === 'too_large' ? 'too_large' : 'not_excel')
  }
}

const key = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/** Finds the sheet of a demand by the heading that stands over it in the converted text (`xlsx.ts`). */
function sheetFinder({ sheets }: Workbook): (demand: PlacedDemand) => Sheet | null {
  const named = sheets.map((sheet) => ({ sheet, heading: sheet.hidden ? `Hidden sheet: ${sheet.name}` : sheet.name }))
  return ({ headingPath, row }) => {
    const heading = headingPath[0]
    if (row === null || heading === undefined) return null
    return (named.find((s) => s.heading === heading) ?? named.find((s) => key(s.heading) === key(heading)))?.sheet ?? null
  }
}

/** The demands of each sheet by their rows, and how many have none. */
function bySheet<T extends PlacedDemand>(workbook: Workbook, demands: readonly T[]): { rows: Map<Sheet, Map<number, T[]>>; withoutRow: number } {
  const find = sheetFinder(workbook)
  const rows = new Map<Sheet, Map<number, T[]>>()
  let withoutRow = 0
  for (const demand of demands) {
    const sheet = find(demand)
    if (!sheet) {
      withoutRow++
      continue
    }
    const own = rows.get(sheet) ?? new Map<number, T[]>()
    own.set(demand.row!, [...(own.get(demand.row!) ?? []), demand])
    rows.set(sheet, own)
  }
  return { rows, withoutRow }
}

/** What a list lets a person choose: written in the rule, or the texts of the cells it names. */
function choicesOf(workbook: Workbook, sheet: Sheet, formula: string): string[] {
  const written = /^"([\s\S]*)"$/.exec(formula)
  if (written) return written[1]!.split(',').map((c) => c.trim()).filter(Boolean)
  const named = workbook.names.find((n) => n.name.toLowerCase() === formula.toLowerCase() && (n.sheet === null || n.sheet === sheet.name))
  const m = /^(?:'((?:[^']|'')+)'|([^'!]+))!(.+)$/.exec(named?.formula ?? formula)
  const area = areaOf(m ? m[3]! : (named?.formula ?? formula))
  const from = m ? workbook.sheets.find((s) => s.name === (m[1]?.replaceAll("''", "'") ?? m[2])) : sheet
  if (!area || !from) return []
  return from.rows.filter((r) => area.fromRow <= r.number && r.number <= area.toRow).flatMap((r) => r.cells.filter((c) => area.fromColumn <= c.column && c.column <= area.toColumn).map((c) => c.text))
}

const HEADINGS: ReadonlyArray<[field: DemandFillField, heading: RegExp]> = [
  ['state', /complian|comply|conform|fulfil|\bmet\b|\bstatus\b|yes ?\/ ?no|y ?\/ ?n\b|erf[uü]ll|ja ?\/ ?nein|konform|cumpl|oui ?\/ ?non|s[ií] ?\/ ?no|atende|sim ?\/ ?n[aã]o|满足|滿足|符合|响应(?:情况|程度|与否)|回應情況|是否(?:响应|支持)|状态|狀態/i],
  ['reason', /reason|deviation|justif|begr[uü]nd|abweich|motif|[eé]cart|motivo|raz[oó]n|desvio|原因|理由|偏离|偏離|差异|差異/i],
  ['requirement', /referen[cz]|evidence|nachweis|preuve|evidencia|evid[eê]ncia|证明|證明|佐证|佐證|依据|依據/i],
  ['answer', /answer|response|respond|reply|comment|remark|explan|bidder|supplier|offer|antwort|stellungnahme|bemerkung|kommentar|bieter|r[eé]ponse|commentaire|remarque|respuesta|comentario|observaci|resposta|coment[aá]rio|说明|說明|备注|備註|答复|答覆|回复|回覆|应答|應答|响应|回應|投标人|投標人|供应商|供應商/i],
]

/** Where the answers would go: columns the customer left empty, by their headings; one with a list to choose from is for the state. */
function suggest(columns: DemandWorkbookSheet['columns']): DemandWorkbookSheet['suggested'] {
  const free = columns.filter((c) => c.filled === 0 && c.formulas === 0 && !c.isHidden && c.heading !== '')
  const suggested: DemandWorkbookSheet['suggested'] = { state: null, answer: null, requirement: null, reason: null }
  const taken = new Set<number>()
  const withChoices = free.find((c) => c.choices.some((choice) => stateOf(choice, c.choices) !== null))
  if (withChoices) taken.add((suggested.state = withChoices.column))
  for (const [field, heading] of HEADINGS) {
    const found = suggested[field] === null ? free.find((c) => !taken.has(c.column) && heading.test(c.heading)) : undefined
    if (found) taken.add((suggested[field] = found.column))
  }
  return suggested
}

const PARTLY = /part|parci|teil|limited|eingeschr|部分/i
/** "Full, Partial, None" and "C, PC, NC": words that stand for a state only beside the others of their scale. */
const SCALES: ReadonlyArray<{ of: RegExp; met: RegExp; partly_met: RegExp; refused: RegExp }> = [
  { of: PARTLY, met: /^(full(y)?|complete(ly)?|total(ly|ment|mente)?|voll(st[aä]ndig)?|ganz|enti[eè]rement|complet[oa]?)$/, partly_met: PARTLY, refused: /^(none|not( at all)?|nicht|gar nicht|kein(e|er|es)?|aucun(e)?|ninguno?|nada|nenhum)$/ },
  { of: /^\s*n\/?c\s*$/i, met: /^f?\/?c$/, partly_met: /^p\/?c$/, refused: /^n\/?c$/ },
]

/** Which state a word of the customer's list stands for; null when it could be anything. */
function stateOf(word: string, list: readonly string[]): 'met' | 'partly_met' | 'refused' | null {
  const w = word.trim().toLowerCase()
  for (const scale of SCALES) {
    if (!list.some((other) => scale.of.test(other))) continue
    for (const state of ['met', 'partly_met', 'refused'] as const) if (scale[state].test(w)) return state
  }
  if (PARTLY.test(w)) return 'partly_met'
  if (/^(no|n|nein|non|n[aã]o)$|^(not|non|nicht|no|n[aã]o)\b.*(compl|met|conform|konform|erf|fulfil|cumpl|atend|possible|m[oö]glich)|^non-?compl|^refus|^reject|^abgelehnt/.test(w)) return 'refused'
  if (/^(否|不)$|^(不|未|无法|無法)(完全)?(能|予)?(满足|滿足|符合|响应|回應|支持)|^负偏离|^負偏離/.test(w)) return 'refused'
  if (/^是$|^(完全|全部)?(满足|滿足|符合|响应|回應|支持)$|^[无無]偏[离離]$|^正偏[离離]$/.test(w)) return 'met'
  if (/^(yes|y|ja|j|oui|s[ií]|sim|ok)$|compl(y|ies|iant)|^(fully|is )?\s*met$|^fulfil|konform|^conforme|^erf[uü]llt|^cumple|^atende/.test(w)) return 'met'
  return null
}

/** What `describeWorkbook` shows, and what `fillWorkbook` takes. */
export function describeWorkbook(bytes: Uint8Array, demands: readonly PlacedDemand[], defaultWords: Readonly<Record<DemandState, string>>): Omit<DemandWorkbook, 'fileId'> {
  const workbook = open(bytes)
  const { rows, withoutRow } = bySheet(workbook, demands)
  const words = { ...defaultWords }
  const sheets = workbook.sheets.flatMap((sheet): DemandWorkbookSheet[] => {
    const own = rows.get(sheet)
    if (!own) return []
    const numbers = [...own.keys()]
    const demandRows = sheet.rows.filter((r) => own.has(r.number))
    // the heading of the table that holds most of the demands
    const [block] = readBlocks(sheet)
      .map((b) => ({ heading: b.heading, n: b.rows.filter((r) => own.has(r.number)).length }))
      .sort((a, b) => b.n - a.n)
    const headings = new Map(block?.heading?.columns.map((c, i) => [c, block.heading!.rows.length > 0 && !/^\(column [A-Z]+\)$/.test(block.heading!.texts[i]!) ? block.heading!.texts[i]! : '']))
    const last = Math.max(-1, ...columnsOf(sheet.rows), ...headings.keys())
    const rules = sheet.entryRules.filter((r) => r.type === 'list')
    const columns = Array.from({ length: Math.min(last + 1 + FREE_COLUMNS, COLUMNS_MAX, EXCEL_COLUMNS_MAX) }, (_, c) => {
      const rule = rules.find((r) => r.cells.split(/\s+/).some((ref) => {
        const area = areaOf(ref.includes(':') ? ref : `${ref}:${ref}`)
        return area && area.fromColumn <= c && c <= area.toColumn && numbers.some((n) => area.fromRow <= n && n <= area.toRow)
      }))
      const runs = sheet.formulas.all.flatMap((f) => f.runs).filter((run) => run.column === c)
      const formulas = numbers.filter((n) => runs.some((run) => run.from <= n && n <= run.to)).length
      return {
        column: c + 1,
        heading: Array.from(headings.get(c) ?? '').slice(0, 200).join(''),
        filled: demandRows.filter((r) => textAt(r, c) !== '').length,
        formulas,
        isHidden: sheet.isHiddenColumn(c),
        choices: rule ? [...new Set(choicesOf(workbook, sheet, rule.formulas[0] ?? ''))].slice(0, CHOICES_MAX).map((choice) => Array.from(choice).slice(0, DEMAND_LIMITS.stateWordChars).join('')) : [],
      }
    })
    const suggested = suggest(columns)
    const choices = columns.find((c) => c.column === suggested.state)?.choices ?? []
    for (const choice of choices) {
      const state = stateOf(choice, choices)
      if (state && words[state] === defaultWords[state]) words[state] = choice
    }
    return [{ name: sheet.name, isHidden: sheet.hidden, demands: [...own.values()].reduce((n, d) => n + d.length, 0), columns, suggested }]
  })
  return { sheets, words, withoutRow }
}

export interface FilledDemand extends PlacedDemand {
  state: DemandState
  answer: string
  requirement: string
  reason: string
}

function partText(bytes: Uint8Array, path: string): string {
  const pieces: string[] = []
  if ((partSize(bytes, path) ?? 0) > FILLED_SHEET_MAX_BYTES) throw new DemandsRefused('too_large')
  let chars = 0
  readInPieces(bytes, path, (piece) => {
    // the size in the zip's directory is what the file claims
    if ((chars += piece.length) > FILLED_SHEET_MAX_BYTES) throw new DemandsRefused('too_large')
    pieces.push(piece)
  })
  return pieces.join('')
}

/** It is written as UTF-8, whatever it was. */
const inUtf8 = (xml: string) => xml.replace(/^(\ufeff?<\?xml\b[^>]*\bencoding=["'])[^"']*/, '$1UTF-8')

/** Asks Excel to work out the formulas when it opens the file. */
function calculated(xml: string): string {
  const p = /<((?:[\w.-]+:)?)workbook\b/.exec(xml)?.[1] ?? ''
  const own = new RegExp(`<${p}calcPr\\b[^>]*?(/?)>`)
  if (own.test(xml)) return xml.replace(own, (tag) => (/\sfullCalcOnLoad="/.test(tag) ? tag.replace(/(\sfullCalcOnLoad=")[^"]*/, '$11') : tag.replace(/(\/?)>$/, ' fullCalcOnLoad="1"$1>')))
  // its place is after the sheets, the links to other files and the names
  const before = [...xml.matchAll(new RegExp(`</${p}(?:sheets|functionGroups|externalReferences|definedNames)>|<${p}(?:functionGroups|externalReferences|definedNames)\\b[^>]*/>`, 'g'))].at(-1)
  const at = before ? before.index + before[0].length : -1
  return at < 0 ? xml : `${xml.slice(0, at)}<${p}calcPr fullCalcOnLoad="1"/>${xml.slice(at)}`
}

/** A copy of the file with the answers in the chosen columns; `kept` counts the cells left as they are, `filled` the demands written. */
export function fillWorkbook(bytes: Uint8Array, demands: readonly FilledDemand[], { sheets: chosen, words }: Pick<FillDemandWorkbookBody, 'sheets' | 'words'>): { bytes: Uint8Array; filled: number; kept: number; withoutRow: number } {
  const workbook = open(bytes)
  const { rows, withoutRow } = bySheet(workbook, demands)
  const replaced = new Map<string, string>()
  let [filled, kept] = [0, 0]
  for (const { name, columns } of chosen) {
    const sheet = workbook.sheets.find((s) => s.name === name)
    const own = sheet && rows.get(sheet)
    if (!own) continue
    const cells: CellText[] = []
    for (const [row, all] of own) {
      const before = cells.length
      const write = (field: DemandFillField, text: string, isCode = false) => {
        const column = columns[field]
        // a demand without an answer yet leaves its cells as they are
        if (column !== null && text !== '') cells.push({ row, column, text, isCode })
      }
      // several demands of one row answer in its one cell
      const joined = (of: (d: FilledDemand) => string) => [...new Set(all.map(of).filter(Boolean))].join('\n')
      write('state', joined((d) => words[d.state]), all.length === 1)
      write('answer', joined((d) => d.answer))
      write('requirement', joined((d) => d.requirement))
      write('reason', joined((d) => d.reason))
      if (cells.length > before) filled += all.length
    }
    if (cells.length === 0) continue
    const result = fillSheet(inUtf8(partText(bytes, sheet.path)), cells)
    kept += result.kept.length
    replaced.set(sheet.path, result.xml)
  }
  if (replaced.size > 0 && workbook.sheets.some((s) => s.formulas.all.length > 0)) {
    replaced.set(workbook.path, calculated(inUtf8(partText(bytes, workbook.path))))
  }
  return { bytes: replaced.size === 0 ? bytes : replaceParts(bytes, replaced), filled, kept, withoutRow }
}
