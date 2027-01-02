/**
 * Save as artifact (ART-31, #264): what a chat answer or one of its inline blocks becomes.
 *
 * - The answer's Markdown becomes a `doc`; a `slides`, `design`, `mermaid`, `datatable` or
 *   `spreadsheet`, or `html-preview` block becomes a `slides`, `design`, `mermaid`, `sheet` or
 *   `html` artifact. An inline visual (ART-48): `chart` → `data`, `table` → `sheet`,
 *   `timeline` → `doc` with the timeline embedded.
 * - The name comes from the first heading, else the first words, as 2 to 4 words (the person can
 *   change it before saving).
 * - `savedFromKey` names what was saved (the chat, the message and the block), so saving the same
 *   message or block again writes a new version of the same artifact, never a second one.
 *
 * Pure and browser-safe.
 */

import type { ArtifactConfig, ArtifactSavedFrom, ArtifactType } from '@nexgile/core/types';
import { cellKey } from '@nexgile/sheet-cells';
import { currencyCode, DEFAULT_CURRENCY } from '../utils/currency.ts';
import type { SheetCell, SheetContent } from '../artifact-types/sheet/sheet.ts';
import { inlineChartToChartSpec, parseInlineVisual, type InlineTable, type InlineVisual } from '../artifact-types/inline-visual/inline-visual.ts';
import { shortNameParts } from './name-words.ts';

/** The inline blocks that have Save as artifact on their toolbar. */
export const SAVABLE_BLOCK_KINDS = ['slides', 'design', 'mermaid', 'datatable', 'spreadsheet', 'html-preview', 'chart', 'table', 'timeline'] as const;
export type SavableBlockKind = (typeof SAVABLE_BLOCK_KINDS)[number];

export function isSavableBlockKind(value: unknown): value is SavableBlockKind {
  return typeof value === 'string' && (SAVABLE_BLOCK_KINDS as readonly string[]).includes(value);
}

/** The artifact type a block becomes. */
export function artifactTypeForBlock(kind: SavableBlockKind): ArtifactType {
  switch (kind) {
    case 'slides':
      return 'slides';
    case 'design':
      return 'design';
    case 'mermaid':
      return 'mermaid';
    case 'datatable':
    case 'spreadsheet':
    case 'table':
      return 'sheet';
    case 'html-preview':
      return 'html';
    case 'chart':
      return 'data';
    case 'timeline':
      return 'doc';
  }
}

/** The word a one-word name gets, so it reads as 2 words ("Roadmap deck"). */
const TYPE_NOUN: Record<ArtifactType, string> = {
  doc: 'notes',
  code: 'code',
  html: 'page',
  svg: 'graphic',
  mermaid: 'diagram',
  slides: 'deck',
  design: 'design',
  sheet: 'table',
  data: 'dashboard',
  whiteboard: 'board',
  app: 'app',
};

/** Their word stands without "a". */
const NO_ARTICLE: ReadonlySet<ArtifactType> = new Set(['doc', 'code']);

/** The icon word a saved artifact gets. */
const TYPE_ICON: Record<ArtifactType, string> = {
  doc: 'document',
  code: 'code',
  html: 'page',
  svg: 'image',
  mermaid: 'diagram',
  slides: 'presentation',
  design: 'design',
  sheet: 'table',
  data: 'chart',
  whiteboard: 'board',
  app: 'app',
};

export function savedArtifactIcon(type: ArtifactType): string {
  return TYPE_ICON[type];
}

/** One sentence on where it came from (the record needs a description). */
export function savedArtifactDescription(type: ArtifactType, fromBlock: boolean): string {
  if (!fromBlock) return 'Saved from an answer in a chat.';
  return `Saved from ${NO_ARTICLE.has(type) ? '' : type === 'app' ? 'an ' : 'a '}${TYPE_NOUN[type]} in a chat.`;
}

const MAX_NAME_WORDS = 4;
const MAX_NAME_LENGTH = 80;

/** Markdown marks and link targets out of one line of text. */
function plainLine(line: string): string {
  return line
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[`*_~#>|]/g, ' ')
    .replace(/^\s*(?:[-+]|\d+[.)])\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function words(text: string): string[] {
  return text.split(/\s+/).map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')).filter(Boolean);
}

/** 2 to 4 words from `source`, or null when it holds none. */
function nameFromWords(source: string, type: ArtifactType): string | null {
  const picked = shortNameParts(words(source).slice(0, MAX_NAME_WORDS));
  if (picked.length === 0) return null;
  if (picked.length === 1) picked.push(TYPE_NOUN[type]);
  const name = picked.join(' ');
  const capped = name.length > MAX_NAME_LENGTH ? name.slice(0, MAX_NAME_LENGTH).trim() : name;
  return capped.charAt(0).toUpperCase() + capped.slice(1);
}

/**
 * The name a saved artifact starts with: the block's own title when it has one, else the first
 * heading of the text, else its first words; "Saved answer" (or "Saved deck"…) when there are none.
 */
export function deriveSavedArtifactName(text: string, type: ArtifactType, title?: string): string {
  if (title) {
    const fromTitle = nameFromWords(plainLine(title), type);
    if (fromTitle) return fromTitle;
  }
  const lines = text.split(/\r?\n/);
  let inFence = false;
  const prose: string[] = [];
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const heading = /^\s{0,3}#{1,6}\s+(?!\s)(.+?)(?<!\s)\s*(?:(?<!#)#+\s*)?$/.exec(line);
    if (heading?.[1]) {
      const fromHeading = nameFromWords(plainLine(heading[1]), type);
      if (fromHeading) return fromHeading;
    }
    if (prose.length === 0 && line.trim()) prose.push(line);
  }
  const fromProse = prose[0] ? nameFromWords(plainLine(prose[0]), type) : null;
  return fromProse ?? (type === 'doc' ? 'Saved answer' : `Saved ${TYPE_NOUN[type]}`);
}

/** A block's title from its JSON (`title`, or a sheet's `filename`/`sheetName`), when it has one. */
export function blockTitle(kind: SavableBlockKind, code: string): string | undefined {
  if (kind === 'mermaid') return undefined;
  try {
    const parsed = JSON.parse(code) as Record<string, unknown>;
    for (const key of ['title', 'sheetName', 'filename']) {
      const value = parsed?.[key];
      if (typeof value === 'string' && value.trim()) return value.replace(/\.[a-z0-9]{1,5}$/i, '').trim();
    }
  } catch {
    // Not JSON: no title
  }
  return undefined;
}

/** A table block's columns and rows (datatable and spreadsheet share this shape). */
export interface TableBlockData {
  columns: ReadonlyArray<{ key: string; label?: string; type?: string; currency?: string }>;
  rows: ReadonlyArray<Record<string, unknown>>;
  title?: string;
}

function cellFor(value: unknown, columnType: string | undefined, currency: string | undefined): SheetCell | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (columnType === 'currency') {
      const cur = currencyCode(currency);
      return { v: value, fmt: 'currency', ...(cur === DEFAULT_CURRENCY ? {} : { cur }) };
    }
    if (columnType === 'percent') return { v: value, fmt: 'percent' };
    return { v: value };
  }
  if (typeof value === 'boolean') return { v: value };
  if (typeof value === 'string') return { v: value };
  return { v: JSON.stringify(value) };
}

/** Sheet content from a table block: the column labels in row 1, one row per record below. */
export function tableBlockToSheet(data: TableBlockData, sheetName = 'Sheet1'): SheetContent {
  const cells: Record<string, SheetCell> = {};
  data.columns.forEach((column, c) => {
    cells[cellKey(0, c)] = { v: column.label || column.key };
  });
  data.rows.forEach((row, r) => {
    data.columns.forEach((column, c) => {
      const cell = cellFor(row[column.key], column.type, column.currency);
      if (cell) cells[cellKey(r + 1, c)] = cell;
    });
  });
  const name = sheetName.trim().slice(0, 31) || 'Sheet1';
  return { sheets: [{ name, cells, frozen: { rows: 1, cols: 0 } }] };
}

/** Reads a table block's inline JSON; null when it has no inline columns and rows (a `src` file). */
export function parseTableBlock(code: string): TableBlockData | null {
  try {
    const parsed = JSON.parse(code) as Record<string, unknown>;
    if (!Array.isArray(parsed.columns) || !Array.isArray(parsed.rows)) return null;
    const columns = (parsed.columns as unknown[]).filter(
      (c): c is { key: string; label?: string; type?: string } => !!c && typeof (c as { key?: unknown }).key === 'string',
    );
    const rows = (parsed.rows as unknown[]).filter((r): r is Record<string, unknown> => !!r && typeof r === 'object' && !Array.isArray(r));
    return { columns, rows, ...(typeof parsed.title === 'string' ? { title: parsed.title } : {}) };
  } catch {
    return null;
  }
}

/**
 * What a block saves: the artifact's type and content. Slides and designs keep their canvas JSON
 * as it is, mermaid its source, a table becomes sheet JSON, and an html preview the page it shows
 * (`resolved`, read by the block from its file). Null when there is nothing to save.
 */
export function blockToArtifactContent(
  kind: SavableBlockKind,
  code: string,
  resolved?: { table?: TableBlockData; html?: string },
): { type: ArtifactType; content: string } | null {
  const type = artifactTypeForBlock(kind);
  switch (kind) {
    case 'slides':
    case 'design':
    case 'mermaid': {
      const content = code.trim();
      return content ? { type, content } : null;
    }
    case 'datatable':
    case 'spreadsheet': {
      const table = resolved?.table ?? parseTableBlock(code);
      if (!table || table.columns.length === 0) return null;
      const sheetName = blockTitle(kind, code) ?? 'Sheet1';
      return { type, content: JSON.stringify(tableBlockToSheet(table, sheetName), null, 2) };
    }
    case 'html-preview': {
      const html = resolved?.html?.trim();
      return html ? { type, content: html } : null;
    }
    case 'chart':
    case 'table':
    case 'timeline': {
      const visual = parseInlineVisual(kind, code);
      return visual ? { type, content: inlineVisualToArtifactContent(visual) } : null;
    }
  }
}

/** An inline table's columns and rows as a table block's (column keys by place). */
export function inlineTableToTableData(table: InlineTable): TableBlockData {
  const columns = table.columns.map((label, i) => ({ key: `c${i + 1}`, label }));
  const rows = table.rows.map((row) => Object.fromEntries(columns.map((column, i) => [column.key, row[i] ?? null])));
  return { columns, rows, ...(table.title ? { title: table.title } : {}) };
}

/**
 * What an inline visual saves (ART-48): a chart becomes a dashboard holding that one chart (the
 * same spec the reply drew, so the data artifact draws the same chart), a table a sheet with its
 * columns in row 1, and a timeline a doc that embeds the same ```timeline block under its title.
 */
export function inlineVisualToArtifactContent(visual: InlineVisual): string {
  switch (visual.kind) {
    case 'chart': {
      const spec = inlineChartToChartSpec(visual.chart);
      const title = spec.title ?? 'Chart';
      const tile = { kind: 'chart', chart: spec.kind, title, labels: spec.labels, series: spec.series };
      return JSON.stringify({ title, tiles: [tile] }, null, 2);
    }
    case 'table':
      return JSON.stringify(tableBlockToSheet(inlineTableToTableData(visual.table), visual.table.title ?? 'Sheet1'), null, 2);
    case 'timeline': {
      const { title, ...rest } = visual.timeline;
      return `# ${title?.trim() || 'Timeline'}\n\n\`\`\`timeline\n${JSON.stringify(rest, null, 2)}\n\`\`\`\n`;
    }
  }
}

/** The key that names one saved message or block (stable across saves). */
export function savedFromKey(from: ArtifactSavedFrom): string {
  return `${from.sessionId}:${from.messageId}${from.block ? `:${from.block}` : ''}`;
}

/** The artifact already saved from this message or block, when there is one. */
export function findSavedArtifact<T extends Pick<ArtifactConfig, 'savedFrom'>>(list: readonly T[], from: ArtifactSavedFrom): T | undefined {
  const key = savedFromKey(from);
  return list.find((a) => a.savedFrom && savedFromKey(a.savedFrom) === key);
}

/** The id of the user message that started the turn holding `messageId` (the provenance's turn). */
export function turnIdForMessage(messages: ReadonlyArray<{ id: string; role: string }>, messageId: string): string | undefined {
  const index = messages.findIndex((m) => m.id === messageId);
  if (index < 0) return undefined;
  for (let i = index; i >= 0; i--) {
    if (messages[i]!.role === 'user') return messages[i]!.id;
  }
  return undefined;
}
