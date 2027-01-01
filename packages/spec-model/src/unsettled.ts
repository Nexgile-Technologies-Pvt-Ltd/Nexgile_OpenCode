/**
 * DGN-3: what is not settled about a feature, at the beginning of its design (docs/specs/features.md#how-a-feature-works-inside).
 *
 * The section is composed here and not by the agent. It has one paragraph for each open flag of the feature: the question of the flag, word for word,
 * where it stands, and two sentences of the agent, what the code does today and what changes when it is decided the other way. So no design takes a
 * side in silence. Once somebody decides, the paragraph is found again by its question ({@link unsettledIn}), and what is suggested in its place says
 * what was decided ({@link settledMarkdown}).
 *
 * Pure and browser-safe.
 */
import type { SpecLanguage } from './ears-languages.ts';
import { withoutValues } from './value-places.ts';

export interface Unsettled {
  /** The question as the flag asks it. */
  question: string;
  /** The page that has the flag, as a link. */
  page: { title: string; address: string };
  /** The number of the requirement or criterion that it stands at. */
  number: string | null;
  /** What the code does today, which the design describes; with `isNew` what the design goes on with until it is decided. */
  today: string;
  /** What changes when it is decided the other way. */
  otherwise: string;
  /** There is no code yet. */
  isNew?: boolean;
}

interface Words {
  heading: string;
  /** Once nothing under it is open any more. */
  settled: string;
  today: string;
  /** The same where no code is there yet. */
  goesOn: string;
  otherwise: string;
  decided: (day: string) => string;
  /** Somebody closed it and wrote no answer down. */
  closed: (day: string) => string;
  then: string;
  wentOn: string;
  change: string;
  /** Of a point that no answer said anything about. */
  unknown: string;
  rests: (page: string, when: string) => string;
  proposed: (page: string, when: string) => string;
}

const WORDS: Record<SpecLanguage, Words> = {
  en: {
    heading: 'Not settled yet',
    settled: 'Settled since this was written',
    today: 'This design says what the code does today:',
    goesOn: 'Until it is decided, this design goes on with this:',
    otherwise: 'If it is decided the other way:',
    decided: (day) => `Decided on ${day}:`,
    closed: (day) => `Closed on ${day}, without an answer in words.`,
    then: 'When this design was written, the code did this:',
    wentOn: 'Until then this design went on with this:',
    change: 'Where that is not what was decided, this has to change:',
    unknown: 'nobody has looked at it yet',
    rests: (page, when) => `This design was written for ${page} as it stood on ${when}.`,
    proposed: (page, when) => `This design was written for ${page} as it was proposed on ${when}.`,
  },
  de: {
    heading: 'Noch nicht entschieden',
    settled: 'Seitdem entschieden',
    today: 'Dieser Entwurf sagt, was der Code heute tut:',
    goesOn: 'Bis das entschieden ist, geht dieser Entwurf hiervon aus:',
    otherwise: 'Wird es anders entschieden:',
    decided: (day) => `Entschieden am ${day}:`,
    closed: (day) => `Geschlossen am ${day}, ohne Antwort in Worten.`,
    then: 'Als dieser Entwurf geschrieben wurde, tat der Code dies:',
    wentOn: 'Bis dahin ging dieser Entwurf hiervon aus:',
    change: 'Wo das nicht das Entschiedene ist, muss sich dies ändern:',
    unknown: 'das hat noch niemand nachgesehen',
    rests: (page, when) => `Dieser Entwurf wurde für ${page} geschrieben, wie es am ${when} dastand.`,
    proposed: (page, when) => `Dieser Entwurf wurde für ${page} geschrieben, wie es am ${when} vorgeschlagen war.`,
  },
  fr: {
    heading: 'Pas encore décidé',
    settled: 'Décidé depuis',
    today: "Cette conception dit ce que le code fait aujourd'hui :",
    goesOn: "Tant que ce n'est pas décidé, cette conception part de ceci :",
    otherwise: "Si l'on décide autrement :",
    decided: (day) => `Décidé le ${day} :`,
    closed: (day) => `Fermé le ${day}, sans réponse écrite.`,
    then: 'Quand cette conception a été écrite, le code faisait ceci :',
    wentOn: 'Jusque-là, cette conception partait de ceci :',
    change: "Là où ce n'est pas ce qui a été décidé, ceci doit changer :",
    unknown: "personne n'a encore regardé",
    rests: (page, when) => `Cette conception a été écrite pour ${page}, dans son état du ${when}.`,
    proposed: (page, when) => `Cette conception a été écrite pour ${page}, comme elle était proposée le ${when}.`,
  },
};
const ALL = Object.values(WORDS);

export const unsettledHeading = (language: SpecLanguage): string => WORDS[language].heading;
/** What stands in place of a sentence that nobody wrote. */
export const notLookedAt = (language: SpecLanguage): string => WORDS[language].unknown;
export const settledHeading = (language: SpecLanguage): string => WORDS[language].settled;

const oneLine = (text: string): string => text.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim();
/** Words of others: nothing in them is read as Markdown. */
const plain = (text: string): string => oneLine(text).replace(/[\\`*_[\]<>~|#]/g, '\\$&');
/** A sentence of the agent: its links into the code stay. */
function sentence(text: string): string {
  const said = oneLine(text);
  return said === '' || /[.!?…:][)\]"”’]*$/.test(said) ? said : `${said}.`;
}

const linkOf = (page: Unsettled['page']) => `[${plain(page.title)}](${page.address})`;

/** The section with a paragraph for each open flag; empty without one. */
export function unsettledMarkdown(flags: readonly Unsettled[], language: SpecLanguage): string {
  if (flags.length === 0) return '';
  return [`## ${WORDS[language].heading}`, ...paragraphsOf(flags, language)].join('\n\n');
}

function paragraphsOf(flags: readonly Unsettled[], language: SpecLanguage): string[] {
  const w = WORDS[language];
  return flags.map((f) => `**${plain(f.question)}** (${linkOf(f.page)}${f.number === null ? '' : `, ${plain(f.number)}`}) ${f.isNew ? w.goesOn : w.today} ${sentence(f.today)} ${w.otherwise} ${sentence(f.otherwise)}`);
}

/** What a design rests on, for its end. */
export const restsOnMarkdown = (page: Unsettled['page'], when: string, isProposed: boolean, language: SpecLanguage): string => `_${WORDS[language][isProposed ? 'proposed' : 'rests'](linkOf(page), plain(when))}_`;

/** The words of a question, by which its paragraph is found again: without marks, and without the difference of capitals. */
export const questionKey = (question: string): string =>
  oneLine(question)
    .replace(/[\\`*_[\]<>~|#]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

/** A paragraph of the section as it stands in a design. */
export interface UnsettledParagraph {
  /** `questionKey` of its question. */
  key: string;
  /** The two sentences, as Markdown; null where somebody wrote the paragraph in another way. */
  today: string | null;
  otherwise: string | null;
  isNew?: true;
}

/** Whether a heading is that of the section, in any of the languages. */
export const isUnsettledHeading = (heading: string): boolean => ALL.some((w) => w.heading.toLowerCase() === oneLine(heading).replace(/[*_]/g, '').toLowerCase());

const between = (text: string, from: string, to: string | null): string | null => {
  const start = text.indexOf(from);
  if (start < 0) return null;
  const end = to === null ? text.length : text.indexOf(to, start + from.length);
  return end < 0 ? null : text.slice(start + from.length, end).trim() || null;
};

/** The paragraphs that still say of a question that it is open. */
export function unsettledIn(markdown: string): UnsettledParagraph[] {
  const out: UnsettledParagraph[] = [];
  let isHere = false;
  for (const line of markdown.split('\n')) {
    const heading = /^ {0,3}#{1,6}\s+(?!\s)(|.*?(?!##|\s).)\s*#*$/.exec(line)?.[1];
    if (heading !== undefined) isHere = isUnsettledHeading(heading);
    const question = isHere ? /^\s*\*\*((?:\\.|[^\\*])+)\*\*(.*)$/.exec(line) : null;
    const w = question && ALL.find((x) => question[2]!.includes(x.today) || question[2]!.includes(x.goesOn));
    if (!question || !w) continue;
    const isNew = !question[2]!.includes(w.today);
    out.push({ key: questionKey(question[1]!), today: between(question[2]!, isNew ? w.goesOn : w.today, w.otherwise), otherwise: between(question[2]!, w.otherwise, null), ...(isNew ? { isNew: true as const } : {}) });
  }
  return out;
}

/**
 * Which of these questions each paragraph asks: those with its words. For a paragraph without one it is the only question left that differs from it in
 * nothing but its values: a value that was changed everywhere is another one in the design, and stays as it was in the comment that asks.
 */
export function askedIn<F extends Pick<Unsettled, 'question'>>(paragraphs: readonly UnsettledParagraph[], flags: readonly F[]): Map<UnsettledParagraph, F[]> {
  const asked = new Map(paragraphs.map((p) => [p, flags.filter((f) => questionKey(f.question) === p.key)]));
  const said = new Set(paragraphs.map((p) => p.key));
  const left = flags.filter((f) => !said.has(questionKey(f.question)));
  const without = paragraphs.filter((p) => asked.get(p)!.length === 0);
  for (const p of without) {
    const words = withoutValues(p.key);
    const alike = left.filter((f) => withoutValues(questionKey(f.question)) === words);
    // of two that are alike nobody knows which one it is
    if (new Set(alike.map((f) => questionKey(f.question))).size === 1 && without.every((o) => o.key === p.key || withoutValues(o.key) !== words)) asked.set(p, alike);
  }
  return asked;
}

/** A text without the paragraphs that say of a question that it is open: they tell what would change, which the rest of a design does not. */
export const withoutUnsettled = (markdown: string): string =>
  markdown
    .split('\n')
    .filter((line) => !(/^\s*\*\*/.test(line) && ALL.some((w) => (line.includes(w.today) || line.includes(w.goesOn)) && line.includes(w.otherwise))))
    .join('\n');

/**
 * A design with these flags at its beginning: each as a paragraph of the section, which is made before the first other one where the design has none. What it says
 * already of a question stays as it is. The text before the first section, the title and what introduces it, stays before it.
 */
export function withUnsettled(markdown: string, flags: readonly Unsettled[], language: SpecLanguage): string {
  const said = new Set([...askedIn(unsettledIn(markdown), flags).values()].flat());
  const more = flags.filter((f, i) => !said.has(f) && flags.findIndex((x) => questionKey(x.question) === questionKey(f.question)) === i);
  if (more.length === 0) return markdown;
  const lines = markdown.split('\n');
  const heads: Array<{ line: number; level: number; isIt: boolean }> = [];
  let fence: string | null = null;
  for (const [i, line] of lines.entries()) {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark && (fence === null || (mark[0] === fence[0] && mark.length >= fence.length))) fence = fence === null ? mark : null;
    const heading = fence === null ? /^ {0,3}(#{1,6})\s+(?!\s)(|.*?(?!##|\s).)\s*#*$/.exec(line) : null;
    if (heading) heads.push({ line: i, level: heading[1]!.length, isIt: isUnsettledHeading(heading[2]!) });
  }
  const own = heads.findIndex((h) => h.isIt);
  const at = own >= 0 ? (heads[own + 1]?.line ?? lines.length) : (heads.find((h) => h.level > 1)?.line ?? lines.length);
  const text = own >= 0 ? paragraphsOf(more, language).join('\n\n') : unsettledMarkdown(more, language);
  const [before, after] = [lines.slice(0, at).join('\n').trimEnd(), lines.slice(at).join('\n')];
  return `${before === '' ? '' : `${before}\n\n`}${text}\n${after === '' ? '' : `\n${after}`}`;
}

// ── what an agent is told ───────────────────────────────────────────────────

/** An open or decided flag as a prompt names it. */
export interface PromptFlag {
  key: string;
  question: string;
  kind: 'contradicts' | 'missing' | 'unclear' | 'twice' | 'differs';
  number: string | null;
  line: string;
  says: string | null;
  wrote: string | null;
  answers: readonly string[];
  /** What was decided, on which day; null: nobody did. */
  decision: { answer: string | null; at: Date } | null;
}

const KINDS: Record<PromptFlag['kind'], string> = {
  contradicts: 'two places say different things',
  missing: 'something is missing',
  unclear: 'it is not clear',
  twice: 'it is there twice',
  differs: 'two places differ',
};

/** What nobody decided, each with the key by which an answer names it. */
export const openFlagLines = (flags: readonly PromptFlag[]): string[] =>
  flags.flatMap((f) => [
    `- \`${f.key}\` ${f.number === null ? '' : `at ${oneLine(f.number)}, `}${KINDS[f.kind]}: ${oneLine(f.question)}`,
    ...(f.line === '' ? [] : [`  - it stands at: ${oneLine(f.line)}`]),
    ...(f.says ? [`  - the other place says: ${oneLine(f.says)}`] : []),
    ...(f.wrote ? [`  - written for now: ${oneLine(f.wrote)}`] : []),
    ...(f.answers.length === 0 ? [] : [`  - possible answers: ${f.answers.map((a) => oneLine(a)).join(' / ')}`]),
  ]);

/**
 * A text of an agent without the keys: nobody else knows them. Where it names an open point by its key, the text says the number that the point stands at,
 * or its question where it has none, or shares it with another one.
 */
export function withoutFlagKeys(text: string, flags: ReadonlyArray<Pick<PromptFlag, 'key' | 'question' | 'number'>>): string {
  return flags.reduce((said, { key, question, number }) => {
    const isAlone = number !== null && flags.every((f) => f.key === key || f.number !== number);
    return said.replace(new RegExp(`\`?(?<![\\w-])${key}(?![\\w-])\`?`, 'g'), () => (isAlone ? plain(number) : `"${plain(question)}"`));
  }, text);
}

/** What a person decided meanwhile. */
export const decidedFlagLines = (flags: readonly PromptFlag[]): string[] =>
  flags.map((f) => `- ${f.number === null ? '' : `${oneLine(f.number)}: `}${oneLine(f.question)} ${f.decision?.answer ? `Answer: ${oneLine(f.decision.answer)}` : 'Closed without an answer in words.'}`);

/** What takes the place of a paragraph once its question is decided. `answer`: what was chosen, in the words of whoever did; null: nothing was written down. */
export function settledMarkdown(flag: Pick<UnsettledParagraph, 'today' | 'otherwise' | 'isNew'> & { question: string; answer: string | null; day: string }, language: SpecLanguage): string {
  const w = WORDS[language];
  const said = flag.answer === null ? w.closed(plain(flag.day)) : `${w.decided(plain(flag.day))} ${sentence(plain(flag.answer))}`;
  const before = flag.today === null ? '' : ` ${flag.isNew ? w.wentOn : w.then} ${sentence(flag.today)}`;
  return `**${plain(flag.question)}** ${said}${before}${flag.otherwise === null ? '' : ` ${w.change} ${sentence(flag.otherwise)}`}`;
}
