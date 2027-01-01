# A signed release

The Runtime runs a package only when somebody whom it trusts has signed it. A release is one file, a `tar.gz`, with the
files of the package and the signature. If one byte of an instruction, a limit or a test is another one after the
signature, the release is refused.

```ts
import { generateKeys, keySigner, signRelease, verifyRelease } from '@nexgile/agent-spec/release'

const keys = await generateKeys() // once. Keep keys.private_key secret
const key = await keySigner(keys.private_key)
if (!key.ok) throw new Error(key.message)

const signed = await signRelease({ files, report, released_by: 'person:mia@acme.test', signers: [key.signer] })
if (!signed.ok) throw new Error(signed.problems[0].message)

const release = await verifyRelease(signed.archive, {
  keys: [{ name: 'Finance', public_key: keys.public_key, state: 'active' }],
})
if (release.ok) release.package.model // the package, as it was signed
else console.error(release.reason, release.message)
```

On a laptop or a build server the commands `keygen`, `sign` and `verify` of the
[command line](command-line.md#keys) do the same, and `sign` also asks whether the files fit together.

`files` is a map from path to bytes, as `readPackage` takes it. The code runs in a browser, in Node.js and in Bun.

`signRelease` refuses files that do not have the right form. It does not ask whether they fit together, whether the tests
passed or whether a second person agreed. Ask this before you sign.

## What is in the file

| Path | What it is |
| --- | --- |
| `.release/statement.dsse.json` | What was signed, and the signatures. It comes first, so it is checked before anything else is unpacked |
| `.release/test-report.json` | The [test report](test-report.md), when there is one |
| all others | The files of the package |

Unpacked, the folder is a valid package again, because names that begin with a dot are no part of one.

The archive has one form only. Time, owner, rights and order of the files are fixed, so the same package gives the same
bytes on every system. An archive with a link, a device, a path out of the folder, or a path that is there twice is
refused. So is one that another program has packed, or one with bytes behind its end: pack the folder again with
`packPackage`.

Take the digest, and not the SHA-256 of the file, to say which release it is. The packed data are not signed, only what
comes out of them is: the same release can be packed more tightly and is still the same one.

## The digest

The digest stands for all files of the package. It is the SHA-256 of a list with one line for each file, in the order of
the bytes of the paths:

```text
<SHA-256 of the file> <number of bytes> <path>
```

It does not depend on the archive. `digestPackage(files)` gives it for a folder that was never packed.

## The statement

| Field | What it says |
| --- | --- |
| `name`, `version` | Those of `agent-package.yaml` |
| `digest` | The digest of the files |
| `format` | The version of the format, `nexgile.agents/v1` |
| `time` | When it was released. The signer says so, and nobody can check it |
| `test_report` | `{ "digest": … }` with the SHA-256 of the report, or `null` |
| `released_by` | Who released it, such as `person:mia@acme.test` |

It is signed with Ed25519 in an envelope of the open format
[DSSE 1.0.2](https://github.com/secure-systems-lab/dsse/blob/master/protocol.md), with the payload type
`application/vnd.nexgile.agent-release+json`.

## Why a release is refused

| `reason` | What it means | What to do |
| --- | --- | --- |
| `not_a_release` | The file is damaged, breaks a limit, or nobody has signed it | Copy it again, or sign it |
| `unknown_key` | The key is not in the list of trusted keys | Ask who has signed it. Add the public key only if you know |
| `key_revoked` | The key was revoked | Sign again with another key |
| `key_expired` | The time of the key is over, or has not begun. The time of the check counts, not the one in the statement | Sign again with a new key |
| `bad_signature` | The statement was changed after it was signed | Get the file again from its source |
| `digest_differs` | A file or the test report was changed after the signature | Get the file again from its source |
| `format_too_new` | A newer program has made it | Use a newer version of this program |
| `test_report_missing` | There is no test report | Test it first. An area for tests passes `test_report: 'optional'` |
| `package_invalid` | It is signed, but its files are not valid for this program. `problems` says where | When it was signed for a newer version of the program, use that one. Otherwise repair the package and sign it again |

With several signatures, one good signature of a trusted key is enough. `signed_by` names every key that fits.

## Keys

A key is a text file as `openssl` writes it. `generateKeys()` makes a pair, and so does this:

```sh
openssl genpkey -algorithm ed25519 -out private.pem
openssl pkey -in private.pem -pubout -out public.pem
```

The settings of the Runtime hold the public keys that it trusts, with the names in [releases.md](releases.md#the-settings). For `verifyRelease` they are:

| Field | What it says |
| --- | --- |
| `name` | Whose key it is, for people |
| `public_key` | The text of `public.pem` |
| `state` | `active` or `revoked` |
| `valid_from`, `valid_until` | Optional, with a zone: `2027-01-31T00:00:00Z` |

**The key can stay in a key service.** Give `signRelease` your own signer: `{ public_key, sign: (bytes) => … }`. The
service signs the bytes themselves with Ed25519 and not a hash of them. When the signature comes later, for example from
another person, take the three steps one by one:

1. `prepareRelease` gives the envelope and `to_sign`, the bytes for the service. Keep the envelope: it holds the time.
2. `withSignature(envelope, { public_key, signature })` puts the signature in. It refuses one that does not fit.
3. `packPackage(files, { statement: envelope, report })` makes the file. Check it with `verifyRelease` before you give
   it to somebody.

## Check a release without our program

You need `release.tar.gz`, the public key in `public.pem`, and `jq`. These commands are for Linux.

<!-- commands -->

```sh
mkdir release && tar -xzf release.tar.gz -C release

# The digest of the files
cd release
find . -type f ! -path './.release/*' | sed 's|^\./||' | LC_ALL=C sort | while read -r file; do
  echo "$(sha256sum "$file" | cut -d ' ' -f 1) $(stat -c %s "$file") $file"
done | sha256sum
cd ..

# What was signed. "digest" has to be the one above
jq -r .payload release/.release/statement.dsse.json | base64 -d > statement.json
jq . statement.json

# The signature. It has to say "Signature Verified Successfully"
{ printf 'DSSEv1 42 application/vnd.nexgile.agent-release+json %s ' "$(stat -c %s statement.json)"; cat statement.json; } > signed.bin
jq -r '.signatures[0].sig' release/.release/statement.dsse.json | base64 -d > signature.bin
openssl pkeyutl -verify -pubin -inkey public.pem -rawin -in signed.bin -sigfile signature.bin
```

<!-- end -->
