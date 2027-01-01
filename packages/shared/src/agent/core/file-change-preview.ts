/**
 * What a file edit would change, for the permission card.
 *
 * In Manual mode the card asked "Write: DELAYS.md" and showed the path twice, but nowhere what would
 * be written: the person approved an edit unseen. The lines come from the call's own input. Of the
 * file on disk only the number of lines is read, so the card never shows what the agent did not send.
 */

import { readFileSync, statSync } from '../../utils/guarded-fs.ts';
import { isAbsolute, resolve } from 'node:path';
import type { PermissionFileChange } from '@nexgile/core/types';
import { diffLines } from '../../artifacts/version-diff.ts';

/** Unchanged lines shown before and after a change */
const CONTEXT_LINES = 2;
const MAX_LINES = 200;
const MAX_LINE_LENGTH = 400;
/** A larger file is not read to count its lines */
const MAX_COUNTED_BYTES = 2_000_000;

type Line = PermissionFileChange['lines'][number];

function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** The replaced and the new text of each edit in a call, whichever backend's field names it uses. */
function editPairs(input: Record<string, unknown>): Array<{ before: string; after: string }> {
  const calls = Array.isArray(input.edits) && input.edits.length > 0 ? input.edits : [input];
  return calls.flatMap((call) => {
    if (!call || typeof call !== 'object') return [];
    const edit = call as Record<string, unknown>;
    const before = text(edit.old_string) ?? text(edit.oldText);
    const after = text(edit.new_string) ?? text(edit.newText);
    return before === undefined && after === undefined ? [] : [{ before: before ?? '', after: after ?? '' }];
  });
}

/** The lines of one edit, with the unchanged lines far from any change left out. */
function changedLines(before: string, after: string): Line[] {
  const all = diffLines(before, after);
  const near = all.map((_, index) => all
    .slice(Math.max(0, index - CONTEXT_LINES), index + CONTEXT_LINES + 1)
    .some(line => line.kind !== 'same'));
  const lines: Line[] = [];
  all.forEach((line, index) => {
    if (near[index]) lines.push({ kind: line.kind, text: line.text });
    else if (lines.length > 0 && lines[lines.length - 1]!.kind !== 'gap' && near.indexOf(true, index) !== -1) {
      lines.push({ kind: 'gap', text: '' });
    }
  });
  return lines;
}

/** How many lines the file has now; undefined when there is none, or it cannot be read as text. */
function linesOnDisk(path: string, cwd: string | undefined): number | undefined {
  try {
    const file = isAbsolute(path) ? path : resolve(cwd ?? process.cwd(), path);
    const { size } = statSync(file);
    if (size === 0 || size > MAX_COUNTED_BYTES) return undefined;
    const lines = readFileSync(file, 'utf8').split('\n');
    return lines[lines.length - 1] === '' ? lines.length - 1 : lines.length;
  } catch {
    return undefined;
  }
}

/** The change a file tool's call would make, or undefined for any other call. */
export function fileChangePreview(toolName: string, input: Record<string, unknown>, cwd?: string): PermissionFileChange | undefined {
  const path = text(input.file_path) ?? text(input.path) ?? text(input.notebook_path);
  let lines: Line[];
  let replaces: number | undefined;

  if (toolName === 'Write') {
    const content = text(input.content);
    if (content === undefined) return undefined;
    lines = changedLines('', content);
    replaces = path ? linesOnDisk(path, cwd) : undefined;
  } else if (toolName === 'Edit' || toolName === 'MultiEdit') {
    lines = editPairs(input).flatMap(({ before, after }, index): Line[] => [
      ...(index > 0 ? [{ kind: 'gap' as const, text: '' }] : []),
      ...changedLines(before, after),
    ]);
  } else if (toolName === 'NotebookEdit') {
    lines = changedLines('', text(input.new_source) ?? '');
  } else {
    return undefined;
  }

  const count = (kind: Line['kind']) => lines.filter(line => line.kind === kind).length;
  const change: PermissionFileChange = {
    lines: lines.slice(0, MAX_LINES).map(line => line.text.length > MAX_LINE_LENGTH
      ? { ...line, text: `${line.text.slice(0, MAX_LINE_LENGTH)}…` }
      : line),
    added: count('added'),
    removed: count('removed'),
  };
  if (lines.length > MAX_LINES) change.more = lines.length - MAX_LINES;
  if (replaces) change.replaces = replaces;
  return change.lines.length > 0 || change.replaces ? change : undefined;
}
