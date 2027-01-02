/**
 * Front matter, the head of a Markdown file between two `---`. All code of ours reads it here and never with gray-matter
 * itself: that one runs the head of a file that begins with `---js` or `---javascript` as a program, in the process that
 * reads the file. A skill, a plugin, an agent or a command comes from a repository, a marketplace or an upload, so reading
 * it to show it, before anybody allowed anything, ran the code of whoever wrote it. Here such a head does not parse, which
 * every reader handles as a file that it cannot read. YAML (js-yaml's safe schema) and JSON read as before.
 */
import grayMatter from 'gray-matter';

export const SCRIPT_FRONT_MATTER_REFUSED = 'JavaScript front matter is not read here; write the front matter as YAML';

const refused = (): never => {
  throw new SyntaxError(SCRIPT_FRONT_MATTER_REFUSED);
};
/** gray-matter looks for the name as it is written first, then for `javascript` (`JS`, `JavaScript`). */
const engines = { js: refused, javascript: refused };

export interface FrontMatterFile {
  data: Record<string, unknown>;
  content: string;
  /** What stands between the two lines, as it was written. */
  matter: string;
}

/** With options gray-matter keeps nothing of a file for later; what it keeps after a mistake in the YAML is half read. */
export default function matter(text: string): FrontMatterFile {
  const { data, content, matter: raw } = grayMatter(text, { engines });
  return { data: data as Record<string, unknown>, content, matter: raw };
}

/** The file with `data` as YAML before `body`. The body stays as it is: as a string gray-matter would read a head in it too. */
matter.stringify = (body: string, data: Record<string, unknown>): string => grayMatter.stringify({ content: body }, data);
