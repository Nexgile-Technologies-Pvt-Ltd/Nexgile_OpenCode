/**
 * Deterministic `aggregate` modes for task.yaml workflows (concat | vote | majority | filter).
 * `synthesize` is not here: it dispatches a session (DEFAULT_SYNTHESIZE_PROMPT when the node
 * has no prompt). Semantics are documented in schema.ts.
 */
import type { AggregateMode } from './schema.ts';
import type { NodeOutput } from './refs.ts';

/** Prompt of a `synthesize` node without one; the dependencies' replies are prepended by the Conductor. */
export const DEFAULT_SYNTHESIZE_PROMPT =
  'Combine the results above into one coherent answer. Keep every distinct finding, merge duplicates, and resolve contradictions explicitly.';

export interface AggregateInput {
  /** Where the input came from (step title, or "<map title> #<n>" for a map item). */
  label: string;
  text: string;
}

/** The answer a reply votes for: the last `ANSWER: x` line, else the whole reply (trimmed). */
export function extractAnswer(text: string): string {
  const matches = [...text.matchAll(/^\s*ANSWER\s*:\s*(.+?)\s*$/gim)];
  const last = matches.at(-1);
  return (last ? last[1]! : text).trim();
}

function normalizeAnswer(answer: string): string {
  return answer.replace(/\s+/g, ' ').trim().toLowerCase();
}

function sections(inputs: AggregateInput[]): string {
  return inputs.map((i) => `### ${i.label}\n${i.text.trim()}`).join('\n\n');
}

/**
 * Combine inputs. `keep(expression, locals)` evaluates a `filter` predicate with `output` (and
 * `index`, 1-based) bound; without an expression, `filter` keeps the non-empty inputs.
 * Throws when `majority` finds no answer that more than half agree on.
 */
export function aggregateOutputs(
  mode: Exclude<AggregateMode, 'synthesize'> | AggregateMode,
  inputs: AggregateInput[],
  keepExpression: string | undefined,
  keep: (expression: string, locals: Record<string, unknown>) => boolean,
): NodeOutput {
  switch (mode) {
    case 'concat':
      return { text: sections(inputs), params: { items: inputs.map((i) => i.text) } };
    case 'filter': {
      const kept = inputs.filter((input, i) =>
        keepExpression ? keep(keepExpression, { output: input.text, index: i + 1 }) : input.text.trim() !== '',
      );
      return {
        text: kept.length ? sections(kept) : '(nothing kept)',
        params: { items: kept.map((i) => i.text), dropped: inputs.length - kept.length },
      };
    }
    case 'vote':
    case 'majority': {
      const tally = new Map<string, { answer: string; count: number }>();
      for (const input of inputs) {
        const answer = extractAnswer(input.text);
        if (!answer) continue;
        const key = normalizeAnswer(answer);
        const entry = tally.get(key) ?? { answer, count: 0 };
        entry.count += 1;
        tally.set(key, entry);
      }
      let winner: { answer: string; count: number } | undefined;
      for (const entry of tally.values()) if (!winner || entry.count > winner.count) winner = entry;
      const votes = Object.fromEntries([...tally.values()].map((e) => [e.answer, e.count]));
      if (!winner) throw new Error(`${mode}: no answers to count`);
      if (mode === 'majority' && winner.count * 2 <= inputs.length) {
        throw new Error(`majority: no answer has more than half of ${inputs.length} votes (best: "${winner.answer}" with ${winner.count})`);
      }
      return { text: winner.answer, params: { winner: winner.answer, votes, total: inputs.length } };
    }
    case 'synthesize':
      throw new Error('synthesize runs as a session, not a deterministic aggregate');
  }
}
