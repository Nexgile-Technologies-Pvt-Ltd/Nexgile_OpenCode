/**
 * SCP-5: the quality targets of a document, read from its Markdown: the criteria with a target's note under them
 * (`quality-note.ts`), what the document says is not relevant and why, and the kind of system it names. The document is
 * where the answers live: its versions, suggestions, approvals, releases and exports hold them without a table of their
 * own.
 *
 * ```
 * ### Requirement 7: Quality targets
 *
 * **User Story:** …
 *
 * **Kind of system:** Web shop
 *
 * #### Acceptance Criteria
 *
 * 1. WHEN 500 people search at the same time THEN THE shop SHALL answer 95 of 100 searches within 800 ms
 *
 *    _Quality target: Answer time. Measured by: nightly load test_
 *
 * #### Not relevant
 *
 * - **Languages:** Everyone who uses it reads German.
 * ```
 *
 * A requirements document and a product document (the constraints) are read the same way. Pure and browser-safe,
 * without the catalogue itself: the checks run it on every edit.
 */
import { parseRequirementsMd, type ParsedRequirementsMd } from './ears.ts';
import type { SpecLanguage } from './ears-languages.ts';
import { isNotRelevantHeading, isQualityTitle, oneLine, qualitySystemLine } from './quality-note.ts';

export interface QualityTarget {
  /** `7.1`, `AC-QT-001.1`. */
  criterionId: string;
  requirementId: string;
  /** The criterion's sentence. */
  text: string;
  /** What it is about, as the note names it (`Answer time`). */
  name: string;
  /** The named measurement, or null. */
  measuredBy: string | null;
  /** 1-based line of the criterion. */
  line: number;
}

export interface QualityNotRelevant {
  name: string;
  /** Empty: none is written. */
  reason: string;
  /** 1-based. */
  line: number;
}

export interface QualityTargets {
  targets: QualityTarget[];
  notRelevant: QualityNotRelevant[];
  /** The kind of system the document names (`Web shop`), or null. */
  system: string | null;
}

const HEADING = /^ {0,3}(#{1,6})[ \t]+(?![ \t])(|.*?(?!##|[ \t]).)[ \t]*(?:#+[ \t]*)?$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const NAMED_ITEM = /^\s{0,3}[-*+]\s+(?!\s)(?:(?:\*\*|__)(.+?)(?<!\s)\s*:?(?:\*\*|__)(?:\s*:)?|([^:*_]{1,200}?)(?<!\s)\s*:)\s*(?!\s)(.*)$/u;

/** The targets of a document, in the order of its text. `parsed`: its requirements, when the caller read them already. */
export function qualityTargetsOf(markdown: string, options: { language?: SpecLanguage; parsed?: ParsedRequirementsMd } = {}): QualityTargets {
  const out: QualityTargets = { targets: [], notRelevant: [], system: null };
  const parsed = options.parsed ?? parseRequirementsMd(markdown, { language: options.language });
  for (const requirement of parsed.requirements) {
    for (const c of requirement.criteria) {
      if (!c.quality) continue;
      out.targets.push({ criterionId: c.id, requirementId: requirement.id, text: c.text, name: c.quality.name, measuredBy: c.quality.measuredBy ?? null, line: c.line + 1 });
    }
  }
  // the list of what is not relevant and the kind of system stand in the requirement of the quality targets
  const own = parsed.requirements.filter((r) => isQualityTitle(r.title) || r.criteria.some((c) => c.quality));
  if (own.length === 0) return out;
  const lines = markdown.split(/\r?\n/);
  for (const requirement of own) {
    let fence = '';
    let listed = false;
    const level = HEADING.exec(lines[requirement.line] ?? '')?.[1]!.length ?? 0;
    for (let i = requirement.line + 1; i < lines.length; i++) {
      const line = lines[i]!;
      const mark = FENCE.exec(line)?.[1];
      if (mark && (!fence || mark.startsWith(fence))) fence = fence ? '' : mark;
      if (fence || mark) continue;
      const heading = HEADING.exec(line);
      if (heading) {
        if (heading[1]!.length <= level) break;
        listed = isNotRelevantHeading(heading[2]!);
        continue;
      }
      if (listed) {
        const item = NAMED_ITEM.exec(line);
        const last = out.notRelevant[out.notRelevant.length - 1];
        if (item) out.notRelevant.push({ name: oneLine(item[1] ?? item[2]!), reason: item[3]!.trim(), line: i + 1 });
        else if (/^\s*[-*+]\s+\S/.test(line)) out.notRelevant.push({ name: oneLine(line.replace(/^\s*[-*+]\s+/, '').replace(/^(?:\*\*|__)(.*?)(?:\*\*|__)$/, '$1')), reason: '', line: i + 1 });
        // a reason that wraps
        else if (last && /^\s{2,}\S/.test(line)) last.reason = `${last.reason} ${line.trim()}`.trim();
        continue;
      }
      out.system ??= qualitySystemLine(line) ?? null;
    }
  }
  return out;
}

/**
 * What the criteria of a document call the system (`the assistant`): the name that most of them use, the first of those
 * that are used as often. Null: no criterion names it yet, or only a placeholder does.
 */
export function systemCalledIn(parsed: Pick<ParsedRequirementsMd, 'requirements'>): string | null {
  const seen = new Map<string, { name: string; count: number }>();
  for (const c of parsed.requirements.flatMap((r) => r.criteria)) {
    const name = oneLine(c.ears?.system ?? '').replace(/^the\s+(?=\S)/i, 'the ');
    if (!name || /[<>{}]/.test(name)) continue;
    const at = seen.get(name.toLowerCase());
    if (at) at.count++;
    else seen.set(name.toLowerCase(), { name, count: 1 });
  }
  let most: { name: string; count: number } | null = null;
  for (const one of seen.values()) if (!most || one.count > most.count) most = one;
  return most?.name ?? null;
}

/** The target of a document that says the same as this sentence, whatever measures it. */
export function sameTarget(targets: readonly QualityTarget[], one: { name: string; text: string }): QualityTarget | null {
  const plain = (text: string) => oneLine(text).toLowerCase();
  return targets.find((t) => plain(t.name) === plain(one.name) && plain(t.text) === plain(one.text)) ?? null;
}
