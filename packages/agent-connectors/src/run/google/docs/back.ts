/** Takes a change of a document back. What "before" holds says how, and the marks in it find the places, also when somebody has written elsewhere since. */
import { BadInput, ChangedThere } from '../../../calls/fill.ts'
import { isObject, type Json } from '../../../json.ts'
import { isText } from '../../common.ts'
import type { AppFunction } from '../../index.ts'
import { putBlocks, takeBlocks } from './blocks.ts'
import { Draft, replaceIn, unitsOf, whereOf } from './edit.ts'
import { changeDocument, type Plan, type Seen } from './engine.ts'
import { placesNamed, wordsOfPart, writeEdge } from './extras.ts'
import type { Spot } from './marks.ts'
import type { Paragraph } from './model.ts'
import { fillCell, putColumn, putRows, rowAt, tableAt, takeColumn } from './tables.ts'
import { isRow, paragraphsOf, type Step } from './text.ts'
import { PARAGRAPH_FIELDS, placeAt, PRESETS, rangeAt, styleParagraph, styleText, TEXT_FIELDS } from './write.ts'

/** `b7r2-… 3`: the fourth paragraph in this row. */
function paragraphOf(seen: Seen, place: string): Spot & { paragraph: Paragraph } {
  const [mark, nth] = place.split(' ')
  const spot = seen.find(mark!)
  const holder = spot.row ?? spot.block
  const paragraph = !isRow(holder) && holder.kind === 'paragraph' ? holder : paragraphsOf(holder)[Number(nth ?? 0)]
  if (!paragraph) throw new ChangedThere('What stood there was changed since.')
  return { ...spot, paragraph }
}
const IS_CHANGED = 'Somebody has changed this since, and that would be lost. Nothing was taken back.'

function stepsIn(value: Json | undefined): Step[] {
  const before = isObject(value) ? value : {}
  if (before.isTooLong === true) throw new BadInput('What stood there was too long to be kept. A person finds it in the document under File, Version history.')
  let steps: unknown = null
  try {
    steps = isText(before.steps) ? JSON.parse(before.steps) : null
  } catch {}
  if (!Array.isArray(steps) || steps.some((one) => !isObject(one as Json) || !isText((one as { do?: Json }).do))) throw new BadInput('"before" is what a change of this document has answered, as it stands there.')
  if (steps.length === 0) throw new BadInput(isText(before.lost) ? `This cannot be taken back here: ${before.lost}. A person finds it in the document under File, Version history.` : 'This change has changed nothing, so there is nothing to take back.')
  return steps as Step[]
}

const putBack: AppFunction = (parts) => changeDocument(parts, (seen): Plan => {
  const steps = stepsIn(parts.input.before)
  const lost = (parts.input.before as { lost?: Json }).lost
  if (isText(lost)) parts.note(`This does not come back with it: ${lost}. A person finds it in the document under File, Version history.`)
  const draft = new Draft()
  let lines = 0
  let made: Plan | null = null
  for (const step of steps) {
    switch (step.do) {
      case 'words': {
        const spot = paragraphOf(seen, step.at)
        for (const { from, take, put } of step.turns) {
          if (from + take > unitsOf(spot.paragraph).length) throw new ChangedThere(IS_CHANGED)
          replaceIn(draft, spot, spot.paragraph, from, from + take, put.map(({ text }) => text).join(''), { styles: put })
        }
        break
      }
      case 'take': {
        lines += takeBlocks(draft, step.at.map((mark) => seen.find(mark)), step.line).filter(({ line }) => line).length - (step.line ? 1 : 0)
        break
      }
      case 'put': {
        const spot = seen.find(step.beside)
        putBlocks(draft, { beside: spot, side: step.side, line: step.line === true }, step.blocks)
        break
      }
      case 'look': {
        const { paragraph, ...spot } = paragraphOf(seen, step.at)
        const where = whereOf(spot)
        const requests: Json[] = [styleParagraph(where, paragraph.at, paragraph.end, step.style, PARAGRAPH_FIELDS)]
        const units = unitsOf(paragraph)
        let at = 0
        for (const { text, style } of step.runs) {
          const [first, last] = [units[at], units[at + text.length - 1]]
          if (first && last) requests.push(styleText(where, first.at, last.end, style, TEXT_FIELDS))
          at += text.length
        }
        const now = paragraph.bullet && { kind: spot.tab.lists[paragraph.bullet.list]?.kind ?? 'bullets', level: paragraph.bullet.level }
        if (step.bullet === null) {
          if (now) requests.push({ deleteParagraphBullets: { range: rangeAt(where, paragraph.at, paragraph.end) } }, styleParagraph(where, paragraph.at, paragraph.end, step.style, 'indentFirstLine,indentStart'))
        } else if (now?.kind !== step.bullet.kind || now.level !== step.bullet.level) {
          const { kind, level } = step.bullet
          if (level > 0) requests.push({ insertText: { location: placeAt(where, paragraph.at), text: '\t'.repeat(level) } })
          requests.push({ createParagraphBullets: { range: rangeAt(where, paragraph.at, paragraph.end + level), bulletPreset: PRESETS[kind] } })
        }
        draft.add(spot, paragraph.at, paragraph.end, requests)
        break
      }
      case 'cell': {
        const spot = rowAt(seen, step.row)
        fillCell(draft, spot, spot.row.cells[step.column]!, step.blocks)
        break
      }
      case 'take-rows': {
        const spots = step.rows.map((mark) => rowAt(seen, mark))
        for (const { row, block: table, ...spot } of spots) draft.add(spot, row.at, row.end, [{ deleteTableRow: { tableCellLocation: { tableStartLocation: placeAt(whereOf(spot), table.at), rowIndex: table.rows.indexOf(row), columnIndex: 0 } } }])
        break
      }
      case 'put-rows': {
        const spot = rowAt(seen, step.beside)
        putRows(draft, spot, spot.block.rows.indexOf(spot.row) + (step.side === 'below' ? 1 : 0), step.rows)
        break
      }
      case 'take-column': {
        takeColumn(draft, tableAt(seen, step.table), step.column, new Set())
        break
      }
      case 'put-column': {
        const spot = tableAt(seen, step.table)
        if (spot.block.rows.length !== step.cells.length) throw new ChangedThere(IS_CHANGED)
        putColumn(draft, spot, step.column + (step.side === 'right' ? 1 : 0), step.cells)
        break
      }
      case 'take-part':
      case 'fill-part': {
        const tab = seen.tab(step.tab)
        const part = (step.kind === 'header' ? tab.headers : tab.footers).find(({ id }) => id === tab.usual[step.kind])
        if ((part ? wordsOfPart(part) : null) !== step.words) throw new ChangedThere(IS_CHANGED)
        made = writeEdge(seen, tab, step.kind, step.do === 'take-part' ? [] : step.blocks)
        break
      }
      case 'take-note': {
        const { paragraph, ...spot } = paragraphOf(seen, step.at)
        const unit = unitsOf(paragraph)[step.from]
        if (unit?.piece.kind !== 'note') throw new ChangedThere(IS_CHANGED)
        draft.add(spot, unit.at, unit.end, [{ deleteContentRange: { range: rangeAt(whereOf(spot), unit.at, unit.end) } }])
        break
      }
      case 'take-name': {
        const found = placesNamed(seen.doc, step.name)
        return { requests: found.map(({ place }): Json => ({ deleteNamedRange: { namedRangeId: place.id } })), output: {} }
      }
      default: throw new BadInput('"before" is what a change of this document has answered, as it stands there.')
    }
  }
  return made ? { ...made, output: {} } : { requests: draft.finish(), output: { ...(lines > 0 && { emptyLines: lines }) } }
})

export const RUN: Readonly<Record<string, AppFunction>> = { 'put-text-back': putBack }
