/** What the record says about a version of a knowledge base, and who made it. */
import type { AreaActor, BaseRow, EndedChange, MadeBy } from '../store/index.ts'
import type { Asker } from './rights.ts'

export const madeByOf = ({ kind, id }: Asker): MadeBy => ({ kind, id })
export const actorOf = ({ kind, id }: MadeBy): AreaActor => (kind === 'system' ? { kind } : { kind, id })
/** The titles stay out of the record, which nobody can delete: they can say something about a person. */
export const ofVersion = ({ id }: Pick<BaseRow, 'id'>, { number, what, backTo, added, changed, removed, documents }: NonNullable<EndedChange['version']>) => ({ base: id, version: number, what, ...(backTo !== null && { backTo }), added, changed, removed, documents })
