/**
 * Drafts of objects, reads and actions from the OpenAPI file of a service (ONT-3, docs/agents/drafts-from-openapi.md).
 *
 *   const list = operationsIn(text)                                        // for a person who chooses
 *   const drafts = await draftFromOpenApi({ text, ref: 'ledgerly', connection: 'ledgerly', readAt })
 *   if (drafts.ok) await mergeDrafts(map, drafts.finds, { kind: 'program', name: 'from-openapi' }, readAt)
 */
export { draftFromOpenApi, MOST_CHOSEN, MOST_WITHOUT_CHOICE, operationsIn } from './draft.ts'
export type { EntryPoint, FromOpenApi, LeftOut, LeftOutCode, OpenApiDrafts, OpenApiRefusal } from './draft.ts'
export type { FileRefusal } from './file.ts'
export type { Operation } from './operations.ts'
