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
3. **Choose it in a project.** In the project's settings, under **Publishing**, choose the place, and whether **every spec** is
   published or **only chosen specs**. With every spec, what is approved already is published at once.

| | Needs |
| --- | --- |
| Add, check and remove a place | Owner or Admin of the organisation |
| Choose where a project publishes; **Publish**, **Try again** and **Stop publishing** on a spec | Admin or Owner of the project |
| See where a spec is published | everyone who can read the spec |

An organisation has at most 10 places. Several projects can publish to the same one.

## What people read there

**In Confluence**, under the home page of the space:

- one page for the spec, with a table of its documents, their versions, the day of each approval and how many people approved;
- one page for each approved document: requirements or bugfix, design and tasks. Headings, tables, lists, task lists, code and quotes are
  Confluence's own. Mermaid drawings and the pictures of the document are attached as pictures.

A space has each title once. When a title is taken, the page gets the project's key behind it.

**In SharePoint**, one PDF for each approved document, made like [the PDFs that people download](word-and-pdf.md#what-is-in-it).

At the top of each stands the version, the day of the approval, a link back to Nexgile, and "Do not edit here". A link to another
document that is published too leads to its page there; any other link of the project leads to Nexgile, which asks people to sign in. A link to a
document that is published later leads to its page after the next publication.

Comments, suggestions, open questions and people's names are not published. [API contracts](api-contracts.md) are not, either.

## When it is published

- **After an approval**, usually within a minute. It is always the version that was approved, also when somebody typed meanwhile.
- **When a phase is opened again**, its page stays as it is and says "A newer version is being worked on." until the next approval.
- **When a spec is renamed**, its pages get the new title with the next publication. A file keeps its name.
- **When a spec is deleted or a project is archived**, nothing is changed there any more. The pages stay.

The page of the spec in Nexgile says where it is published, with a link to each page, its version, and what is in the way.

## Sources that only some people can read

A document can rest on a file that not everybody may open ([who reads the copies](knowledge.md#who-reads-the-copies)). What the spec
says about it would then be read by everybody who can open the space. So Nexgile does not publish such a spec by itself: its page
says how many of its sources are limited, and an Admin of the project presses **Publish it anyway**, or leaves it. The yes counts for
these sources. When another limited source is added later, Nexgile asks again.

## When something is wrong

| The page says | What to do |
| --- | --- |
| "Somebody deleted a page there." | **Try again** makes a new one. If it was deleted on purpose, press **Stop publishing**. |
| "The account may not write there any more." | Under **Settings, Connections**, press **Check now** on the place. It says what is missing. |
| "It could write in other places too" | Somebody gave the account more rights. Nothing is published until they are taken back. |
| "What it signs in with has ended." | **Replace sign-in** on the place. What was approved meanwhile follows by itself. |
| "Somebody has the file open there.", "It did not answer.", "It asked Nexgile to wait." | Nothing: it is tried again by itself, and the page says when. |
| "A document is too large for a page there." | Confluence takes 5 MB of text. Split the document. |

**Somebody edited a page there.** The next approval writes over it. The history of the page in Confluence, or of the file in SharePoint,
keeps what they wrote.

**A connection to the same space** does not copy these pages back into Nexgile: they are not offered as knowledge, and an agent does not take
them for a source.

## Stopping it

- **One spec:** **Stop publishing** on its page.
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
| `GET`, `PUT /api/v1/orgs/:orgId/spec-projects/:projectId/publishing` | `{ targetId, specs: "all" or "chosen", timeZone }`; the answer has the specs that somebody should look at |
| `GET /api/v1/orgs/:orgId/specs/:specId/publication` | the state, the pages with their versions, and `allowed` |
| `POST …/publication` | **Publish**, **Try again**; `{ acceptLimitedSources }` with the number that the person read. 409 `conflict` with `details.reason`: `no_target`, `nothing_approved`, `sources_changed` |
| `DELETE …/publication` | **Stop publishing** |

These take a session, not an API token. A place is tried at most 60 times an hour in an organisation.

## For operators

- **The publishing** is the job `specs.publish.run`, every 15 seconds. An approval marks the spec as due; the job makes its pages, two
  places at a time and the specs of one place one after the other. A spec is held by one instance for as long as that takes. What
  may pass is tried up to 6 times, later each time. A 429 stops everything to that place for as long as `Retry-After` says.
- **Only what changed is written.** Each page's id and a digest of what was written are stored in `published_pages`; Nexgile changes a page
  only by an id that the document system answered when Nexgile made it. It never looks for a page by its title to write into it.
- **The rights are looked at again** once a day, before the first publication to a place.
- **Look at the specs**, as the organisation: `select spec_id, state, problem, due_at, failures from spec_publications;`. Do not copy titles
  or addresses into a ticket.
- **Metric**: `spec_publications_total{result}`. **Log events**: `specs.published`, `specs.publish_failed`, `specs.publish_waiting`,
  `specs.publish_target_failing`, `specs.publish_target_added`, `specs.publish_target_refused`, `specs.publish_check_failed`, `specs.publish_run`. They
  hold ids, counts and words of ours only.
- **The kill switch** is `specs.publishing` ([kill-switches.md](../runbooks/kill-switches.md#specspublishing)).
- **Try it on your machine**: the local stack has a made-up Confluence and SharePoint ([local-stack.md](../cloud/local-stack.md)).
  `curl http://127.0.0.1:4140/_dev` says under `publisher` which token and space, or which app and folder, to enter.
