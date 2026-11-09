/**
 * Agent ignore files (E6-4) in the Pi subprocess: drop grep / find / ls result
 * lines that point at excluded paths. The main process decides (settings, ignore
 * files) and sends a snapshot with the allowed pre-tool-use response; this
 * module only rebuilds the checker and filters the text blocks.
 */

import { AgentIgnoreChecker, filterIgnoredOutput } from '../../shared/src/ignore/checker.ts';
import type { PiIgnoreResultFilter } from '../../shared/src/agent/backend/pi/protocol.ts';

interface TextBlock { type: 'text'; text: string }

/** A copy of `result` with excluded paths removed from its text blocks (unchanged when none are). */
export function applyIgnoreResultFilter<T extends { content: Array<{ type: string }> }>(result: T, filter: PiIgnoreResultFilter): T {
  if (!result || !Array.isArray(result.content)) return result;
  let checker: AgentIgnoreChecker;
  try {
    checker = new AgentIgnoreChecker(filter.snapshot);
  } catch {
    return result;
  }
  let removed = 0;
  const content = result.content.map((block) => {
    if (block.type !== 'text' || typeof (block as TextBlock).text !== 'string') return block;
    const filtered = filterIgnoredOutput(checker, (block as TextBlock).text, filter.kind, filter.baseDir);
    if (filtered.removed === 0) return block;
    removed += filtered.removed;
    return { ...block, text: filtered.text };
  });
  if (removed === 0) return result;
  const note = `[${removed} result${removed === 1 ? '' : 's'} hidden: excluded by the agent ignore files]`;
  const textIndex = content.findIndex((block) => block.type === 'text');
  if (textIndex !== -1) {
    const block = content[textIndex] as TextBlock;
    const body = block.text.trim() ? block.text : filter.kind === 'grep' ? 'No matches found' : 'No files found';
    content[textIndex] = { ...block, text: `${body}\n\n${note}` };
  }
  return { ...result, content };
}
