import type { CallFailure } from '../../platform-api/src/modules/own-machines/wire/messages.ts'

/** Something that the platform asked for and this machine does not do, with the word for it. */
export class Refusal extends Error {
  constructor(
    readonly code: CallFailure,
    message: string,
  ) {
    super(message)
  }
}
