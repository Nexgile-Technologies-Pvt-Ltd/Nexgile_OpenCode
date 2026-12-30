/**
 * What an agent puts beside a chat (docs/agents/sheets.md): what a sheet holds, how its numbers are taken from what was read, how a table is filtered, and how a
 * chart is drawn. Pure, so the Runtime, the Console and Studio show and count the same.
 The forms that say what is a sheet stand in ./schema.ts.
 */
export * from './contents.ts'
export { type ColumnOrder, compareCells, type DataOrder, fieldsOf, isOfTime, listsIn, type Period, PERIODS, takeData, type Taken, together, typedData, type TypedTable } from './data.ts'
export { type ColumnSummary, isFiltered, type SheetView, summaryOf, typedAmount, viewOf } from './view.ts'
export { type ChartLine, type ChartWords, coloursOf, drawChart, type Drawing, type Drawn, type DrawOptions, linesOfChart, type Mark, type Paint, ticksOf } from './chart.ts'
export { type CellChange, typedCell, type WhyNoCell, withByHand } from './by-hand.ts'
export { DIAGRAM_COLOURS, diagramIn, sizeOfDiagram } from './diagram.ts'
export { escaped } from './escaped.ts'
export { colourOf, COLOURS, pictureOf, type PictureOptions, toneOf } from './svg.ts'
export { type Differences, differencesOf, isSame, type LineOfTable, type TableDifference, type TextPart } from './differences.ts'
export { pageOfDocument, wholePage } from './html.ts'
