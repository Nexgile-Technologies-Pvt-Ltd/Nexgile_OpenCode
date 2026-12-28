/**
 * Drafts of objects, reads and actions from the OpenAPI file of a service, the WSDL file of a SOAP service, a Postman collection or cURL
 * commands (ONT-3, CNX-12, CNX-13, docs/agents/drafts-from-openapi.md).
 *
 *   const list = operationsIn(text)                                        // for a person who chooses; `serviceIn` also says what to look at
 *   const drafts = await draftFromOpenApi({ text, ref: 'ledgerly', connection: 'ledgerly', readAt })
 *   if (drafts.ok) await mergeDrafts(map, drafts.finds, { kind: 'program', name: 'from-openapi' }, readAt)
 */
export { draftFromOpenApi, MOST_CHOSEN, MOST_WITHOUT_CHOICE, operationsIn, serviceIn } from './draft.ts'
export type { EntryPoint, FromOpenApi, LeftOut, LeftOutCode, Look, OpenApiDrafts, OpenApiRefusal, OperationToChoose, ServiceInFile } from './draft.ts'
export { looksLikeCurl, readCurl, type CurlCommands } from './curl.ts'
export { MOST_CHARACTERS, MOST_CHARACTERS_OF_YAML, nameOfFile, textOfFile, type FileForm, type FileRefusal } from './file.ts'
export { HIDDEN, keyInAddress } from './keep-out.ts'
export { sayTaken } from './points.ts'
export type { Operation } from './operations.ts'
export type { TakenOut } from './requests.ts'
/** For a tool of an MCP server, which says with the same schemas what it takes and gives. */
export { pointsOfNotes } from './points.ts'
export { type Note, type Shape, shapeOf } from './shapes.ts'
export { cleanLine, cleanText, titleOf } from './words.ts'
export { speaksToModel } from '../orders.ts'
