/** What the check of a database says when all is as it should be, and the fixed sentences beside it. The app shows them in the language of who reads (`scripts/i18n/built-in-words.ts`). */
export const CHECK_SAYS = {
  certificate: 'The certificate is right.',
  notEncrypted: 'The connection is not encrypted ("tls: off"). This is only for a database on the same machine.',
  signIn: 'The server takes the account.',
  oneTable: 'It can read one table.',
  noTable: 'The account can read no table yet. Give it the right to read those that agents may see ("grant select").',
  onlyReads: 'It can only read. The server refused to make a table.',
} as const
