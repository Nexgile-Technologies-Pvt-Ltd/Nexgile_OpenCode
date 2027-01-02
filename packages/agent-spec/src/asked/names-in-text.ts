/** The names in the text of a question, of a formula and of a condition. */
export const NAME = /'(?:[^']|'')*'|[\p{L}_][\p{L}\p{N}_.]*/gu
/** The same in a formula, where a text stands in double quotes. */
export const WORD = /"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[\p{L}_][\p{L}\p{N}_.]*/gu
export const NO_COLUMN = new Set(['not', 'and', 'or', 'in', 'is', 'null', 'true', 'false', 'is_missing', 'between', 'like'])
