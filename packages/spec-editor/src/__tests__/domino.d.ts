/** What `copy-and-paste.test.ts` uses of domino, an HTML parser for tests; its own types need the DOM library. */
declare module '@mixmark-io/domino' {
  export interface TestElement {
    innerHTML: string
  }
  export function createDocument(html: string, force: boolean): { createElement(name: string): TestElement }
}
