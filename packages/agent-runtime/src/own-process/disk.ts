/** The disk for temporary files is full, so nothing was done with the bytes, and nothing is said about them. */
import { NotNow } from '../contracts/index.ts'

/** A process that starts others ends with it when it had no room to write. `EX_TEMPFAIL` of the systems: try it later. */
export const NO_ROOM_ON_DISK = 75

export class NoRoomOnDisk extends NotNow {
  constructor() {
    super('The disk for temporary files is full. A file of an Office program needs some of it while it is opened or printed.')
  }
}
