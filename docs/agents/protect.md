# A step that encrypts and signs

A payroll provider sends the salaries of the month as a file that only the company can open, a bank takes only files that are locked with its public key, and a partner wants to be sure that an answer really comes from you. The step **Protect** does that inside a workflow: it encrypts, decrypts, signs, or checks a signature, for a value, for some fields of an object or of a list, and for a whole file. In the package it is `kind: protect`.

The key is never in the package. An administrator gives it to the area under a name, such as `north-pgp`, and the package says only the name. What a step has decrypted is treated like a hidden value: it is not in the record and not in a log, and an agent reads it only where the package allows it.

It comes with the switch `flows` of the area, and with `studio.gaps.flw` in Studio. The page **Secrets**, on which an administrator [makes the keys](#give-the-key), comes with the switches `connections` and `settings`.

## What it does, and with what

| `do` | What comes in | What the step gives |
| --- | --- | --- |
| `encrypt` | a text, a number, an object, a list or a file | `value`, a text; of a file `file` and `name`. And `key`: with which key it was done |
| `decrypt` | an encrypted text or file | `value`, or `file` and `name`, and `key`. With `signed_by` also `signedBy` |
| `sign` | the same as `encrypt` | `signature` and `key`. Of a list with `fields`: `value`, the same list with a `signature` in each item |
| `check` | the same, and the signature | `valid`, `problem` when it is not right, and `signedBy`. Of a list also `wrong`: the numbers of the items that are not right, and the first is 1 |

| `way` | For | Which key |
| --- | --- | --- |
| `aes-256-gcm` | `encrypt`, `decrypt` | The same 32 bytes on both sides. For what stays in the house, and for a partner who already has the key |
| `rsa-oaep-256` | `encrypt`, `decrypt` | The public half encrypts, the private one opens. For values, not for files |
| `openpgp` | all four | The usual form for files between companies. Any program for OpenPGP opens it, such as GnuPG |
| `hmac-sha256` | `sign`, `check` | The same secret on both sides, of at least 24 letters |
| `rsa-sha256`, `rsa-pss-sha256` | `sign`, `check` | The private half signs, everybody checks with the public one |
| `ed25519` | `sign`, `check` | The same, with short keys and short signatures. Take this one when the partner has no wish |

A changed byte, a cut file or a wrong key is refused, and nothing of the text is given out: never half a file. The step fails then, and its `on_failure` says what happens. A signature that is not right is no failure. It is an answer, so the step behind it has to ask for `valid`. When nothing asks, [the check of the package](checks.md) says so (`SIGNATURE_NOT_ASKED`).

## A whole example

```yaml
steps:
  - id: open
    title: Open the file of the provider
    kind: protect
    do: decrypt
    way: openpgp
    key: salary-pgp
    value: ${input.file}
    signed_by: provider-pgp          # nothing is given out without a right signature
    agents_may_read: [Name]          # of the columns, agents read this one
    on_failure:
      steps:
        - { id: not-opened, title: The file cannot be opened, kind: end, result: not-opened, state: failed, message: The file is not encrypted for us. }
      then: stop
  - id: sums
    title: Add it up
    kind: data
    results:
      people:
        rows_of: ${steps.open.output.file}
        columns: { name: { heading: Name }, iban: { heading: IBAN }, net: { heading: Net, type: decimal } }
      net: sum(${steps.sums.output.people}, "net")
  - id: lock
    title: Encrypt the account numbers
    kind: protect
    do: encrypt
    way: aes-256-gcm
    key: salary-table
    value: ${steps.sums.output.people}
    fields: [iban]                   # everything else in the list stays as it is
    bound_to: salaries ${input.month}
  - id: sign
    title: Sign the answer
    kind: protect
    do: sign
    way: ed25519
    key: our-signature
    value: ${steps.sums.output.net}
```

The package `salaries` in [`packages/agent-spec/fixtures/v1`](../../packages/agent-spec/fixtures/v1/salaries) has the whole of it, with a table for the bank and tests. [The format](package-format.md#the-kinds-of-steps) lists every field.

- **`bound_to`** says what a text belongs to. It opens only when the step that decrypts says the same, so nobody can take the account number out of one contract and put it into another. It works with `aes-256-gcm`, and with `rsa-oaep-256` when there is no `layout`.
- **`more_keys`** is for OpenPGP: each of them can open what is encrypted, each of them signs too, or each of them has to have signed.
- **`output`** says the shape of a decrypted text that is JSON. Without it, the value is a text.
- **`file_name`** is what the new file is called. Without it, `salaries.csv.pgp` becomes `salaries.csv`, and the other way round.

## In Studio

On the canvas, choose **Protect** among the new steps. The form asks for three things: what it does, with what, and the name of the key. Of something that is decrypted, press each field that agents may read. The rest of the fields stand below.

**Try it** does the step there and back with a made-up key, and keeps nothing. It shows what a partner gets, before anybody has a real key. Under **For the partner: the made-up keys** stands what their program needs to do its part. Choose **Made by the program of a partner** and give what they sent: then you know that both programs understand each other. A made-up key comes out of its name alone, so everybody can make it, and an area never takes one for a real key.

## Give the key

The key is a [named secret](named-secrets.md) of the area with a purpose. An administrator does this in the Console, under **Secrets**:

1. Press **+ New secret**, and give it the short name that the package says.
2. Under **Who uses it**, choose **Key: steps encrypt and open with it**, or the one for signatures, or both.
3. **Make a new one here** makes a key in the Runtime. Its private half never leaves it, and nobody can read it, administrators included. The page shows the public half, for the partner. **Give one that I have** takes the text of a key: PEM, OpenPGP, or 32 bytes as hex or base64.

For a partner whose files you encrypt or whose signature you check, their public half is enough. A secret with a purpose stays a key: no connection can sign in with it, so nobody can send it to a system of their own.

A release says when a key is missing in the area. Its steps then fail with `no_key`, and everything else in the package works.

### Renew it

Press **New key** on its page. The new one waits beside the one that holds until you take it, so that a partner can get its public half first.

- **What was encrypted before still opens.** Each text says with which key it was locked, and the old one is kept. The page lists the keys of before. Delete one only when nothing is encrypted with it any more: after that, nobody can open such a text again. An area keeps at most 100 for each name.
- **What is encrypted from then on** has the new key.
- **Signatures of the old key** count for the time that you choose when you take the new one, and not after it.

A text in the [layout of a partner](#in-the-form-of-a-partner) names no key. The step then tries the ones that it has, the newest first.

## Who reads what was decrypted

| Who | What they see |
| --- | --- |
| The steps of the workflow | The value itself. They calculate with it, put it into a file, and give it to an action |
| An agent, a judge, a step `classify` or `rank` | A sign such as `[opened 1 kfzqt]`, unless `agents_may_read` names the field. `true` lets them read all of it |
| The record, the log, the traces | The sign. The record says what was done, with which keys, whose signature is in it and with how many values |
| People, on the page of a run | The sign, and no button that opens or saves a decrypted file |
| People whom a step asks: an approval, a question | The sign, unless [`shownToPeople`](personal-data.md#where-the-true-value-comes-back) in the settings file of the area names `opened`. It is off at first. The page of the settings can take it back and not give it, and an organization with rules of its own for content has to name it too |
| A system that an action goes to | The value: that is what the workflow opened it for. The rules for content of the area hold there as for everything else |

`agents_may_read` takes the names of fields, and of a decrypted file the headings of its columns. It means every model that the package asks, not only one agent. In a file, an agent sees the other columns with a sign in each cell.

- **A calculation out of a decrypted value belongs into a step `data`, a rule or a script.** What comes out of it, such as a sum, is a new value, and it is not hidden by itself. Only the decrypted values are, wherever they turn up again. If the sum is as secret as the list, do not give it to an agent.
- When a model or a system answers with a decrypted value of four or more letters in it, the sign is put in its place there too.
- What comes in with a decrypted text was written by somebody outside. The checks for hidden orders, viruses and personal data look at it like at everything else from outside.
- **A file is encrypted only when somebody could look into it.** When the rules of the area hide or ask about something that is in the file, the step refuses: in a file nothing can be hidden, and after it is encrypted, nobody sees it any more.

## What the other side needs to know

Without `layout`, the text has a usual form that libraries know, and it says with which key it was made.

| What | The form |
| --- | --- |
| A value with `aes-256-gcm` | JWE in its short form (RFC 7516): `alg` is `dir`, `enc` is `A256GCM`, `kid` names the key. With `bound_to`, the head has `bound`: the SHA-256 of that text as base64url |
| A value with `rsa-oaep-256` | The same with `alg` `RSA-OAEP-256`. The digest of the mask (MGF1) is SHA-256 too, which some libraries have to be told |
| A file with `aes-256-gcm` | One line, `nexgile-locked 1 <name of the key>`, then 12 bytes nonce, the encrypted bytes, and 16 bytes tag. The line, with its line break, and the text of `bound_to` stand beside it as additional data |
| A value or a file with `openpgp` | A message of OpenPGP (RFC 9580). A value comes with its lines `-----BEGIN PGP MESSAGE-----`, a file as bytes |
| A signature | The bytes as base64. With `layout: { as: jws }` a JWS (RFC 7515) whose middle part is empty: the text goes beside it. Of OpenPGP, a signature with its lines |

**Which text is signed or encrypted.** A text goes as it is, in UTF-8. Everything else goes as JSON without spaces, with the fields of each object in the order of the alphabet: `{"month":"2027-01","net":"5120.00"}`. A sum of money or a number with decimals is a text there. With `fields`, the signature of an item goes over an object with these fields alone, by their names as the step writes them: `{"iban":"DE00","person.name":"Ada"}`. **Try it** shows this text, so nobody has to guess.

The area writes an account number without its spaces. If a partner signs a text in which one stands, let them sign the encrypted text or a file.

This opens a file of `aes-256-gcm` in Python, with the library `cryptography`:

```python
import base64
from cryptography.hazmat.primitives.ciphers.aead import AESGCM


def open_file(path: str, key_in_hex: str, bound_to: str = "") -> bytes:
    with open(path, "rb") as file:
        whole = file.read()
    line_end = whole.index(b"\n") + 1
    line, rest = whole[:line_end], whole[line_end:]
    if not line.startswith(b"nexgile-locked 1 "):
        raise ValueError("this file is not locked in this form")
    nonce, locked = rest[:12], rest[12:]
    return AESGCM(bytes.fromhex(key_in_hex)).decrypt(nonce, locked, line + bound_to.encode())


def open_text(text: str, key_in_hex: str) -> str:
    head, _, nonce, locked, tag = text.split(".")
    part = lambda one: base64.urlsafe_b64decode(one + "=" * (-len(one) % 4))
    return AESGCM(bytes.fromhex(key_in_hex)).decrypt(part(nonce), part(locked) + part(tag), head.encode()).decode()
```

`gpg --decrypt file.pgp` opens what `openpgp` has made, and `openssl dgst -sha256 -verify public.pem -signature signature.bin text.txt` checks an `rsa-sha256`.

### In the form of a partner

Some partners have a layout of their own: only the bytes, without a word about the key. The step then says how they are written.

```yaml
layout:
  as: hex                      # or base64, base64url
  order: [nonce, tag, text]    # what stands behind what
```

In a file the bytes stand as they are, so there it is only `order`. A file is encrypted while it goes by, and the tag is known at its end: it cannot stand before the text. A partner's file in that order is opened all the same. With `rsa-oaep-256`, a layout makes one single block, which holds 190 bytes with a key of 2,048 bits.

## When a partner wants an old way

AES in the modes CBC and ECB, 3DES, RSA with the old padding (PKCS #1 v1.5), and signatures with MD5 or SHA-1 are not offered. Texts in them can be changed without the key, or read by somebody who asks often enough, and the step would promise a safety that is not there.

1. **Ask for one of the ways above.** OpenPGP is what most programs for the exchange of files can already do, and nearly every library has AES-GCM.
2. **If they cannot change:** let them send the text over a protected line, such as HTTPS or SFTP, without a lock of its own, and say so openly in the contract. That is more honest than a weak lock.
3. **If the old way is in a contract:** do it outside of the workflow, in a [function of a worker](workers.md) that your company wrote and answers for. The key then lies there, and what the function gives back is a value like every other one: name it in the rules for content when nobody should see it.

An OpenPGP file with an old cipher inside is refused with `way_not_offered`, and the message says which one it is.

## In a test

A test has no real key. It writes the plain text into the input and says under `protect` what a partner would have done with it before the case begins. The keys come out of their names, so the step opens what the test has locked.

```yaml
input:
  month: 2027-01
  file: { name: salaries.csv, text: "Name;IBAN;Net\nAda;DE00;5120,00\n" }
protect:
  - { at: file, do: encrypt, way: openpgp, key: salary-pgp, sign_with: provider-pgp }
```

- `at` names the field of the input that is encrypted, or that gets the signature. For `sign`, `of` names what is signed. With `openpgp`, `at` and `of` can be the same field: then it is a letter with its signature below.
- A file gets its new name by itself, such as `salaries.csv.pgp`. A signature can go into a file too: write `{ name: prices.sig }` into the input, and name this field in `at`.
- Several entries run one after the other: sign first, then encrypt.
- To see that a wrong key is refused, write another name under `key`. To see that a changed text is refused, sign one field and give another one.
- In a [try](try-a-draft.md) of a draft the keys are made up in the same way, also in an area that has real ones. Who tries a draft can neither open the files of partners nor sign for the company.

On a machine of a developer, a name that nobody has given has the made-up key too.

## Limits

| What | Limit |
| --- | --- |
| A file | As large as the area allows. A file of 50 MB is encrypted in under a second and is never whole in memory |
| A text of `rsa-oaep-256` in the layout of a partner | One block: the bits of the key, divided by 8, less 66 bytes |
| Keys in `more_keys` | 20 |
| Fields in `fields` | 100 |
| A step | 10 minutes for one attempt |
| Keys of before | 100 for each name |
| A try in Studio | 256 KB |

A signature with `ed25519` over a file reads the whole file into memory, because the way needs its text twice. Take `openpgp` or `rsa-pss-sha256` for large ones.

## Why it did not work

| Code | What it means |
| --- | --- |
| `cannot_open` | Another key has locked it, or something was changed or cut. With most ways nobody can say which of the two it is |
| `other_key` | It names its key, and the area has not that one |
| `not_locked` | It is not encrypted in the form that the step says |
| `way_not_offered` | It is locked in an old way, or a file in a way for values |
| `key_not_right`, `key_ended` | What the administrator gave does not fit the way, or it has run out |
| `signature_wrong` | `signed_by` asks for a signature, and it is missing or not right |
| `too_large` | Too long for one block of RSA |
| `no_key` | The area has no key with this name for this purpose |
| `nothing_there` | The value, or what `bound_to` says, is missing in this case |

`problem` of a checked signature is one of `no_signature`, `unknown_key`, `changed`, `key_ended`, `key_taken_back`, `ended` and `weak`.

## Where it is in the code

| Part | What it does |
| --- | --- |
| `packages/protect` | The locks and signatures themselves, for values and for files that go by in pieces. `src/try.ts` is **Try it** |
| `packages/agent-spec/src/schema/protect-step.ts`, `src/check/protect.ts`, `src/protect` | The fields, what does not go together, and what the step gives |
| `packages/agent-runtime/src/interpreter/protecting.ts`, `src/protect` | The step in a run, and the files of a case |
| `packages/agent-runtime/src/content-checks/opened.ts` | How a decrypted value becomes a sign |
| `apps/agent-runtime/src/protect-keys.ts`, `src/secrets` | The keys of an area, and their page |
| `apps/platform-api/src/studio/protect`, `apps/web/src/studio/protect` | The form in Studio and **Try it** |
