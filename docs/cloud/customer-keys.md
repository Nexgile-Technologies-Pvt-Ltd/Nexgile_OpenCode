# Your own key for your data

An organisation can put its data under a key that lies in its own account at Amazon Web Services, Google Cloud or Microsoft Azure (CTL-9, issue #2389). The
platform gets one right: to use the key for wrapping and unwrapping. When the organisation takes that right away, nobody reads what lies under the key any
more, also not the people who run the platform. Each use of the key stands in the organisation's own cloud records.

It stands behind the switch `cloud.customer_keys`, which is off ([kill-switches.md](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/runbooks/kill-switches.md#cloudcustomer_keys)). It was tried with
made-up key services that answer as the documents of the three clouds say; the steps with real accounts are in issue #2294.

The page is **Settings, Sign-in and data**, the card **Your own key**. Owners name the key, check it, put the data under it and take it away. Admins see it.

## What lies under it, and what does not

The card shows this table, from `apps/platform-api/src/modules/customer-keys/kinds.ts`. Nothing is claimed that is not so: a new place for data, or a new kind
of it in [the inventory of data](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/privacy/data-inventory.md), fails `kinds.test.ts` until the table says something of it.

| Data | Does it lie under your key? |
| --- | --- |
| Secrets, tokens, sign-ins: what the platform keeps to act for you at other services | Yes |
| Files: uploads, attachments, knowledge files, exports, shared chats and published pages, films, chat records that are kept, the code index | Yes |
| Disks of cloud machines | No. The providers encrypt them with their own keys, and none takes another key for a single disk. |
| Messages, names and settings in the database | No. The database has to search and sort them. |
| Names and addresses of people | No. People need them to sign in, also for other organisations. |
| Audit log and usage | No. They are the proof of what happened, also of what happened to the key. |
| Backups from before the change | No. They stay as they were made, and are deleted after 35 days. |

What is not under the key is encrypted with the provider's keys, as before. And when the key is taken away, **nobody gets at any of it through the product**:
each address of the organisation is refused, for people, tokens and links.

Of what the platform only compares and never reads, such as a password or a token of its own, it keeps a hash. There is nothing to unwrap.

A person's own export (**Account, Data and privacy**) is theirs and not the organisation's, so it does not lie under the organisation's key.

## Setting it up

The card has the texts to copy, with your names filled in. There is no secret: your cloud trusts the platform's short-lived identity, as it does for
[the sign-in of work to a cloud account](/guides/cloud-sign-in), and lets in the one name `org:NAME:customer-key`, with the name of your organisation, which no other organisation here can get.

**Amazon Web Services (KMS).** A symmetric key. An identity provider (OpenID Connect) with the platform's address, a role with the trust policy of the card, and
on the role the permission policy of the card: `kms:Encrypt` and `kms:Decrypt` for this key, only with the encryption context of this organisation.

**Google Cloud (Cloud KMS).** A key for symmetric encryption. A workload identity pool with a provider that lets in the one name, and for that name the role
`roles/cloudkms.cryptoKeyEncrypterDecrypter` on the key.

**Microsoft Azure (Key Vault or Managed HSM).** An RSA key. An app registration without a secret, a federated credential with the one name, and the role
*Key Vault Crypto Service Encryption User* on the key (*Managed HSM Crypto Service Encryption User* for a Managed HSM).

The key may not be reachable from your own network alone: the platform asks it over the internet. Keep it in a region near the platform, because everything
waits for its answer when nothing is in memory.

### Check

**Check** signs in and does with the key what the work needs, one step after the other, and says at which one it stopped and what the cloud said:

1. It signs in.
2. It tries the same **in the name of nobody**. Your cloud has to refuse that. If it lets anybody in who has an identity of the platform, the check fails: then
   another customer could name your key too, and you would read each other's keys. So the check also proves that the key is meant for your organisation.
3. It wraps a made-up data key.
4. It unwraps it, and compares.
5. It tries to unwrap it as if it belonged to somebody else. That has to fail.

Nothing of your data is touched. You can check as often as you like.

## Changing over

**Put the data under this key** asks for a sign-in that is not older than a few minutes, checks the key once more and begins. From that moment nothing new lies
under the platform's key alone. In the background, and while everybody goes on working:

1. each data key of the organisation is wrapped with your key;
2. a new data key is made, and every secret is encrypted with it;
3. every file is read, encrypted and stored again. Until a file is done it lies there as before. The copy from before goes an hour after its new one is
   there, and where the storage keeps earlier versions, after 30 days.

The card shows how far it is. It goes on by itself after a pause: when the storage or your key does not answer, when the service starts again, or when a copy of the
service ends in the middle. You can turn round at any time.

**Change back to the key of Nexgile** does the same the other way: the files first, and the data keys at the end. So until the last step you can take
everything away. When it is done the key is not needed any more, and you can delete it in your cloud.

**Another key**, also one at another cloud, needs no change-over: the data keys are wrapped with the new one at once, after it passed the check. The old key is not
needed any more.

**A new version of your key** (rotation at your cloud) needs nothing here. What the old version wrapped is unwrapped by it, so keep old versions.

## Taking it away

Disable the key, take the role or the permission from it, or plan its deletion. Then:

| When | What happens |
| --- | --- |
| Within a minute | The platform asks each key once a minute, with a sign-in of its own. It hears "no". |
| Twenty seconds later | It asks once more, because a cloud can be wrong for a moment. "No" again: the organisation is locked. |
| At once | Each copy of the platform forgets the data keys it has in memory. Every page, address, link and token of the organisation answers that its own key does not open its data. Open pages say it in their place. Work in the background waits. Cloud machines stop. Owners get an email. |
| At most 15 minutes | Also a copy that heard nothing of all this has nothing in memory any more: a data key stays there for five minutes, and a sign-in to your cloud as long. |

Other organisations notice nothing. A person who is in several goes on in the others.

Two things are still open: an Owner or Admin can look at the key and press **Check**, and an Owner can delete the organisation. Deleting works without the key.

**Giving it back.** Switch the key on again. Within a minute, or at once with **Check**, everybody is let in, the work in the background goes on where it
was, and the machines that were stopped for it start again. What somebody stopped themselves stays stopped.

**If the key is deleted for good**, what lies under it cannot be read by anybody, ever. No backup helps, and neither does support. Every one of the three clouds
waits some days before it deletes a key, and the lock comes as soon as the deletion is planned, so there is time to call it off.

## When your cloud does not answer

That is no "no". The platform goes on with what it has in memory for ten minutes, which covers a short failure. The card says that the key does not answer. After ten
minutes there is nothing left to work with, so the organisation is locked as above, and it opens by itself with the next answer. Too many calls count as no
answer too. While your key service says nothing, a request that needs it waits for two seconds at most; other organisations notice nothing of it. The platform asks a key seldom: once a minute, and once in five minutes for each data key in use and each copy of the service.

## In your cloud's records

Amazon writes each use to CloudTrail, with the encryption context `nexgile:aad`: `org-key:ORGANISATION:VERSION`. Google writes it to Cloud Audit Logs when the
data access logs of Cloud KMS are on, Azure to the vault's diagnostic log when that is on. They name the role, the member or the application that you made.

## In the audit log

`customer_key.named`, `.checked`, `.used`, `.moved`, `.returned`, `.changed`, `.removed`, `.locked` and `.unlocked`, and `workspace.stopped` and
`workspace.started` with the reason `own_key` ([audit-log.md](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/cloud/audit-log.md)).

## How it works

Code: `apps/platform-api/src/modules/customer-keys/`.

```
your key (in your account)
└── wraps each data key of your organisation           org_keys.customer_key_id says so
    └── which the platform's master key wraps again     so the platform alone, or the customer alone, opens nothing
        ├── every encrypted column (secrets-and-keys.md)
        └── the key of each file (object_seals)
            └── the file, in pieces of 64 KiB, each bound to its organisation, its file and its place
```

- **Two wrappings.** The platform's stays around the customer's, so a change of the master key needs no customer, and a leak of the database gives nothing to
  somebody who has the customer's key alone.
- **Files.** Each has a key of its own. The storage holds nothing that it could read, so a link to a file leads to the platform (`/api/v1/sealed-files/…`) and
  not to the storage. It is as good as one of the storage: for one file, for some minutes, with ranges. Large files pass through and are never held.
- **Who asks the key.** `held.ts` holds the sign-in to the customer's cloud for at most five minutes, and the keyring the data keys for five. Nothing of it is
  written down. Calls to the cloud have five seconds and go through the platform's rules for outgoing calls.
- **The lock** is one column, `organizations.key_locked_at`. Each authorisation asks for it in the query that it makes anyway, and whatever shows something of
  several organisations leaves the locked ones out ([doors-of-cowork.md](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/security/doors-of-cowork.md)).
- **What a secret costs.** With the data key in memory: nothing that can be measured. Without: one call to the customer's cloud.

Trying it on a machine: the made-up clouds of the [local stack](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/cloud/local-stack.md) have a key each, and `POST /_dev/key` at them does what their owner does in the
console: switch it off and on, turn it, make it slow or let it fail.

For whoever runs the platform: [the runbook](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/runbooks/customer-keys.md).
