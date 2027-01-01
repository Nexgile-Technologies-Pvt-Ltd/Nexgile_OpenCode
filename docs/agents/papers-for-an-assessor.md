# Papers for an IRAP assessor

An assessor of the Infosec Registered Assessors Program (IRAP) asks for many papers, and goes through the controls of the Information Security Manual (ISM) one by one. This page of Studio is where
you collect both: what the assessor asks for, how it stands with each control, and the files that show it. In the end **one archive** goes to the assessor. It opens on every computer, without Nexgile
and without an account.

**Nexgile itself has no IRAP assessment.** Only an assessor whom the Australian Signals Directorate (ASD) has endorsed makes one, and an office decides with the report in hand. This page helps you to
have everything ready for the assessment of your own system.

**Put no file here whose class may not lie in Nexgile**, for example one marked `PROTECTED`. In the cloud of Nexgile the files lie where the rest of your organization lies. Whether that place may hold
such a file is what the assessment is about. Nobody looks for a marking in them.

## Where it is

Studio, **Content rules**, **Laws and standards**, and on the card *Papers for the assessor* press **Open the papers**. The card stands beside the sets
[ISM and IRAP](rules-for-laws.md#for-australia). The page needs the part of Studio for protection and laws (`studio.gaps.saf`).

| Who | What they may do |
| --- | --- |
| Owners and Admins | read everything, give states, add and delete files, save the archive |
| Auditors | read everything and save the archive |
| Everybody else | nothing: the reason for a state says where a system is weak |

## What stands there

**What the assessor asks for** has 58 points in five parts: the plan of the assessment, what belongs to the system, the papers, what the controls have to show, and the report. The program does not
number them, so the numbers, such as `Papers.1`, are ours. How it stands with a point comes from your content rules: some points the product shows by itself, and for the others somebody writes an
answer in the set IRAP. The page takes both from the version that is signed.

**Controls of the ISM** has every control that a platform for agents touches, and says beside it how the product stands to it. Whether a control works in *your* system, a person says here.

**Files** has everything that was added, whatever it shows.

The search finds points, words, reasons and names of files. *Still open* shows what waits for somebody, *Without a file* what no file shows yet.

## How it stands with a control

ASD's framework for these assessments knows seven outcomes, and the page has the same seven, with the same words:

| State | When |
| --- | --- |
| Effective | It does what the ISM wants, and somebody has seen that |
| Ineffective | It is there and does not do all that the ISM wants |
| Alternate control | Something else does what the ISM wants with it |
| Not implemented | It is not there |
| No visibility | You cannot see whether it works, for example at a provider |
| Not applicable | Your system has nothing that it is about |
| Not assessed | Nobody has looked at it yet. Every control begins with this |

Every state but the last one needs **a reason in writing**, up to 2,000 characters: what somebody has seen, where, and when. Beside *Effective*, *Ineffective* and *Alternate control* you can say
how good the proof is: *excellent* (seen at work), *good* (shown in the settings), *fair* (a copy or a picture of it) or *poor* (only written down or told).

Each state remembers who gave it, when, and for which edition of the ISM. ASD changes the ISM every three months. When a newer edition comes with a new version of Nexgile, what you wrote stays, and
the page says that it was said for an older one, until somebody looks again and saves it. A control that is no longer in the newest edition keeps its state in the archive.

When two people change the same control at the same moment, the second one sees what the first one wrote, and nothing is overwritten.

## The files

Add a file at the point that it shows. One file can show many points: *Choose points* changes that later.

- One file can have 50 MB, an assessment 1,000 files, and all of them together 1 GB. They count toward the storage of your organization.
- Every kind of file may come in. Nexgile does not open it and does not look for viruses in it. For that reason a file is only ever saved, never shown in the browser.
- The page shows the SHA-256 of each file. It is computed from the bytes that arrived.
- A deleted file is gone, with its bytes. Copies of the database keep it until they are deleted themselves.

## The archive

**Save everything as a ZIP** makes it anew each time, in the state of that moment:

| In the archive | What it is |
| --- | --- |
| `README.txt` | what is in it, and how to check it |
| `overview.pdf` | every point of the assessment, and every control that has a state, with the reason. To read and to print |
| `points.csv` | what the assessor asks for, how it stands with each point, and its files |
| `controls.csv` | every control with the state, the proof, the reason, who said it and when, and what the product says |
| `files.csv` | each file with its size, its digest and what it shows |
| `product/ism.pdf`, `product/irap.pdf` | what the product itself shows for the sets, rule by rule, and the same as JSON. Only for a set that is on in the signed rules |
| `files/0001 Security plan.pdf`, … | the files as they came. The numbers go by when they were added |
| `SHA256SUMS` | the digest of everything else |

In the tables, a time is by the clock of the computer on which somebody saves the archive, and the heading says which: `Added at (Europe/Berlin)`.

On Linux and macOS this checks all of it:

```sh
sha256sum -c SHA256SUMS
```

In the PowerShell of Windows this shows the digest of every file, to compare them:

```powershell
Get-ChildItem -Recurse -File | Get-FileHash -Algorithm SHA256 | Format-List Hash, Path
```

While the archive is made, every file is read and its digest compared once more. When stored bytes have changed, the archive breaks off in the middle, so that nobody hands on a wrong file: an archive
that opens as a whole is right.

The tables come with the separator of your browser's language. In a cell nothing runs, even when a name begins with `=`.

## In the record

The audit log says who gave which state to which control, who added, changed or deleted which file (by its number and its digest), and who saved the archive or a file. The reasons and the names of the
files are not in it, because more people read the audit log. In the database the reasons are encrypted with the key of your organization.

The export of your organization ([what it holds](../privacy/data-inventory.md)) has the states with their reasons (`studio-control-states.jsonl`) and all files (`objects/studio_rule_paper/`).

## For programs

These routes read, with an [API token](../cloud/api-tokens.md) of an Owner, an Admin or an auditor that has the scope for the audit log:

| Route | What comes back |
| --- | --- |
| `GET /api/v1/orgs/:orgId/studio/content-rules/papers/irap` | the states and the list of files |
| `GET …/papers/irap/files/:fileId` | one file |
| `GET …/papers/irap/archive` | the archive |

Giving a state, and adding or deleting files, is for people in the browser only: a state is the word of a person.
