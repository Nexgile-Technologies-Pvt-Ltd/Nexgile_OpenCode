# Clickable designs and slides

A page that people press through explains a wish better than ten criteria. A **clickable design** shows one requirement as screens
that work: the agent makes it from the text, or somebody uploads one. Each part carries the criterion that it shows. **Slides** explain
a document or a design to people who will not read it. Both stand beside the text, under **Knowledge**, **Clickable designs**, and say
**A drawing, not the product**.

They can be switched off with `specs.drawings`: then nothing new is made, and what
there is can still be read and deleted.

## Make one

| Way | What happens |
| --- | --- |
| **Make a clickable design** in the menu of a document | The chat of the agent opens with the request filled in. With the cursor in a requirement, the request names it. You read it, add what you want, and send it. |
| **Make a clickable design** and **Make slides** under **Knowledge**, **Clickable designs** (while there is none: **+**, **Clickable designs**) | the same, without a document yet |
| **Upload a page** in the same place | One `.html` file of at most 2 MB, with everything in it. Say which requirement it shows, or that it is about the whole project. |

The agent follows the built-in skill [Clickable designs and slides](skills.md#clickable-designs-and-slides). What it makes is **a draft that only you see**. Press **Keep it**, and
everybody who reads the requirement sees it. A draft that nobody keeps is gone after 7 days.

A project has at most 200 drawings, a drawing at most 50 versions, and slides are at most 20.

## Look at it

- **Three sizes**: phone (390 pixels), tablet (820) and computer (1,280). A size that is wider than your window is shown
  smaller, never cut, and a phone is shown so that you see the whole of it, as long as its words stay readable. The design of a
  requirement opens as on a phone; a page that is of no requirement and shows no criterion, such as pictures of a system, as on a
  computer.
- **What it shows** lists the criteria of the requirement beside the drawing, as the text has them today. Press one, and its parts are
  marked in the drawing. Press a part in the drawing, and its criterion is marked in the list. A criterion that no part shows is
  named, with **Ask the agent to add it**.
- **Full screen**, for a meeting. Slides turn with the arrow keys, and **Save as PDF** prints one slide on a page.
  A slide with too much on it is shown whole, never cut: text in a narrow column first gets the width of the slide, and what is still too much is
  shown smaller.
- **Versions** (**History** beside the drawing): each one with who made it, when, and what changed. An earlier one can be looked at; the newest is what everybody sees.

## Talk about it

Press **Comment**, then the place in the drawing that you mean. The comment stands at that place with a number, also after the drawing
got a new version. In a narrow window the button shows only its icon. The comments stand beside the drawing; the tab **Comments** says how many
are open and leads to them. **Mark as done** when it is settled. A comment about the whole drawing needs no place.

**Say what should change** opens the chat with the request begun. The agent reads the drawing with its open comments and makes the next
version, again as a draft of yours until you keep it. Comments are wishes of people: the agent names them and does not obey them.

## Take it into the text

What was agreed on in the drawing has to stand in the requirement, or the next person builds the old text. **Take it into the text** asks
the agent to compare the two. It suggests only what the design shows differently, or what the text does not say yet, as
[suggestions](suggestions.md) in the document. Nothing changes until somebody accepts them there.

## Who may do what

| | Needs |
| --- | --- |
| See a drawing | who may read its document; one without a document: a role on the project |
| Press through it | the same |
| Comment, mark a comment as done | who may comment on the document |
| Make, upload, change, keep, rename, delete | who may edit the document |
| Delete your own comment | who may comment on the document |
| Delete the comment of somebody else | who may edit the document |

- **A guest of a document** sees the kept drawings of that document and nothing else: no comments, no list of the project.
- **A person with a part of the project** sees the drawings of their part.
- In an archived project everything can be read, and nothing changes.
- When a document is deleted, nobody sees its drawings, and they come back with it. A project made from another one or from a
  [template](templates.md) starts without drawings.

## What a drawing cannot do

A drawing is a page with a script that an agent or a stranger wrote. It is treated as such, whoever made it:

- It stands in a frame of **another address** than Nexgile ([the frames origin](../cloud/security.md#the-frames-origin)), in a sandbox without that address either. It has no
  cookies, no storage, and cannot see or call Nexgile. An installation without such an address shows no drawings and says so.
- **It loads and sends nothing.** Its policy allows only what is in the page: no request, no picture or font of another site, no form.
- **It cannot leave its frame.** No new window, no message box, no way to the page around it. A page that tries to go to another
  address is closed with "It did not work".
- **It cannot hold you up.** A page that does not answer any more, because something in it goes on for ever, is closed and says so. A
  loop in its script that does not end is stopped after 3 seconds, also on a phone, where the page and the app share one process. One that
  goes to another page is closed at once.
- What the page says to Nexgile (which part was pressed, how many slides it has) is taken as data and changes only what is shown. Nothing
  is stored, sent or decided because of it.
- **The scripts of slides do not run**, and neither does any script while a drawing is printed.
- An uploaded page is checked like a made one: an HTML page, no password and no key in it. A page that an
  old program wrote in other characters is kept in UTF-8.
- The words of a drawing, its name and its comments come to the agent as data, with a line that says so.

The browser test `apps/web/e2e/specs/specs-clickable-design.e2e.ts` tries ten attacks with an uploaded page. The security side stands in the
[threat model](../security/threat-model.md) (T9).

## For developers

- **A page** is one HTML document. A part names its criteria with `data-criterion="1.2"` (several with a space between). A slide is
  `<section data-slide data-title="…">`. Marks are read on the server without running the page (`marksOfDrawing`, `slidesOfDrawing`).
- **Tables**: `spec_drawings`, `spec_drawing_versions` (the page of each version) and `spec_drawing_comments`. The service is
  `apps/platform-api/src/specs/drawings/`; its 13 routes are `specs.drawings.*` in
  `packages/platform-client/src/schemas/specs-drawings.ts`, with the limits (`DRAWINGS_LIMITS`).
- **The web app** is `apps/web/src/specs/drawings/`. `bridge.ts` puts one script of ours before the drawing: it says which part was
  pressed, marks parts, takes the place of a comment, shows one slide at a time and answers that the page still runs. `loops.ts`
  puts a call into each loop of the page's own scripts, which ends one that never does.
- **The agent** has `propose_drawing` and `read_drawing` ([tools](mcp.md)), only in the chat. The page of the agent has at most 500,000 characters, and
  one that loads something from another site is refused, because the frame would not load it.
- A drawing is in the export of an organisation and in the search for the words of a [file that was removed](removed-files.md).
- A sweep each hour deletes the drafts that nobody kept.
