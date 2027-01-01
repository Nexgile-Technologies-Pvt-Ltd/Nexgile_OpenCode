/** What a person may do with the sources of the open document (the server decides each request again). */
import type { SpecDocumentContext } from '../editor/registries'

/**
 * Whether the sources are read at all: they name the organisation's files and messages, so a guest (SGN-2.2, SGN-10) and somebody with a
 * role on a part of the project (SGN-7) are answered 404. Nothing asks for them there, also not when the page comes back into view.
 */
export const mayReadSources = (ctx: Pick<SpecDocumentContext, 'guest' | 'part'>): boolean => !ctx.guest && !ctx.part

/**
 * RUL-1.2, TRC-2: whether this person may say that what changed is still right: who may edit the document, also while it is
 * approved (its text stays), and is in the project (nobody else sees the code).
 */
export const mayConfirmSources = (ctx: Pick<SpecDocumentContext, 'allowed' | 'shared'>): boolean => ctx.allowed.includes('document.edit') && ctx.shared !== true

/** Whether this person may add and take away sources here (the server decides each request). */
export const mayEditSources = (ctx: Pick<SpecDocumentContext, 'allowed' | 'locked'>): boolean => ctx.allowed.includes('document.edit') && ctx.locked !== true
