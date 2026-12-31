# Protect

Locks, opens, signs and checks texts and files (STP-1): AES-256-GCM, RSA-OAEP, OpenPGP, HMAC, RSA and Ed25519. The agent Runtime does the step
`protect` of a workflow with it, and Studio tries one with made-up keys. How the step works is in [docs/agents/protect.md](../../docs/agents/protect.md).

- `src/protect.ts` is what others call: a value or a file goes in, with the keys and the way, and comes out locked, opened, signed or checked.
- `src/keys.ts` reads what an administrator gives as a key, and says in a sentence what is wrong with it.
- `src/jose.ts` is the usual text of a locked value (JWE) and of a signature (JWS), `src/aes.ts` the bytes of AES in any order.
- `src/openpgp/` reads and writes OpenPGP (RFC 9580) with `node:crypto` alone. It has no code of others: the known library for it has a licence that the
  product does not take.
- `src/made-up.ts` makes keys out of a name, for tests and tries. They protect nothing.

What was opened goes out piece by piece, and is only right when it came to its end without an error. Until then nobody may use it.

`src/__tests__/samples.json` holds what gpg, openssl and Python have made. `src/__tests__/make-samples.ts` writes it again.
