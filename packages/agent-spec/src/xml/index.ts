/** XML in both directions, for systems that do not speak JSON (docs/agents/xml.md). */
export { asXml, attributeOf, childrenOf, qualifiedName, readingXml, readXml } from './read.ts'
export type { ReadXmlOptions, XmlAttribute, XmlElement, XmlRead, XmlSpaces } from './read.ts'
export { decodeXml } from './letters.ts'
export { elementOf, elementsIn, emptyElements, fillTemplate, piecesWithReferences, readTemplate, referenceOf, XmlValueError } from './template.ts'
export type { FillOptions, TemplateElement, TemplateProblem, TemplateRead, TextPiece } from './template.ts'
export { fieldOfName, OWN_TEXT, valueOfText, valueOfXml } from './value.ts'
export type { NamespaceNames, XmlValueOptions } from './value.ts'
