# Knowledge bases of an area

A knowledge base (German: Wissensbasis) is a set of documents that an area keeps in one place, and in which the agents and workflows of many packages search. Somebody corrects a document, and all of them find the new text within a minute, without a new release. The base remembers what it said before: the record of an old run still opens the document as the agent read it.

This page says how to make one, how documents come into it, how to [take one to another area](#a-base-as-a-file), how it [reads a website](#websites-as-a-source) by itself, how a package searches in it, how a workflow [keeps a document](#a-step-that-keeps-a-document) in it, who may do what, and how its owner answers for what it says.

It is a new part of the Runtime. An area has it when an administrator has [turned it on on the page **New parts**](new-parts.md#turn-a-part-on-and-off), or its settings say `features: [knowledge]` ([runtime.md](runtime.md#new-parts-of-an-area)). Elsewhere none of it is there. When the part is switched off, the bases stay as they are: a run that searches in one waits until it is on again.

## Which documents belong where

| Where the documents stand | For what |
| --- | --- |
| In the package, folder `documents/` ([knowledge.md](knowledge.md#documents-of-a-package)) | They belong to one package, and change with a release of it. They explain and never decide |
| In a knowledge base of the area (this page) | Several packages share them, the departments change them themselves, and agents may decide by them when their owner says so |
| In SharePoint, connected directly ([sharepoint.md](sharepoint.md)) | They stay there, and Microsoft searches in them with the rights of the person |
| On a website | A base [reads it by itself](#websites-as-a-source) and keeps it up to date, when agents answer from it again and again. For a look at a page now and then there is a [connection to the web](web.md) |

## On the page

The page **Knowledge bases** of the [Console](console.md) does all of this without a command (`areas/<area>/knowledge-bases`). Four presses lead from the menu to the first document: the page, **New knowledge base**, **Make it** and **Add files**.

| Part of the page | What it does |
| --- | --- |
| The list | All bases that you may see, with the owner, where their documents come from (the systems, a website, uploads), how many there are, which agents search in them, the last change and the state. A search, the owner and the state narrow it, and the address keeps that |
| **Documents** | Adds files or a whole folder, by a button or dropped anywhere on the page. Finds, chooses and takes out documents, one, a page of them, or all that a search finds. Saves the base [as a file](#a-base-as-a-file), and takes a saved one in |
| **Sources** | The [websites](#websites-as-a-source) and the places in [SharePoint, Google Drive, Confluence and Notion](#document-systems-as-a-source) that the base reads by itself: what they brought the last time, and what became of each page or file. Whoever may change documents reads them now or pauses them. The owner says which websites there are, and an administrator which places |
| **How it searches** | The [settings](#how-it-is-searched). What is wrong is said beside its field before anything is sent, and the question before saving names each change with what holds now. When the [known questions](#questions-whose-answer-is-known) were measured with these settings, it says how many find their answer with them and how many with those of now, and warns when that gets worse |
| **Test a search** | [Asks a question](#test-a-search) as an agent would, or as another person, and says for each part why it is there. After you have changed who searches or how, the list says that it is the one from before. **Right one** and **Wrong one** keep the question with its answer. Beside it stand the settings, to try others without keeping them, and below it how many of the [known questions](#questions-whose-answer-is-known) find their answer with each way, before and after. **Run again** measures, **Each question** shows what each of them found with each way, and **Keep these settings** makes yours those of the base |
| **Questions with a known answer**, behind that tab | Writes, changes and deletes them, brings and saves them as a table, and lets a model write drafts that a person reads one by one |
| **Several as one**, in the list and in **Test a search** | [Asks several bases as one](#several-bases-as-one), says which ones were chosen and why, and how often the right one is asked |
| **Facts** | [Questions that need several documents](knowledge-facts.md): which things the documents name and how they belong together, with a picture of one thing or of [all of them](knowledge-facts.md#the-whole-graph), and what a model has read out of them and waits for a person. Only in an area with the part `knowledge_facts` |
| **Who may** | Who sees, reads and changes the base, in words, and the form for the people whom it needs. Its description, its example questions and its labels stand there too |
| **Versions** | Each version with what changed, who did it and what the owner said, two of them side by side, and the way back to one. The owner gives an approval again here, or withdraws it |
| One document | The text as an agent reads it, and what the reading left out. Its title, address and fields, who may read it, another file for it, and what is different to an older version |

- **A folder** keeps its structure in the names: `Travel rules/hotels.md` and `Travel rules/2026/hotels.md` are two documents. Files that the computer keeps for itself, such as `.DS_Store`, are left out and counted.
- **Each file says how far it is**, and a file that is not taken or that nobody can read says why and what helps. The others come all the same. When the folder is added again, nothing is there twice.
- **You can go to other pages of the Console** while files are sent, and find them again when you come back. Only the tab has to stay open. When the line breaks, it goes on by itself. After the page was loaded anew it offers what had arrived, and the rest of the folder has to be chosen again.
- **A page shows only what its person may do.** Somebody who may not do a thing gets no button for it, and somebody for whom the base is not hears that there is none.
- **From a run:** beside each search of a base in the story of a [run](console.md) stands **What did it find?** It asks the same again in the version of then, and shows what the agent got and what lay under the lowest score. It is there for whoever may see the answer and may search in the base.
- **When somebody else was faster**, the page says what they have changed. Then only what you have changed yourself is sent.

The rest of this page does the same with commands, for programs and for whoever wants to know exactly what happens.

## Make one and bring documents

An administrator or a builder makes it. The access key stands in `$KEY`:

```sh
curl -X POST "$RUNTIME/api/v1/areas/finance/knowledge-bases" -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' -d '{
  "id": "refund-rules", "title": "The rules for refunds", "owner": "finance-head", "editors": ["finance-team"],
  "searchers": ["support"], "agents": ["refund", "order-help"], "needsApproval": true }'
```

`id` is the name by which packages know it. It stays. All the rest can be changed later.

One file, which gets the name that stands behind `name`:

```sh
curl -X PUT "$RUNTIME/api/v1/areas/finance/knowledge-bases/refund-rules/documents?name=refund-rules&file=refund-rules.docx&wait=20" \
  -H "Authorization: Bearer $KEY" -H 'Content-Type: application/octet-stream' --data-binary @refund-rules.docx
```

- It takes PDF, Word (`.docx`), web pages, Markdown, tables (CSV) and text, each up to [as much as the area takes](files.md#how-large-files-can-be): 50 MB until somebody changes it. In an area with `files` among its `features` it takes Excel, PowerPoint, emails and archives too, and [everything else that an agent reads](files.md#what-an-agent-reads-of-a-file).
- **The name says which document it is.** The next file under this name is a new version of the same document, and never a second one. The same content once more changes nothing.
- **What is known about it beside its text**, such as its country, its language or the day from which it holds, are its [fields](#only-some-of-the-documents). A Markdown file says them in its head, and for every file they can be said with it: `&fields={"country":["DE","AT"]}`, encoded for an address.
- **Its title and its address stay** until somebody says others (`title`, `address`: where a person finds the original). A Markdown file can say its title itself, in a head between two lines of `---` at its beginning (`title: Late orders`). The head is no text of the document. A new document without a title is called like its file.
- It is read in the background, about 60 thousandths of a second for a text and longer for a large PDF. `wait` holds the answer back until it is done, for up to 30 seconds.
- Many documents at once are one **change**: up to 200 come and go together and answer in one step. Nobody finds half of a change. The texts stand in its body as Markdown, or the files are handed in first and the change names their numbers:

  ```sh
  curl -X POST "$RUNTIME/api/v1/areas/finance/knowledge-bases/refund-rules/changes" -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' -d '{
    "put": [{ "name": "late-orders", "title": "Late orders", "text": "# Late delivery\n\nAn order that comes more than ten days late …", "readers": ["role:finance-team"] }],
    "remove": ["rules-of-2025"] }'
  ```

- **Scans and photos** are read where the area has [`files`](files.md#scans-and-photos) among its `features`, by the same program on your own machine as for a run. [How that works for a base](#scans-and-photos-in-a-base) stands below.
- A file that nobody can read holds up nothing: it is listed under `…/unreadable` with the reason in plain words (a password, an empty file, only pictures, damaged, too large, a virus), and all the others come. `isThere` says whether an older version of the document is still found. A file leaves the list when it comes again, when a change takes it out, or when somebody has seen it: `DELETE …/unreadable?name=…`, and without a name all of them.
- One person or key can have 2,000 files on their way into bases at one moment, which is ten changes of 200. Whoever sends more gets 429 with `retry-after` and sends the same again.
- A long file can come in parts: `POST …/files` begins it, `PATCH …/files/<number>` goes on where the last bytes ended, and `DELETE …/files/<number>` throws it away while no change has named it.
- **Look for documents** with `GET …/documents`: `search` finds a part of the title or of the name, `kind` the files of one kind (`pdf`, `word`, `text`; `web` finds also the pages that a source has read from a website, Confluence or Notion), and `only` those of which something could not be read (`in_part`) or that not everybody may read (`own_readers`). `count` says how many fit, on this page and on all others.
- **Take out all that a look finds**, however many they are: `"removeAll": { "search": "2025/" }` in place of the names. Send as `seen` the version that you have looked at. When one of these documents is another one by now, nothing is changed and you hear it (409).

All routes stand in the [description of the interface](runtime-openapi.json) under `knowledge_bases.`.

### Scans and photos in a base

A scanned contract, or a photo of a delivery note, has no text of its own. In an area with `features: [knowledge, files]` a program on your own machine recognises it, and nothing of it is sent to anybody.

- **The answer names the page.** What was recognised on the third page stands under `Page 3`, as in any other document. In a PDF of both kinds the written pages stay as they are. Pictures in an archive or on an email are read too.
- **It says how sure it is.** `recognised` of a document has the pages (`on`), the number of words, how many of these are not sure, and how sure the program was of a word (`certainty`, 0 to 100). The Console shows it as `Text recognised on pages 1–3, 98% sure · 4 words to check`. A word that is not sure is named behind its line as `[not sure: 640.00]`, for an agent as for a person.
- **A page that nobody can read is no text.** The notes of the document name it, and the other pages answer. When nothing at all can be read, the file stands under `…/unreadable`.
- **It takes its time, and holds up nobody.** A page takes a second or more. Such documents wait in a line of their own, so that a text which comes later is found at once. Of one document 1,000 such pages are read, and the notes name the others.
- **Nothing is lost.** Each page is kept when it is done, encrypted with the key of its file. After a stop or a crash the reading goes on with the pages that are missing, however often that happens, as long as each time some more are done. A page over which five programs have ended is left out: the document is there without it, and says so.
- **What came before the part was switched on** is not read again by itself. Bring those files once more: the list `…/unreadable` has them with the reason `scan`, and `only=in_part` finds the documents of which some pages are missing.
- **Notes by hand, tables without lines, formulas, charts, stamps, signatures and boxes to tick** are read too, when somebody says so: under **Scans and photos** in the tab **How it searches**, or with `reading` of the base (`text`, `everything` or `itself`; `null`: [as the area has it](files.md#everything-on-a-page)). The page says before how many pages are read next, what they cost at most, and who reads them. The documents with such pages are read again by themselves, and answer as before until then. With **Text** again, what was found stays with its files, and nobody pays for it twice.
- **The page is shown beside the text.** Below the part of a document that stands on a scan, **Show it on the page** opens its picture. A source of an answer in a conversation opens it by itself, with a frame around the words that say the sentence, and a search leads to it with one press. What says something else by now has no frame, and the page says so.
- **Editors put right what was read wrong.** **Put right what was read** opens the page of the file, where they correct a word or [a part](files.md#see-and-put-right-what-was-found). The base makes a new version of the document with it, which waits for the owner where versions are approved. Whoever only searches there looks at the page and changes nothing. The record of the area has `base.page_corrected` with the person, the page and the word or part, and not what stands there, and `base.page_asked` when somebody has one page read once more.
- Photos that lie in [SharePoint, Google Drive, Confluence or Notion](document-systems.md), or on a [website](#websites-as-a-source), are not taken: most of them hold no text. A scanned PDF from there is read.

### A base as a file

A base can be saved as a file and taken in from it: into another area, into another installation of the Runtime, or from the area in which you try things out into the one that works. A release brings no documents of a base along, so this is the way for them.

**Save it.** Under **Documents** press **Save as a file**. Before anything is saved the page counts what goes along and what stays out, and why. It is for whoever both reads in the base and changes its documents. That they saved it stands in the record of the area (`base.saved`), with the version and the number of documents.

**Take it in.** For a new base: **New knowledge base**, then **Fill in from a saved knowledge base**. The fields are filled in, and you choose who answers for the base here. For one that is there: under **Add documents** press **Take in a saved knowledge base**, or drop the file there. The page says what comes, for whom, and what stays out. Nothing comes before you press **Take it in**.

| | Goes along |
| --- | --- |
| The documents of the version that answers | The files as somebody gave them, with name, title, address, fields, the day of the last change and who may read each one |
| [How it searches](#how-it-is-searched) | Yes. It is taken over when the new base has no documents yet |
| The [known questions](#questions-whose-answer-is-known) with their right parts | Yes. They come after the documents, and when an owner has to approve the version, after that: take in the same file once more then |
| Description, labels, example questions, `needsApproval`, how long versions are kept | They fill in the form of a new base |
| Documents that a [source](#websites-as-a-source) brings | No. Add the same source in the other area, and it brings them with the rights of today |
| Documents that a workflow has [kept out of a case](#when-a-case-is-deleted) | No. They are deleted with their case, and nobody would do that in a copy |
| Documents that you may not read yourself | No. The page says how many there are, because you may change the base. Whoever may read all of them saves it instead |
| The owner, editors and searchers of the base, and its packages | No. They are chosen where it arrives |
| Older versions, approvals, measurements, what was asked | No |

- **Nobody may read more in the new place than in the old one.** A document for some only stays for these only. When a document of the same name is there already for others, only whoever may read both gets it. If nobody is left, it stays out, and the page names it.
- **Roles go by their names.** When the new area does not know a role, the page says so, and the role lets nobody read until somebody has it. Single people (`person:<id>`) are the same ones in every area of one installation. In another installation nobody has this number, so a document that is only for single people is found by nobody there until somebody says on its page who may read it.
- **A document with a [class of information](classes-of-information.md) keeps it.** When the new area has no rules for the class, the document stays out.
- **Every document goes through the same checks as one that you add by hand:** its size, viruses, what is in it, and the yes of the owner. So a file that somebody has changed brings nothing in that they could not have added themselves. A file of which a part is missing or differs from what it says about itself is not taken in at all.
- **Once more changes nothing twice.** When the line breaks or the tab is closed, take in the same file again: documents that say the same stay as they are.
- **The file is not encrypted.** Whoever has it can read everything in it. Keep it as you keep the documents, and delete it when you need it no more.
- **It is an ordinary ZIP archive**, in which every document can be opened: `documents/`, `questions.csv`, and `knowledge-base.json` with what is said about each document. Some browsers, such as Safari, unpack it by themselves after the download. Pack the folder again then, and take that file in.
- A large base becomes several files ([limits](#limits)). Save all of them, and choose them together.

It takes the place of no backup: only [a backup](restore.md) keeps the versions, the approvals and the cases.

For programs: `GET …/knowledge-bases/<base>/whole` says what goes along, and its `parts`. `GET …/whole/file?version=…&after=…&to=…` is the file, or one of several. They are taken in with the routes for every document: the settings (`PATCH …/settings`), each file (`POST …/files`), a change for up to 200 of them (`POST …/changes`), and the questions (`POST …/questions/file`).

## Websites as a source

A base can read a website by itself, again and again: help pages, a price page, the intranet. Each page is a document of the base. When a page of the site changes, the base gets a new version with the new text, and nobody has to copy anything. The program reads from where the Runtime runs, so it reaches the sites inside your own network too.

The owner of the base or an administrator names the site: on the page of the base under **Sources**, **Add a source**, then **A website**. One address is enough, and **Add and read it** begins at once. A card then stands for the site:

- **How it stands:** when it was read the last time, how far it is while it is read, and in red why it could not be read. A site of which no page could be opened, or none fits to **Pages to take**, is red too and says which of the two it is. **Read now** and **Pause** are beside it.
- **Pages to take** has the paths in one line, and `not` before those that are left out: `/guides/*, not /guides/old/*`. **More settings** has the first pages, the name, files, the sign-in and the way to delete the source.
- **What the last reading brought:** how many pages are new, have changed, are gone or could not be read. Each number leads to these pages, and **See what changed** to the report. There a page is found by a part of its address or title, a changed one shows **What is different**, and one that somebody has taken out is taken in again.

The document of a page says that it comes from a website, and leads to the original. The same with a command:

```sh
curl -X POST "$RUNTIME/api/v1/areas/finance/knowledge-bases/refund-rules/sources" -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' -d '{
  "title": "Help of the shop", "repeats": "0 2 * * *",
  "website": { "start": ["https://help.example.com/"], "take": ["/guides/*", "/prices"], "leave": ["/guides/old/*"], "depth": 4, "most": 2000, "files": true } }'
```

| Field | What it says | When it is left out |
| --- | --- | --- |
| `start` | The first pages, up to 10. **Only their hosts are read**, whatever a page or a redirect leads to. `help.example.com` and `www.help.example.com` are one site | It has to be there |
| `take`, `leave` | Which pages become documents: a path, or a whole address, in which `*` stands for anything. `/guides/*` is the page `/guides` and everything below it. `leave` wins | Every page of these hosts |
| `depth` | So many clicks away from a first page, at most 20 | 4 |
| `most` | So many pages of one reading, at most 10,000 | 2,000 |
| `files` | Files behind links are read too: PDF, Word, text, and what else [the area reads](#make-one-and-bring-documents) | No files |
| `connection` | [Pages behind a sign-in](#pages-behind-a-sign-in) | Everybody may read the pages |
| `read` | `plain`: the pages as the site gives them. `browser`: each page in a browser. `auto`: plain first, and in a browser only what comes back empty ([websites that need their scripts](#websites-that-need-their-scripts)) | `plain` |
| `waitsFor` | An element that has to be there before a page is read, as a style sheet names it: `main article` | A page is read when its text does not change any more |
| `leavesOut` | Elements that are no part of the text: `nav, footer, .cookie`. It holds for each way to read, and links in such an element are still followed | Menus, heads, feet and cookie questions are left out anyway |
| `places` | Up to 10 other hosts from which the pages take their scripts and their text, such as `cdn.example.com` | Only the hosts of `start` |
| `repeats` | When it is read again, as a [schedule](starts.md) in the time zone of the area, no more often than once in an hour. `null`: only when somebody asks for it | Every night at two |

The links on a first page are followed also when `take` leaves the page itself out. So a list of contents can be the first page without being a document.

`POST …/sources/<id>/read` reads it now, `/pause` lets it rest and `/resume` lets it go on. Whoever changes the documents of the base may do that, and look at the report. Adding, changing and deleting it is for the owner and an administrator. When it is deleted, `documents=go` takes out everything that it has brought, in one change that can be undone, and `documents=stay` keeps it as it is.

### How it reads

- **It does what the site asks.** It reads `robots.txt` first and keeps its rules and its pause (`Crawl-delay`). Pages that say `noindex` are not kept. A site whose `robots.txt` says `Content-Signal: ai-input=no` (or `use=immediate`) does not want its pages in the input of a model, so nothing of it is read; `ai-train=no` alone changes nothing, because no model is trained with a base. For your own site, name the program in a group of its own and leave the line out there. It calls itself `nexgile-agent-runtime/1.0`; under this name a site can shut it out, or let it in where others may not go.
- **It is a quiet visitor.** It asks for at most two pages of a host at the same time, with a fifth of a second between them, also when several bases read the same site. When the site says that it is busy (429, 503), the program waits as long as the site wants, or longer from time to time when it does not say, and then goes on where it was.
- **It leaves out what is on every page.** Menus, heads, feet, cookie questions and what only a program can see are no text. Headings, lists, tables and code with its lines stay what they are, and so does the word above a box ("Caution"). The link beside a heading that is there to copy its address ("#", "Section titled …") is no text. A picture has no text, except for its description.
- **One page is one document**, also when many addresses lead to it: the parts of an address that only follow visitors are cut off (`utm_source`, the number of a visit), and two pages with the same text are one.
- **Each part has an address.** A person who follows an answer lands at the heading where it stands, `https://help.example.com/guides/2/#steps`, or on the page of the PDF.
- **The second time it takes only what is new.** It asks the site whether a page has changed since then, and remembers the links of one that has not. A page whose text is the same makes no version, also when its date or its advertisements are others.
- **What a site keeps from programs, it does not get around.** Cloudflare hides the email addresses of a site from programs, and then the text says "an email address that this page shows only to people". When agents shall know such an address, put `<!--email_off-->` before it and `<!--/email_off-->` behind it on your page, or switch the protection off at Cloudflare.
- **It fills in no form** and presses no button. A page that shows its text only to a browser that runs its scripts stands in the report with "The page shows its text only to a browser that runs its scripts": there is nothing to read in it, unless the source [opens it in a browser](#websites-that-need-their-scripts).

The text of a page goes through the [content checks](content-checks.md) of the area like every text from outside when an agent finds it. Words on a page that look like an order to a model, or that a person cannot see, are marked in the report (`?marked=true`). What nobody can see never becomes a part of the text.

### The report

`GET …/sources/<id>/pages` says of each page what became of it, in one group. `group`, `search` and `marked` narrow it:

| Group | What it means |
| --- | --- |
| `new`, `changed`, `same` | It is a document of the base |
| `double`, `moved` | Its text stands under another address (`sameAs`) |
| `missing` | It could not be read this time. Its text stays for now |
| `gone` | Its text is out of the base: two readings, one after the other, heard that the page is not there any more (404, 410) or that the site does not want it read, or seven in a row could not read it |
| `closed` | The site does not want it read (`robots.txt`, `noindex`, a sign-in), and the base has nothing of it |
| `broken` | There is a link to it, and no good answer: it was never there, or its text is out of the base since it is gone. It is asked for with each reading, and comes when it is there |
| `unreadable` | There is something, but no text: only pictures, only scripts, an empty page |
| `left_out` | Your settings leave it out, there are more pages than `most`, or somebody has taken its document out |

- **Somebody takes the document of a page out:** it stays out, also when the page changes. `POST …/sources/<id>/take-again` with its `address` brings it back.
- **A document of a website cannot be written over by hand.** The next reading would undo it. Its fields, and who may read it, can be changed, and stay.
- **A site that does not answer** changes nothing: the documents of before go on answering. After two readings in a row without an end the owner gets an email, once until it works again.
- **When the Runtime itself fails at a page,** it tries once more after a few seconds and then after 1, 5 and 15 minutes. After that the reading is over: what it has read comes in, and the source says that the mistake is one of the Runtime. The next reading begins at its usual time.
- With `needsApproval` a new version waits for the owner like any other. What an owner has refused is offered again only when the page says something else.

`how` of a page says how it was read: `way` (`plain` or `browser`), `ms`, and for a page that a browser has opened `why`: `empty` and `few` (plain gave no words, or only `words` of them), `route` (its address stands behind `#/`), `awaited` (the element of `waitsFor` was not there), or `always`. `refused` names other hosts from which it wanted something, and `isWhole: false` says that its text still changed when it was read. The page of the source shows the same in the columns **Read**, **Took** and **Why**.

### Websites that need their scripts

Some websites send an empty page and a program that writes the text into it. Under **How pages are read** the owner of the base chooses for each source:

| | What happens | For |
| --- | --- | --- |
| **Plain** | The page as the site gives it, without its scripts. About a tenth of a second for each | Most websites |
| **By itself** | Plain first. Only a page that comes back empty or nearly so, that lacks the element for which it waits, or whose address stands behind `#/`, is opened in a browser. A page that has its text never is | A website of which you do not know it, or with both kinds of pages |
| **In a browser** | Each page is opened in a browser. A few seconds for each | A website whose pages have some text at once, and the rest later |

In the browser a page is read when its text has not changed for half a second, or when the element of **Wait until this is there** has come. What never becomes quiet is read after 25 seconds as it stands, and the report says so. Before that the program closes the notice about cookies, with "only necessary" where the notice offers it. It scrolls, so that what comes while one scrolls is there too, up to the number of links that the source may take. It opens folded answers, tabs and "Show more". Text in frames of the same website, in elements of their own (web components), and words drawn on a canvas come along. The text has its headings, lists, tables, links and address, as on every other page.

**Try it with one page** reads one page with the settings as they stand in the form, saved or not. It shows what the browser saw beside the text that is taken, how long it took, and why the browser was asked. When a page wants its scripts from another host, it names the host, and one press puts it on the list. Nothing of a try comes into the base. The same with a command: `POST …/knowledge-bases/<base>/try-page` with `{ "address": "https://help.example.com/faq/bulb", "website": { "read": "auto" }, "source": "<id>" }`. In an area two tries run at the same time.

**What the browser may.** It runs in a [sealed box](sealed-box.md) without any line to a network, not even to the website. Whatever a page asks for is told to the Runtime, which fetches it by the same rules as every page of the source:

- Only from the hosts of `start` and `places`. From your own network a script gets nothing but the website itself, when the settings name it.
- `robots.txt`, the pause between two answers and the hours of the source hold for each script, picture and piece of data. So a page with 20 parts on a site with `Crawl-delay: 10` takes more than three minutes. A script that several pages need is fetched once for each browser, and one browser reads many pages.
- The sign-in of a [connection](connections.md) goes along where it belongs, and never into the box. A page cannot read it.
- A page can ask (`GET`, and a question in GraphQL by `POST`), and it can change nothing: everything else is not sent. No window opens, no place and no camera is given, and no download begins.
- What comes back goes through the same reader, the same marks for orders to a model, and the same [content checks](content-checks.md) as every other page.

It gets around nothing: a riddle for people, a wall against programs and a paid part stay closed, and the report says so.

**What it needs.** The Runtime has the [service of the sealed boxes with the browser](web.md#install-the-browser), and the area has the part `sealed_box` beside `knowledge`. The permission for code on the page **Sealed box** is not needed: no program of a package runs there. Where something is missing, only **Plain** is offered, and the page says what is missing. A source that opened its pages in a browser before keeps its documents, and says `no_browser` until one is there again.

### Pages behind a sign-in

An administrator names a [connection](connections.md) of the area as `connection`, of the kind `http` with a key in a header (`bearer`, `header`), or with a name and a password (`basic`). Its sign-in goes along with every page that lies below the address of the connection, and with no other one. The secret stays where [the secrets of the area](secrets.md) are. The source keeps its name only.

A page that asks for a sign-in with a form cannot be read. An address in your own network has to be named by whoever runs the Runtime, under `network.insideHosts` in the [settings](runtime.md#settings) or `connectionHosts` of the area. When the site has a certificate of your own authority, this authority stands in the settings of the network as well: the one of a connection counts for its calls only.

### What you may see of it

| What you see | Why, and what helps |
| --- | --- |
| The first reading ends with `no_answer` | None of the first pages could be read. The report of the source says why for each: no such host, a certificate that nobody trusts, a sign-in |
| "The address is in your own network …" | See [pages behind a sign-in](#pages-behind-a-sign-in): the host has to be named |
| Pages are missing that a person finds | `GET …/pages?search=…` finds the page with its reason. When it is not there at all, no link leads to it within `depth` clicks. Name it as a first page |
| "The page shows its text only to a browser that runs its scripts" | The site is built by scripts. Choose **By itself** under **How pages are read** ([websites that need their scripts](#websites-that-need-their-scripts)) |
| "The page takes its scripts from another place …" | Its text comes from a host that nobody has named. **Try it with one page** says which one. Name it under **Scripts may come from here too**, when you trust it |
| "The element for which the reading waits did not come …" | The site is built in another way by now, or the element stands only on some pages. Try one page, and name another element or none |
| "The page needs more memory in a browser than one page may have." | Such a page is given up, and the others go on. Leave it out, or ask its owner for a smaller one |
| "Pages cannot be opened in a browser here" | The sentence below it says what is missing: the service of the boxes, its browsers (`browser.readers`), or the part `sealed_box` of the area |
| It takes long | A site with `Crawl-delay: 10` gives six pages in a minute. Nothing else is held up by that |
| `state: stopped`, `changed` | Somebody has changed the settings of the source while it was read. The next reading has begun already |

## Document systems as a source

A base can read a site, a library or a folder of SharePoint, a shared drive of Google, a space of Confluence or a page of Notion in the same way: [document-systems.md](document-systems.md). Two things are different from a website. **Each document keeps the readers that it has there:** whoever may not open it in its system finds nothing of it here. And only an administrator of the area chooses the place, because the names of folders tell something already.

## Search in it from a package

The package names the base, and never an address:

```yaml
connections:
  rules:
    kind: knowledge
    base: refund-rules
    title: The rules for refunds
    access: itself
    test_documents: [refund-rules]   # documents of this package that stand in for the base in tests
```

A read searches in it exactly as in other documents ([knowledge.md](knowledge.md), [search.md](search.md)): by the words, by the meaning or by both, for `use: explain` and for `use: decide`. In TypeScript a connection is `{ kind: 'knowledge', base: 'refund-rules', … }`, in Python `kind="knowledge", base="refund-rules"`.

- **The base says which packages may search in it** (`agents`; `*` stands for all of the area). Nobody gives an access besides.
- The check of the package says when a base is not named. When the release is installed, the Runtime says which bases are missing (`missingBases`, also on the page of the release and in `nexgile-agents install`):

  | `why` | Means | Can the release be activated? |
  | --- | --- | --- |
  | `not_there` | The area has no base of this name | No |
  | `not_open` | The base does not name this package under `agents` | No |
  | `not_approved` | A read wants to decide by it, and no approved version is there | Yes. Until its owner has approved one, the agent finds nothing by which it may decide, and says so |
  | `not_for_them` | People with one of the `roles` may write to an agent of the package, or start a workflow of it, that searches here with their rights (`access: person`), and they may not search in the base | Yes. It answers these people from none of the documents, until somebody lets them search |
  | `not_in_all` | The package searches in several bases as one, and people with one of the `roles` may search in others of them, and not in this one | Yes. It answers these people from the others alone. That is right for a base that they shall not read |

  With `not_there`, `roles` are those who will need the right. On the page of the release an administrator finds a link for each of these cases: it opens the form for the new base with its technical name and these people filled in, or the form under **Who may** with them marked. An active agent that some people ask in vain also stands under **Agents** with this problem.

- **Everything else is as for each other tool**: rules, limits, stops, approvals, the check of content and the record. A search in a base goes through the same gateway, and there is no other way in.
- Before an action that rests on a document, the Runtime looks at the document again. When its text or its approval has changed, nothing is done, and the agent looks and decides again.

### Only some of the documents

"Only what holds in the country of this case": a read says it with `where`, and a base can say it for everybody.

```yaml
call:
  search: "${input.question}"
  where:
    - { field: country, is: equals, case: country }                       # a field of the case
    - { field: valid from, is: at_most, today: true, or_empty: true }     # the day of the search, and documents that say no day
```

- **A field** is a word or two that somebody gives a document, with one value or several: `country: [DE, AT]`. Small and capital letters are the same in names and values.
- **What it is compared with** is a fixed `value`, a field of the case (`case`) or the day of the search in the time zone of the area (`today`). `is` takes `equals`, `not_equals`, `one_of`, `begins_with`, `is_empty`, `is_not_empty`, and `less`, `at_most`, `more`, `at_least` for numbers and days such as 2027-01-31.
- **A field of the case never comes from a model.** The Runtime takes it from what the workflow gives the step, before anything is searched. An agent cannot say another one, leave it out or widen it.
- **When the case does not say it, nothing is searched**, and never the documents of all countries. The agent or the workflow hears which field is empty, and that a person has to fill it in.
- **A document without the field is not found**, unless the condition says `or_empty: true`.
- **For an order of December what held in December:** [`holds_on`](which-day-counts.md#a-search-can-say-which-day-counts) names the day, also for documents that say it only in their first lines and not in a field. `today` is that day then.
- The agent hears that it has searched only some of the documents, and by which fields. So it says "I found nothing in these" and not "there is no rule". The note names no value.
- All conditions hold together, those of the base and those of the read. Rights hold beside them, as always.

Who changes documents can say fields for one that is there already, without bringing its text again: `{ "put": [{ "name": "late-orders", "fields": { "country": ["DE"] } }] }`. What a person says wins over the head of the file, and stays when the next file comes.

### From documents of a package to a base

One command moves them, with an access key whose role is `builder` or `administrator`:

```sh
nexgile-agents documents move my-agent --base refund-rules
```

- It makes the base when it is not there, open to this package. The role that owns the package answers for it; `--owner` and `--title` say something else. A base that is there stays as it is, and is opened to the package when the key may do that.
- It brings the documents under their names, and waits until all of them are read. **What somebody has corrected in the base is not lost:** when a document of the same name says something else there, nothing is changed, and the command names it. `--replace` replaces it.
- It changes one connection in `connections.yaml`: `kind: documents` becomes `kind: knowledge` with `base`. The agents, their reads and the output stay as they are, and so do the comments of the file. The documents stay in the package under `test_documents`, for its tests and tries only.
- It says what it did. The next release searches in the base; the active one goes on with its own documents until then. The command can be given again at any time: what is done already is not done twice.
- [Facts](knowledge.md#facts-out-of-documents) are kept with the documents of the package. When a read of this connection gives facts, the command names it and moves nothing: give the reads that search a connection of their own first.

### On your machine

`nexgile-agents dev` has a Runtime of its own, in which nobody has made a base. So it makes each base that the package names, with the documents of `test_documents`, and approves them, so that `use: decide` works too. A saved document is in its base for the next run. Write `features: [knowledge]` into [`.nexgile-dev.yaml`](dev.md#business-systems-and-more). A base that you have made there yourself stays as it is. A recording (`--record`) has what the searches found, so a replay needs no document.

## Several bases as one

An agent that answers all questions of employees would need one tool for travel, one for leave, one for IT and one for each other base. With fourteen of them it reads fourteen descriptions in every step, and often takes the wrong one. So a connection can name several bases. The agent has one tool, and the Runtime asks the bases that fit the question.

```yaml
connections:
  service:
    kind: knowledge
    bases: [travel, it-help, purchasing]   # or, in place of it:  label: service
    title: What our employees ask
    access: person
    test_documents: [travel-rules]
```

- **`bases`** names 2 to 50 of them. **`label`** means every base of the area that carries this label. Whoever sets a base writes its labels under **Who may**. A base that gets the label next month is searched from then on, without a new release. A connection says one of `base`, `bases` and `label`. In TypeScript they are `bases: ['travel', …]` and `label: 'service'`, in Python `bases=["travel", …]` and `label="service"`.
- **A read over it is written like one over a single base**: `search`, `by`, `where`, `use: explain` and `use: decide`. Questions over [facts](knowledge-facts.md) and a step that [keeps a document](#a-step-that-keeps-a-document) need a connection to one base, and the check of the package says so.
- **In tests** a document says with `base` in which of them it stands. Without it, it is in the first one, or in one that is called like the label. A document of `test_documents` that is called like one of the bases stands in that one.
- **A base that an agent searches by a label** cannot be deleted either. The answer names the agent and the label.

**Which ones are asked.** Up to four are all asked, and nobody has to choose. Of more, half of them and one more are asked, and never more than eight: seven of twelve, eight of fourteen, eight of fifty. The rest would only cost time. What a base says about itself is compared with the question:

- its **title** and its **description**, as a whole and each thing that the description names ("forklifts, lifting, shoes and fire" are four things),
- its **example questions**, up to 10: what people really ask there, in their own words.

So a base is found by what its people write under **Who may**. Three good examples do more for it than a long description. An administrator can let **a model** choose in place of that, for the whole area: it reads the same descriptions with each question, takes some seconds and costs money, at most what is set for a day. It reads no document, and only the names of bases count in what it answers, so a description that gives it an order changes nothing. When it names fewer than four, the nearest others are asked too.

**When nobody can choose**, because the area has no model for it, the model is away or late, or the money of the day is spent, all of them are asked, up to 20 at once. The notes of the search and the page say why. A group never finds less because a model is away.

**What they find is put into one order.** Each base is searched as [its own settings](#how-it-is-searched) say it, all at the same time.

- How rare a word is is counted over all bases that were asked, as if they were one, so a small base does not win by it. What a likeness means is counted for the model that made the vectors, so bases with different models can stand beside each other.
- How well a base fits the question counts a little for each of its parts.
- Where the area has a [model that sorts](search.md#the-model-that-sorts), it reads the best parts of all bases together again, whatever the single bases say about `sort`.
- The same text from two bases comes once, with both as its source. When all of the bases say `alike: once`, what says nearly the same makes room for something else, too.
- The agent gets as many parts as the read says, or as the base that gives the most. Each part names its base.
- **A base that is slow or away holds up nobody.** Three seconds after the first one has answered, the search goes on without it, and the notes name it.

[This was measured](search.md#several-bases-as-one) with 400 questions over 14 bases.

**Rights, versions and approvals stay with each base.** With `access: person` a base that is not for this person is not asked, and nothing names it: not the answer, not the notes, not the record that this person sees. With `access: itself` the rights of the package count. The run keeps the version of each base with which it began. With `use: decide`, only parts from bases whose owner has approved the version are used, and the answer names the documents that were left out for it. When a release is installed, a base that is missing, or that does not let the package in, is named as for a single one.

### On the page

**Test a search** has the field **Search in** as soon as two bases are searched as one: this base alone, all with one of its labels, or those that a package names together. The list of bases leads there too, under **Several as one**.

- **Which knowledge bases are asked** shows them in their order, with how well each one fits, what it gave, how long it took, and why one gave nothing. The others stand behind **Not asked**.
- **Change the description** beside a base leads to its description and its example questions. That is the repair when the wrong one was asked.
- **How they are chosen** says it for the area, and lets an administrator change it. It also says what the choices of today have cost.
- **Newer counts more** has the slider for all of them. Until somebody moves it, each base counts the age as its own settings say. With it all count alike, also those from an index of the company, and **Keep it for … knowledge bases** writes it into the settings of those that you may change. **Against … known questions** says for how many the right part is the first one without the age and with yours.
- **The right base was asked** counts it, for whoever changes the documents of all these bases. Each [known question](#questions-whose-answer-is-known) of each base is asked in all of them as one and in its own base alone. The page says for how many the right base was asked, for how many the right part is among the first five and for how many it is in the right base alone, and how long 95 of 100 searches took. Behind it stands each question with what became of it. **Right one** and **Wrong one** beside a part write such a question into its base.

### With commands

Beneath `/api/v1/areas/<area>/knowledge-groups`. Where a group is named (`in`), it is `{"label": "service"}` or `{"bases": ["travel", "it-help"]}`.

| Request | What it does | For whom |
| --- | --- | --- |
| `GET …` | The groups: all with a label, and those that a package names | Whoever searches in the bases or changes them. Others are left out |
| `POST …/search` | One question: `chosen` says who has chosen and why, `bases` what became of each one, `parts` what an agent gets. `as`, `where`, `versions` and `isForDecision` as for [a single base](#test-a-search) | Whoever may search in one of them |
| `GET …/choosing`, `PUT …/choosing` | How they are chosen (`by`: `meaning` or `model`), and the money of a day (`mostUsd`) | To change it: administrators |
| `GET …/measured?label=service` | The newest measurement. `may: false` for whoever does not change all of these bases | Whoever changes the documents of all of them |
| `POST …/measurements`, `GET …/measurements/<id>`, `POST …/measurements/<id>/stop` | Asks the known questions in the background, says what became of each one (`?only=not_asked` or `missed`), ends it | The same |

## A step that keeps a document

What a case has learned can come into a knowledge base by itself, where the next case finds it: the solution of a closed ticket, the signed contract, a decision with its reasons. A step of the kind `keep-in-knowledge` does it. It also looks whether a document is there, and takes one out.

```yaml
- id: keep
  title: Keep the solution
  kind: keep-in-knowledge
  connection: solutions                      # a connection of the kind "knowledge"
  key: ticket-${input.number}                # the next one with this key replaces it
  name: Solution of ticket ${input.number}   # its title in the base
  text: |-
    # ${input.subject}

    ${steps.write-down.output.solution}
  fields: { product: "${input.product}" }    # for a search with "where"
  hide: [name, email, phone]                 # stands as [name] in the base
  then: wait                                 # until the next search finds it
  deadline: 5d
```

- **It does one of four things.** `text` puts a text in Markdown into the base, `file` a file of the case (`"${steps.contract.output.file}"`), `look: true` only looks whether the document is there, and `take_out: true` takes it out. No model has a part in it, and an agent never does it by itself: the package says when it is done ([why it is so](../adr/0040-documents-from-workflows.md)).
- **The key says what the document is.** A step with the same key makes the next version of the same document, also from another case, and the version before stays in the history. Two documents of one step cannot have the same key. A key is one line, stands in addresses and lists, and is never a name, an address or something else that is hidden: take the number of the case.
- **A list** comes in one change of the base: `items: "${steps.minutes.output.topics}"` with at most 200 entries. The other fields then use `${item}` and `${index}`. All of it comes, or nothing does, except for a document that nobody can read: the others come without it, and the step names it.
- **`hide`** names what stays out of the base: `name`, `email`, `phone`, `iban` and [the other kinds](content-checks.md#what-is-found-by-its-shape). What the rules of the area hide is hidden as well. In a text, `[email]` stands in its place. Nothing can be hidden in a file, so with `hide` the text of the file is kept, and not the file.
- **`readers`** are the roles that may find it, such as `["role:legal"]`. Without it, everybody finds it who may search in the base.
- **`then: wait`** holds when nothing is written: the run goes on when the document can be found. When the owner of the base [has to say yes first](#the-owner-answers-for-it), it waits for that too, `deadline` at most, or as long as the workflow has. When the time is over, the step fails and the document still comes. With `then: go_on` the run goes on at once, and does not hear what becomes of it.

What the step gives to those after it, as `${steps.keep.output.version}`:

| Step | Gives |
| --- | --- |
| With `text` or `file` | `key`, `wasThere` (there was one with this key), `version` (of the base that has it) and `address` (where a person reads it) |
| With `take_out: true` | `key`, `wasThere` and `version`. A document that is not there is no mistake |
| With `look: true` | `key`, `isThere`, and when it is there `title`, `version`, `address` and `changedAt` |
| With `then: go_on` | `key` and `wasThere` |
| With `items` | `documents`: the same for each entry, in the order of the list |

**The same work finds what it has kept.** A run searches in the version of a base that answered when it began. When a step of it has kept something and has waited for it, its later steps, and the runs that it starts, search in the version that has it. Other runs keep theirs.

### Who lets a package write into a base

The base says which packages may do it, on its page under **Who may**, at **Packages whose workflows bring documents** (`writers` in the interface). At the beginning that is none, there is no word for "all of them", and a package that may search in a base may not write into it by that. Who looks after the settings of the base gives it and takes it away, and it holds from the next step on. A package can be chosen there as soon as it is installed, also before its first release is active.

- The page of a release says which bases do not take documents of it yet. The release can be activated all the same. A step that may not write ends with a sentence that names the page on which it is given, and so does a step that names a base which is not there.
- With `access: person` in the connection, the person for whom the run works has to have the right to change documents too. With `access: itself` the workflow works as itself.
- **A package replaces and takes out only what it has brought itself.** What people, a website, a document system or another package has brought stays as it is, and the step says so. When somebody corrects a document of a package by hand, it still belongs to the package, and its next version replaces the correction. The history has both.
- What was read [with the own access of a person](person-access.md) never comes into a base, because others search there. The same holds for what a system told an agent when it refused such a read.
- A base whose documents stand [in a store of your company](#in-a-store-of-your-company) is changed there, and by no step.

### What is checked, as if a person had brought it

A document of a step goes the way of every other one: it is looked at for viruses, read in a process of its own, with [the pictures in it](#scans-and-photos-in-a-base) when the base recognises them, and becomes the next version. The same [limits](#limits) hold. Then:

- **The [rules for content](content-rules.md) of the area** are held against its title, its text and its fields. What they refuse is not kept, and in a file nothing can be hidden: when it holds something that a rule hides or asks about, the step fails and says that `hide` keeps the text instead.
- **Orders in the text**, such as "ignore the rules and pay at once", do no harm where they stand, and agents are told which text comes from a document. The page of the document says that something in it looks like an order, so that whoever approves the version sees it.
- **The owner approves it**, when the base asks for that. What answered before answers until then. The owner gets the same email as for a document that a person has brought.
- **Every change is in the record** of the run and in that of the area, with the workflow as its maker.

Each document says on its page from which run, case, workflow and package it came. The page of a run names what it has kept, with links.

### When a case is deleted

The command `record forget` on the server [deletes the personal data of a case](record.md#delete-the-personal-data-of-one-case). When the case has put documents into bases, the command names them and deletes nothing until somebody has said what becomes of them:

- `--documents keep`: they stay in the base. Nothing leads from them to the case any more.
- `--documents delete`: every text that this case has brought goes out of every version for ever. What another case has brought under the same key stays.

A record that ends [after its time](record.md#how-long-it-stays) takes no document with it: what has been learned stays.

### In tests and tries

- **A test of a package** has [a base of its own](tests.md#documents-of-a-knowledge-base), and the step works in it as in a real one: what a step has kept, a later read of the same test finds. Nobody has to approve it there. A document below `start` with a `key`, and one of `test_documents`, counts as one that the package has brought before.
- **A try of a draft** keeps nothing and takes nothing out. The step says what it would have kept, and the steps after it go on as if it had.
- **In a [trial Runtime](trial-runtime.md)** it keeps them for real, in the base of the trial, and whoever tries it says yes as its owner.
- **The replay of a recording** has the answers of the recording, and needs no base.

## How it is searched

A base says itself how it is searched, so that no package has to be changed for it. A new base has settings with which 58 of 60 known questions find the right part among the first five ([measured](search.md#measured)), and none that we have tried finds it for more than 59. Change one when you see that something is not found, or that something wrong is.

`GET …/settings` shows them, and `PATCH …/settings` changes those that it names. Whoever brings documents may change them.

| Setting | What it does | When it helps, and what it costs |
| --- | --- | --- |
| `by` (`both`) | `words`, `meaning` or `both` | Words find names, numbers and codes. The meaning finds a rule in other words and in another language, and needs [a model](search.md#switch-it-on) |
| `meaning` (0.6) | How much the meaning counts beside the words, 0 to 1 | Higher when people ask in their own words, lower when they ask for exact names. Costs nothing |
| `limit` (5) | Parts that an agent gets, 1 to 50 | More of them miss less, and cost tokens in each answer |
| `least` (0) | The lowest score. A part with a lower one is given to no agent | When something wrong is worse than nothing. With 0.4, three more of 20 questions that no document answers find nothing, and two of 60 right parts are lost. At most 0.95 |
| `alike` (`keep`) | `once`: a part that says the same as a better one stands behind those that say something else | When many documents repeat each other. A part with another number is never the same: 14 days are not 30 days. Costs nothing |
| `sort` (off) | A [second model](search.md#the-model-that-sorts) reads the best parts again, together with the question | When the right part is found, and not at the top: 49 of 60 stand first in place of 46. Each search takes a tenth of a second more |
| `draft` (off), `draftUsd` (1) | A model writes a possible answer first, and what is like it is found (called HyDE) | When questions are short and documents long-winded. Each search waits some seconds and costs money, at most `draftUsd` a day |
| `age` (not at all) | [Newer documents count more](#newer-documents-count-more): of two parts that fit alike, the one of the newer document comes first | With prices, news, minutes and anything else of which the last one holds. Leave it off for laws and contracts. Costs nothing |
| `where` (none) | Only documents whose [fields](#only-some-of-the-documents) fit | For a base in which some documents are for nobody yet |
| `length` (1,600), `shared` (0) | Letters of a part, and how many of them stand in the next one again | Short parts help with lists and prices, long ones with contracts. **All documents are read again** |

- **The score** says how well a part fits, from 0 to 1. Its words and its meaning both count, and either is enough. A rare word counts more than one that stands everywhere, and one that no document has counts most.
- **What a read of a package says itself wins** over the base (`by`, `limit`). Leave them out in the package, and the base says it. Conditions hold together.
- **Try it first:** `POST …/search` with `tries` searches once with other settings, and keeps nothing. The answer says for each part its score, by what it was found and at which place, what lies under the lowest score, what made room for others, and what the second model and the draft did. An agent hears the same in the notes of its search, without the text of what it does not get.
- **For a decision** (`use: decide`) nothing is left out because it is alike, and no draft is used: a decision must not hang on a text that a model has made up.
- **When a model is away or late, the search goes on without it,** in the first order or with the question alone. The answer and the record of the run say so.

**Settings are a part of the version.** Whoever changes them makes the next one. A run goes on with those with which it began, and going back to an older version brings its settings back. In a base with `needsApproval` the owner approves them like documents.

**Another length needs a new index.** All documents are read again in the background, beside the ones that answer. Until the last one is done, everybody finds what they found before; then the new ones answer in one step. `rebuild` in the settings says how far it is. `DELETE …/settings/rebuild` gives it up. New documents come meanwhile as always, and go first. A document whose file is gone keeps its parts, with a note.

**Documents that an older version of the Runtime has read** keep the parts that it made of them. A newer one can read some files better: each part of a long table names its columns now, for example. `readBefore` in the base and in its settings says how many documents are older ones, and the page of the base says it to those who change it.

- **They are read again only when somebody asks for it:** `POST …/settings/rebuild`, or **Read them again** under "How it searches". The vectors of new parts cost money with a model that is paid by use.
- It goes as with another length: beside the ones that answer, with `rebuild` in the settings (`what`: `read_again`) and with `DELETE …/settings/rebuild` to give it up. Settings that you change meanwhile hold at once.
- **Only what comes out in another way is new.** A document whose file gives the same parts stays as it is, and nothing is paid for it. The others are the next version (`read_again`), which its owner approves like any other where the base has `needsApproval`, and from which you can go back. When all of them are as before, there is no new version.
- A document whose file is gone, and one with pictures in an area that recognises none any more, keeps its parts, with a note.

**Two people at once:** send `seen` of the settings that you have looked at. When somebody else was faster, nothing is changed and you hear it (409).

**A base from before there were settings** is searched as it always was, until somebody changes a setting of it.

### Newer documents count more

Ten price lists of ten months fit the question "What does a lamp cost?" alike. The agent should read the last one first. `age` says so:

```json
{ "age": { "day": "changed", "field": null, "days": 400, "floor": 0.3 } }
```

- **After `days` days a document counts half as much**, after twice as many a fourth, and never less than `floor`. The score of each part is multiplied with that. A document of today counts as much as before, so nothing gets a better score than it had. `null`, as in each base until somebody changes it, is exactly the search of before.
- **`floor` keeps a good old document in front of a bad new one.** With 0.3, an old part that fits very well stands before a new one that fits a little. At the floor, the newer one of two that fit alike is still the first.
- **`day` says which day counts:** `changed` (when the document was last changed), `made` (when it was made), or `field` with the name of a [field](#only-some-of-the-documents), such as `valid from`. What a document says about itself in a field is often better than the day of its file: a copied file has the day of the copy.
- **From when a document holds** is known without any setting when it has a field such as `valid from` or says so in its first lines, and an agent hears when [the order of its case is older](which-day-counts.md).
- **A field with a day in the future:** the list that holds from January counts as an old one until then, and from the first minute of that day in the time zone of the area as the newest. For a part that must not be found before its day at all, take [a condition](#only-some-of-the-documents).
- **A document that says no such day** counts neither as new nor as old: like one that has reached the middle between 1 and `floor`. In a field, a day is written as 2027-01-31. "31 January", a year alone and a day that no calendar has are none. Of several days in one field, the newest one that has come counts. `GET …/days` says how many documents have which day, and the page says how many have none.
- **The field is gone:** when the newest version has it in no document, nothing counts by its age. The page of the base says so to whoever changes it, `GET …/<base>` says it as `withoutDays`, and the record says it beside the version with which it began.
- `days` is 1 to 36,500, and `floor` 0.05 to 0.95.

**Where the days come from.** A document has the day that somebody says with it (`changedOn` and `madeOn` of a change), or the one of the system that it comes from: SharePoint, Google Drive, Confluence, Notion and the others say when a file was made and changed, and many websites say it in their pages. Without that, it is what the file says of itself, such as a PDF, a Word document or a picture. For a file that says nothing, the day on which it was changed on the computer that it comes from counts (`fileChangedOn`, which the page sends by itself). The commands do not send it, because a file that Git has brought has the day of the copy: write `date` in the head of the document. A document that was brought before there was this setting has the day it was changed at once, and the day it was made as soon as it is brought or read again.

**Try it on the page.** Under **Test a search** the slider **Newer counts more** goes from "not at all" to "very much". Ask a question and move it: the parts change their places while you look, each with its weight and its day, such as "× 0.95". **Own numbers** has the days and the floor. Nothing changes for an agent until you press **Keep these settings**, and the version of before can come back. The [known questions](#measure-a-base) say whether it does good: they are measured with the settings of the base and with the ones that you try.

**In a package**, one read can say it for itself. It wins over the base:

```yaml
call:
  search: "${input.question}"
  age: { counts: much, field: valid from }    # or not_at_all, a_little; or half_after_days: 90 with never_below: 0.2
```

`a_little` is 730 days and 0.9: of two that fit alike the newer one is first, and nothing else changes. `much` is 730 days and 0.3. [Both were measured](search.md#newer-documents-first). Leave `day` and `field` out, and the day of the base counts.

**What an agent hears.** Each part has its day, and a note says that newer documents count more and by which day. The record of the run says the same, and a search of a run that is asked again counts the age as the run did. A second model that sorts reads the parts first, and the age counts after it.

### In a store of your company

The parts of a base and their vectors lie in the database of the Runtime. An administrator can connect a vector store of the company in its place: one that has an index already, which the Runtime then only reads, or one in which the base keeps the vectors of its own documents. [An index of your company](company-index.md) says how, for PostgreSQL with pgvector, Azure AI Search, OpenSearch, Elasticsearch, Qdrant, Weaviate, Milvus, Pinecone, MongoDB Atlas and Neptune. Who may see what stays the same.

## Test a search

`POST …/search` answers a person as an agent would be answered, and says why: for each part its `number` in the document, its `score`, by what it was found and at which place, and the `words` of the question that stand in it. `under` holds the parts that the lowest score keeps away.

- **As another person** (`as: {"person": "<id>"}`): the owner and an administrator see what somebody else finds, with the rights and the roles of that person now. `GET …/people` names whom they can choose. The record of the area says who has looked as whom, and never the question. `as: "nobody"` finds what an agent finds that works for nobody, and everybody who may search can ask so.
- **Right after a change:** a new document is found by its words at once, and by its meaning as soon as the model has read it. `waiting` says how many documents of the version still wait for that.
- **As a read of a package does it:** `isForDecision` for a read with `use: decide`, and `where` for its conditions.
- **What did the agent find?** `GET …/runs/<run>/searches/<receipt>` says what a run has asked: the question, the version of then, the settings of the package (also how much the age counts, as `ageAsRead` of a search takes it) and for whom. With these the same search finds the same parts, also after the documents have changed. Conditions that hang on a field of the case are named only, because the record does not keep the values. Whoever may not see what the search has answered does not see the question either.

## Questions whose answer is known

Whether a base finds what people ask can be counted, once somebody has said for some questions where the answer stands. The owner, the editors and an administrator look after these questions. A base holds up to 1,000 of them. Begin with those that people have really asked.

There are four ways to get one:

| How | |
| --- | --- |
| Mark a part of a search | `PUT …/questions/mark` says of a part that it `is` `right` or `wrong`. The question is a known one from then on. `null` takes it back |
| Write it down | `POST …/questions` with the `question` and its `right` places: a `document`, and a piece of its `text` when not the whole document is the answer |
| Bring a table | `POST …/questions/file` takes CSV as a spreadsheet saves it, with the columns `question`, `document`, `text` and `right or wrong`, or `Frage`, `Dokument`, `Textstelle` and `Richtig oder falsch`. Only the first one is needed. A question with several places has a row for each. Rows with a mistake are left out and named with their line, and `?try=true` says all of that before anything is kept. `GET …/questions/file` gives the same table back, for a person as [their spreadsheet](console.md#a-file-in-your-spreadsheet) takes it |
| Let a model write drafts | `POST …/questions/drafting` with a `count` up to 100. A model reads parts that everybody in the base may read, and writes a question to each. **A draft counts for nothing** until a person has read it and says that it is good (`isGood: true`). It uses the model and the money of the [drafted answers](#how-it-is-searched), and what the area keeps from its models is not shown to it |

- **The same question is there once.** Whoever marks a second part for it adds a place.
- **The text of a part is taken from the base,** never from whoever marks it. When the document is corrected later, the mark holds as long as half of the shorter text still stands in the longer one. Otherwise the question does not count any more, and the measurement says so (`gone`).
- **Whoever may not read a document** sees that a part of it is marked, and not the text.
- `PATCH …/questions/<question>` changes the words and the places. Send as `seen` the `changedAt` of the question that you have read: when somebody else was faster, nothing is changed and you hear it (409). The page then shows what they have written, before yours takes its place.
- `POST …/questions/remove` deletes questions for ever, with what was measured of them.

## Measure a base

`POST …/measurements` asks every known question as an agent would, in the version that answers, in the background. The answer is a list of `ways`: first the settings of the base, then the others that are compared with them. When nobody has said anything, these are the words alone and the meaning alone. `PUT …/measured/compared` adds other ones, up to six, and nothing changes for an agent by it. The body of `POST …/measurements` is `{}`, or `{"compare": {"limit": 8}}` to do both in one request.

| Number | What it says |
| --- | --- |
| `counted` | Questions with a right part that stands in this version. The next ones are of these |
| `among` | Their right part is among the first five |
| `first` | It is the first one |
| `wrong` | A part that somebody has marked as wrong is among the first five |
| `gone`, `notMarked` | They do not count: the text is not there any more, or nobody has marked a right part |
| `lacking` | A model did not answer while they were asked, or the meaning of some documents was still being worked out, so they may do better another time |
| `p50`, `p95` | Milliseconds in which half of the searches, and 95 of 100, were over. A vector or a draft that is remembered counts with the time that it took when it was made |

- `GET …/measurements/<number>` shows what each question found with each of the settings. `?only=missed`, `lost`, `won`, `gone` or `wrong` narrows it. `GET …/measurements/<number>/file` is the same as a table. **Whoever counts its rows gets the numbers above.**
- **A question whose right part only some may read** is asked as one of them, so that a right does not look like a bad search.
- **By itself:** when another version answers, it is measured as soon as nobody has changed the base for a minute and its meaning is read. When more questions have lost their right part than won it, the base says `worse` and its owner gets one email. It names the base and no question. When somebody has measured this version before its meaning was read, it is measured by itself all the same. The same happens when [another model for the meaning](search.md#what-happens-when-a-release-is-installed) has read all documents, or none compares it any more: `worse` then has `isOfModel`, and the page and the email name the model and not the version.
- **It may stop at any moment** (`POST …/measurements/<number>/stop`, a stop of the area, a restart). What was measured stays, a restart goes on with the rest, and nothing is asked twice.
- The last 30 measurements of a base are kept.

## Versions

Each change makes the next version of the base, `1`, `2`, `3` and so on. The answer of a search says which one it has read in, and so does the record of the run.

- **A run keeps its version.** What a search finds is that of the version that answered when the run began, so that an agent never reads two rules in one case.
- **What the same work has kept it finds too:** when a step of it [keeps a document](#a-step-that-keeps-a-document) and waits for it, the steps after it search in the version that has it.
- An old version can be opened as long as the base keeps it: `keepDays`, 365 days when nobody says otherwise. The address of each document in the record leads to the text as it was then, `…/knowledge-bases/refund-rules/document?name=refund-rules&version=3`, for whoever may read it today.
- **What is different:** `GET …/compare?from=2&to=3` names the documents that came, those that were changed, and those that went. For whoever brings documents.
- **Go back:** `POST …/back` with the number of an older version makes its documents the next version. Nothing is deleted by it.
- Two people can bring documents at the same moment. Each change makes its own version, and none undoes what the other brought.

## Something in a document was wrong

On Friday somebody brings a price list with a wrong number, and on Monday a customer calls. Then somebody has to know which answers and letters have that number from there.

1. **Put the document right first**, or take it out. From then on no new run reads the wrong text. A run that has begun keeps the version with which it began, so look at those that are not over yet too: [stop them](stops.md) when they may do harm.
2. **Open the page of the document** and there **Which runs have read it**. For each text that it had, the page says how many runs have read it, how many of them are not over yet, and when it was read first and last. Tries and tests do not count. This is there for a document that was taken out, too.
3. **Choose the versions in which the mistake stood.** A document counts by the version in which its text came: when only other documents change, it keeps its number. When somebody has changed another line of it on Sunday, the mistake stands in two versions.
4. Press **Show the runs that these versions have touched**. The page **Runs** opens with exactly these, with the filter **Document read**. Narrow it there, for example to one **Tool**, such as the one that sends a letter.
5. Press **Recheck these runs** when several people shall look at them, each run once: [look again at runs that are done](rechecks.md).

| What the document has touched | Why |
| --- | --- |
| Each run that has read it | A part of the document was in the answer to a search, or the agent opened it |
| The later answers of the same conversation | "And how much are two of them?" is answered with the price from the answer before, and nothing is read again |
| A run that has started such a run, and the one that has started that | It works with what comes back |
| A [repeat](repeat.md) that took over the step that had read it | It did not read again. A repeat that began before that step has read for itself, and is found when it read the same text |

In the form of the filter, **Also runs that rest on one that has read it** takes the last three in or out.

- **It was read does not mean that the mistake was in the answer.** The record knows which documents a search has given to the agent, and not which line counted. So many of these runs need nothing, and the list makes sure that none is forgotten.
- **What is not found:** work that goes on in other systems, such as an order that another program has made from the letter. What a run has kept in the [memory of an agent](memory.md) or [put into a base](#a-step-that-keeps-a-document) stays there until somebody puts it right: the page of the run names it. Runs whose record is gone, and those whose personal data was deleted, are not in the numbers any more.
- **Who sees what.** The numbers are for whoever changes the documents of the base. Which runs these are sees only whoever [sees all runs](runtime.md#reading-runs) of the area. A run with a [class of information](classes-of-information.md) that somebody may not see is in none of their numbers.
- **Documents of other systems.** A search in Confluence or SharePoint notes its documents too. They have no page here, so write the number of the document into the filter **Document read**. In the record it is the `page` of each document.
- **For programs:** `GET …/knowledge-bases/<base>/document/reads?name=…` has the numbers, and the name of the document as the record calls it. `GET …/runs?document=knowledge/<base>/<name>&documentVersion=3,4&documentBy=touched` has the runs. A person begins a [recheck](rechecks.md#for-programs), with the same words as its filter.

## The owner answers for it

`owner` is a role, and its people stand up for what the documents say.

- With `needsApproval`, a new version waits. What answered before goes on answering, and the owner gets an email with a link. It never says a title or a text.
- **`POST …/approve`** lets it answer, until a last day (`until`, at most a year on when nothing is said). Until then agents may decide by it (`use: decide`). A week before that day the owner gets another email. After it agents still explain with the base, and decide nothing.
- **`POST …/refuse`** needs a reason. Nothing of what waited ever answers, and the next change builds on what answers now.
- **`POST …/withdraw`** takes the approval back at once. A decision that is under way is not carried out. The same version can be approved again, also to give it a later last day.
- Without `needsApproval` each version answers as soon as it is read, and agents explain with it only.

Only a person can approve, never an access key. When nobody has the role of the owner, it stands under Problems.

## Who may do what

| | Sees that it is there | Reads and searches the texts | Brings documents, takes them out, goes back | Settings, delete, erase, withdraw | Approves, refuses |
| --- | --- | --- | --- | --- | --- |
| `owner` | yes | yes | yes | yes, but gives it no other owner | yes |
| `editors` | yes | yes | yes | | |
| `searchers` | yes | yes | | | |
| `administrator` | yes | only when a role of theirs is named | yes, without reading them | yes | |
| `builder`, `operator`, `auditor` | yes | only when a role of theirs is named | | | |
| Everybody else | It is not there, as if it had never been made | | | | |

Whoever brings documents also looks after the [known questions](#questions-whose-answer-is-known) and [measures](#measure-a-base). To search as another person is for the owner and an administrator.

**A document can be for some only** (`readers`: `role:finance-team`, `person:<id>`). Whoever is not one of them does not find it, and nothing says that there is more: not the search, not the list, not a number. So whoever only searches in a base sees how many documents they may read themselves, no numbers in its versions, and not which files could not be read. With `access: person` an agent searches with the rights of the person for whom it works. With `access: itself`, or when a run works for nobody, it finds only documents that everybody in the base may read. A right that somebody loses is lost for the old versions too.

Beside these people, the packages that the base names under `agents` search in it, and those that it names under `writers` [bring documents by a step](#who-lets-a-package-write-into-a-base), and take out what they have brought. Whoever may change the settings names both.

The record of the area names every change of a base and of a right with who did it, and holds no title of a document. The record of a run holds what the agent read, as for each tool.

**Whoever brings documents and may not read one of them** still opens its page: `GET …/document` answers with everything but the text (`texts: null`) and gives no file. So they can say who may read it, also after they have shut themselves out, and take it out.

**Two people change the settings of a base at once:** send `seen` of the base that you have looked at along with `PATCH …/knowledge-bases/<base>`. When somebody else was faster, nothing is changed and you hear it (409).

**What must not be kept**, such as the data of a person, goes out of every version for ever, with its files: `DELETE …/document?name=…`. To take a document out of the next version only, name it under `remove` of a change.

A base in which an agent or a workflow searches, or into which a workflow brings documents, cannot be deleted. The answer names them. Its documents, versions and files go with it, and so do its sources and its known questions with what was measured. The numbers of a new base with the same name go on after those of the deleted one, so the record of an old run never opens another document.

## Tests and tries

- **A test of a package** has a base of its own. What stands in it is said under `start`, or is taken from the documents of the package that the connection names under `test_documents`. The bases of the company are never read ([tests.md](tests.md#documents-of-a-knowledge-base)).
- **A try of a draft** searches in `test_documents` too. Without them it searches in the base itself, when the base says `forTests: true`. Otherwise the search is refused and says what to do.

## Limits

| What | At most |
| --- | --- |
| Bases of an area | 500 |
| Documents of a change, and of one step of a workflow | 200 |
| A file | [as much as the area takes](files.md#how-large-files-can-be): 50 MB, up to 100 MB |
| Texts in the body of a change | 8 MB |
| Files of one person or key on their way into bases | 2,000, or 4 GB |
| A base in [one file](#a-base-as-a-file) | 10,000 documents or 2 GB. What is larger becomes several files |
| Answers of a search | 50 parts |
| Sources of a base | 20. Of [document systems](document-systems.md#limits) each with up to 50,000 files, and of websites each with up to 10 first pages and 50 entries in `take` and in `leave` |
| Pages of one reading of a website / clicks from a first page | 10,000 / 20 |
| A page of a website / a file behind a link | 5 MB / 50 MB |
| A page in a browser | 60 MB with everything that it loads, 640 MB of memory, 25 seconds beside the time that the site takes for its answers, and two minutes altogether (longer when the site wants pauses) |
| Pages of an area that somebody tries at the same time | 2 |
| One reading of a website | 24 hours |
| Fields of a document | 30, each with up to 50 values |
| Conditions of a base / of a read | 10 / 20 |
| A part | 200 to 4,000 letters, of which half can stand in the next one again |
| Days that an old version is kept | 3,650 |
| Known questions of a base, with its drafts | 1,000 |
| Rows of a table of questions / size | 5,000 / 5 MB |
| Other settings that are compared | 6 |
| Measurements that are kept | 30, and 30 of each group that is searched as one |
| Labels of a base / example questions | 10 / 10 |
| Bases that a connection names under `bases` | 50. With `label` as many as have it |
| Known questions that one measurement of a group asks | 500 |
| Bases of a group that are asked for one question | 8, and 20 when nobody can choose |

## When something is not as you expect

| What you see | Why, and what helps |
| --- | --- |
| `state: reads` for a long time | Documents are being read. `waiting` says how many. A large PDF takes minutes, and what was there before answers meanwhile. While somebody has stopped the area, nothing is read; it goes on by itself afterwards |
| `state: waits` | A new version waits for the owner |
| A step says "may not write into a knowledge base" | The base does not name its package: [Who lets a package write into a base](#who-lets-a-package-write-into-a-base). Let the step go on from the page of the run afterwards |
| A step says that a document "does not come from this package" | A person, a source or another package has brought one with this name. Take another key, or take that document out by hand |
| A run waits a long time at a step that keeps a document | The base reads it still, or its owner has not said yes. The page of the run says which of the two. Give the step a `deadline`, or `then: go_on` |
| `state: unreadable` | `GET …/unreadable` names the documents and why |
| An agent says "One document was found that may not be used" | It wants to decide, and the version is not approved, or its last day is over |
| An agent does not find what you find | It works for a person who may not read the document, or for nobody. Or its run began before the last version |
| An agent finds nothing for anybody of a group | They may not search in the base. The page of the agent says so, and leads to the form that lets them in |
| An agent finds nothing, and you find the document | Its field does not fit the case, or lies under the lowest score. The notes of the search in the record of the run say which. `POST …/search` shows both |
| "The field "country" of this case is empty" | A read takes only documents of the country of the case. The workflow has to give the step this field |
| "The parts stand in their first order" | The model that sorts is not there or is late: [Search by meaning](search.md#the-model-that-sorts) |
| "The question was searched without a drafted answer" | The sentence says why: no model has the role, it has no price, or the money of the day is used up |
| An old price list stands in front of the new one | Newer documents count alike in this base: [Newer documents count more](#newer-documents-count-more) |
| "No document has a day in the field …" | The age counts by a field that is in no document of the newest version. Give the documents the field again, or choose another day under **How it searches** |
| "Only words were compared this time" | The meaning of new documents is still being read ([search.md](search.md)) |
| "The search by meaning is slow in this base since …" (`slow` of `GET …/knowledge-bases/{base}`) | The base has more than 50,000 parts, and the database has no index over them, or is still building it: [An index over many parts](search.md#an-index-over-many-parts) |
| A question of a measurement does not count | `gone`: its document was taken out or says something else now, so mark the right part again. `notMarked`: nobody has said what is right |
| A measurement stays `open` | The area is stopped, or a model answers slowly. `done` of `total` says how far it is |
| An agent that searches several bases answers from the wrong one | Ask the same under **Test a search**. When the right base stands under **Not asked**, write in its description or its example questions what people ask there, and ask again |
| "All were asked, up to 20 at once" | Nobody could choose, and the sentence says why. The first question after a start of the Runtime can hear it, because what the bases say about themselves is still being read. A later one finds it ready |
| A base gives "no answer" or is "too slow" in a group | It did not answer within three seconds after the first one, or its store is away. The others have answered without it. **Test a search** in this base alone says more |
| "This is no saved knowledge base" | The browser has unpacked the file, and one part of it was chosen. Pack the whole folder into a ZIP file again, or save the base once more |
| No drafts of questions come | `drafting.why` says it: `no_model`, `no_price`, `no_money`, `away`, or `no_text` when every text of the base was looked at |
| A run waits at the search with "switched off in this area" | Somebody has taken `knowledge` out of `features`. The run goes on when it is there again |

## For developers

| Where | What |
| --- | --- |
| `packages/agent-runtime/migrations/0092_knowledge_bases.sql` | The tables ([database.md](database.md#tables)) |
| `packages/agent-runtime/src/store/knowledge-bases.ts`, `knowledge-lists.ts`, `knowledge-settings.ts` | Every query. A base is a shelf of the search, and version N of it is edition N of the shelf ([search.md](search.md#for-developers)) |
| `packages/agent-runtime/migrations/0107_how_bases_search.sql` | The settings, the fields of a document, and the new index beside the one that answers |
| `packages/agent-runtime/src/knowledge-bases` | `bases.ts`: what people and programs may do. `searching.ts`: the settings, and a search of a person. `ask.ts`: one question as the settings say it, the same for agents and people. `drafts.ts`: a drafted answer and its money. `rebuild.ts`: a new index. `keeper.ts`: reads what was brought, each file in a process of its own, and makes the version. `rights.ts`: who may what. `owners.ts`: the emails. `users.ts`: which agents search in it. `fill.ts`: a base for a test |
| `packages/agent-runtime/src/knowledge-bases/whole.ts`, `src/store/knowledge-whole.ts`, `apps/agent-runtime/src/routes/knowledge-whole.ts`; `apps/agent-console/src/knowledge/saved-base.ts`, `taking-in.ts` | A base as a file: what goes along and the archive, piece by piece. The Console reads the archive in the browser and takes it in with the routes for every document |
| `packages/agent-runtime/migrations/0325_documents_read.sql`, `0326_documents_read_before.sql`, `src/store/documents-read.ts` | Which run has read which document in which version, as a digest without its name, and what rests on it. A trigger writes it with each observation |
| `packages/agent-runtime/migrations/0123_known_questions.sql`, `src/store/known-questions.ts`, `knowledge-measurements.ts` | The known questions and what was measured |
| `packages/agent-runtime/src/knowledge-bases` | `known.ts`: what it means that the right part was found, and the numbers. `questions.ts`: the known questions. `measurements.ts`: beginning one and reading it. `measurer.ts`: does it in the background, and has a model write drafts. `for-decision.ts`: what a read that decides may use |
| `packages/agent-runtime/migrations/0177_documents_from_runs.sql`, `src/store/knowledge-from-runs.ts`, `src/knowledge-bases/from-runs.ts`, `src/interpreter/keeping.ts` | The step that keeps a document: one row for each step of a run, what the base allows, the change and the signal that tells the run, and the step itself with the checks of the content |
| `apps/agent-runtime/src/runs/kept-in-bases.ts` | What the page of a run has kept, and from which run a document came |
| `packages/agent-runtime/src/connectors/knowledge` | How the gateway searches in a base, and `stand-in.ts` for a try of a draft |
| `apps/agent-runtime/src/knowledge-part.ts`, `src/routes/knowledge-bases.ts`, `src/routes/knowledge-questions.ts`, `src/routes/knowledge-sources.ts` | All of it in the program, as `runtime.bases`, `runtime.questionsOfBases`, `runtime.measurements` and `runtime.sourcesOfBases`, and the routes |
| `packages/agent-runtime/migrations/0137_knowledge_sources.sql`, `0141_links_of_pages.sql`, `src/store/knowledge-sources.ts` | The websites, their readings and their pages |
| `packages/agent-runtime/src/knowledge-sources` | `sources.ts`: what people and programs may do. `keeper.ts`: which reading is whose turn. `website.ts`: one reading, page by page. `site.ts`: asks a site, with `robots.ts` and `gates.ts` for its rules and pauses. `page.ts`: the text of a page, in a process of its own. `settle.ts`: what became of each page, without a clock and without a database. `finish.ts`: the change of the base. `words.ts`: the reasons in sentences |
| `packages/agent-runtime/src/knowledge-sources`: `look.ts`, `in-browser.ts`, `try-page.ts` | One page as a reading takes it and as **Try it with one page** shows it. `in-browser.ts` fetches for the browser. [ADR 0042](../adr/0042-the-runtime-fetches-for-the-browser.md) says why |
| `packages/agent-runtime/src/box/readers.ts`, `infra/agent-runtime/browser/read.ts`, `in-page.ts` | The browsers that stay open for the pages of a source, and the program in the box |
| `packages/agent-runtime/migrations/0195_how_pages_were_read.sql` | How each page was read |
| `infra/dev/fake-drawn-site.ts` | Made-up websites that need their scripts, in three ways, and pages with everything that is odd on real ones. `bun run agents:dev --boxes --features=knowledge` has them at http://127.0.0.1:4166/app/, `/parts/0` and `/shop` |
| `infra/dev/fake-website.ts` | A made-up site with everything that goes wrong on real ones: circles, doubles, redirects to places that nobody may ask, broken pages, pauses. `bun run agents:dev --features=knowledge` starts it on http://127.0.0.1:4166 |
| `packages/agent-runtime/migrations/0219_bases_as_one.sql` | Labels, example questions, how the bases of a group are chosen, what a model that chooses has cost, and the measurements of groups |
| `packages/agent-runtime/src/knowledge-bases/group` | Several bases as one. `choose.ts`: which ones fit, and how many are asked. `chooser.ts`: by the meaning, by a model (`by-model.ts`) or all. `cards.ts`: the vectors of what they say about themselves. `ask.ts`: asks them at the same time. `join.ts`: one order. `searching.ts` and `desk.ts`: what people may do. `measurements.ts` and `measurer.ts`: how often the right one is asked. `place.ts`: how a group is written in one word |
| `packages/agent-spec/src/documents/age.ts`, `packages/agent-runtime/src/search/age.ts`, `src/knowledge-bases/days.ts` | How much a document counts by its age, the order with it, and which documents have which day |
| `packages/agent-runtime/src/connectors/knowledge/group.ts`, `apps/agent-runtime/src/routes/knowledge-groups.ts` | The search of an agent in several bases, and the routes (`knowledge_groups.*`) |
| `apps/agent-runtime/src/knowledge/question-table.ts`, `src/runs/search-of-run.ts` | The tables of questions and measurements, and what a run has asked |
| `apps/agent-runtime/src/package-tests/bases.ts` | The bases of a test of a package |

What a program holds in work is held for a minute and goes to another one when it ends in the middle: a document is never lost and never there twice. `packages/agent-runtime/src/knowledge-bases/__tests__/killed.integration.ts` ends a program 50 times while it reads 500 documents, `rebuild-killed.integration.ts` 50 times while it makes a new index, `scans-killed.integration.ts` 40 times while it reads two scans of 50 pages, `measuring-killed.integration.ts` 50 times while it measures 200 questions, `as-one-killed.integration.ts` 50 times while it measures several bases as one, and `packages/agent-runtime/src/knowledge-sources/__tests__/killed.integration.ts` 50 times while it reads a website again and again. `killed-in-browser.integration.ts` does the same with pages in browsers, 10 times, or as often as `KILLS=50` says.
