# 0048. Everything on a scanned page is read by one of three readers, and the one in our image is made of small models

- Status: Accepted
- Date: 2026-12-31
- Decision: D48
- Decided by: dev172, in BLD-4, as the plan #2112 of the owner asks for handwriting, formulas, charts and stamps as text and data; the owner can change it until the issue's criteria are signed off
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2203

## Context

The Runtime recognises the printed text of scans with Tesseract, on its own machine (`packages/text-recognition`, ADR 0022). It was made for print: a note by hand becomes a few unsure letters, a formula loses its fractions, a chart is a list of numbers without its bars, and a stamp over a sum makes both unreadable. An agent that searches for "2 pieces missing" finds nothing.

Models exist that read such a page: large ones that see, services of three vendors, and small open ones for one thing each. Many customers may not send a scan out of their network, and most have no graphics card.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. A model that sees, or a service of a vendor, and nothing else | Little to build, 1 to 60 US dollars for 1,000 pages | Good results | A customer whose pages may not leave the network has nothing. What a model made up looks like what it read |
| B. One open model for whole pages in our image | 0.5 to 2 GB, and minutes for a page without a graphics card | One answer for everything | Too slow for a base with a thousand pages, and it makes words up on dirty pages |
| C. Small open models for one thing each, with a program around them | 395 MB, 4 to 10 seconds for a page on four processors, and the program | Nothing leaves the machine. Each word and value has its place and a certainty | More code that is ours |
| D. C in the image, and A for whoever wants it, behind one interface | C and three connections | The customer chooses for each area | Three readers that must give the same kind of answer |

## Recommendation

D. A alone shuts out the customers for whom the Runtime was made, and B is too slow where there is no graphics card.

## Decision

Accepted on 2026-12-31.

- **Every reader gives the same pieces** (`packages/text-recognition/src/pieces/piece.ts`): what it is, what it says, where it stands, and how sure the reader is. Everything behind that, such as the search, a check, a correction and the page in the Console, does not know who has read.
- **The first reading stays.** Tesseract reads every page as before, and says how many things stand there that are no printed words (`marks.ts`). With **By itself**, only such pages, and those that are unsure, are read a second time.
- **The small models** are PP-DocLayoutV4 for the parts of a page, PP-OCRv6 medium for lines and letters, and pix2text-mfr-1.5 for formulas (Apache-2.0, Apache-2.0, MIT), fetched by revision and checksum (`PAGE_MODELS` in `packages/text-vectors/src/model.ts`) and put into the image only with `PAGE_MODEL=page-reader-1`. They run in the process that reads one page, which has no secret and is ended when it takes too long.
- **What no model says, a program measures:** how high the bars of a chart are beside its axis, whether a box has a mark, whether there is ink on the line for a signature, which words lie in the frame of a stamp. A program makes no word up.
- **Handwriting or print** is told by a small model of our own (`hand.onnx`, 0.5 MB, 138,000 numbers). `bench/hand-or-print.py` teaches it with lines that it draws itself in 388 open fonts, so no real writing of a person is in it.
- **The test is 200 made-up pages** with the right answers, drawn when they are needed (`src/pieces/test-pages`). An area measures its own reader with them.
- **Nobody says whose signature it is.** A signature is there or not.

## Consequences

- The image grows by 395 MB for whoever wants the reader without a cloud, and a page needs 1.1 GB of memory while it is read, one page at a time.
- Of the 200 pages, the small models read 91 percent of the words by hand, 98 percent of the values of charts, 92 percent of the formulas, and no word where nothing stands. On 80 pages drawn later: 93, 96 and 95 percent. Real handwriting is worse than that of a font.
- Where a model or a service reads, pages leave the network. An administrator allows it with a reason, and what an area hides from its models is black in the picture.
- A new kind of piece needs a line in each reader.

## Issues this unblocks

BLD-4 (#2203), and END-5 (#2215) which uses it.

## Until accepted

Nothing waits: the choice is made.

## How to revisit

When an open model for whole pages reads one in under ten seconds without a graphics card, measured with the same 200 pages.
