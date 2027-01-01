/**
 * The types of the columns that come into the closed process. A type stands in the SQL there, so it is one of this list and never a text from somewhere else. Each value comes as a text and
 * is exact: no number goes through a double.
 */
const SIMPLE = ['varchar', 'boolean', 'tinyint', 'smallint', 'integer', 'bigint', 'hugeint', 'bignum', 'double', 'date', 'time', 'timestamp', 'timestamptz', 'uuid'] as const
type Simple = (typeof SIMPLE)[number]
/**
 * - `number`: a number with at most 38 digits, kept exactly. The column becomes as wide as its values need it.
 * - `instant`: a moment with a zone behind it, or one of UTC. It is kept by the clock of UTC, as a `timestamp`.
 */
export type ColumnType = 'number' | 'instant' | Simple | `decimal(${number},${number})` | `varchar collate ${string}`

const DECIMAL = /^decimal\((\d{1,2}), ?(\d{1,2})\)$/
/** Of the collations of DuckDB: a language such as `de` or `en_us`, and what does not count beside it. */
const COLLATED = /^varchar collate ((?:nocase|noaccent|nfc|[a-z]{2,3}(?:_[a-z]{2,4})?)(?:\.(?:nocase|noaccent|nfc))*)$/

/** How many digits an exact number can have. */
export const MOST_DIGITS = 38

/** The type as it stands in the SQL, or null when this is none. */
export function sqlType(type: string): string | null {
  const text = type.trim().toLowerCase()
  if ((SIMPLE as readonly string[]).includes(text) || COLLATED.test(text)) return text
  const [, width, scale] = DECIMAL.exec(text)?.map(Number) ?? []
  return width !== undefined && scale !== undefined && width >= 1 && width <= MOST_DIGITS && scale <= width ? `decimal(${width}, ${scale})` : null
}
export const isColumnType = (type: string): type is ColumnType => type === 'number' || type === 'instant' || sqlType(type) !== null
