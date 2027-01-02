/**
 * SOU-5: the change requests, decisions and findings that a file of Knowledge holds, one entry after the other
 * (docs/specs/rule-evidence.md#why-the-rules-are-as-they-are). A project without a ticket system often keeps them in a table, or
 * one below the other in a document.
 *
 * An entry is a row of a table, a heading with what stands under it, or a paragraph that begins with a number such as `CR-19`. In a
 * file whose name says that it is about changes, decisions or findings (`Change log 2024.xlsx`, `Audit 2024.docx`) every number
 * counts, and without any number each heading is an entry. In any other file only numbers that change requests have count, so that
 * `BR-7` of a rule book is none. Pure.
 */
import { daysIn } from './days.ts';
import type { WishOutcome } from './rule-reasons.ts';

export interface ChangeRequest {
  /** `CR-19`; null: it has no number, and its heading is its name. */
  key: string | null;
  title: string;
  text: string;
  /** The heading that it stands under. */
  section: string | null;
  outcome: WishOutcome;
  /** The day that it names (`2024-03-12`). */
  on: string | null;
}

export interface RequestPassage {
  headingPath: readonly string[];
  /** Markdown. */
  text: string;
}

export const CHANGE_REQUEST_LIMITS = { entries: 2_000, titleChars: 300, textChars: 8_000 } as const;
const L = CHANGE_REQUEST_LIMITS;

/** A file that is about what was changed, decided or found. */
const ABOUT_CHANGES =
  /change[ _-]?(?:requests?|log|orders?|list)|(?<!\p{L})(?:crs?|rfcs?|adrs?)(?!\p{L})|(?<!\p{L})(?:requests? for change|decisions?|decision[ _-]?log|audits?|findings?|änderungs\p{L}*|änderungen|entscheidung\p{L}*|beschl[üu]ss\p{L}*|prüfbericht\p{L}*|feststellungen|demandes? de (?:changement|modification)s?|décisions?|constats?|solicitud(?:es)? de cambio|decisiones)(?!\p{L})|変更(?:要求|依頼|管理|一覧)|決定事項|监查|监察|变更(?:请求|申请|记录)|变更单/iu;
/** Whether the name of a file says that it holds change requests, decisions or findings. */
export const isAboutChanges = (name: string): boolean => ABOUT_CHANGES.test(name.replace(/[_-]+/g, ' ')) || ABOUT_CHANGES.test(name);

/** Numbers that change requests have, wherever they stand. */
const CHANGE_KEY = /^(?:CR|RFC|ECR|ECO|CHG|CHR|PCR|SCR|DCR|ADR|CO|ÄA|DDC)$/;
const KEY = /^(?:[*_`[(]*)(?<prefix>\p{Lu}[\p{Lu}\p{N}]{0,9})[-–_ #]{0,2}(?<number>\d{1,6})(?:[)\]*_`]*)(?=$|[\s:.,;)\]|–—-])/u;
/** `Finding 3`, `Decision 12:`, `Feststellung 4`. */
const NAMED = /^(?:[*_`]*)(?<word>finding|decision|request|change request|change|feststellung|entscheidung|änderung|änderungsantrag|beschluss|constat|décision|demande|decisión)\s+(?:no\.?\s*|nr\.?\s*|n°\s*|#)?(?<number>\d{1,6})(?=$|[\s:.,;)–—*_`-])/iu;

const DROPPED = /(?<!\p{L})(?:rejected|declined|refused|cancell?ed|withdrawn|won['’]?t (?:do|fix)|not approved|dropped|abgelehnt|verworfen|zurückgezogen|refusée?|rejetée?|annulée?|rechazad[ao])(?!\p{L})|却下|拒绝|否决|取消|撤回/iu;
const OPEN = /(?<!\p{L})(?:open|proposed|new|to do|todo|planned|in progress|in review|waiting|pending|offen|geplant|vorgeschlagen|in arbeit|ouverte?|proposée?|en cours|pendiente|abiert[ao])(?!\p{L})|未対応|検討中|待处理|进行中/iu;
/** The column, or the word before a colon, that says what became of an entry. */
const STATE_COLUMN = /^(?:state|status|decision|result|outcome|stand|entscheidung|ergebnis|statut|état|résultat|estado|resultado|状態|状态|结果)$/iu;
const TITLE_COLUMN = /^(?:title|subject|summary|name|change|request|what|topic|titel|betreff|thema|änderung|was|titre|objet|sujet|título|asunto|件名|タイトル|标题|主题)$/iu;

const oneLine = (s: string): string => s.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
const cut = (s: string, max: number): string => {
  const chars = [...s];
  return chars.length <= max ? s : `${chars.slice(0, max - 1).join('')}…`;
};
const plain = (s: string): string => oneLine(s.replace(/<br\s*\/?>/gi, ' ').replace(/\\([|*_`[\]()#.-])/g, '$1').replace(/\*\*|__|`/g, ''));
const stateIn = (words: string): WishOutcome => (DROPPED.test(words) ? 'dropped' : OPEN.test(words) ? 'open' : 'done');
const dayIn = (text: string): string | null => daysIn(text)[0]?.day ?? null;

/** The number that a text begins with, as people write it, and what follows. */
function numberAt(text: string, every: boolean): { key: string; rest: string } | null {
  const line = text.trimStart();
  const m = KEY.exec(line);
  if (m && (CHANGE_KEY.test(m.groups!.prefix!) || (every && m.groups!.prefix!.length >= 2))) return { key: `${m.groups!.prefix}-${m.groups!.number}`, rest: line.slice(m[0].length) };
  const n = NAMED.exec(line);
  if (!n || !every) return null;
  const word = n.groups!.word!;
  return { key: `${word[0]!.toUpperCase()}${word.slice(1).toLowerCase()} ${n.groups!.number}`, rest: line.slice(n[0].length) };
}
const after = (rest: string): string => rest.replace(/^[\s:.,;)\]*_`–—-]+/, '');

const cellsOf = (row: string): string[] => row.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map(plain);
const isRule = (row: string): boolean => /^\s*(?:\|\s*)?:?-{2,}/.test(row) && /^[\s|:-]+$/.test(row);

function fromRow(columns: readonly string[], cells: readonly string[], section: string | null, every: boolean): ChangeRequest | null {
  const at = cells.findIndex((c) => c.length <= 40 && numberAt(c, every) !== null);
  if (at < 0) return null;
  const { key, rest } = numberAt(cells[at]!, every)!;
  const named = columns.findIndex((c, i) => i !== at && TITLE_COLUMN.test(c) && (cells[i] ?? '') !== '');
  const others = cells.map((c, i) => ({ c, i })).filter(({ c, i }) => i !== at && /\p{L}{3}/u.test(c));
  // without a column that says so, the first cell after the number with more than one word
  const title = after(rest) || (named >= 0 ? cells[named]! : (others.find(({ c, i }) => i > at && /\s|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(c)) ?? others[0])?.c) || key;
  const state = columns.findIndex((c, i) => STATE_COLUMN.test(c) && (cells[i] ?? '') !== '');
  const text = cells.flatMap((c, i) => (i === at || c === '' ? [] : [columns[i] ? `${columns[i]}: ${c}` : c])).join('\n');
  return { key, title: cut(title, L.titleChars), text: cut(text, L.textChars), section, outcome: state >= 0 ? stateIn(cells[state]!) : stateOfTitle(title), on: dayIn(cells.join(' | ')) };
}

/** `Status: rejected` in the lines of an entry. */
function stateOfLines(text: string): WishOutcome {
  for (const line of text.split('\n')) {
    const m = /^(?:[-*] )?(?:\*\*)?(\p{L}[\p{L} ]{2,19})(?:\*\*)? ?[:：](?:\*\*)? ?(.{1,80})/u.exec(oneLine(line));
    if (m && STATE_COLUMN.test(m[1]!.trim())) return stateIn(m[2]!);
  }
  return 'done';
}
/** `Gift paper (rejected)`, `Gift paper [abgelehnt]`: what became of it stands behind its name. */
const stateOfTitle = (title: string): WishOutcome => {
  const behind = /[([（]([^()[\]（）]{2,60})[)\]）]\s*$/u.exec(plain(title));
  return behind ? stateIn(behind[1]!) : 'done';
};
const entry = (key: string | null, title: string, text: string, section: string | null): ChangeRequest => ({
  key,
  title: cut(plain(title) || key || '…', L.titleChars),
  text: cut(text.trim(), L.textChars),
  section,
  outcome: stateOfLines(text) === 'done' ? stateOfTitle(title) : stateOfLines(text),
  on: dayIn(`${title}\n${text}`),
});

/** A heading can stand there as a piece of its own: it says nothing that the path of the pieces below it does not say. */
function withoutHeadings(pieces: readonly RequestPassage[]): RequestPassage[] {
  const isHeading = (p: RequestPassage) => p.headingPath.length > 0 && plain(p.text) === plain(p.headingPath.at(-1)!);
  const texts = pieces.filter((p) => !isHeading(p));
  const above = new Set([...texts.map((p) => p.headingPath.join('\n')), ...pieces.flatMap((p) => p.headingPath.slice(0, -1).map((_, i) => p.headingPath.slice(0, i + 1).join('\n')))]);
  return pieces.flatMap((p) => (!isHeading(p) ? [p] : above.has(p.headingPath.join('\n')) ? [] : [{ ...p, text: '' }]));
}

/** The entries of a file, in its order; what stands in two of its pieces is one. */
export function changeRequestsIn(name: string, pieces: readonly RequestPassage[]): ChangeRequest[] {
  const passages = withoutHeadings(pieces);
  const every = isAboutChanges(name);
  const out = new Map<string, ChangeRequest>();
  const isNumbered = (headingPath: readonly string[]) => headingPath.some((h) => numberAt(plain(h), every) !== null);
  /** What stands before the entries of a heading is about all of them. */
  const opensNumbered = (headingPath: readonly string[]) => passages.some((p) => p.headingPath.length > headingPath.length && headingPath.every((h, i) => p.headingPath[i] === h) && isNumbered(p.headingPath));
  const add = (e: ChangeRequest | null) => {
    if (!e || out.size >= L.entries) return;
    const id = e.key ?? `${e.section ?? ''}\n${e.title}`;
    const known = out.get(id);
    // a piece that begins again with the last words of the one before it, or a second paragraph under the same number
    if (!known) out.set(id, e);
    else if (!known.text.includes(e.text) && known.text.length + e.text.length < L.textChars) out.set(id, { ...known, text: `${known.text}\n${e.text}`, on: known.on ?? e.on, outcome: known.outcome === 'done' ? e.outcome : known.outcome });
  };
  for (const { headingPath, text } of passages) {
    const section = headingPath.length > 0 ? plain(headingPath.join(' › ')) : null;
    // the innermost heading with a number: what stands below it is one entry
    const numbered = headingPath.findLast((h) => numberAt(plain(h), every) !== null);
    if (numbered !== undefined) {
      const { key, rest } = numberAt(plain(numbered), every)!;
      add(entry(key, after(rest), text, section));
      continue;
    }
    const lines = text.split('\n');
    const loose: string[] = [];
    let found = false;
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i]!.trim().startsWith('|')) {
        loose.push(lines[i]!);
        continue;
      }
      const table: string[] = [];
      while (i < lines.length && lines[i]!.trim().startsWith('|')) table.push(lines[i++]!);
      i--;
      const columns = table.length > 1 && isRule(table[1]!) ? cellsOf(table[0]!) : [];
      for (const row of table.slice(columns.length > 0 ? 2 : 0)) {
        if (isRule(row)) continue;
        const e = fromRow(columns, cellsOf(row), section, every);
        if (e) found = true;
        add(e);
      }
      loose.push('');
    }
    for (const part of loose.join('\n').split(/\n\s*\n|\n(?=\s*(?:[-*+]|\d{1,3}[.)])\s)/)) {
      const said = part.trim().replace(/^(?:[-*+]|\d{1,3}[.)])\s+/, '');
      const at = numberAt(plain(said.split('\n', 1)[0]!), every);
      if (!at) continue;
      found = true;
      const [first] = after(at.rest).split(/(?<=[.!?。])\s|\n/);
      add(entry(at.key, first ?? '', said, section));
    }
    if (!found && every && headingPath.length > 0 && /\p{L}{3}/u.test(text || headingPath.at(-1)!) && !opensNumbered(headingPath)) add(entry(null, headingPath.at(-1)!, text, section));
  }
  return [...out.values()];
}
