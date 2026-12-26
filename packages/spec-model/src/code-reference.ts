/**
 * RPO-1: a `#[[file:…]]` or `#[[folder:…]]` reference that names the repository its path is in:
 *
 *     #[[file:acme/api//src/orders.ts]]
 *     #[[folder:acme/platform/mobile//lib/pay]]
 *     #[[file:acme/api//src/orders.ts#L10-L20]]
 *
 * Two slashes separate the repository from the path. A normal path never holds two slashes, so a reference without
 * them keeps its meaning: a path of the document's own repository. The repository is written as its host names it
 * (`owner/name` on GitHub, the full project path on GitLab), at least two parts, in any letter case. A line anchor
 * (`#L10`, `#L10-L20`) at the end is read in both forms, as in a relative link (`[text](../../src/a.ts#L10)`).
 *
 * The service (`apps/platform-api/src/specs/design-docs/links.ts`), the web app's editor and the desktop app
 * (`packages/shared/src/steering/file-references.ts`) read the form here, so the three agree. Pure.
 */

/**
 * A `#[[file:path]]` or `#[[folder:path]]` reference in a text: its kind, and its target as written. The target ends at
 * the first `]]` outside brackets of its own, so a path with a folder in brackets is read whole
 * (`#[[file:app/[slug]/page.tsx]]`, `#[[folder:app/[[...slug]]]]`). Global: use it with `matchAll` or `replace`.
 */
export const CODE_REFERENCE_PATTERN = /#\[\[(file|folder):((?:\[(?:[^[\]\n]|\[[^[\]\n]*\])*\]|[^\]\n])+?)\]\]/g;

/** Characters of a repository's full name at most, as the platform stores it. */
export const REPOSITORY_NAME_CHARS = 512;

/** The first part of a name (an owner, a group, an organisation): no leading dot, so `.nexgile//x` stays a path. */
const OWNER = /^[\p{L}\p{N}_][\p{L}\p{N}_.-]*$/u;
/** Another part: also a leading dot (`.github`) and, inside, the spaces and signs some hosts allow in a project's name. */
const PART = /^(?!\.{1,2}$)[\p{L}\p{N}_.-](?:[\p{L}\p{N}_. &'()-]*[\p{L}\p{N}_.&'()-])?$/u;

/** Whether `name` can be a repository's full name in a reference: `owner/name`, or a longer path of groups. */
export function isRepositoryName(name: string): boolean {
  if (name.length === 0 || name.length > REPOSITORY_NAME_CHARS) return false;
  const parts = name.split('/');
  return parts.length >= 2 && OWNER.test(parts[0]!) && parts.slice(1).every((p) => PART.test(p));
}

export interface RepositoryReference {
  /** The repository's full name, as written. */
  repository: string;
  /** What follows the two slashes, without the line anchor (not normalised: it can be empty or climb). */
  path: string;
  /** The line anchor as written (`#L10-L20`), and its lines; '' and null without one. */
  anchor: string;
  lineFrom: number | null;
  lineTo: number | null;
}

/** Where a reference points (`codeReferenceTarget`): `repository` is null for the document's own. */
export interface CodeReferenceTarget extends Omit<RepositoryReference, 'repository'> {
  repository: string | null;
}

const LINE_ANCHOR = /#L(\d{1,9})(?:-L(\d{1,9}))?$/;

/** GitHub's line anchor as two lines, the smaller first; null when a line is 0. */
export function linesOf(from: string, to: string | undefined): { lineFrom: number; lineTo: number | null } | null {
  const a = Number(from);
  const b = to === undefined ? null : Number(to);
  if (a < 1 || (b !== null && b < 1)) return null;
  return { lineFrom: b === null ? a : Math.min(a, b), lineTo: b === null ? null : Math.max(a, b) };
}

/**
 * The repository and path of a reference's target (what stands after `file:` or `folder:`), or null for one without a
 * repository: no two slashes, or something before them that is no repository's name (`src//a.ts`, `https://…`).
 */
export function repositoryReferenceOf(target: string): RepositoryReference | null {
  const text = target.trim();
  const at = text.indexOf('//');
  if (at <= 0) return null;
  const repository = text.slice(0, at);
  if (!isRepositoryName(repository)) return null;
  return { repository, ...pathAndLines(text.slice(at + 2)) };
}

/** A path and the line anchor at its end. */
function pathAndLines(written: string): Omit<RepositoryReference, 'repository'> {
  const anchor = LINE_ANCHOR.exec(written);
  const lines = anchor ? linesOf(anchor[1]!, anchor[2]) : null;
  return { path: anchor ? written.slice(0, anchor.index) : written, anchor: anchor?.[0] ?? '', lineFrom: lines?.lineFrom ?? null, lineTo: lines?.lineTo ?? null };
}

/** The repository (null for the document's own), path and lines of any reference's target (what stands after `file:` or `folder:`). */
export function codeReferenceTarget(target: string): CodeReferenceTarget {
  return repositoryReferenceOf(target) ?? { repository: null, ...pathAndLines(target.trim()) };
}

/** The reference to `path` of `repository`, as the editor and the service write it. */
export function repositoryReference(kind: 'file' | 'folder', repository: string, path: string, anchor = ''): string {
  return `#[[${kind}:${repository}//${path}${anchor}]]`;
}

/** The opening or closing line of a fenced code block. */
const FENCE = /^[ \t]{0,3}(`{3,}|~{3,})/;
/** The disk of the agent's machine. Below `workspace/` lies the project's code, one folder for each repository's name. */
const MACHINE_DISK = '/data/';
const MACHINE_CODE = 'workspace/';
/** A Markdown link to a file of the agent's machine, and the space after it. */
const MACHINE_LINK = /\[([^\]\n]{0,300})\]\((?:<(?:file:\/\/)?\/data\/([^>\n]{1,1000})>|(?:file:\/\/)?\/data\/([^)\s]{1,1000}))\)([ \t]*)/;
/** A code span, a code reference, or a link to a file of the agent's machine. */
const SPAN_OR_REFERENCE = new RegExp(`(\`+)([^\`\\n](?:[^\\n]*?[^\`\\n])?)\\1(?!\`)|${CODE_REFERENCE_PATTERN.source}|${MACHINE_LINK.source}`, 'g');
/** A code span, or a Markdown link whose address is a citation: `[line 41]([code:acme/api/src/a.ts:41])`. */
const SPAN_OR_CITED_LINK = /(`+)([^`\n](?:[^\n]*?[^`\n])?)\1(?!`)|\[([^[\]\n]{0,300})\]\([ \t]*<?(\[(?:doc|kb|code|item|file|web):[^\]\n]{1,600}\])>?[ \t]*\)/g;
const ONE_REFERENCE = new RegExp(`^${CODE_REFERENCE_PATTERN.source}$`);

function asCitation(kind: string, target: string): string | null {
  const named = repositoryReferenceOf(target);
  const path = (named ? named.path : target.trim()).replace(/^\/+|\/+$/g, '');
  // a path with brackets of its own cannot stand in a marker, which ends at the first one
  if (kind === 'file' && named && path && !/[[\]]/.test(path)) return `[code:${named.repository}/${path}${named.lineFrom ? `:${named.lineFrom}` : ''}]`;
  const shown = [named?.repository, path].filter(Boolean).join('/');
  return shown && !shown.includes('`') ? `\`${shown}\`` : null;
}

/**
 * A link to a file of the agent's machine as a citation of that file. The words of the link stay before it, unless they
 * only name the file; where a citation of the same file follows, that one stands for both. `after`: the text behind it.
 */
function linkAsCitation(words: string, target: string, space: string, after: string): string {
  const { path, lineFrom } = pathAndLines(target.replace(/:(\d+)(?:-(\d+))?$/, (_, from: string, to?: string) => (to ? `#L${from}-L${to}` : `#L${from}`)));
  const onDisk = path.replace(/\/+$/, '');
  const names = words.trim().replace(/^`+|`+$/g, '');
  // its own guides and settings: a name, and nothing to open
  if (!onDisk.startsWith(MACHINE_CODE)) return `${words.trim() || `\`${onDisk.slice(onDisk.lastIndexOf('/') + 1)}\``}${space}`;
  const plain = onDisk.slice(MACHINE_CODE.length);
  const said = !names || plain.endsWith(names.replace(/(?::|#L)\d.*$/, '')) ? '' : words.trim();
  // a folder, the machine's own folder, or a name that cannot stand in a marker
  if (path !== onDisk || plain.split('/').length < 3 || /[[\]]/.test(plain)) return `${said || `\`${plain}\``}${space}`;
  const follows = after.startsWith(`[code:${plain}]`) || after.startsWith(`[code:${plain}:`);
  return [said, follows ? '' : `[code:${plain}${lineFrom ? `:${lineFrom}` : ''}]`].filter(Boolean).join(' ') + (follows && !said ? '' : space);
}

/** A text with each line outside its fenced code blocks written by `written`; the blocks keep their text. */
function outsideFences(text: string, written: (line: string) => string): string {
  let fence: string | null = null;
  return text
    .split('\n')
    .map((line) => {
      const mark = FENCE.exec(line)?.[1];
      if (fence !== null) {
        if (mark && mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark) fence = null;
        return line;
      }
      if (mark) {
        fence = mark;
        return line;
      }
      return written(line);
    })
    .join('\n');
}

/**
 * An answer of the agent whose links lead to a citation (`[line 41]([code:acme/api/src/a.ts:41])`) with the citation
 * itself: the marker is no address, so such a link would open nothing. The words of the link stay before the citation,
 * unless they only say what the citation shows: the file, its line, the item's key. Code blocks and code spans keep
 * their text.
 */
export function citedLinksAsCitations(text: string): string {
  if (!/\]\([ \t]*<?\[/.test(text)) return text;
  return outsideFences(text, (line) =>
    line.replace(SPAN_OR_CITED_LINK, (whole: string, _ticks: string | undefined, span: string | undefined, words: string | undefined, marker: string | undefined) => {
      if (span !== undefined || !marker) return whole;
      const names = (words ?? '')
        .replace(/[`*]/g, '')
        .replace(/(?:^|[ \t,:]+|#)(?:lines?[ \t]*|L)?\d+(?:[ \t]*[-–][ \t]*L?\d+)?[ \t]*$/i, '')
        .trim()
        .toLowerCase();
      return names === '' || (names.length > 1 && marker.toLowerCase().includes(names)) ? marker : `${words!.trim()} ${marker}`;
    }),
  );
}

/**
 * An answer of the agent with the code references of a document written as an answer writes them. `#[[file:…]]` is a link
 * in a document only; in a chat it would show as it is typed. A file of a named repository becomes the citation
 * `[code:<owner>/<repo>/<path>:<line>]`, which the service checks like any other; a folder, or a file without a
 * repository, becomes its path as code. A link to a file as the agent's machine names it (`/data/workspace/…`) leads
 * nowhere for a reader, so it becomes a citation too, and one to a guide of its own (`/data/config/…`) the guide's
 * name. A link that has a citation as its address becomes that citation (`citedLinksAsCitations`). Code blocks keep their text, and so do code spans that hold more than a reference.
 */
export function codeReferencesAsCitations(text: string): string {
  const cited = citedLinksAsCitations(text);
  if (!cited.includes('#[[') && !cited.includes(MACHINE_DISK)) return cited;
  return outsideFences(cited, (line) =>
    line.replace(SPAN_OR_REFERENCE, (whole: string, ...found: Array<string | number | undefined>) => {
      const [, span, kind, target, words, wide, narrow, space, offset] = found as [string?, string?, string?, string?, string?, string?, string?, string?, number?];
      const file = wide ?? narrow;
      if (file) return linkAsCitation(words ?? '', file, space ?? '', line.slice((offset ?? 0) + whole.length));
      const inSpan = span === undefined ? null : ONE_REFERENCE.exec(span.trim());
      const [ofKind, at] = inSpan ? [inSpan[1], inSpan[2]] : [kind, target];
      return ofKind && at ? (asCitation(ofKind, at) ?? whole) : whole;
    }),
  );
}

/**
 * A document's text for a project that does not have its code (RPL-8: a feature taken into the product that replaces
 * two): each code reference becomes the name of its place as code, `` `acme/api/src/orders.ts#L10` ``. It still says
 * where the old code is, and is no link into the new project's repository. `repository` is the one a plain path of the
 * text belongs to; null for a text without one. Code blocks and code spans, which hold no links, keep their text.
 */
export function codeReferencesAsNames(text: string, repository: string | null): string {
  if (!text.includes('#[[')) return text;
  return outsideFences(text, (line) =>
    line.replace(SPAN_OR_REFERENCE, (whole: string, _tick?: string, _span?: string, _kind?: string, written?: string) => {
      if (!written) return whole;
      const target = codeReferenceTarget(written);
      const path = target.path.replace(/^\/+|\/+$/g, '');
      if (!target.repository && !path) return whole;
      const name = [target.repository ?? repository, path].filter(Boolean).join('/') + target.anchor;
      // a code span is closed by as many backticks as opened it, so a name with backticks needs a longer run
      const run = '`'.repeat(Math.max(0, ...[...name.matchAll(/`+/g)].map((m) => m[0].length)) + 1);
      const pad = name.startsWith('`') || name.endsWith('`') ? ' ' : '';
      return `${run}${pad}${name}${pad}${run}`;
    }),
  );
}
