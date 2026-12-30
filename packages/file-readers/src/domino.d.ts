/** What `html-dom.ts` uses of domino, the HTML parser that turndown brings along; its own types need the DOM library. */
declare module '@mixmark-io/domino' {
  export interface HtmlNode {
    readonly nodeType: number
    readonly parentNode: HtmlElement | null
    readonly firstChild: HtmlNode | null
    readonly nextSibling: HtmlNode | null
    readonly previousSibling: HtmlNode | null
    textContent: string
    /** The text of a text node. */
    data?: string
    insertBefore(node: HtmlNode, before: HtmlNode | null): HtmlNode
    appendChild(node: HtmlNode): HtmlNode
    removeChild(node: HtmlNode): HtmlNode
  }
  export interface HtmlElement extends HtmlNode {
    /** In lower case; a Confluence element's name has its prefix, such as `ac:task`. */
    readonly localName: string
    readonly ownerDocument: HtmlDocument
    readonly innerHTML: string
    getAttribute(name: string): string | null
    hasAttribute(name: string): boolean
    setAttribute(name: string, value: string): void
    removeAttribute(name: string): void
  }
  export interface HtmlDocument extends HtmlNode {
    readonly documentElement: HtmlElement
    readonly body: HtmlElement | null
    createElement(name: string): HtmlElement
    /** Throws when it is no selector. For one name alone, such as `nav`, the answer is a list that nobody can walk through with `for`. */
    querySelectorAll(selector: string): { readonly length: number; item(index: number): HtmlElement }
    createTextNode(text: string): HtmlNode
  }
  export function createDocument(html: string, force: boolean): HtmlDocument
}
