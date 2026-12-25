/**
 * The text of one note in a project's MEMORY.md, made safe to stand under its own `## ` heading.
 *
 * Every `## ` line of the file starts another entry, so a heading of that level inside a note cut it in two: the
 * rest became an entry without a type or a writer. Such a heading moves one level down. A code fence the note leaves
 * open is closed, since it would take in every note after it.
 */
export function projectMemoryNoteText(note: string): string {
  const lines = note.replace(/\r\n?/g, '\n').trim().split('\n');
  let fence: string | null = null;
  const text = lines.map((line) => {
    const mark = /^\s*(```|~~~)/.exec(line)?.[1];
    if (mark) fence = fence ? null : mark;
    return !fence && !mark && /^##\s/.test(line) ? `#${line}` : line;
  });
  if (fence) text.push(fence);
  // The file keeps no longer runs of blank lines (`writeMemoryFile`), so the text is compared as it will stand there.
  return text.join('\n').replace(/\n{3,}/g, '\n\n');
}
