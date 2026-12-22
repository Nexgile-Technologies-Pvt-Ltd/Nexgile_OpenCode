/** turndown has no types of its own: what `convert/html-markdown.ts` uses of it. */
declare module 'turndown' {
  export interface TurndownNode {
    readonly nodeName: string
    readonly parentNode: TurndownNode | null
    getAttribute(name: string): string | null
  }
  interface Options {
    headingStyle?: 'atx' | 'setext'
    hr?: string
    bulletListMarker?: '*' | '-' | '+'
    codeBlockStyle?: 'fenced' | 'indented'
    emDelimiter?: '_' | '*'
  }
  export default class TurndownService {
    constructor(options?: Options)
    addRule(name: string, rule: { filter: string | string[]; replacement: (content: string, node: TurndownNode) => string }): this
    remove(filter: string | string[]): this
    turndown(html: string): string
  }
}
