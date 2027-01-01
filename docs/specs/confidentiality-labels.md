# Confidentiality labels

Companies mark their documents: Public, Internal, Confidential, Strictly confidential. Nexgile takes these labels over from where
the documents come from, and an Owner or Admin says what each one lets happen here (SRC-15). A file marked "Strictly confidential"
can be found by people and never reach an AI model, or leave no copy here at all.

A label takes away and never gives. Who may read a file is another question, with its own answer
([Who reads the copies](knowledge.md#who-reads-the-copies)), and both have to say yes.

## What a label can let happen

| Rule | People | The agent and other AI |
| --- | --- | --- |
| **Allowed** | Find and read the file, as any other | Get it, as any other |
| **Only for some AI connections** | Find and read it | Only a model on one of the [AI connections](../cloud/ai-settings.md) you ticked gets it |
| **Not for AI** | Find and read it | No model gets it |
| **Not copied** | See at most its name, why nothing of it is here, and the link to the original | Nothing is here to get |

If a file has several labels, the strictest one holds. Of two labels with **Only for some AI connections**, a model has to be on both
lists.

What is attached to a file is kept with it: the attachment of a confidential email is confidential too.

## Where labels come from

- **SharePoint and OneDrive.** The sensitivity label of Microsoft Purview that the document library shows is read with each
  [sync](knowledge.md#connect-a-place). When somebody changes it there, the change arrives with the next sync.
- **Inside the file.** Word, Excel and PowerPoint write their sensitivity label into the file, so a document that somebody uploads
  brings it along. Saved emails carry it in their header, and many PDF files among their properties. A file often has only the ID
  of its label there. Then the ID stands in the list until a source sends the name, and the list says how the same files are
  labelled at their source where it can.
- **Confluence.** The labels of a page. Most of them are topics, such as `release-notes`. So a label counts only when its name speaks of
  confidentiality (`confidential`, `internal-only`, `streng-vertraulich`, `no-ai`), or when you gave it a rule. **Count every
  label of Confluence pages** makes all of them count. What is attached to a page has the page's labels. A Confluence in your own network that a
  [relay](connect-relay.md) reads is no exception: the relay tells the labels of each page.
- **By hand.** Whoever manages a file gives it a label with **Give it a label** on the file's row, for example for what was uploaded. These labels are your own.
  You can also give a label that came from a source.

A label by hand comes on top of the labels of the source and of the file. It never takes one of them away.

## Set the rules

Owners and Admins of the organisation do this under **Settings**, **Knowledge**, **Confidentiality labels**. Everybody else in the
organisation can read the list there.

1. **New labels that nobody decided on.** A source can send a label that nobody here has seen before. Until you decide, this rule holds
   for it. It is **Not for AI** at first. A line at the top of the page says how many labels wait: **Decide now** leads to them.
2. **Decide** next to a label: choose one of the four rules, and for **Only for some AI connections** tick the connections.
   Nexgile's own model is one of them, if your organisation has it.
3. **Order.** Put the strictest label first. Where a file has several labels, they are named in this order.
4. **Add a label** for one of your own, or to make one label of Confluence pages count.

5. **Ask before text from files with this label is shown to a project** is on for every label at first. An agent's text that rests on such a file
   waits for the person then, and the document says that it rests on a restricted source
   ([Text that rests on restricted sources](restricted-sources.md)). Take it off for a label such as "Public".

A rule holds from the next question on. Nothing is copied or read again for **Allowed**, **Only for some AI connections** and **Not
for AI**.

Only an Owner or Admin gives a file a less strict label by hand, or takes a label away that somebody gave it. A label that a file has,
or that a source sent, cannot be deleted. Give it another rule.

### "Do not copy"

With this rule neither the text nor the file stays here: the earlier versions go, the pictures, the descriptions an agent wrote, and
the words that requirements, open points and [comparisons of old specs](old-specs.md) quote from it. Before that happens you see
how many files it is about, and the button says **Remove and save**. You cannot undo it here.

What stays is one line in the list with the file's name, its label and the link to the original. So people still learn that the
document exists, and where. Leave a folder out when even the names in it are confidential
([Choose what is copied](knowledge.md#choose-what-is-copied-from-sharepoint)).

- When the source says the label, a file is not copied in the first place. It is not in the list then, and the source names it under
  the files it left out: "Its confidentiality label says that it is not copied."
- A label that stands only inside the file is seen when the file is read. The text and the copy are removed at once then, before
  anybody can find them.
- After you choose another rule, a file from a source comes back by itself with the next sync, which starts within a minute, or as soon as the one that is at work has ended. An uploaded file has to be uploaded again.
- A note that people write in Knowledge has no original elsewhere. For a note, **Do not copy** means **Not for AI**.

## What the agent gets

The rule holds in one place, below everything that reads for a model. So it is the same for an
[answer in the chat](ask-the-agent.md), a [draft or a check](agent-jobs.md), a suggestion, the description of a
[chapter](knowledge.md#the-map-of-a-long-file) or a picture, and for the tools of the [MCP server](mcp.md). It covers the text, the
passages, the pictures, the file's name, what requirements quote from it, and the demands and rules that were read from it.

- **An answer says what it did not get**: "2 files were left out because of their confidentiality labels." It never says which, since not
  everybody in the chat may know. Only files that the question or its search had to do with are counted.
- **A person who puts such a file into a question** can still send it. The answer says that the agent did not get the file.
- **After a stricter rule**, the agent starts without its memory of earlier answers that read the file. The conversation it is given
  says that an answer was left out. People still see these answers in the chat.
- **Another connection in the same chat**: the agent gets what the new connection may get, and nothing it remembers of the rest.
- **Programs that connect from outside** with the MCP server, and agents in a workspace, run on a model that Nexgile does not know.
  They get only files that every model may get: **Allowed**, and files without a label.

### What it does not cover

- **The REST API with a personal token** answers a person, as the web app does. What that person's script does with the answer is
  not known here.
- **A file attached to a question** in the chat is not a file of Knowledge. Its label is not read, and the agent gets it.
- **What people may read of an agent's text.** That is asked before the text is shown
  ([Text that rests on restricted sources](restricted-sources.md)).
- **What was written before.** An approved requirement stays as it is, also where an agent wrote it from a file that has a strict
  label now. Only the quoted words are kept from the model.
- **The search by meaning** turns text into numbers with a model that runs on Nexgile's own servers. Nothing is sent to another company
  for it, so files with **Not for AI** can be found by meaning too.

## Files that were here before

Files from SharePoint and OneDrive get their labels with the next full listing, which happens by itself. The labels inside files
are read when a file is read again, which the operator starts once for all files
([Reading files again](../runbooks/specs-knowledge.md#reading-files-again-after-the-converter-improved)). Until then such a file counts as
one without a label.

## Limits

| What | Most |
| --- | --- |
| Labels that you add | 100 |
| Labels that sources and files send | 500. What comes after them has the label **All other labels**, which has a rule like any other |
| Length of a label's name | 200 characters |

## If something looks wrong

| What you see | What it means |
| --- | --- |
| A label is an ID, such as `a1b2c3d4-…` | Files carry the ID alone, and no source has sent the name yet. Purview shows the name to this ID |
| The same name stands there twice | Purview has two labels with this name, often one of them below another label. Each has its own rule |
| "Labels are turned off for now" | The operator turned reading labels off. The rules in place still hold, and you can change them |
| The labels of SharePoint are missing | The library has no sensitivity labels, or Microsoft did not let the app read that column. Labels inside the files still count |
| A file has a label at its source and none here | The next sync has not run yet. **Sync now** on the source starts one |

Every change of a rule and every label given by hand is in the [audit log](../cloud/audit-log.md) (`specs.knowledge.label_…`), with
numbers and never with the text of a file.
