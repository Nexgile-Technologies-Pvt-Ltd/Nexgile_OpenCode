/** What a release needs of the accounts of an area at its business systems, and what is not there yet (CNX-3). */
export interface AccountNeed {
  /** The connection that the release uses, by its name in the settings of the area. */
  connection: string
  /** The name of the system, for a person. */
  system: string
  /**
   * `none`: an administrator has to connect an account first. `over`: again, because the access has ended. `taken_back`: by an administrator.
   * `ready`: there is one, and it or the settings of the connection do not allow everything that the release does.
   */
  state: 'ready' | 'none' | 'over' | 'taken_back'
  /** What the account may not do. Empty when nobody knows of anything. */
  rights: Array<{ /** As the system calls it. */ right: string; title: { en: string; de: string } }>
  /** Where an administrator of that system gives a right. */
  page: string
  /** Actions and starts of the release that the settings of the connection do not allow. Not there when they allow all of them. */
  notAllowed?: Array<{ /** As the catalogue calls it. */ id: string; title: { en: string; de: string } }>
  /** The system for which the release was made, where the connection leads to another one: nothing of the release works with it. */
  madeFor?: string
}
