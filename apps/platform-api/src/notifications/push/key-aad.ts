/** What the wrapping of a key of `push_keys` is bound to (modules/keys/provider.ts): a wrapped key copied to another row does not open. */
export const pushKeyAad = (kid: string): string => `push-key:${kid}`
