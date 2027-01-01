/**
 * The words of a passage of a Knowledge file as people read them. Its text is Markdown, and a hit shows words, not `**` and `1\\.`, and of a
 * table the cells of each row with one line between them (`Hand tools | 20`); that of a plain text file or of a list with commas is as it
 * stands in the file.
 */
export const plainPassage = (name: string, text: string): string =>
  /\.(?:txt|csv|vtt|srt)$/i.test(name)
    ? text
    : text
        // the line under the head of a table, then the lines around its rows
        .replace(/^[ \t]*\|?(?:[ \t]*:?-{3,}:?[ \t]*\|)+(?:[ \t]*:?-{3,}:?)?[ \t]*(?:\n|$)/gm, '')
        .replace(/^[ \t]*\|[ \t]*(?:(?![ \t])(.*?)(?<![ \t]))??[ \t]*(?<!\\)\|[ \t]*$/gm, '$1')
        .replace(/^#{1,6}[ \t]+/gm, '')
        .replace(/(?<![\\*])\*\*(?=\S)(.+?)(?<=[^\s\\])\*\*/g, '$1')
        .replace(/\\([!-/:-@[-`{-~])/g, '$1')
