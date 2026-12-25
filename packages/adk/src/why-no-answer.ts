/** Why nothing answered, in words a person can do something with. No address is in them. */
const UNKNOWN_AUTHORITY = /^(?:SELF_SIGNED_CERT_IN_CHAIN|DEPTH_ZERO_SELF_SIGNED_CERT|UNABLE_TO_(?:VERIFY_LEAF_SIGNATURE|GET_ISSUER_CERT(?:_LOCALLY)?))$/

const WORDS: Record<string, string> = {
  ECONNREFUSED: 'nothing listens there',
  ENOTFOUND: 'this name is not known in this network',
  EAI_AGAIN: 'the name service does not answer',
  ETIMEDOUT: 'no answer came in time',
  ECONNRESET: 'the connection was closed before the answer',
  EHOSTUNREACH: 'there is no way to it from here',
  ENETUNREACH: 'there is no network',
  CERT_HAS_EXPIRED: 'its certificate has ended',
  CERT_NOT_YET_VALID: 'its certificate does not hold yet. Is the clock of this machine right?',
  ERR_TLS_CERT_ALTNAME_INVALID: 'its certificate is for another name',
}

/** `code` as Node.js gives it with an error. */
export function whyNoAnswer(code: string): string {
  if (UNKNOWN_AUTHORITY.test(code)) return 'its certificate comes from an authority that this machine does not trust. If it is the one of your company, set NODE_EXTRA_CA_CERTS to its PEM file'
  return WORDS[code] ?? 'the connection failed'
}
