/** What the calls of models cost by the account that pays for them, as a file to lay beside the file of its maker: a line for each model and each day of the bill. */
import type { CostOfAccount } from '../store/index.ts'
import { type Cell, type CsvLanguage, csvRow, type CsvSeparator, separatorFor } from './csv.ts'

interface Column {
  /** For a program. It never changes. */
  id: string
  en: string
  de: string
  cell(line: CostOfAccount): Cell
}
const COLUMNS: readonly Column[] = [
  { id: 'day', en: 'Day of the bill', de: 'Tag der Rechnung', cell: ({ day }) => day },
  { id: 'connection', en: 'Connection', de: 'Verbindung', cell: ({ connection }) => connection },
  { id: 'kind', en: 'Kind', de: 'Art', cell: ({ kind }) => kind },
  { id: 'model', en: 'Model', de: 'Modell', cell: ({ model }) => model },
  { id: 'calls', en: 'Calls', de: 'Aufrufe', cell: ({ calls }) => calls },
  { id: 'calls_without_price', en: 'Calls without a price', de: 'Aufrufe ohne Preis', cell: ({ callsWithoutPrice }) => callsWithoutPrice },
  { id: 'calls_estimated', en: 'Calls with estimated numbers', de: 'Aufrufe mit geschätzten Zahlen', cell: ({ callsEstimated }) => callsEstimated },
  { id: 'calls_without_answer', en: 'Questions without an answer, not counted', de: 'Fragen ohne Antwort, nicht gezählt', cell: ({ callsUnsure }) => callsUnsure },
  { id: 'tokens_in', en: 'Tokens read', de: 'Gelesene Tokens', cell: ({ tokensIn }) => tokensIn },
  { id: 'tokens_from_cache', en: 'Tokens from the cache', de: 'Tokens aus dem Cache', cell: ({ tokensCached }) => tokensCached },
  { id: 'tokens_into_cache', en: 'Tokens into the cache', de: 'Tokens in den Cache', cell: ({ tokensKept }) => tokensKept },
  { id: 'tokens_out', en: 'Tokens written', de: 'Geschriebene Tokens', cell: ({ tokensOut }) => tokensOut },
  { id: 'searches', en: 'Searches', de: 'Suchen', cell: ({ searches }) => searches },
  { id: 'pictures', en: 'Pictures', de: 'Bilder', cell: ({ pictures }) => pictures },
  { id: 'cost_usd', en: 'Cost in USD', de: 'Kosten in USD', cell: ({ costUsd }) => ({ decimal: costUsd }) },
]
export const BILL_COLUMNS = COLUMNS.map(({ id }) => id)

/** `language` null: for a program. */
export function* billCsv(lines: Iterable<CostOfAccount>, language: CsvLanguage | null, separator: CsvSeparator = separatorFor(language)): Generator<string> {
  // without this mark, Excel takes the letters of a file for those of its own country
  yield `${language === null ? '' : '\ufeff'}${csvRow(language === null ? BILL_COLUMNS : COLUMNS.map((column) => column[language]), separator)}`
  for (const line of lines) yield csvRow(COLUMNS.map(({ cell }) => cell(line)), separator)
}
