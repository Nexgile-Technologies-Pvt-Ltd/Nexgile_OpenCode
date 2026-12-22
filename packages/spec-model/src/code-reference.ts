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
 * (`#L10`, `#L10-L20`) is read only in this form: a link into the document's own repository has the relative link
 * `[text](../../src/a.ts#L10)` for it, and one into another repository has nothing else.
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
  const rest = text.slice(at + 2);
  const anchor = LINE_ANCHOR.exec(rest);
  const lines = anchor ? linesOf(anchor[1]!, anchor[2]) : null;
  return { repository, path: anchor ? rest.slice(0, anchor.index) : rest, anchor: anchor?.[0] ?? '', lineFrom: lines?.lineFrom ?? null, lineTo: lines?.lineTo ?? null };
}

/** The reference to `path` of `repository`, as the editor and the service write it. */
export function repositoryReference(kind: 'file' | 'folder', repository: string, path: string, anchor = ''): string {
  return `#[[${kind}:${repository}//${path}${anchor}]]`;
}
