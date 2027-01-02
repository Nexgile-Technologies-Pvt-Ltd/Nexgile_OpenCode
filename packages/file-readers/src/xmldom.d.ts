/** The parser of `xml.ts`, without its own types: they need the whole DOM library. */
declare module '@xmldom/xmldom/lib/index.js' {
  type XmlNode = import('./xml.ts').XmlNode
  type XmlDocument = import('./xml.ts').XmlDocument
  export class DOMParser {
    constructor(options: { errorHandler: { warning: () => void; error: (message: unknown) => void; fatalError: (message: string) => never } })
    parseFromString(text: string, type: string): XmlDocument | undefined
  }
  export class XMLSerializer {
    serializeToString(node: XmlNode): string
  }
}
