# Publish approved specs

Some people who must know what was agreed never open Nexgile: colleagues in other departments, an auditor, the operations team. For them the
approved version of a spec can be read where they read everything else: as pages in one space of Confluence, or as PDFs in one
folder of SharePoint (SRC-17). Each approval changes the same pages. A draft never leaves Nexgile this way.

It is off until an Owner or Admin of the organisation adds a place to publish to and an Admin of a project chooses it.

## Set it up

1. **Get an account that writes in one place only.** Your Confluence or SharePoint administrator makes it:
   [Confluence](connect-confluence.md#publish-approved-specs), [SharePoint](connect-sharepoint.md#publish-approved-specs). It is
   not the account of a connection: that one only reads.
2. **Add the place.** Under **Settings, Connections, Places to publish to**, press **Add a place**. Nexgile signs in, looks for the
   space or folder, and looks where else the account could write. When it could write anywhere else, nothing is saved, and the
   dialog names where.
3. **Choose it in a project.** In the project's settings, under **Publishing**, choose the place, and whether **every approved spec** is
   published or **only chosen specs**. With every spec, what is approved already is published at once. An example beside the choice
   shows the page or the PDF as people will read it. Specs that somebody should look at are listed there, each with the reason.

**A Confluence Data Center that only your own network reaches** goes through a relay, the small program that your IT runs there for
[documents](knowledge.md#your-own-network-through-a-relay) too. This is there where Nexgile has turned the relay on for your organisation.

1. Send your IT the guide: [Publish to a Confluence in your network](connect-relay.md#publish-to-a-confluence-in-your-network). They write the one
   space into the relay's file, with the token of an account that may add pages there. The token stays in that file.
2. [Connect the relay](knowledge.md#your-own-network-through-a-relay), when you have none yet. Its card then lists **Spaces that the relay publishes to**.
3. Press **Add a place**, **Confluence Data Center**, and choose **Through a relay in your network**. Pick the space. There is no address and no token to enter.

From there on everything on this page is the same, with these differences:

- **Where else the account could write** is not asked. The relay changes nothing outside the one space of its file, whatever the account may do.
- **There is no sign-in to replace.** Your IT changes the token in the relay's file, and Nexgile goes on by itself.
- **While the relay is away** approved specs wait. They are published within minutes after it is back.
- **When you remove the relay's connection**, the question names the places behind it. Nothing is published there any more, and the pages stay.

| | Needs |
| --- | --- |
| Add, check and remove a place | Owner or Admin of the organisation |
| Choose where a project publishes; **Publish**, **Try again** and **Stop publishing** on a spec | Admin or Owner of the project |
| See where a spec is published | everyone who can read the spec |

An organisation has at most 10 places. Several projects can publish to the same one.

## What people read there

**In Confluence**, under the home page of the space:

- one page for the spec, with a table of its documents, their versions, the day of each approval and how many people approved;
- one page for each approved document: requirements or bugfix, design and tasks. Headings, tables, lists, code and quotes are
  Confluence's own. A list of tasks is a list whose lines begin with ☐ or ☒, so that nobody ticks a box there. Mermaid drawings and the pictures of the document are attached as pictures.

A space has each title once. When a title is taken, the page gets the project's key behind it.

**In SharePoint**, one PDF for each approved document, made like [the PDFs that people download](word-and-pdf.md#what-is-in-it).

At the top of each stands the version, the day of the approval, a link back to Nexgile, and "Do not edit here". A link to another
document that is published too leads to its page there; any other link of the project leads to Nexgile, which asks people to sign in. A link to a
document that is published later leads to its page after the next publication.

Comments, suggestions, open questions and people's names are not published. The one exception are [signatures](signatures.md): a page
and a PDF show the names of the people who signed the version, because a signature belongs to every form of the text that people read. [API contracts](api-contracts.md) are not, either.

## When it is published

- **After an approval**, usually within a minute. It is always the version that was approved, also when somebody typed meanwhile.
  A phase that was [skipped](approvals.md#phases) has no page: nobody wrote its document.
- **When a phase is opened again**, its page stays as it is and says "A newer version is being worked on." until the next approval.
- **When a spec is renamed**, its pages get the new title with the next publication. A file keeps its name.
- **When a spec is deleted or a project is archived**, nothing is changed there any more. The pages stay.

The page of the spec in Nexgile says where it is published, with a link to each page, its version, and what is in the way.

## Sources that only some people can read

A document can rest on a file that not everybody may open ([who reads the copies](knowledge.md#who-reads-the-copies)). What the spec
says about it would then be read by everybody who can open the space. So Nexgile does not publish such a spec by itself: its page
says how many of its sources are limited, and an Admin of the project presses **Publish it anyway**, or leaves it. The yes counts for
these sources in this place. When another limited source is added later, or the project publishes to another place, Nexgile asks again. Sources that carry a
[confidentiality label](confidentiality-labels.md), and what an agent used and a person sent anyway, count as well
([Text that rests on restricted sources](restricted-sources.md)).

## When something is wrong

| The page says | What to do |
| --- | --- |
| "Somebody deleted a page there." | **Try again** makes a new one. If it was deleted on purpose, press **Stop publishing**. |
| "The account may not write there any more." | Under **Settings, Connections**, press **Check now** on the place. It says what is missing. |
| "It could write in other places too" | Somebody gave the account more rights. Nothing is published until they are taken back. |
| "What it signs in with has ended." | **Replace sign-in** on the place. What was approved meanwhile follows by itself. |
| "The sign-in was refused. Check that you have the newest one." | The same: **Replace sign-in** on the place, by an Admin of the organisation. |
| "Somebody has the file open there.", "It did not answer.", "It asked Nexgile to wait." | Nothing: it is tried again by itself, and the page says when. One that does not answer is asked every hour for about three days. After that, or to have it sooner, press **Check now** on the place: when it answers again, everything that waited is published. |
| "A document is too large for a page there." | Confluence takes 5 MB of text. Split the document. |

**Somebody edited a page there.** In Confluence, what they changed comes back ([below](#when-somebody-edits-a-page-in-confluence)). A
PDF in SharePoint is written over at the next approval; the history of the file keeps what they had.

**A connection to the same space** does not copy these pages back into Nexgile: they are not offered as knowledge, and an agent does not take
them for a source.

## When somebody edits a page in Confluence

A page says "Do not edit here", and people do it all the same: they mend a number where they read it. Nexgile brings what they changed
back to the document, where it can be decided (SRC-18). It looks before each publication and once a day.

- **A change is a suggestion** at its paragraph, line of a list or cell of a table, with the note "Edited in Confluence, by someone in
  Confluence" and a link to the page. Confluence knows who it was; Nexgile does not take the name over. The filter by author does
  not have them: choose the source **Automation**.
- **In an approved document it is a comment** at the paragraph, because people agreed to that text. It says what the page said and what
  it says now. Open the phase again, and the comment becomes a suggestion within a minute. Or resolve it, and the approved text stays.
- **What has no place in the document is one comment on it** that quotes the changes: the paragraph is gone from the document, or somebody
  changed the title, the lines above the text, or the page of the spec.
- **Only text counts.** Bold, panels, moved or split paragraphs, pictures and comments in Confluence bring nothing back.

Until all of it is decided, nothing of the spec is published, and the page of the spec says how many changes wait. Then:

| You | The page in Confluence |
| --- | --- |
| accept the suggestion | keeps what they wrote. The next approval publishes the document with the change in it. |
| reject it, or resolve the comment | goes back to the approved text within a minute |
| accept some and reject others | goes back to the approved text; the next approval brings what you accepted |
| do nothing for 14 days | goes back to the approved text. The suggestions and comments stay in the document. |

When they take their change back in Confluence, the suggestion or comment goes, too. When they make the same change again after you
rejected it, you are asked again.

At most 50 changes of a page become suggestions at once, and 20 get a comment at their paragraph. One more comment quotes 8 of the others, and
says how many there are. A text that looks like a password, a key or personal data that your organisation wants nowhere is not shown in
a comment: it says to look into the history of the page.

The suggestions and comments need a person behind them, whom Nexgile keeps in its records but does not show as their author: whoever chose where the project
publishes, or else who made the project, or an Owner of the organisation.

## Stopping it

- **One spec:** **Stop publishing** on its page. It stays stopped, also in a project that publishes every spec, until somebody
  presses **Publish** there.
- **A project:** choose **Nowhere** in its settings, under **Publishing**.
- **Everything to one place:** remove the place. Nexgile forgets the credential at once.

The pages stay in all three cases. Nexgile never deletes a page there; whoever looks after the space does that.

## API

| Route | |
| --- | --- |
| `GET /api/v1/orgs/:orgId/publish-targets` | the places, each with its state, the last check and how many projects use it |
| `POST …/publish-targets` | adds one; `Idempotency-Key`. 400 with `details[].reason`, such as `writes_elsewhere` with `places`, `place_read_only`, `place_invalid`: nothing is stored |
| `POST …/publish-targets/:targetId/check` | **Check now** |
| `PUT …/publish-targets/:targetId/credential` | another credential, which is tried first |
| `DELETE …/publish-targets/:targetId` | the credential goes, and the projects publish nowhere |
| `GET`, `PUT /api/v1/orgs/:orgId/spec-projects/:projectId/publishing` | `{ targetId, specs: "all" or "chosen", timeZone }`; what is left out stays as it is, `targetId: null` turns it off; the answer has the specs that somebody should look at |
| `GET /api/v1/orgs/:orgId/specs/:specId/publication` | the state, the pages with their versions, and `allowed`. State `edited`: `edits` has how many changes in Confluence wait for a decision (`open`), and until when (`until`) |
| `POST …/publication` | **Publish**, **Try again**; `{ acceptLimitedSources }` with the number that the person read. 409 `conflict` with `details.reason`: `no_target`, `nothing_approved`, `sources_changed` |
| `DELETE …/publication` | **Stop publishing** |

These take a session, not an API token. A place is tried at most 60 times an hour in an organisation.

## For operators

- **The publishing** is the job `specs.publish.run`, every 15 seconds. An approval marks the spec as due; the job makes its pages, two
  places at a time and the specs of one place one after the other. A spec is held by one instance for as long as that takes. What
  may pass is tried up to 6 times, later each time. A system that does not answer is asked up to 78 times, and hourly after the first waits: that is about three days.
  One spec asks for all that are due there, and the others wait for it. A 429 stops everything to that place for as long as `Retry-After` says.
  A check that finds the place well again makes everything due that failed or waits because of it.
- **Only what changed is written.** Each page's id and a digest of what was written are stored in `published_pages`; Nexgile changes a page
  only by an id that the document system answered when Nexgile made it. It never looks for a page by its title to write into it, with one
  exception: what follows.
- **An answer that gets lost** after a page was made (`spec_publications.asked`): before a new page or file is asked for, its name and a digest
  of what it says are noted. When no answer came, the next run looks for that name first. It goes on with the page only if it is in its
  first version and says exactly what was sent, and with the file only if it has as many bytes as were sent. Any other one is somebody
  else's: it stays as it is, and ours gets the project's key.
- **The rights are looked at again** once a day, before the first publication to a place, or before its pages are looked at.
- **What was changed there** (SRC-18): before each publication, and once a day (`look_at`), the job reads the version of each page. When
  it is another one than ours, it reads both versions and compares their text in the file maker's process (60 seconds and 768 MB at most).
  `published_page_edits` has one row for each change, with a hash and the id of its suggestion or comment, and no text. A version with our
  own message ("Version 12 from Specs") is ours, also when its answer never came. A page that somebody changes in the moment that it is written
  is not written: Confluence refuses the second of two versions with the same number, and the job looks again.
- **Look at the specs**, as the organisation: `select spec_id, state, problem, due_at, look_at, failures from spec_publications;`. Do not copy
  titles or addresses into a ticket. In the state `edited`, `due_at` is the end of the 14 days.
- **Metric**: `spec_publications_total{result}`. **Log events**: `specs.published`, `specs.publish_failed`, `specs.publish_waiting`,
  `specs.publish_target_failing`, `specs.published_page_edited`, `specs.published_page_overdue` (written over after 14 days),
  `specs.published_pages_unread` (the daily look failed; it is made again the next day), `specs.publish_target_added`, `specs.publish_target_refused`, `specs.publish_check_failed`, `specs.publish_run`. They
  hold ids, counts and words of ours only.
- **The kill switches** are `specs.publishing` ([kill-switches.md](../runbooks/kill-switches.md#specspublishing)), and
  `specs.published_edits` for what comes back from Confluence alone ([kill-switches.md](../runbooks/kill-switches.md#specspublished_edits)).
- **Try it on your machine**: the local stack has a made-up Confluence and SharePoint ([local-stack.md](../cloud/local-stack.md)).
  `curl http://127.0.0.1:4140/_dev` says under `publisher` which token and space, or which app and folder, to enter.
