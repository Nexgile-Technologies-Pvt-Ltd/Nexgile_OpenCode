import type { Neighbour } from '../../../packages/common/src/neighbour.ts'
import type { Html } from '../../../packages/pages/src/html.ts'

export interface Desk {
  orders: Neighbour
  catalogue: Neighbour
  accounts: Neighbour
  /** The colleague who asks, as the services want to know it. */
  asColleague: Record<string, string>
  show(title: string, body: Html): Response
}

export type DeskPage = (asked: { url: URL; params: Record<string, string>; form: Record<string, string> }, desk: Desk) => Promise<Response> | Response
