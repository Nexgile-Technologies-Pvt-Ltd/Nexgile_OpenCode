# A person's access at a Git server

This page says what Nexgile keeps of a person's account at a Git server for commits and pull requests in their name (PRQ-6, #2320), who can use it,
and how it ends. It is for whoever reviews the code of it or answers a customer's question. The guide for the people who use it is in
[github-app.md](../cloud/github-app.md#whose-name-stands-on-commits).

## What an organisation chooses decides what is kept

An Owner or Admin chooses under Settings, Git whose name stands on what agents commit. Nobody else can, and the choice is in the audit log
(`git.settings_changed`).

| The choice | What is kept of a person |
| --- | --- |
| Our bot (the default) | Nothing |
| Our bot, the person beside it | Name, login and address, as the Git server shows them. The access that proved them is given back at once |
| The person | The same, and their access, encrypted |

Where the feature is switched off (`cloud.person_commits`) every organisation is as with our bot, whatever it chose before.

## Where the access is, and who can use it

- **In one column**, `person_git_accounts.tokens_encrypted`, encrypted with the organisation's key (AES-256-GCM, bound to the row). It is re-encrypted
  when that key is changed, and gone for good with the key.
- **In no answer.** The pages show name, login, address and whether the access works. The export of a person's data has the same, and the export of an
  organisation has none of it. No log line and no audit event has an access, a login or an address.
- **For one person and one organisation.** Somebody in two organisations that put their people's names on commits allows it twice, and ends it one by one.
- **Never more than both may.** At GitHub it is an access of our App for the person, so it reaches only what the App and the person both reach.
- **Short.** GitHub ends it after 8 hours, and its renewal after 6 months. One request renews it while others wait, because a renewal works once.

## How it begins

1. The person presses **Link** under Account, Git accounts. The address they are sent to has a random state of 32 bytes, of which only the SHA-256 is
   kept, with the person, for 15 minutes. PKCE (S256) ties the code that comes back to it.
2. They sign in at the Git server and allow it. The way back works once, and only for the person who began.
3. The code is exchanged, and the server says whose access it is. An account that somebody else in the organisation linked is refused.

## How it ends

| What happens | What is deleted | When |
| --- | --- | --- |
| The person unlinks the account | the row | at once |
| They leave the organisation, or are removed from it or disabled | the row, with the membership | in the same transaction |
| The organisation chooses our bot | every row | in the same transaction |
| It chooses our bot with the person beside it | every access; the names stay | in the same transaction |
| The organisation is deleted | every row | with its deletion job |
| The Git server does not take the access any more | the access; the person is asked to link again | at the next use |

Each use reads the row again, so nothing that was deleted is used once more. The Git server is told as well, so that the access is of no use to anybody
who has a copy. When it does not answer, the access is deleted here all the same, and ends there by itself.

If the service stops in the moment after a server renewed an access and before the new one is stored, the old one works no more and nobody has the
new one. The person is then asked to link their account again.

## What is written down

`user.git_account_linked`, `user.git_account_unlinked` (with the reason) and `user.git_account_ended`, each with the kind of server and nothing else of the
account. An organisation finds them in its own audit log.
