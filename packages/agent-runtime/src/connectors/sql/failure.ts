/** A read that did not give an answer, on its way to an outcome. Its message holds no value of a row or of an input, and no secret. */
export class SqlFailure extends Error {
  constructor(
    readonly kind: 'refused' | 'not_sent' | 'not_known',
    readonly code: string,
    message: string,
    /** The same read can work in a moment: the network, a restart, too many connections. */
    readonly mayPass = false,
  ) {
    super(message)
    this.name = 'SqlFailure'
  }
}
