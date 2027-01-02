# Images and attachments

How images get into a spec document, and files onto comments, work items, test cases and test results, for support and for the web
app's help link. The browser side is `apps/web/src/specs/editor/attachments/`, `apps/web/src/specs/comments/CommentAttachments.tsx`
and `apps/web/src/specs/items/ItemAttachments.tsx`; the service and its API are the "Attachments" section of
[`apps/platform-api/README.md`](../../apps/platform-api/README.md#attachments) (SPC-17).

A document never holds a file's bytes. An image in a document is a Markdown image whose address is the attachment's
own page of the API, `![](/api/v1/orgs/<organisation>/attachments/<id>)`, and the file lives in the organisation's
storage. Only people who may read the document (or the comment's document, the work item's project, or the page **Tests**
of the test case or test run) can open it.

## Images in a document

- **Paste** a screenshot or a copied image, **drag** image files onto the document, or choose **Insert image** in the
  document's menu (or after `/` in the text) and pick files. Each image is uploaded where the caret (or the drop) was.
- While it uploads, a placeholder says how far it is, then "Checking image…" while the server checks the file. Only you
  see the placeholder; the others see the image once it is checked and in the document, within a second.
- Pasted text that carries images inside it (from a word processor or a screenshot tool, as `data:` images) goes in as
  text, and its images are uploaded the same way: no image is ever stored inside the Markdown.
- **Cancel upload** stops an upload. If an upload fails, the placeholder says why. **Retry** appears when trying again
  may work (storage or the network failed, or the check is taking long: "Still checking this file"); **Remove** takes
  the placeholder away. Nothing is added to the document until the image is ready.
- Images are PNG, JPEG, GIF or WebP, up to 10 MB, at most 20,000 pixels a side and 100 million pixels, and a document
  can hold 200. SVG is not accepted. [Photos of telephones](#photos-of-telephones) may be larger, and may be HEIC.
- **Describe the picture** under an image, in Editing mode, takes the words for people who do not see it (up to 500 characters on
  one line; Enter saves, Escape leaves). A screen reader reads them, and so do a Word or PDF file, the agent and the Markdown
  (`![words](…)`). An image without them is silent. `[`, `]`, `<`, `>`, `\` and a backtick are written as `(`, `)`, `‹`, `›`,
  `/` and `'`.
- In Suggesting mode an image is not taken, as a suggestion holds text only: "Pictures, prototypes and videos are added in
  Editing mode." Text pasted with pictures is suggested without them.
- An image whose address is another organisation's attachment, or another project's, is not loaded: "This image comes
  from elsewhere and isn't shown here". Nothing is requested from it. An image whose file was removed shows "This image is no
  longer available"; one that failed to load shows "Image could not be loaded" with **Retry**.
- Deleting an image from the text does not delete its file at once: an older version of the document may still show it,
  and restoring that version brings it back. Files no version uses are deleted 30 days after the image was deleted.

## Photos of telephones

A telephone saves large photos, often lying on their side, iPhones in a format of their own (HEIC), and each photo says where it was
taken, to within a few metres. So the browser makes a photo ready before it is sent, wherever Specs takes pictures: documents, comments,
work items, test results, proofs, pictures of a program without source, feedback, the knowledge, and the chat with the agent.

- **The place stays with you.** The place, the name of the owner, the number of the camera and the short film behind a photo are taken
  out. The picture itself stays as it is, and so do which way up it is and when it was taken.
- **HEIC and AVIF become JPEG**, with the same name and the end `.jpg`. Safari opens such photos itself. The other browsers load a
  program for it (1.3 MB, the first time only), which runs on your computer.
- **Too large becomes smaller.** A JPEG, PNG or WebP picture of up to 80 MB is made small enough for the place. A moving picture (GIF, or a
  moving WebP or PNG) is not, because one still picture would be left of it.
- A photo that is damaged, or that the browser cannot open, is not sent: "This photo could not be opened. Choose it again, or save it as a JPEG
  and choose that."

Files that come in another way keep what is in them: through the API, by email, from a connected system or from a repository.

## Embeds

A document can show an interactive HTML prototype or a video in place, as a block of its own (EDT-3).

- Choose **Insert prototype or video** in the document's menu, or drag the file onto the document, in Editing mode. A
  prototype is one self-contained HTML file (`.html`, `.htm`) up to 5 MB, with its scripts, styles and pictures inside
  it; a video is an MP4 or WebM file (`.mp4`, `.m4v`, `.webm`) up to 100 MB. The upload shows a placeholder as an image
  does, and the embed goes in as a block of its own after the paragraph you were in (before it when the caret was at
  its start, in place of an empty line). Prototypes, videos and images together count toward a document's 200 files.
- A **prototype** runs in an isolated frame on another site (the frames origin of
  [docs/cloud/files-in-the-browser.md](../cloud/files-in-the-browser.md)): its scripts run, but it cannot reach the app,
  its cookies, the API or the network. If its text loads something from another site or calls the network, a line
  under it names what it tries to reach ("parts of it may not work"). Its forms go nowhere.
- Until you press **Interact**, the prototype does not take the pointer or the keyboard, so scrolling the document
  never gets stuck in it and a click selects the block. **Interact** gives it both; **Stop interacting**, a click
  outside it or Escape on its buttons gives them back. **Full screen** shows it on the whole screen, ready to use.
- Drag the handle under a prototype or a video (or focus it and use the arrow keys, Home and End) to change its height,
  from 160 to 2,000 pixels. The height is yours, for this page: it is not written into the document.
- A **video** plays in the browser's own player, with its controls and full screen. A video that the browser cannot
  play (a format it does not know, though the file is an MP4 or WebM) says "This video could not be played. The browser
  may not be able to play its format." with **Retry**.
- **Replace** (Editing mode only) uploads another prototype or video and points the block at it; its label follows the
  new file's name unless you changed it. Viewers, Commenters and people in Suggesting mode see and use embeds
  (Interact, Full screen, play) but cannot replace them. Suggesting cannot add one: an Editor in Suggesting is told
  "Pictures, prototypes and videos are added in Editing mode."; a Commenter's Suggesting refuses a dropped file as it refuses any
  drop, and nothing is uploaded.
- An embed's line pasted as plain text in Editing (`[label](href){embed}`, as from the repository) becomes the embed,
  on a line of its own at the top level: pasted inside a list or a quote, it splits the list or the quote there.
- An embed whose address is another organisation's attachment, another project's, an `assets/` path or another site is
  not loaded: "This embed comes from elsewhere and isn't shown here". One whose file was removed shows "This file is no
  longer available"; an attachment that is neither a prototype nor a video says so.
- In the Markdown, an embed is a line of its own: `[checkout.html](/api/v1/orgs/<organisation>/attachments/<id>){embed}`
  (a link, then `{embed}` right after it). The same line inside a list, a quote or a table, with text around it, or
  with two links, stays an ordinary link.

## Wireframes

The chat agent can draw a clickable wireframe of a requirement (UX-1, the skill
[Wireframe this requirement](skills.md#wireframe-this-requirement)). It is a prototype like any other embed, with these
differences:

- The agent writes it: one self-contained HTML page of at most 1 MB, which the server stores as a prototype of the
  document and suggests as an embed block after the requirement's criteria. The document changes only when a person
  accepts the suggestion. A page that loads anything from another site or calls the network is refused before it is
  stored (the frame would block it anyway), as are a credential and text that is no HTML page.
- A change asked in the same chat is the **next version** of the same wireframe: another prototype, suggested in place
  of the embed. Accepting it updates the embed; rejecting it keeps the version the document shows. Every version is
  kept (at most 20 a wireframe), and counts toward the document's 200 files.
- The embed's bar says **Wireframe** and **Version n**. When earlier versions are kept, **Versions of this wireframe**
  lists them (the document's first, "(in the document)", then the earlier ones, newest first): choosing one shows it in
  the frame for a while, with a line saying which version the document shows; the document does not change. Choosing
  the document's version again, a reload or another version accepted shows the document's own. Everyone who reads the
  document can look at the versions; the list works by keyboard (focus it, then the arrow keys).
- While it is only a suggestion, the block has the coloured bar of a suggestion, its own bar says **Suggested insertion**
  or **Suggested deletion**, and its version is "(suggested)", not "(in the document)". The Suggestions panel names it by
  its label.
- `GET /api/v1/orgs/:orgId/attachments/:id/html` answers a wireframe's version with `wireframe: { id, version,
  earlier }`: its wireframe (the id of its first version's attachment), its number and the earlier versions still
  there (not deleted), newest first.
- Only people whose role may edit the document get one (a Commenter's or a Viewer's chat is refused), as with any
  prototype. The kill switch `specs.agent_wireframes` turns the agent's wireframes off; the embeds already in documents
  stay.

## Files on comments

- Under the reply box, **Attach** adds files to your reply: up to 5, each up to 10 MB, images, PDFs and text files
  (`.txt`, `.md`, `.csv`, `.json`, `.log`). The reply is posted first, then its files are attached to it.
- Images show as thumbnails under the comment; a click opens one large, with **Download** below it. Other files show their name
  and size and download.
- Everyone who can read the document sees them. Commenters can attach files to their own comments.
- A text file may be written in UTF-8 or, as Excel saves a CSV file in many countries, in Windows-1252. It is kept as it is. A
  UTF-16 file is refused.

## Files on work items

- The **Attachments** section of a work item lists its files (at most 20), with their size and who attached them.
  Each name downloads the file.
- **Attach file** uploads files; each row shows its progress, and a failed one its reason with Retry or Remove.
- Editors, Admins and Owners (people who may change the item) attach and delete files. Deleting is immediate.

## Files on test cases

- A test case's page has the same **Attachments** section (at most 20 files): screenshots of the
  expected result, test data, logs. The same types and sizes are taken as on a work item.
- People who may change test cases (Editors, Admins and Owners) attach and delete files; everyone who can open the Tests
  tab sees and downloads them. Deleting is immediate.
- Deleting the test case takes its files with it. While the organisation's Tests are turned off (`specs.tests`), the
  section answers "Tests are turned off" and nothing can be attached; a file already there can still be downloaded by
  its link.

## Evidence on test results

- An execution of a test run (TST-3.2: [Test runs](tests.md#test-runs)) takes up to 10 files as evidence of what
  happened: what a work item takes, and screen recordings as MP4 or WebM videos (`.mp4`, `.m4v`, `.webm`) up to
  100 MB, the same limit as a document's videos. QuickTime and AVI films, HTML and SVG are refused.
- Its tester, anyone who may write tests on an execution of nobody, the run's owner and project admins add and delete
  them, while the run is not Completed: once it is, its evidence is locked with its results (409 `run_completed`).
  The uploader may also delete their own file within 24 hours. Everyone who can open the page **Tests** sees and downloads
  them.
- A video is checked by its first bytes: an MP4 must start as an ISO media file (`ftyp` at byte 4, not QuickTime's
  brand), a WebM with an EBML header (`1A 45 DF A3`) whose document type is `webm`. A program or anything else renamed
  to `.webm` or `.mp4` is refused ("This file can't be attached") and deleted.
- Setting the execution back to Untested deletes its evidence at once, and so does deleting the run; the execution's
  history counts its files as they come and go. While the organisation's Tests are turned off (`specs.tests`), nothing
  can be added; a file already there can still be downloaded by its link.
- The list is `GET /api/v1/orgs/:orgId/test-executions/:executionId/attachments`; uploads use the create route above
  with `targetType: "test_execution"`.
- In the web app (TST-3.3) the files are added in **Add result** of the execution panel, with the button, by
  dropping them on the form or by pasting a screenshot; the list says how many of the 10 are used and turns the
  button off at the limit. **Save** waits for the uploads, and **Cancel** deletes the files added in the form. The
  panel shows the files under the result, with their links, to everyone who reads the run.

## Files that prove a control

- A proof of the kind File on a control of a regulation ([controls.md](controls.md#proofs-that-people-add)) takes one file, of the types and sizes a
  work item takes. It proves the control once it was checked.
- People who may edit the project's documents upload and delete it; everyone who reads the project downloads it.
- Deleting the proof takes its file with it, and so does a project that stops using the organisation's list. While the kill switch
  `specs.controls` is off, nothing can be uploaded.
- Uploads use the create route above with `targetType: "control_proof"`.

## Pictures of a program without source

- A screen of a program whose source is lost ([lost-programs.md](lost-programs.md#pictures-and-recordings)) takes up to 100 pictures
  (PNG, JPEG, GIF, WebP, 10 MB) and recordings (MP4, WebM, 100 MB), and no other file. The same picture is kept once for each screen.
- People who may edit the project's documents add and delete them; everyone who reads the project sees them. The web app reminds
  of customer data and paints over what the person covers, before the file is sent.
- Deleting the screen or the program takes them with it. While the kill switch `specs.lost_programs` is off, nothing can be added.
- Uploads use the create route above with `targetType: "program_screen"`.

## What is refused

| What you see | Why |
| --- | --- |
| This file is larger than 10 MB. | The file is over the size limit, and it is no photo that the browser could make smaller. |
| This file can't be attached here. Use an image (PNG, JPEG, GIF or WebP), a PDF or a text file, and check that the file is what its name says. | The type is not allowed (SVG, HTML, video, programs, archives) on a comment, a work item or a test case, or the bytes are not what the name says. An execution's evidence also takes MP4 and WebM videos, checked the same way (a program renamed to `.webm` is refused). |
| A document takes images, HTML prototypes and MP4 or WebM videos of the type they say they are. | A document was given another kind of file (a PDF, a QuickTime film), or a file whose bytes are not what its name says (an HTML file that is binary or UTF-16, a video that is not MP4 or WebM inside). |
| This prototype is larger than 5 MB. / This video is larger than 100 MB. | The prototype or the video (of a document or of an execution's evidence) is over its size limit. |
| This image is too large to show (at most 20,000 pixels a side). | The image's header says it is too wide, too tall or has too many pixels. |
| This file looks like it holds a credential, so it wasn't attached. Remove it and try again. | A key, token or private key was found in a text file or a prototype. The file is deleted. |
| No more files can be attached here. | 5 per comment, 20 per work item or test case, 10 per execution of a test run, 1 per proof of a control, 100 per screen of a program without source, or 200 images, prototypes and videos per document. |
| You've uploaded many files in the last hour. Try again later. | 60 uploads per person an hour. |
| Your organisation's storage has too little space left | The file does not fit into what the organisation's storage quota has left. |
| Uploads are paused for now. Try again later. | An operator turned uploads off (`cloud.uploads`). Images already there still show. |

## Exporting to the repository

When a spec is exported to its repository ([repository.md](repository.md)), each image of its documents is committed
to the spec's `assets/` folder as `assets/<id>-<name>`, and the Markdown in the commit points there, so the picture
shows on GitHub next to the text. The document here keeps its own image addresses. `<name>` keeps only letters,
digits, `.`, `_` and `-`, so a file name can never place the image outside the spec's folder. Importing the commit back
gives the same document, byte for byte. A spec's download (zip) holds the images too.

Prototypes and videos are exported the same way: the embed's line points at `assets/<id>-<name>` in the commit, so the
desktop app opens the file from the repository, and importing the commit back restores the embed as it was. The images,
prototypes and videos of one export add up to at most 100 MB (export fewer specs at once past that). A prototype or a
video added in the repository itself is not imported as a new file: its line stays as written.

An image added in the repository (a file in the spec's `assets/` folder that a document links to, such as
`![Diagram](assets/diagram.png)`) is checked as an upload is when the import is previewed: the preview lists it as new,
or refused with the reason. Applying the import makes it an image of the document, counted toward the organisation's
storage. One that is refused, or past the storage quota, is left out and its link stays as written.
