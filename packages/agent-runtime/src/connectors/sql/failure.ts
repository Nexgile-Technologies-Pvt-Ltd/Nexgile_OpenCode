import { ConnectionLost } from '@nexgile/agent-ontology/from-sql'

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
/** MongoDB and DynamoDB: whoever writes a query for them, or lets an agent ask them in plain language, hears what works. */
export const noQueries = (title: string): SqlFailure => new SqlFailure('refused', 'no_queries', `${title} takes no query and no question in plain language. Read it with "table", "columns" and "where".`)

/** Whoever proves the account gave no proof: Microsoft Entra, or the Kerberos of the machine. The database itself was not asked. */
export class NoProof extends SqlFailure {}

/** The connection was gone before it was asked anything: a server or a firewall ends one that nobody uses. With another one, the same question can be asked at once. */
export class GoneBefore extends ConnectionLost {}
export const ifGoneBefore = (failure: Error, hasBegun: boolean): Error => (failure instanceof ConnectionLost && !hasBegun ? new GoneBefore(failure.message, { cause: failure.cause }) : failure)

/** What is wrong with the certificate that the connection shows itself, by the words of the library that encrypts. Null when it is about something else. */
export function ownCertificateFailure(said: string): SqlFailure | null {
  if (/BAD_?.?DECRYPT|KEY_VALUES_MISMATCH|key values mismatch|INTERRUPTED_OR_CANCELLED|interrupted or cancell?ed|NO_START_LINE|no start line|PEM routines/i.test(said)) return new SqlFailure('not_sent', 'bad_connection', 'The key beside the certificate of the connection cannot be opened. Its password is wrong or missing, or it does not belong to the certificate.')
  if (/ALERT[ _]CERTIFICATE[ _]REQUIRED/i.test(said)) return new SqlFailure('refused', 'no_login', 'The database asks for a certificate of the account, and the connection shows none.')
  // DECRYPT_ERROR: an authority with the same name, but with another key, has signed it (RFC 8446, 6.2)
  const [, why] = /ALERT[ _](UNKNOWN[ _]CA|DECRYPT[ _]ERROR|BAD[ _]CERTIFICATE|CERTIFICATE[ _](?:EXPIRED|REVOKED|UNKNOWN)|UNSUPPORTED[ _]CERTIFICATE)/i.exec(said) ?? []
  return why === undefined ? null : new SqlFailure('refused', 'no_login', `The database does not trust the certificate that the connection shows (${why.toLowerCase().replaceAll('_', ' ')}). Its administrator knows from which authority it has to be.`)
}
