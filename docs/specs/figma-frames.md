# Frames in Figma as sources

A requirement often describes a screen that a designer drew in Figma. A frame of that file can be a source of the
requirement (DSI-5): its picture stands beside the requirement, and when the frame changes, the requirement is one of the
[sources to check](sources.md#sources-to-check). Nexgile only reads: it never changes anything in Figma.

## Set it up

1. **Connect Figma.** An Owner or Admin of the organisation adds a connection of the kind **Figma** under **Settings,
   Connections**, with the token of an account that may look at the files. The guide for the person who looks after your
   Figma is [Connect Figma to Nexgile Specs](connect-figma.md).
2. **Add a file to the project.** In the project's settings, open **Figma**, press **Add file** and paste the link of the
   file (**Share, Copy link** in Figma). The link of anything in the file is fine too. Nexgile tries at once whether the
   account sees it.

A project reads frames of at most 20 files.

| | Needs |
| --- | --- |
| Connect Figma, add and remove a file | Owner or Admin of the organisation |
| **Ask now** and **Only frames that are ready for development** | Admin or Owner of the project |
| Add a frame as a source, or take it away | who may [add a source](sources.md#who-may-do-what), with a role on the project |
| See the frames, their pictures and what changed | everyone with a role on the project |

**A person needs no right in Figma to see a frame that is a source.** Whoever adds a file decides so for the people of the
project, and the dialog says it. A person a single document is shared with sees that there is a source, and no picture.

## Show a frame beside a requirement

1. In Figma, select the frame and choose **Copy link to selection**.
2. In Nexgile, put the cursor into the requirement, press **Add source**, choose **A frame in Figma** and paste the link.
   Pasting such a link as the address of a web page chooses the kind by itself.

The frame may be a frame, a section, a group or a component. A link of a whole file or of a page is refused, as is a frame of a
file that the project did not add. Nexgile reads the frame at once; its picture follows within a minute. When Figma lets
Nexgile wait at this moment, the source is added all the same and says until when. Only where [ready frames](#only-frames-that-are-ready-for-development)
alone may be sources, a frame that was not read yet is refused until Figma answers.

In the section **Sources**, the source shows the picture as it was read, the day of the reading, whether the frame is marked as ready for development, a
link that opens it in Figma, and **Download the picture**.

## When a frame changes

Nexgile compares what a person sees in the frame with what the requirement rests on:

| In Figma | Here |
| --- | --- |
| other words, another state of a part (`State: Error`), another component, a part more or less | **The frame changed**, with the difference in words |
| another colour, border, letter or effect; another size or place in the frame by more than 4 pixels | the same |
| the frame moved on its page or was renamed; its layers have other names or another order | nothing |
| a hidden part, a comment, a note for developers, another frame of the file | nothing |
| the change was taken back | the entry goes away by itself |
| the frame was deleted | **The frame is no longer in the file**, with its last picture |

A new drawing of an icon in the same size and the same colour is not seen: Figma does not send the outline of a shape.

On **Sources to check** and in the section **Sources**, the frame stands as it was and as it is now, side by side, with a list of what is different. What a
person can do is the same as with a file: **Still right** (the frame of now becomes the source), **Ask the agent for a change**,
**Reopen and change**, and **Remove the source** for one that is gone. An agent names no frame as a source: once its change is
accepted, press **Still right**, and the entry goes. The bar above the document and the Approve dialog count
it, a policy that blocks on changed sources blocks on it, and the same people are told ([sources.md](sources.md#sources-to-check)).

**When it is seen.** Nexgile asks Figma once a day whether a file changed, and reads its frames only then. **Ask now** in the
project's settings does it within a minute. With a webhook, which the account makes when it may
([connect-figma.md](connect-figma.md#one-right-more-when-figma-should-say-itself-what-changed)), Figma says so itself about half an hour after the
last change; the page then says "Figma tells Nexgile when somebody changed this file."

**When Figma asks Nexgile to wait.** Figma answers only so many questions of an account, by its seat. When it is too many, the file and each
source say until when Nexgile waits, and that later changes are not seen yet. It goes on by itself. If it happens often, give the account a Dev or a Full seat.

## Only frames that are ready for development

With this switch on the project's **Figma** page, only a frame that is marked **Ready for dev** in Figma can become a source, or
one that is marked as completed. The mark must be on the frame itself: one on the section around it does not count. The switch
is off at first. Frames that are sources already stay.

## What the agent does with frames

**Analyze requirements** reads the frames that the document's requirements rest on, and has two more questions
([agent-jobs.md](agent-jobs.md#analyze-requirements)): is there a state in the requirement that no frame shows, such as an empty
list or a refused card, and is there a field or a button in a frame that no requirement names? Each finding names the place
and the frame. An agent in a chat or in an editor reads the same with the tool `read_frames` ([mcp.md](mcp.md#read_frames)): the
texts, the parts and their states, not the picture.

## Taking a file or the connection away

- **Remove** on the file's card stops the reading at once. The frames that requirements show stay, with their pictures, and do not change
  any more; each says that the file is no longer connected. Add the same file again to go on.
- Removing the **connection** asks whether the frames of the files that it reads stay or are deleted. Those of a file that was
  taken off its project before stay until no requirement shows them. A connection that is paused leaves everything as it was.
- Deleting them takes the pictures too, within a day. The sources then have the frame's name and its link only.

## When something is wrong

| The page says | What to do |
| --- | --- |
| "The account of this connection does not see this file" | Share the file with the account in Figma, **can view**. |
| **Not shared** on a file that worked | Somebody took the right away, or the file was deleted. The frames that were read stay. |
| "This is not the link of a frame" | Select the frame itself in Figma and choose **Copy link to selection**. The link of the file has no frame in it. |
| "This project does not read that file yet" | An Owner or Admin of the organisation adds the file in the project's settings, under **Figma**. |
| **Waiting** | Figma asked Nexgile to wait. It goes on by itself at the time it says. |
| "A frame of this file holds too much to be read" | Name a smaller frame inside it. |
| "There is no picture of this version" | Figma made none, it is larger than 20 MiB, or your organisation does not store personal data and the frame shows some ([personal-data.md](personal-data.md)). |

## In a repository

An export writes a frame into `sources.json` with its address only ([repository.md](repository.md#sources)); what it showed stays in
Nexgile. An import takes the address up again when the project reads that file.

## API

| Route | |
| --- | --- |
| `GET /api/v1/orgs/:orgId/spec-projects/:projectId/figma` | the files with their state, when each was asked for and is next, `readyOnly`, and `allowed` (`choose`, `manage`) |
| `POST …/figma/files` | `{ connectionId, link }`: adds a file; `Idempotency-Key`. 409 `conflict` with `details.reason`: `file_closed`, `already_there`, `connection_paused`, `connection_failed`, `wait` with `until`; 422 `limit_reached` |
| `POST …/figma/files/:fileId/ask` | **Ask now**; 30 times an hour a person |
| `DELETE …/figma/files/:fileId` | takes the file off the project |
| `PUT …/figma/settings` | `{ readyOnly }` |
| `GET …/figma/frames/:frameId/versions/:version/picture` | 302 to the picture, an address that works for a few minutes |

These take a session, not an API token. A frame becomes a source with `POST /api/v1/orgs/:orgId/documents/:documentId/sources` and the target `{ "kind": "frame", "link":
"https://www.figma.com/design/…" }`. A refused one is 422 `source_refused` with `details.problem`: `link_invalid`, `figma_file_not_chosen`,
`frame_not_found`, `frame_not_ready`, `frame_not_read`, `frame_too_large`.

## For operators

- **The reading** is the job `specs.figma.read`, every 15 seconds: it takes the files that are due, asks for the version of each
  first, and reads frames only when it moved, 25 in a call. Pictures are fetched 50 in a call, from the address that Figma answers, and stored with us.
  `specs.figma.sweep` deletes once a day what nothing names any more.
- **What Figma answers to an account** depends on its seat; the numbers are in Figma's
  [Rate limits](https://developers.figma.com/docs/rest-api/rate-limits/). A file that did not change costs one call of the
  widest kind. A 429 stops every file of the connection for as long as `Retry-After` says.
- **Look at the files**, as the organisation: `select id, asked_at, due_at, wait_until, failures, problem, hook_heard_at from figma_files;`.
  Do not copy names or keys into a ticket.
- **Metrics**: `figma_reads_total{result}`, `figma_frames_total{result}`, `figma_webhooks_total{result}`. **Log events**: `specs.figma_read`,
  `specs.figma_waiting`, `specs.figma_read_failed`, `specs.figma_webhook`, `specs.figma_message`, `specs.figma_swept`. They hold ids, counts and words of ours only.
- **The kill switch** is `specs.figma_frames` ([kill-switches.md](../runbooks/kill-switches.md#specsfigma_frames)).
- **Try it on your machine**: the local stack has a made-up Figma ([local-stack.md](../cloud/local-stack.md)). `curl
  http://127.0.0.1:4140/_dev` says its token and the links of its frames, and `POST /_dev/frame` changes one. No webhook
  reaches a machine without a public address, so press **Ask now** there.
