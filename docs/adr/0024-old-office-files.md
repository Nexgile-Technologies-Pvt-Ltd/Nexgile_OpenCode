# 0024. Old Office files are read by LibreOffice, in the extract service only

- Status: Accepted
- Date: 2026-12-22
- Decision: D24
- Decided by: the owner in #850 (LibreOffice, in the extract service's image only); dev39 for the form it takes, in DRD-11
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/886

## Context

Shared drives are full of files in the formats of before 2007 (`.doc`, `.xls`, `.ppt`), RTF and OpenDocument. Knowledge refused them. DRD-11 (#886) reads them, and saved emails (`.msg`, `.eml`), which need no such program (`packages/file-readers/src/message.ts`).

The readers of `.docx`, `.xlsx` and `.pptx` files find struck-through text, open changes, hidden sheets and drawings (DRD-2, 3, 7, 8). A `.doc` file has to give the same text as the `.docx` file it would have been.

**What exists.** A file is converted in a child process with nothing of platform-api's in its environment (`converter-process.ts`), started by platform-api itself (`KNOWLEDGE_EXTRACT_MODE=process`) or by the extract service (`service`), which has no database, no storage key and no route to the internet. Both ran the one image of `infra/Dockerfile.api`.

**What we saw** (22 December 2026, LibreOffice 26.8 from Debian 13's packages in our image, made-up files):

- With its own settings, LibreOffice asked the network for a picture that a `.doc` file only links to. Whoever wrote the file would learn who read it and from where.
- Macros did not run in a conversion without a window, neither with its own settings nor with ours.
- It opens bytes it does not know as plain text, and exits with 0 when it wrote nothing.
- One file takes 0.7 to 1 second, start included. The packages add about 470 MB to the image.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. LibreOffice in the extract service's image | 470 MB in one image, its updates with Debian's | All seven formats, through the readers we have | A crafted file reaches a large native program. It runs without a network, a database or a key |
| B. LibreOffice in every image | The same in the image that every instance of platform-api pulls | Old files in `process` mode too | The same program beside platform-api's keys and network |
| C. A reader of our own for each format, or small libraries | Weeks for each; the ones on npm read plain text of `.doc` and lose tables, changes and hidden sheets | No native program | Text that silently misses what was struck out or hidden |
| D. A conversion service of another company | Money for each file | Nothing to run | Customers' files leave our servers |

## Recommendation

A, as the owner decided. It reuses every rule of today's readers, and the crafted file stays where nothing can be taken.

## Decision

LibreOffice turns the old file into today's format, and today's reader reads that (2026-12-22).

- **Two images of one Dockerfile.** `infra/Dockerfile.api` takes `--build-arg OFFICE=libreoffice` (`none` when left out). The second image is called `knowledge-extract`.
- **A new, empty profile for each file** (`file-readers/office-profile.ts`): macros and active content off, links never updated, the numbers of a workbook as they were saved, and what opens web addresses taken out. The process gets `PATH`, `HOME` and `TMPDIR`, and its folder is deleted afterwards.
- **One set of limits for the whole tree of processes.** At the time limit the converter and all it started are stopped, and their memory counts together (`converter-process.ts`).
- **The bytes decide, not the name** (`file-readers/file-kind.ts`). A web page, a web archive or a table of text that some program saved as `.xls` or `.doc`, and a new file under an old name, are read as what they are. Anything else ends `convert_error`: LibreOffice would show its bytes as text.
- **The agent Runtime does the same** (2026-12-28, FIL-3, #2024): `infra/Dockerfile.agent-runtime` takes the same `--build-arg OFFICE=libreoffice`, and that image is called `agent-office`. Its command `office serve` is a service with one key, no other secret and no way out, which gives back the text of a file ([files.md](../agents/files.md#files-of-old-office-programs)). The image `agent-runtime` stays without LibreOffice.
- **The same service prints files as PDFs** (2026-12-28, FIL-4, #2025), for the files that a workflow writes ([written-files.md](../agents/written-files.md#pdf)): one more order with the bytes of a file of Word, Excel or PowerPoint, the same limits and the same empty profile. What it prints was filled by the Runtime from a template of a package, so the data in it comes from anywhere, and it stays away from the database and the secrets like an old file. `agent-office` has fonts for it that `knowledge-extract` does not need.
- **Without LibreOffice** (`process` mode in the image `platform-api`, a developer's machine) old Office files are refused at the upload with 415, `details.reason` `cannot_read_here`. Saved emails are read everywhere.

## Consequences

- An installation reads old Office files when it runs the extract service from `knowledge-extract`. No environment of ours does yet: staging on Fly.io converts in `process` mode, so it answers 415 for them. The release manifest (`scripts/deploy/manifest.ts`) names the image when an environment runs the service.
- `infra/images.json` lists all of these images, and Cloud CI builds, checks and scans them.
- `infra/api/extract-smoke-test.sh` runs `old-office.test.ts` in the image without a network, and shows there that a LibreOffice without our profile asks for the linked picture and one with it does not.
- Replies to comments and whether one is resolved are not in the old Word format. A date field that updates itself may show the day of the conversion.
- Personal data in an old file is found but cannot be hidden in it: save the file in today's format for that.
- LibreOffice's licence (MPL 2.0) and those of its packages are in each such image's list of notices, as for every Debian package.
- Not read: older Visio files (`.vsd`) and OneNote.

## Issues this unblocks

DRD-13 (#888), files that need a password.

## Until accepted

Nothing waits: the choice is made.

## How to revisit

Another converter replaces `convertWithOffice` in `file-readers/old-office.ts`. `old-office.test.ts` compares what it gives with the new-format file that each old one was saved from.
