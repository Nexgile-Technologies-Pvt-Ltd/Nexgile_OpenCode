# 0055. The company map is drawn by our own canvas, with real buttons above it

- Status: Accepted
- Date: 2027-01-01
- Decision: D55
- Decided by: dev170, in GRF-1, as the plan #2424 of the owner asks for a trial of both ways and leaves the choice to the developer; the owner can change it until the issue's criteria are signed off
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2451

## Context

The company map (#2424) is shown as a graph: boxes with a title, a source and fields, lines with a word, groups, 500 entries at 50 pictures a second, 10,000 entries later (GRF-5, #2455), and people who draw and change it (GRF-2, #2452). Two ways are in the product or near it. The Console draws the facts of a knowledge base on a canvas (`apps/agent-console/src/knowledge/whole`), and has the mouse, fingers, the wheel, the flight to a place and the saved picture. React Flow (`@xyflow/react`, MIT licence) draws boxes as elements of the page and brings handles to draw lines; the product does not use it yet.

Both were tried with the same made-up map on a machine with 4 cores, in Chromium without a graphic card, at 1440 × 900 pixels:

| | React Flow 13.1.0 | React Flow, only what is visible | Own canvas |
|---|---|---|---|
| 500 boxes: first picture | 275 ms | 264 ms | 27 ms |
| 500 boxes: pictures a second while zooming and moving | 60 | 60 | 60 |
| 500 boxes: elements in the page | 8,275 | fewer | 46 |
| 5,000 boxes: first picture | 2,526 ms | 2,311 ms | 61 ms |
| 5,000 boxes: pictures a second, zooming and moving | 47 and 27 | 36 and 13 | 57 and 60 |
| 5,000 boxes: memory of the page | 167 MB | 239 MB | 10 MB |
| Size of the code, packed, with React for the first two | 134 KB | 134 KB | 1.8 KB |

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. React Flow for all of it | A new library; groups from about 1,000 entries on, only because of the drawing | Boxes are elements, so they can be read out and pressed; handles for new lines are ready | Misses the target of GRF-5 |
| B. React Flow near, our canvas from far | Two ways of drawing that have to look the same, and a change between them | Each does what it is good at | Everything is built and tested twice |
| C. Our canvas, with a transparent button of the page above each box that is near enough to be read | Handles and moving are written by us | One way for 5 and for 10,000 entries, the stage of the Console is used again, nothing new to load | What a library would bring has to be tested by us, above all with the keyboard and a screen reader |

## Recommendation

C. The largest part, moving and coming closer with a mouse, a finger and the wheel, is in the product and tested. What is missing for changing the map is small: hold a box, and draw a line from one to another.

## Decision

C, on 2027-01-01. The stage that the Console had (`apps/agent-console/src/knowledge/whole/stage.ts`) is now `PictureStage` in `packages/agent-picture/src/stage`, and both pictures use it. Each says what it paints and what lies under a point. A box that is large enough to be read has a button of the page above it, with its name and what it says, so that a keyboard, a screen reader and a test reach it; there are never more than 150 of them.

Where boxes stand is worked out by `packages/agent-picture/src/map/arrange.ts`. `@dagrejs/dagre`, which draws procedures, was tried for that too: it puts 400 boxes of a map into a strip of 22,590 × 3,292 pixels, because a map has no direction as a procedure has, and a new box moves all others.

## Consequences

- No new library. The code of the graph is loaded with its page only.
- The saved picture, the file as SVG and the print are made from the same list of shapes as the screen, so they cannot differ.
- The list (**As a list**) is the full way for whoever does not see or want the picture. It shows the same entries with the same filters, and is no fallback that may have less.

## Issues this unblocks

GRF-2 (#2452), GRF-3 (#2453), GRF-5 (#2455).

## Until accepted

Nothing waits: the choice is made.

## How to revisit

When the drawing of lines by hand (GRF-2) needs more than holding a box and dropping a line on another one, or when a test person with a screen reader cannot do the whole way in the picture. A changed decision gets a new ADR that supersedes this one.
