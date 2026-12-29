# Knowledge, feedback and tests in Specs

This page is for Nexgile Specs. It says where the files of a project live so that people and the agent can read them, how
meetings and their decisions come in, how you give and sort feedback about the product, how you run tests, and where the
glossary, open questions and past decisions are.

**Screens on this page:** the pages **Knowledge**, **Feedback** and **Tests** in the menu of a project, **Terms** in its
**Settings**, and **Open points**, **Code and documents** and **Change requests** under **All tools**.

## Files and notes that the agent reads

**A handbook, a contract or a guide goes into Knowledge:** the agent finds it there in every chat, and so does the search.

1. Open **Knowledge** in the menu (Editors and above add files; everybody of the project reads them).
2. Press the plus over the list and choose **Add files**, or drop the files on the page. PDF, Word, PowerPoint, Excel, emails,
   transcripts, web pages, text and pictures work, up to 50 MB each (PDF and Word up to 200 MB).
3. After a moment the file can be read. A file with a secret, or one that could not be read, says so in the list.

- **New page** and **New folder** are in the same menu. **New page only for you** keeps a note private until you publish it.
- A file with the same name becomes a new version of the old one.
- **For every project:** the organisation's **Settings** > **Knowledge** (its owners and admins).
- **From SharePoint, Google Drive, Confluence or Notion:** **Connect a system** on the page **Knowledge**. An owner or admin of
  the organisation makes the connection first, under **Settings** > **Connections**.
- **For one chat only:** **Attach files** beside the question to the agent.
- A deleted file can be brought back for 30 days: **More actions** > **Deleted**.

## Meetings and what they decided

- **A transcript:** `.vtt` or `.srt` from Teams, Zoom or Google Meet. Add it like any file, with **Knowledge** > **Add files**.
- **A recording:** MP3, M4A, WAV or MP4. Add it in the same way, where your organisation takes recordings. You confirm that everybody in it
  agreed. It is written down on our servers, which takes about 15 minutes for an hour, and then the recording is deleted
  unless your organisation keeps them.
- **Have them come by themselves:** **Meetings that arrive** on the page **Knowledge**.

**Where its decisions go:** open the file and press **Find what was decided**. You get a card for each decision, with the page where it
belongs. Take away the tick of what you do not want, then let the agent suggest the rest. Each becomes a suggestion in that document with
the words of the meeting as its source. Nothing changes before somebody accepts it.

## Where something was decided

- **Search** the words: Ctrl+Shift+F (Cmd+Shift+F on a Mac). It finds documents, comments (**Resolved threads** too), work items and
  open points, and by its name or key also a page of Knowledge, feedback, a theme, a release or a change request.
- **Beside a requirement:** the tab **Connections**, **Sources**, says on which file, meeting or decision it rests.
- **When the code behind a rule changed:** it is in the same tab, and under **All tools** > **Sources to check**, with the old and the
  new lines. **Still right** takes the new lines as its source. **The code is wrong** leaves the text as it is and makes a bug.
- **Questions that were settled:** **All tools** > **Open points**, state **Decided**.
- **Wishes after a version was frozen:** **All tools** > **Change requests**.
- **Who approved it:** the tab **History** beside the document.
- Or ask the agent. It names the place where it found the answer.

## The glossary

The words of the project are in its **Settings** > **Terms**: what each means, and which word to use. Everybody reads them, Editors
and above change them. **Ask the agent to collect terms** proposes a first list from your documents. In a document a term
shows its meaning when you point at it.

## Feedback about the product

**To give feedback:** open **Feedback** in the menu, then **More actions** > **New feedback**. Everybody of the project can, Viewers
too.

**To sort it, as an Editor or above:** the page shows the themes that grow, then what is new. Open a theme to see what people said and
to decide: **Fix it now** makes a work item, **Write a requirement** begins a page, **Not now** says why. **All feedback** in **More
actions** lists every message with filters.

**To get it from your customers:** **Connect** on the same page. It gives you a small button for your own application, and shows
the other ways: a page with a form, alarms from production, and the API.

Feedback about Nexgile itself does not go there: use **Help > Report a problem**.

## Tests

- **Write a test case:** **Tests** in the menu, **New test case** (Editors and above). Or let the agent propose them: open the requirements,
  then **More actions** > **Draft test cases**.
- **Run them:** **Tests** > **Test runs**, make a new run, choose the cases, then **Start run**. Open a case and press **Pass**, or say what
  failed. **End run** closes it for good. The agent can run cases too: ask it in the run.
- **Bugs** in the same place lists what failed. A bug can become a work item.
- **Requirements without a test:** the number **Tests** on the project's **Home** says how many criteria have none and opens the list. Beside
  a document a card says the same, with **Draft the tests**.
- These are tests of the product, written for people. The automatic tests in your code run in your repository.

## When the code and a document disagree

**All tools** > **Code and documents** lists each place where the two say different things, with both sides. A person says which one
is right. The comparison is made by the automation **Compare code and documents** after each push, and the page
**Automations** switches it on and off.

## When something goes wrong

| You see | What to do |
|---|---|
| The plus over the list is missing | You may read only. An Owner or Admin of the project can make you an Editor. |
| **Holds a secret** beside a file | Something in it looks like a password or a key. Open the file: it says where, and what you can do. |
| **Could not be read** beside a file | It is empty, damaged, or protected with a password. Open it: it says why. |
| The agent does not find a file | It is still being read, it has a confidentiality label, or you may not read it yourself. |
| "Tests" or another page is missing in the menu | Your organisation has it switched off, or you have access to a part of the project only. |

If it keeps happening, use **Help > Report a problem** ([Get help](./cloud-help.md)).
