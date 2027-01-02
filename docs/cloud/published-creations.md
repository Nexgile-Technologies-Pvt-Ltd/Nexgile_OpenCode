# Published creations

A creation is something that the agent made in a workspace: a page, a document, slides, a table, a small app. **Publish** gives one an address,
`https://<app>/p/<name>`, which shows it from a copy that the platform keeps. The workspace may sleep, or be deleted: the page stays as it is until somebody
publishes the next version, unpublishes it, or its time is over. (SHW-3, behind the operator's switch `cloud.published_creations`.)

To show an app that runs, use a [preview address](previews.md); it needs the workspace. Published pages are for what has to stay.

## In the app

**Publish…** is in the menu **Export** of every creation, in the browser, for whoever may change files in the workspace. It opens
`/o/<organisation>/agents/published/of/<workspace>/<creation>`: the page as others see it, with two cards beside it:

- **Publish:** who opens it (the people of the organisation, named people, or everybody with the link), whether visitors may write into what the creation
  keeps, for how many days, and what was found in it. The button publishes the newest version. The address stays the same from then on, unless somebody
  presses **New address**, which ends the old one at once.
- **Versions:** the last 20 versions that were published. **Back to this** shows an earlier one. Below stand how many people opened the page, when it was
  opened last, and when it ends.

**Unpublish** ends it at once: the address opens nothing any more, also not in a window that shows the page now, and the copies and what visitors wrote are
deleted. Whoever publishes the creation again gets a new address.

**Published pages**, opened with the button on Cowork's first page (`/o/<organisation>/agents/published`), lists one's own pages; administrators see those of everybody
there and can end each. Visitors see the page alone, at `/p/<name>`; whoever may manage it finds a link to its cards there. **Settings, Published pages** has
the rules of the organisation.

## Who may what

| | Publish, change, go back to a version | Unpublish | See it in the list |
| --- | --- | --- | --- |
| The owner and the editors of the workspace (who may change files there) | yes | yes | their own |
| Who published it first | yes, as long as they may change files in the organisation, also when the workspace is gone | yes | yes |
| Administrators | only where they work in the workspace | yes | all |
| Viewers of the workspace | no | no | no: they open its address as everybody else |

A service token publishes nothing, because a page stands for a person.

**Who opens it.** The address holds 128 random bits. For the people of the organisation and for named people it is no key: they sign in, and whoever is in the
organisation and not among the named ones is told whom to ask. With **everybody with the link** whoever has the address opens the page without an account; they
see the name of the organisation, and no name of a person. A name that never was, a page that ended and a page of another organisation are the same "not found".

**How far it opens is asked at each visit,** and never copied anywhere. It is the least of

1. what was chosen for the page;
2. the organisation's rule (**Settings, Published pages**; the usual one is "the people of the organisation"), so everybody with the link has to be allowed first;
3. the [sets of rules](rule-sets.md) that hold for who published it (**Sharing**: "the people of the workspace" lets nobody open a page, because a page has no workspace);
4. for everybody with the link: somebody who stands for it. When who published it leaves the organisation, the page goes on for the people of the organisation alone.

Whoever brings another page to the address, a next version or an earlier one, needs rules that let them publish as far as it opens at that moment. Otherwise they choose fewer people
with it, or ask who published it first.

The [list of networks](address-list.md) holds for visitors without an account, too. A suspended organisation shows nothing.

## What goes out

The runner of the workspace draws the page of the newest version as one document that needs nothing else: pictures, fonts and the look are in it
(`packages/server-core/src/artifacts/published-page.ts`). At most 20 MB. Slides, documents, tables, drawings, code and live pages all have one.
Slides and the frames of a design are pictures that share that room: a deck of 80 slides with photos has smaller ones than a deck of five, and each picture
carries the words of its slide for who cannot see it.

- **Keys:** a page with something in it that looks like a key does not go out. The runner looks in the creation's text and in what it keeps, and the platform
  looks once more in the finished page. The answer says what it looks like and in which line, never the value.
- **Personal data:** email addresses, telephone numbers and the like are counted and shown first; the person ticks that they looked at them.
- **What was looked at is what goes out:** the look has a SHA-256, and `publish` refuses another page than that one.

The page runs in an isolated frame with the same [policy as in the app](files-in-the-browser.md): it reaches no network, no cookie and nothing of the app.
Of `window.nexgile` it has:

| The page calls | On a published page |
| --- | --- |
| `db` | reads what was kept when it was published, and what visitors wrote since. Writing works while **Visitors may write notes** is on |
| `downloads` | a bar in the page asks the visitor before a file is saved |
| `ai` | works only when an administrator allows it for the organisation, the author switches it on for the page, and the visitor is in the organisation. The question counts for who published the page, with their budgets and models; 200 a day for a page |
| `files`, live data of [sources](sources.md), saving itself | `unavailable`: these belong to the workspace. The numbers of a live page are those of the moment in which it was published |

**What visitors write** is kept with the page and not in the workspace. When the next version comes out, what the creation keeps by then takes the place of what
came with the version before; what a visitor wrote, changed or deleted stays as they left it.

## How it is kept

Migration `0750_publications.sql`. The page of each version is an object of the class `published_page` and counts toward the storage of the organisation. The
name in the address is stored as its SHA-256, and encrypted with the organisation's key so that the app can show the address again; visitors' requests carry it in
the body, because paths are written into logs. The rows go into the organisation's export, the files too, and what a person published and wrote into their own.

A page is out for 90 days unless the person chooses fewer or the rule says another number (365 at most), and each change of the days counts from that moment. The
job `publications.sweep` deletes, every five minutes, what is over. The row stays for 30 more days, without its files, rows and people.

The audit log has `publication.published`, `publication.changed`, `publication.ended`, `publication.rows_written` and `publication.rules_changed`. Who opened a
page is counted (each person of the organisation once, except who published it) and told to nobody.

## Routes

[`packages/platform-client/src/schemas/publications.ts`](../../packages/platform-client/src/schemas/publications.ts) has them with their schemas. The runner answers
`publications:make` (draws the page and keeps it for 15 minutes) and `publications:piece` (2 MB of it), asked by platform-api for a person who may; a runner, or an
agent in it, cannot publish. The numbers are in [limits](limits.md).

| Answer | When |
| --- | --- |
| 409 `key_found`, with `keys` | something in it looks like a key |
| 409 `personal_data`, with `personal` | personal data was found and `hasSeenPersonalData` was not sent |
| 409 `changed_meanwhile` | another version, or somebody changed the page |
| 409 `workspace_outdated` | the workspace runs an image from before SHW-3: stop it and start it again |
| 403 `reach` | the rules do not allow the audience |
| 200 `starting`, `asleep` | the workspace wakes up (ask again), or sleeps and the look said `wake: false` |
