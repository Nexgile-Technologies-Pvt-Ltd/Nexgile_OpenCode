# Signatures: an approval with a meaning, confirmed by signing in again

Some teams have to show more than who pressed **Approve**. An auditor asks who signed the requirements, when, what they meant by it,
and how anybody knows that it was that person and not somebody at an open laptop. SGN-11 answers that for the approvals of a spec:
whoever approves chooses what the signature means, signs in again right then, and signs. The name, the time and the meaning stand on
every form of the document from then on, and nobody can change or delete them.

The rules follow 21 CFR Part 11, the rules of the American FDA for electronic records and signatures. **Using this does not make
anybody compliant with them.** Part 11 also asks for things that a piece of software cannot give, such as checked identities, written
procedures, training and a letter to the agency. Your quality team decides whether this is enough for you. These are also no
qualified electronic signatures as the eIDAS regulation of the European Union knows them: no trust service takes part.

## Ask for signatures

In a spec's **Approval settings**, turn on **Approvals are signed** and write down **What a signature can mean**, one meaning in each
line: up to 10, of at most 80 characters. Author, Reviewer, Approver and Responsible person are there to start with. The words are
printed as you write them, so use the language of your documents. An [approval template](approvals.md#templates) can ask for signatures
too, and then the new specs of a project do.

The setting holds for every approval of the spec, in every phase and every [step](approvals.md#steps). When it is turned on while a
phase waits for more approvals, those without a signature are taken back, and the dialog says so. Turned off again, the signatures that
are there stay. **Skip** approves too, so it is signed. **Withdraw**, **Reopen** and **Send back** are recorded as before and need no
signature, and neither does **Finish approval**: it adds no approval, and those that are there are signed. An
[import from a repository](repository.md#import) approves no phase of such a spec, because nobody signed here.

Where nobody turned it on, approving works as it always did.

## Sign

1. Select **Approve**, choose what your signature means, and select **Sign in again**.
2. Sign in, the way you usually do: with your account, with a code by email, or with the single sign-on of your company.
3. You are back at the document. The dialog shows what will be printed: your name, the meaning, the file and its revision, and the time
   zone. Select **Sign**.

- You have 15 minutes from choosing the meaning until you sign, and 5 minutes from signing in. After that you start again; nothing was
  signed.
- **Each signature needs a sign-in of its own.** One sign-in never gives two signatures, not even for two phases of the same spec
  ([why](#why-a-new-sign-in-for-each-one)).
- When the text changes while you sign in, the signature is refused and you see the newer text, as with every approval.
- When the text changes after you signed, while the phase still waits for others, your approval does not count any more, also in a
  phase without steps. You are told, see what changed, and sign again. The signature of the earlier text stays on the page.
- Your account needs a name. It is printed as it is at that moment, and later changes of the account do not touch it.
- A [deputy](deputies.md) signs as themselves: "Dana for Kim". A [guest](guests.md) signs too, and their mail domain is printed with the
  name.
- **Only a person in a browser can sign.** An API token, a connected app and an agent are refused.

"You were let in without being asked to sign in again" means that the sign-in service of your company used your earlier sign-in, or did
not say when it asked you. That gives no signature. Whoever looks after single sign-on finds what to set in
[single sign-on](../cloud/single-sign-on.md#a-new-sign-in-for-a-signature).

## Where a signature is shown

| Where | What stands there |
|---|---|
| The page of the document | **Signatures** below the text: name, meaning, date and time with the time zone, how the person signed in, the revision and the start of its SHA-256. For [guests](guests.md) too |
| The history under **Approvals** | The meaning and the time, beside the approval |
| Word and PDF | A table at the end ([Word and PDF](word-and-pdf.md)) |
| Markdown: a document, an old version, **Download as one file** | A section **Signatures** at the end of the document |
| A page in Confluence or SharePoint | The same section ([publishing](publishing.md)) |
| A zip and the export to a repository | `signatures.md` in the folder of the spec. The documents beside it stay byte for byte what was signed |
| A [release](releases.md#the-download) | **Signatures** in `CONTENTS.md`, and `signature` of each approval in `release.json`: the record of all signatures of the release |

The time is written the same everywhere, with its offset and the zone of the person who signed: `2026-12-23 20:56:12 +05:30
(Asia/Kolkata)`. An API contract is a file for programs, so nothing is written into it: its signature stands with the design that it was
signed with, and on its page.

A file shows the signatures of the approvals that stand. The page, `signatures.md` and the download of an old version show those of
withdrawn approvals too, and say on which day they were withdrawn.

Where a document holds another text now than the one that was signed, its signature says "The text was changed since." Of a plan
(`tasks.md`) that is soon true for every signature: Nexgile itself writes the key of each work item and the check marks of what is done into
it, and the signature says so. **Check** still finds the text that was signed.

People sign the text with every [variant](variants.md). A Word file, a PDF or Markdown for one variant holds less than that, so each
signature in it says: "Signed with the text of every variant. This file shows the text for Germany." Its SHA-256 is that of the whole
text.

## Check a signature

Select **Check** beside a signature. It answers two questions:

- **Is the text the one that was signed?** The SHA-256 of the stored version is worked out again and compared with the one in the
  signature. One other letter in the database, and it does not fit.
- **Was the record of the signature changed?** It has a seal: a sum (HMAC-SHA256) over the name, the meaning, the time, the sign-in and
  the texts, made with a key that is not in the database. Somebody who changes a row in the database cannot make a seal that fits.

"Nobody can say here whether the record was changed" means that the key of the seal is not in use any more, because whoever runs
Nexgile changed it and did not keep the old one. The text is checked all the same.

You can check a text without Nexgile. In a zip, a release or a repository, compare the sum of the file with the one in `signatures.md`
or `CONTENTS.md`:

| System | Command |
|---|---|
| Linux | `sha256sum requirements.md` |
| macOS | `shasum -a 256 requirements.md` |
| Windows (PowerShell) | `Get-FileHash requirements.md` |

A document with pictures has another sum there, because the addresses of its pictures are written for the folder. **Check** on the page
is right for those.

## How long they are kept

As long as the organisation. Nobody can change or delete a signature: there is no button and no address for it, and the database itself
refuses to change or delete one, whichever login asks, the ones of Nexgile's own services too. That rule guards each signature. It does
not stop whoever owns the database from emptying or removing the whole table, as in any database: the access to the database and its
backups stand against that.

- **When a person deletes their account,** the signature stays with the name that was printed. The link to the account goes, and with it
  everything else that is known of the person. A signature without a name would not say who signed, and the company that has to show it
  often has to keep it for longer than somebody works there. The name, the meaning, the time and the way of signing in are all that is
  kept; no address and nothing about the device.
- **When a spec or a project is deleted,** it goes from the lists as always. After the 30 days in which it can be brought back, one with a
  signature is not removed for good, as others are: its documents, versions and signatures stay stored. The dialog that archives such a
  project and the lists of archived and deleted things say so (`staysStored: true` in their answers).
- **A release** with a signed approval cannot be deleted. The refusal says so.
- **When the organisation is deleted,** its signatures go with everything else. Download the releases first if you have to keep them.

The printed name is personal data. Tell the people who sign that it stays, and write the reason down with whoever looks after data
protection for you: this page says what happens, and not which law allows it in your case. The
[data inventory](../privacy/data-inventory.md) lists it.

## Why a new sign-in for each one

21 CFR 11.200(a)(1) lets a person who signs several times in one go use less for the second signature than for the first. We looked at
that and did not take it. The person has to leave the page to sign in anyway, so a series would save little, and it would need rules for
when one begins and ends. With a sign-in for each signature there is nothing to explain to an auditor, and whoever finds an open
browser cannot sign with it. If it is too much work for people who sign a lot, this is the easiest of the rules to loosen later.

## Who may do what

| Action | Who |
|---|---|
| Turn signatures on or off in a spec, write the meanings | Owners and Admins of the project |
| The same in a template | Owners and Admins of the organisation |
| Sign | Whoever may approve the phase, in a browser |
| See the signatures of a document and check them | Everybody who can read the document, guests and people with a [part of a project](areas.md) too |
| Change or delete a signature | Nobody |

## The API

| Route | What it does |
|---|---|
| `POST /api/v1/orgs/:orgId/specs/:specId/phases/:phase/signing-requests` | Starts a signature with its `meaning`, `timeZone` and `revision`. Everything that would refuse the approval refuses it here already. Answers where to sign in (`signInUrl`) |
| `POST /api/v1/orgs/:orgId/guest/documents/:documentId/signing-requests` | The same for a guest |
| `GET /api/v1/orgs/:orgId/signing-requests/:signingId` | Where it stands: `sign_in`, `old_sign_in`, `ready` (until `signBy`), `signed` or `ended`. Only for the person who started it |
| `POST /api/v1/orgs/:orgId/signing-requests/:signingId/sign` | Signs, and approves with it. 409 `conflict` with the state in `details.reason` unless it is `ready` |
| `DELETE /api/v1/orgs/:orgId/signing-requests/:signingId` | Cancels it |
| `GET /api/v1/orgs/:orgId/documents/:documentId/signatures` | The newest 200 signatures of a document |
| `GET /api/v1/orgs/:orgId/documents/:documentId/signatures/:signatureId/check` | Checks one |

All of them take the session of a browser and no API token. A program that approves a phase whose policy asks for signatures gets 409
`signature_required`. The setting is `signature: { meanings: […] }` in the approval policy; `null` takes it out.

## Turning it off

The switch `specs.signatures` ([kill switches](../runbooks/kill-switches.md)) stops signing, and nobody can turn the setting on. A policy
that asks for signatures goes on asking: its phases cannot be approved until the switch is back, or until an Owner or Admin takes the
setting out. Signatures that are there can be read and checked, and every file shows them.
