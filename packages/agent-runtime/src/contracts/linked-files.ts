/**
 * Files that stay in the system in which they lie (STP-7): a person, a program or an event says where one is, and the Runtime reads the parts of it that
 * somebody needs. An administrator names the places from which that goes. docs/agents/files.md#a-link-to-a-larger-file is the page.
 */

/** Whose account reads: that of the connection, and where each person signs in, that of the person who has handed in the link. */
export interface LinkedBy {
  areaId: string
  connection: string
  /** Null: no person stands behind it. Where each person signs in, it opens nothing then. */
  forPerson: string | null
}

/** What is saved of such a file: with it the system finds it again. Nothing of it opens anything by itself. */
export interface LinkedFile {
  /** In the words of the adapter of the system. */
  key: Readonly<Record<string, string>>
  /** Of its content. Another one: it is another file by now. */
  version: string
  size: number
}
export interface LinkedFound extends LinkedFile {
  name: string
  /** Below the place, as people read it: `Hall 2/measurements.csv`. */
  path: string
}

/**
 * - `not_there`: nothing lies there, or the account does not see it
 * - `not_below`: it lies outside of the place that the administrator has named
 * - `wrong_place`: the place itself is not right, so an administrator has to look at it
 * - `not_a_file`: a folder, a shortcut, or something that the system has only as a page
 * - `not_one`: two have this name
 * - `only_whole`: the system gives the file from its first byte to its last, and no part of it
 * - `no_version`: the system does not say which version it gives, so nobody would notice a change
 * - `virus`: the system itself has found one in it
 * - `changed`: it is another one than when it was handed in
 * - `not_allowed`: the account may not read it
 * - `no_sign_in`: the connection, or the person, has to sign in anew
 * - `away`: the system gives no answer now
 */
export type LinkedWhy = 'not_there' | 'not_below' | 'wrong_place' | 'not_a_file' | 'not_one' | 'only_whole' | 'no_version' | 'virus' | 'changed' | 'not_allowed' | 'no_sign_in' | 'away'

/** The message is for people. It names the file as they have named it, and nothing that the system has said. */
export class LinkedRefused extends Error {
  override readonly name = 'LinkedRefused'
  constructor(readonly why: LinkedWhy, message: string, /** Of one that is away: how long it asks to wait. */ readonly waitMs: number | null = null) {
    super(message)
  }
}

/** Every method rejects with `LinkedRefused`. None of them changes anything over there. */
export interface LinkedSystems {
  /**
   * `below`: the folder of the place. `at`: the way to the file from there, or its whole address.
   * - Repeat: asks again, and finds the version that lies there by now.
   * - Restart: nothing is kept, so whoever asked asks again.
   * - Cancel: with `signal` nothing more is asked, and nothing has been left behind.
   */
  find(by: LinkedBy, file: { below: string; at: string }, signal?: AbortSignal): Promise<LinkedFound>
  /**
   * Whether it is still the same one, before somebody reads and after it.
   * - Repeat: asks again.
   * - Restart: nothing is kept.
   * - Cancel: with `signal` nothing more is asked. That says nothing about the file.
   */
  look(by: LinkedBy, file: LinkedFile, signal?: AbortSignal): Promise<void>
  /**
   * The bytes from `from` up to `to`.
   * - Repeat: the same bytes, or `changed`.
   * - Restart: nothing is kept, so a reader that goes on asks for its part again.
   * - Cancel: with `signal` the line is closed and the rest does not come.
   */
  read(by: LinkedBy, file: LinkedFile, from: number, to: number, signal?: AbortSignal): Promise<Uint8Array>
}
