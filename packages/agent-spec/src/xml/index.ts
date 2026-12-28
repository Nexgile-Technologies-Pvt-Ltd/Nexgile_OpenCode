/** XML in both directions, for systems that do not speak JSON (docs/agents/xml.md). */
export { asXml, attributeOf, childrenOf, readingXml, readXml } from './read.ts'
export type { XmlAttribute, XmlElement, XmlRead } from './read.ts'
export { elementOf, emptyElements, fillTemplate, piecesWithReferences, readTemplate, XmlValueError } from './template.ts'
export type { FillOptions, TemplateElement, TemplateProblem, TemplateRead, TextPiece } from './template.ts'
export { fieldOfName, OWN_TEXT, valueOfText, valueOfXml } from './value.ts'
export type { NamespaceNames, XmlValueOptions } from './value.ts'
