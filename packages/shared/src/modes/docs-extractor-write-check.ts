import { isMap, parseDocument } from 'yaml';
import { readFileSync, realpathSync } from '../utils/guarded-fs.ts';
import { isAbsolute, relative, resolve, sep } from 'node:path';

/** Validate complete YAML report writes before either backend changes a file.
 * Syntax, shape and mechanical citation checks never replace semantic evidence review.
 * Partial edits still require the saved-file validation in the mode instructions.
 */
export function docsExtractorWriteProblem(toolName: string, input: Record<string, unknown>, workingDirectory?: string): string | undefined {
  if (!['write', 'write_to_file'].includes(toolName.toLowerCase())) return;
  const file = input.file_path ?? input.path;
  if (typeof file !== 'string' || !/\.ya?ml$/i.test(file) || typeof input.content !== 'string') return;
  const doc = parseDocument(input.content, { strict: true, uniqueKeys: true });
  const error = doc.errors[0];
  if (error) {
    return `Docs Extractor report was not written: invalid YAML. ${error.message} Quote the entire scalar or use a block scalar; do not append prose after a closing quote. Correct the report content and retry. This check does not validate source citations.`;
  }
  if (!isMap(doc.contents)) {
    return 'Docs Extractor report was not written: the YAML report must contain a top-level mapping, not an empty document, scalar or list. Keep the requested extraction or verification structure.';
  }
  if (workingDirectory) {
    try {
      return citationProblem(doc.toJS({ maxAliasCount: 100 }), realpathSync(workingDirectory));
    } catch {
      return 'Docs Extractor report was not written: source validation could not read the report structure or working directory. Check the report and source paths before retrying.';
    }
  }
}

/** Mechanical evidence checks only; the agent must still review what the source proves. */
function citationProblem(report: unknown, root: string): string | undefined {
  const seen = new Set<object>();
  const cache = new Map<string, string[]>();
  const linesOf = (text: string) => text.replace(/\r\n/g, '\n').replace(/^\n+|\n+$/g, '').split('\n');
  const normalize = (lines: string[]) => {
    const nonblank = lines.filter(line => line.trim());
    const margin = Math.min(...nonblank.map(line => /^\s*/.exec(line)![0].length));
    return lines.map(line => line.trim() ? line.slice(margin).trimEnd() : '').join('\n');
  };
  const excerpt = (reference: unknown): string | undefined => {
    if (typeof reference !== 'string') return;
    const match = /^(?!https?:)(.+\.[\w]+):(\d+)(?:-(\d+))?$/.exec(reference);
    if (!match) return;
    const file = realpathSync(resolve(root, match[1]!));
    const local = relative(root, file);
    if (isAbsolute(local) || local === '..' || local.startsWith(`..${sep}`)) throw new Error('source is outside the working directory');
    let lines = cache.get(file);
    if (!lines) { lines = readFileSync(file, 'utf8').split(/\r?\n/); cache.set(file, lines); }
    const start = Number(match[2]);
    const end = Number(match[3] ?? match[2]);
    const length = lines.at(-1) === '' ? lines.length - 1 : lines.length;
    if (start < 1 || end < start || end > length) throw new Error('line range is outside the source file');
    return lines.slice(start - 1, end).join('\n');
  };
  const walk = (value: unknown): string | undefined => {
    if (!value || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    const row = value as Record<string, unknown>;
    for (const [key, item] of Object.entries(row)) {
      if (/^(source|location|code_file|sources|source_ranges)$|_(source|range)$/.test(key)) {
        for (const ref of Array.isArray(item) ? item : [item]) {
          try { excerpt(ref); }
          catch { return `Docs Extractor report was not written: source reference ${String(ref)} cannot be verified. Read the actual source and correct its path and line range.`; }
        }
      }
    }
    if (typeof row.code_quote === 'string' && row.code_quote.trim()) {
      const ref = row.code_file ?? row.source;
      try {
        const source = excerpt(ref);
        const sourceLines = source === undefined ? [] : linesOf(source);
        const quoteLines = linesOf(row.code_quote);
        const matches = sourceLines.some((_, index) => index + quoteLines.length <= sourceLines.length
          && normalize(sourceLines.slice(index, index + quoteLines.length)) === normalize(quoteLines));
        if (source !== undefined && !matches) {
          return `Docs Extractor report was not written: code_quote does not match the cited range ${String(ref)}. Re-read that source range and copy the actual lines, or remove the quote. Do not invent or concatenate source lines.`;
        }
      } catch { return `Docs Extractor report was not written: cannot verify code_quote at ${String(ref)}.`; }
    }
    for (const item of Object.values(row)) { const problem = walk(item); if (problem) return problem; }
  };
  return walk(report);
}
