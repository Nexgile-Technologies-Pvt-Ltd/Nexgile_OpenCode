import type { ISideServicesHost } from '@nexgile/server-core/handlers'

/** A runner whose commands have no sandbox (a development runner): it has no databases of its own. */
export function noSideServices(): ISideServicesHost {
  const refuse = () => { throw new Error('This workspace has no databases of its own.') }
  return { state: () => ({ isOffered: false, services: [] }), set: refuse, empty: refuse, log: () => [], onState: () => {} }
}
