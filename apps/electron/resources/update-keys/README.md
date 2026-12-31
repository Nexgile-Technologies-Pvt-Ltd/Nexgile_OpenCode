# Update keys

The public keys the app checks every update with (DSK-15). Each release folder on the release host has
`SHA256SUMS.sig`, an Ed25519 signature of `nexgile-update-v1\n<version>\n` followed by the release's
`SHA256SUMS`; before an update is installed, the app checks that signature with the keys in this folder
and the downloaded file's SHA-256 against the list (`packages/shared/src/version/update-verify.ts`).

- One key per file, PEM (`-----BEGIN PUBLIC KEY-----`), named `<key id>.pem`. The key id is the first
  16 hex characters of the SHA-256 of the key's DER bytes: `bun scripts/release/update-key.ts id <file>`.
- Public keys only. The private key is the `release` environment secret `NEXGILE_UPDATE_SIGNING_KEY`
  and an offline copy; it is never committed.
- The app accepts a signature from any key here. To change keys, follow docs/release.md
  "How updates are checked": add the new public key, release once, sign with the new key, and remove
  the old key one release later.
- Until the release key's public part is here, a real release refuses to publish (`publish.ts
  --require-signed-checksums`), and an app built from this folder refuses every update.
