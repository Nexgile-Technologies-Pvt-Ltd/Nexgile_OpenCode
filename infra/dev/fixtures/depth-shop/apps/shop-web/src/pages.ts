import type { Asked } from '../../../packages/common/src/router.ts'
import type { Services } from './services.ts'
import type { Visitor } from './visitor.ts'

/** One page of the shop, or what a form of it does. */
export type PageOf = (asked: Asked, visitor: Visitor, services: Services) => Promise<Response> | Response
