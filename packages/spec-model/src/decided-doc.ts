/**
 * REG-1: a decision document (DOC-3) written from an open point that was decided: the question and what depends on it
 * under Context, the decision with its reason and who took it under Decision, and the status Accepted. It starts from the
 * project's text of a new decision (its own template, or the built-in one in its language), so what the team adds to
 * every decision is there; a section that text does not have is added at the end. Pure and browser-safe.
 */
import type { SpecLanguage } from './ears-languages.ts';

export interface DecidedQuestion {
  /** The open point's key, `OP-12`. */
  key: string;
  /** The question, when the document's title does not hold all of it. */
  question: string | null;
  note: string | null;
  decision: string;
  reason: string | null;
  /** Who decided; null once the account is gone. */
  byName: string | null;
}

/** The headings of a decision's sections in the languages of the templates, lower case. */
const HEADINGS = {
  context: ['context', 'kontext', 'contexte'],
  decision: ['decision', 'entscheidung', 'décision'],
  status: ['status', 'statut'],
} as const;

/** Whether a heading of such a document is the one the decision stands under. */
export const isDecisionHeading = (heading: string): boolean => (HEADINGS.decision as readonly string[]).includes(heading.trim().toLowerCase());

const WORDS: Readonly<Record<SpecLanguage, { context: string; decision: string; status: string; accepted: string; point(key: string): string; because: string; by(name: string): string }>> = {
  en: { context: 'Context', decision: 'Decision', status: 'Status', accepted: 'Accepted', point: (key) => `What each source says is in the open point ${key}.`, because: 'Reason:', by: (name) => `Decided by ${name}.` },
  de: { context: 'Kontext', decision: 'Entscheidung', status: 'Status', accepted: 'Angenommen', point: (key) => `Was jede Quelle dazu sagt, steht im offenen Punkt ${key}.`, because: 'Grund:', by: (name) => `Entschieden von ${name}.` },
  fr: { context: 'Contexte', decision: 'Décision', status: 'Statut', accepted: 'Acceptée', point: (key) => `Ce que dit chaque source se trouve dans le point ouvert ${key}.`, because: 'Raison :', by: (name) => `Décidé par ${name}.` },
};

/**
 * What a person typed as paragraphs of a document: one a line, so that none run together, and nothing at the start of a
 * line makes a heading, a quote, a fence, a rule or a tag of it.
 */
function paragraphs(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.replace(/[\\<]/g, '\\$&').replace(/^(#{1,6}(?=\s|$)|>|`{3,}|~{3,}|\||={1,}\s*$|(?:[-*_]\s*){3,}$)/, '\\$1'))
    .join('\n\n');
}

interface Section {
  heading: string;
  /** The first line under the heading, and the line after the last one. */
  from: number;
  to: number;
}

/** The second-level sections of a document, outside fenced code. */
function sections(lines: readonly string[]): Section[] {
  const out: Section[] = [];
  let fence: string | null = null;
  lines.forEach((line, i) => {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark) {
      if (fence === null) fence = mark[0]!;
      else if (mark[0] === fence) fence = null;
      return;
    }
    const heading = fence === null ? /^ {0,3}(#{1,2})\s+(?!\s)(|.*?(?!##|\s).)\s*(?:#+\s*)?$/.exec(line) : null;
    if (!heading) return;
    const open = out[out.length - 1];
    if (open && open.to === lines.length) open.to = i;
    if (heading[1] === '##') out.push({ heading: heading[2]!.toLowerCase(), from: i + 1, to: lines.length });
  });
  return out;
}

/** A template's hint (a line in italics), which gives way to what is written. */
const isHint = (body: string) => /^(_[^\n]*_|\*[^*\n][^\n]*\*)$/.test(body);

/** `markdown` with `text` under the first heading of `named`, before what stands there; a hint, or with `instead` the first line, gives way. */
function filled(markdown: string, named: readonly string[], heading: string, text: string, instead = false): string {
  const lines = markdown.split('\n');
  const section = sections(lines).find((s) => named.includes(s.heading));
  if (!section) return `${markdown.trimEnd()}\n\n## ${heading}\n\n${text}\n`;
  const there = lines.slice(section.from, section.to).join('\n').trim();
  const kept = isHint(there) ? '' : instead && !there.startsWith('#') ? there.replace(/^[^\n]*\n?/, '').trim() : there;
  const body = kept ? `${text}\n\n${kept}` : text;
  const rest = lines.slice(section.to);
  return [...lines.slice(0, section.from), '', ...body.split('\n'), '', ...rest].join('\n').replace(/(?<!\n)\n+$/, '\n');
}

/** The text of the decision document: `start` is a new decision's (`newDesignDocMarkdown('decision', …)`). */
export function decidedDocMarkdown(start: string, asked: DecidedQuestion, language: SpecLanguage = 'en'): string {
  const w = WORDS[language];
  const context = [asked.question ? paragraphs(asked.question) : '', asked.note ? paragraphs(asked.note) : '', w.point(asked.key)].filter(Boolean).join('\n\n');
  const decision = [paragraphs(asked.decision), asked.reason ? paragraphs(`${w.because} ${asked.reason}`) : '', asked.byName ? paragraphs(w.by(asked.byName)) : ''].filter(Boolean).join('\n\n');
  let out = filled(start.replace(/\r\n?/g, '\n'), HEADINGS.context, w.context, context);
  out = filled(out, HEADINGS.decision, w.decision, decision);
  return filled(out, HEADINGS.status, w.status, w.accepted, true);
}
