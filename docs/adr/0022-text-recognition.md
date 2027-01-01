# 0022. Scanned pages are read by Tesseract, as WebAssembly inside the converter

- Status: Accepted
- Date: 2026-12-22
- Decision: D22
- Decided by: the owner in #850 (Tesseract in the extract service, no file leaves our servers); dev209 for the form it takes, in DRD-5.1
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/878

## Context

Signed contracts, stamped policies and faxed orders are scans: PDFs whose pages are pictures. The converter (`apps/platform-api/src/knowledge/ingest-worker.ts`) finds no text in them, and since DRD-1 (#866) the file says so. DRD-5 (#877) reads them.

The owner decided the engine and the place in the plan's tracker (#850). This record compares it with the other way named there, chooses how the engine gets into the product, and gives the measurements.

**What exists.** One image serves platform-api and the extract service (`infra/Dockerfile.api`). Files are converted in a child process with nothing but PATH and TMPDIR in its environment (`converter-process.ts`), started by platform-api itself or by the extract service, which has no route to the internet. Developers run the same code on Windows, macOS and Linux without Docker (`bun run local:dev`).

**The measurement.** Ten made-up pages with their true text (`apps/platform-api/src/knowledge/__tests__/fixtures/scans`, written by `make-scans.py`): a contract of five pages in English, three German pages in three fonts, a page that lies on its side, and a letter with a stamp over two of its lines. They look like an office scanner's pages: 300 dots an inch, black and white, specks, not quite straight. Measured on 22 December 2026 in a cloud container with 4 processors, one page at a time. "Right" counts the characters that need no change (Levenshtein distance against the true text).

| | Characters right, 9 clean pages | The stamped page | Time a page | Memory | Added to the image |
|---|---|---|---|---|---|
| Tesseract 5.3.4 from Debian, with pages drawn beforehand | 99.1 to 100 % (8 pages) | 86.8 % | 0.8 to 1.3 s, without the drawing | 86 MB | 99 MB for Tesseract (about 80 packages), 20 MB for a PDF drawing program |
| Tesseract 5.1 as WebAssembly (`tesseract.js-core` 7.0.0), pages drawn by PDFium as WebAssembly | 99.2 to 100 % | 89.0 % | 1.3 to 2.0 s, drawing included (0.1 s); 0.6 s to start | 305 to 351 MB | 21 MB, no package |
| A vision model of an AI connection: DeepSeek `deepseek-flash`, pages drawn beforehand at 150 dots an inch, measured on 24 December 2026 | 99.8 to 100 % with thinking, 99.6 to 100 % without | 96.0 % | 2 to 6 s with thinking, 1.3 to 2.3 s without | None of ours | Nothing |

The vision model was measured after the decision, with the ten pages, the blurred one and a scan between written pages, each once with thinking and once without (24 requests). It read every word of the stamped page, also those under the stamp; the 4 % are the stamp's own words, which it wrote down too. On the blurred page it showed the risk of option B: with thinking it said that nothing can be read, and without thinking it wrote a short report about a missing man and the police, with a few gaps marked as illegible. The page holds the notes of a meeting about a price list. Tesseract reads that page badly as well, and says so with its confidence. Claude was not measured: the environment holds no key for it. The size of the image: 1,182 MB before, 1,218 MB after, as Docker counts it (packed and unpacked layers together); 21 MB of files.

A blurred page (`blurred-en.pdf`), which a person cannot read either, comes back with a confidence of 37 of 100; every readable page has 93 or more. The limit of 60 for "hard to read" separates them well. The stamped page shows what the confidence does not say: words under the stamp are missing, while the rest is sure.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A1. Tesseract and a PDF drawing program from Debian | 119 MB in the image that every instance of platform-api pulls, about 100 more packages to patch; each developer installs both | A third faster | A crafted scan reaches native code with the converter's rights. The usual drawing program (poppler) is under the GPL |
| A2. Tesseract and PDFium as WebAssembly, from npm | 21 MB, half a second more a page, 350 MB of memory while it reads | The same on every machine after `bun install`; both parsers run in WebAssembly's own memory, inside the child process | We depend on two small npm projects for the builds |
| B. The vision model of the organisation's AI connection | Money for each page; the organisation's quota | Handwriting, tables | Every page picture leaves our servers. Organisations without a connection get nothing. A model can write down words that are not on the page |

## Recommendation

A2. It keeps the owner's decision, needs no image of its own for the extract service, and works in `bun run local:dev` on every system. Its slower second does not matter in a background job (DRD-5.2).

## Decision

Tesseract, as WebAssembly inside the converter's child process, with PDFium drawing the pages (2026-12-22). No page picture and no text leaves the process except in its answer to platform-api.

- `recognise/worker.ts` reads the pages one after another. A page that is too slow (`KNOWLEDGE_OCR_PAGE_TIMEOUT_MS`, 30 seconds) is read once more, with three times as long, because the process has a low priority and the machine may have been busy. One that is too slow again, needs too much memory (`KNOWLEDGE_EXTRACT_MAX_RSS_MB`) or crashes the engine is reported as unread, and a new process goes on with the next one.
- Pages are drawn at 300 dots an inch, in grey, in memory; one of more than 25 million pixels is drawn smaller.
- English and German come with the product. An operator adds a language with a file (`KNOWLEDGE_OCR_LANGUAGES`, `KNOWLEDGE_OCR_LANGUAGE_DIR`).
- The build of Tesseract with its older engine is used, not the smaller one: only it finds out which way up a page is.

## Addition of 28 December 2026: photos, and how sure each word is (#2023)

The agent Runtime reads the pictures that come in with a case, so the engine moved to `packages/text-recognition`, which both use. The Specs converter reads as before. For the Runtime there is a second way to read (`openPageReader`), because one wrong digit in an amount does more harm there than a slow second:

- The picture is put right first: the shadow is taken out, the table around a sheet is cut away, and the page is turned until its lines are level, also when it lies on its side.
- Each page is read twice in two sizes, once with its layout and once looking for words anywhere. The engine is often sure of a wrong number, but in another size it makes another mistake. So a word is sure only when both readings agree. Places where they do not agree are looked at a third time, line by line.
- Each word keeps its place in the picture that came, and the rows of a table come out as rows.

Measured on 40 made-up invoices (scans and phone photos, eight fonts, turned by up to 15 degrees, noise, shadows, from a slant; `packages/text-recognition/bench/read-invoices.ts`): number, date and sum are right in 39 of them (119 of 120 fields). The last one, "29;240.76" for "29,240.76", is marked as not sure, and no wrong field is marked as sure. What is still wrong but sure are words such as "fur" for "für" and "5m" for "5 m".

## Consequences

- In Specs, handwriting and the cells of scanned tables are not read. The guide names both as limits. The Runtime reads the cells, and says of handwriting that it is not sure.
- The accuracy test (`recognise-accuracy.test.ts`) fails when a clean page has less than 97 % of its characters right, so an update of the packages that reads worse is noticed.
- The image's smoke test reads a scanned page without a network, so a file left out of the image is noticed.
- The licences of the libraries compiled into the package (Leptonica, libjpeg, libpng and others) are not in the package: `scripts/licenses/binaries.json` names them, and the owner approved the exception in `scripts/licenses/policy.json` on 24 December 2026.

## Issues this unblocks

DRD-5.2 (#879) and DRD-5.3 (#880).

## Until accepted

Nothing waits: the choice is made.

## How to revisit

When customers ask for handwriting, offer option B beside this one, switched on by the organisation, with a new record. When the WebAssembly packages get no update for a year, or reading holds up the queue, measure A1 again with the same ten pages.
