/** turndown has no types of its own: what `convert/html-markdown.ts` and `convert/markdown-writer.ts` use of it. */
declare module 'turndown' {
  export interface TurndownNode {
    readonly nodeName: string
    readonly parentNode: TurndownNode | null
    readonly previousSibling: TurndownNode | null
    readonly nextSibling: TurndownNode | null
    readonly previousElementSibling: TurndownNode | null
    readonly textContent: string
    querySelector(selector: string): TurndownNode | null
    getAttribute(name: string): string | null
  }
  export interface Rule {
    readonly replacement: (content: string, node: TurndownNode, options: object) => string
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
    addRule(name: string, rule: { filter: string | string[] | ((node: TurndownNode) => boolean); replacement: (content: string, node: TurndownNode) => string }): this
    remove(filter: string | string[]): this
    turndown(html: string): string
    escape(text: string): string
    readonly options: object
    readonly rules: { forNode(node: TurndownNode): Rule }
  }
}
