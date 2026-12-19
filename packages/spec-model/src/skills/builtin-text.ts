/**
 * SSK-3: the `version` key of a skill Nexgile ships. A file of the catalogue (`writing-rules/*.md`, `builtin/*.md`)
 * says its version in its front matter (`version: 2`, a positive integer, raised whenever its text changes); a
 * project's copy records the version in `spec_documents.skill_source_version` instead, so its text holds only the
 * keys a skill has (`name`, `description`, `category`, and SSK-2.2's `rules`) and nobody's edit changes what the server
 * compares.
 */
import { frontMatterOfMarkdown } from '../steering/front-matter-rules.ts';

const VERSION_LINE = /^version:[ \t]*(\S*)[ \t]*$/m;

/** The version a catalogue file declares, or null when it has none or it is not a positive integer. */
export function shippedVersionOf(markdown: string): number | null {
  const fm = frontMatterOfMarkdown(markdown);
  const value = fm === null ? undefined : VERSION_LINE.exec(fm)?.[1];
  if (value === undefined || !/^[1-9][0-9]{0,8}$/.test(value)) return null;
  return Number(value);
}

/** A catalogue file's text as a project's copy starts: its front matter without the `version` line (LF text). */
export function copyTextOf(markdown: string): string {
  const fm = frontMatterOfMarkdown(markdown);
  if (fm === null || !VERSION_LINE.test(fm)) return markdown;
  const start = markdown.indexOf(fm);
  if (start < 0) return markdown;
  const kept = fm.split('\n').filter((line) => !/^version:/.test(line)).join('\n');
  return markdown.slice(0, start) + kept + markdown.slice(start + fm.length);
}
