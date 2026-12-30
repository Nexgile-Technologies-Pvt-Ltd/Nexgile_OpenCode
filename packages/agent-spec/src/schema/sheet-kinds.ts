/** What an agent can put beside a chat (docs/agents/sheets.md). Alone in a file: a page that only shows sheets needs these words, and not the schemas. */
export const SHEET_KINDS = ['page', 'chart', 'table', 'document', 'diagram', 'picture', 'code'] as const
export type SheetKind = (typeof SHEET_KINDS)[number]
