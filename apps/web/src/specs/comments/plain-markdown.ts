/** Markdown as it reads in the text: without the marks of bold, italic, code, links and headings. */
export const plainMarkdown = (text: string): string =>
  text
    .replace(/(\*\*|__|`)(.+?)\1/g, '$2')
    .replace(/(?<![\w*_])([*_])(?=\S)([^*_\n]+?)(?<=\S)\1(?![\w*_])/g, '$2')
    .replace(/\[([^\]\n]+)\]\([^()\s]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
