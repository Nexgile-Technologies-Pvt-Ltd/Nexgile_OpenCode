import type { PublicationProblem } from '@nexgile/platform-client'

/** Why a spec could not be published: a word of the contract, never what the document system said. */
export class PublishProblem extends Error {
  override readonly name = 'PublishProblem'
  constructor(readonly code: PublicationProblem) {
    super(`a spec was not published: ${code}`)
  }
}
