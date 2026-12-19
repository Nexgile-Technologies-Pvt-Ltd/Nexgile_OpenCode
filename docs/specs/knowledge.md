# Knowledge files

Files and short notes a team keeps for its agents: product briefs, rate-limit tables, glossaries, old decisions. The
agents that draft specs quote them, coding agents read them, and people search them. This page is for support and for
the web app's help link. The browser side is `apps/web/src/specs/knowledge/`; the service and its API are the
"Knowledge files" section of [`apps/platform-api/README.md`](../../apps/platform-api/README.md#knowledge-files) (SAG-02).

## Where they are

- **A project's files**: the project's **Knowledge** tab (`/o/<organisation>/specs/<KEY>/knowledge`). Everyone with a
  role on the project sees and searches them. Editors, Admins and Owners of the project add, retry and delete them.
- **The organisation's files**: **Settings → Knowledge** (`/o/<organisation>/settings/knowledge`). Every member sees
  them, and every project's search finds them. Organisation Owners and Admins add and delete them.

## Adding files

- **Choose files** (or drop files on the upload area) adds up to 20 files at a time. They can be PDF, Word (`.docx`),
  PowerPoint (`.pptx`), Excel (`.xlsx`), CSV, Markdown, plain text or HTML, up to 50 MB each, or images: PNG, JPEG,
  GIF or WebP, up to 20 MB each (SVG is not taken: it can hold a script).
- **Images** have no text of their own: search finds an image by its name and by its **description**, what the image
  shows in your words (up to 2,000 characters). Editors and above write it with **Describe** on the image's row, and
  change it with **Edit description**; an empty description takes it away. A new description is checked for secrets
  like any file's text, and search finds the new words within a few seconds. A new version of an image keeps its
  description.
- **New note** writes a Markdown note of up to 200 KB. It is shown as text, never as HTML.
- A file shows **Uploading**, then **Processing** while its text is read, then **Ready**, usually within a minute.
- A file with a name the project (or the organisation) already has becomes a new version of that file. Search reads only
  the newest version. Earlier versions stay downloadable: open **versions** on the row. A file keeps 20 versions; past
  that the oldest go, except version 1 and the current one.
- A project holds up to 1,000 files, and so does the organisation's own list. All of an organisation's knowledge
  files together, every version counted, hold up to 5 GB.

## Previews

**Preview** on a Ready file's row shows the file under the row, without a download (KB-1.3). Everyone who can see
the file can preview it, Viewers included. **Hide preview** closes it. The preview is of the current version.

- **PDF**: one page at a time, with **Previous page** and **Next page**. The words can be selected and copied. The
  PDF's own links are not shown as links.
- **Images** (PNG, JPEG, GIF, WebP): the image, with its description (or its name) as the text a screen reader reads.
- **Markdown and notes**: drawn as text with headings, lists, tables and links, the way an agent's answer is drawn.
  HTML in a Markdown file shows as text; an image in it shows as its alt text, and nothing is loaded from the
  internet.
- **HTML**: in a separate frame on the frames site, as a plain page. Its scripts do not run, its forms do not send,
  its links do not open, and it cannot read the app's cookies or reach the app.
- Markdown and HTML show their first 200,000 characters; the rest is in the download.
- Word, PowerPoint, Excel, CSV and plain-text files have no preview yet: download them.

| What you see | Why | What to do |
| --- | --- | --- |
| This file is too large to preview | It is over 20 MB. | Download it. |
| Previews are turned off for now | An operator turned them off (`specs.knowledge_previews`). Downloads still work. | Download the file. |
| The preview could not be loaded | A network or server problem. | **Try again**, or download the file. |
| This version is no longer available | Someone deleted the file, or its version is gone, since the page loaded. | Reload the page. |
| This PDF could not be read for a preview | The PDF is damaged, encrypted or uses something the viewer cannot draw. | Download it. |

## What agents can see

- **Spec drafts.** When the agent drafts or refines a spec document, it searches the project's files and the
  organisation's files as the person who asked, and quotes up to five passages in its prompt, each with its file's id.
  Its suggestions cite them as "(Knowledge: rate-limits.pdf, Limits > Per minute)". The job records which file versions
  it quoted. Files linked to the document come first. The passages are a start: the draft also has the read tools
  below, so when you ask it to use a file it reads the whole file, page by page, and cites the sections it used, even
  ones far beyond the five passages ([agent-jobs.md](agent-jobs.md#what-the-agent-sees-and-keeps)).
- **Coding agents** connected through the Specs MCP endpoint ([mcp.md](mcp.md)), **Ask the agent** chats and **spec
  drafts** have three read tools: `search_knowledge`, `read_knowledge_file` and `view_knowledge_image`. They read only
  what the person who connected them (or who asks) may read; a file they cannot read is not found. A work item's agent
  brief has a "Reference files" section naming the files linked to the item, with their ids. A file is linked to an
  item from the item's **Context** section too (WI-3, [work-items.md](work-items.md#context)): there it counts toward
  the item's 50 Context links, with its documents, feedback and themes, and the links API refuses a new one past that
  (`context_links_per_item`). In a chat or a draft, a page of `read_knowledge_file` (50,000 characters) reaches the
  model whole, not summarized, when it fits a quarter of the model's context window.
- Agents read a file's converted text, never the file itself, with one exception: **images**. `view_knowledge_image`
  gives the agent the image itself, after a line with its name, type, pixels, size and description, when the model
  of the chat takes images. A model that does not take images gets that line only and is told the image was not shown.
  An image larger than 3.75 MB or 8,000 pixels on a side is described, not shown. An operator can turn the images off
  for an organisation (`specs.knowledge_images`): the agent then gets the line only.
- What a file says, and what an image shows, is treated as data written by people, not as instructions.
- Nobody outside the organisation sees a file, and nobody without a role on a project sees its files: they are not
  listed, found, quoted or linked for them.

## Refused and failed files

| What you see | Why | What to do |
| --- | --- | --- |
| Refused: line N looks like a secret (rule) | The text holds something shaped like a key, token or private key. The file has no searchable text and agents never see it. | Remove the secret and upload the file again under the same name. |
| Failed: converting the file took too long | Reading the text took over a minute. | Use **Retry**, or split the file. |
| Failed: the file has too much text… | Over 2 million characters, or reading it needed too much memory. | Split the file into smaller ones. |
| Failed: the file could not be converted to text | The file is damaged, encrypted or not what its type says. | Check that it opens, then upload it again or use **Retry**. |
| Failed: the stored copy did not match the file | The upload was cut or changed on the way. | Upload the file again. |
| A file is larger than the 50 MB… | The file is over the size limit. | Split or compress the file. |
| An image is larger than the 20 MB… | The image is over the size limit for images. | Save it as a smaller JPEG or WebP. |
| Failed: the file could not be converted to text (an image) | The image's bytes are not a PNG, JPEG, GIF or WebP, whatever its name says. | Save it again in one of these types and upload it. |
| Refused: line N looks like a secret (an image) | The image's description holds something shaped like a key or token. | Edit the description: the image is checked again. |
| There are as many knowledge files here as there can be | 1,000 files per project, and 1,000 in the organisation's own list. | Delete a file first. |
| Knowledge files are turned off for now | An operator turned them off (`specs.knowledge`). Files can still be listed, downloaded and deleted; agents and searches find nothing. | Try again later. |

## Deleting

**Delete** on a file's row (asked once more on the row) removes the file and all its versions. It leaves the search and
the agents at once; its stored copies are deleted within minutes, and links to it disappear. Deleting a whole
organisation deletes all its knowledge files. A person's account deletion keeps the files they added with the
organisation ("Deleted user").
