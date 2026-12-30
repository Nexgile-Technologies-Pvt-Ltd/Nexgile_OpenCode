/**
 * A notification from an organisation that this tab does not know yet: the person was taken in while the page was open (an Admin said
 * yes, or their company's directory did it), or became a guest. Its name and the way to its pages stand in what the tab read about the
 * person when it opened, so that is read again first; the alert then says which organisation it is, and its "View" leads there.
 */
import type { CenterEvent } from './stream'

export interface NewOrgDeps {
  /** Whether the tab has the name of the organisation. */
  knows(orgId: string): boolean
  /** Reads again where the person belongs. */
  ask(): Promise<unknown>
}

export class NewOrgs {
  private asking: Promise<void> | null = null
  private readonly deps: NewOrgDeps

  constructor(deps: NewOrgDeps) {
    this.deps = deps
  }

  /**
   * `then` at once, or, for a new notification of an organisation that the tab does not know, after one question to the server,
   * also when nobody answers it. Several that come together ask once.
   */
  whenKnown(event: CenterEvent, then: () => void): void {
    if (event.kind !== 'notification' || !event.fresh || this.deps.knows(event.item.orgId)) return then()
    this.asking ??= this.deps
      .ask()
      .then(() => undefined, () => undefined)
      .finally(() => {
        this.asking = null
      })
    void this.asking.then(then)
  }
}
