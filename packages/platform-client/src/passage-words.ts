/**
 * The words of a passage of a Knowledge file as people read them. Its text is Markdown, and a hit shows words, not `**` and `1\\.`; that of a
 * plain text file or a table is as it stands in the file.
 */
export const plainPassage = (name: string, text: string): string =>
  /\.(?:txt|csv|vtt|srt)$/i.test(name)
    ? text
    : text
        .replace(/^#{1,6}[ \t]+/gm, '')
        .replace(/(?<![\\*])\*\*(?=\S)(.+?)(?<=[^\s\\])\*\*/g, '$1')
        .replace(/\\([!-/:-@[-`{-~])/g, '$1')
