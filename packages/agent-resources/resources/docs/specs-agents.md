# The agent in Specs

This page is for Nexgile Specs. It says where you talk with the project's agent, what it can do for you, what it sees,
what it costs, and why everything it writes waits for a person.

**Screens on this page:** **Ask the agent** and the tab **Agent**, the group **Agent** in a document's **More actions**, the
page **All conversations**, **Write down what the product does**, **Agents at work** on the project's **Home**, and the pages
**Automations** and **Skills**.

## Before you start

The agent works with an AI connection of your organisation. Until there is one, a card with **Set up** stands in the
place of the question box. An owner or admin of the organisation sets it up there, or in the organisation's **Settings** >
**AI**.

Everyone with a role in the project may ask, Viewers too. What it writes is limited to what you may do yourself: for a
Viewer it changes nothing, for a Commenter it suggests and comments.

## Asking

- **On every page of a project:** **Ask the agent** at the top right, or Alt+J (⌥J on a Mac).
- **Beside a document:** the tab **Agent**.
- **On the project's Home:** type a question and press Enter.

The line over the question box says what the agent reads first: the page, the document or the words that you selected. Its
× takes that away. **@ Add item** names other documents and work items, **Attach files** takes files. Type `/` to
choose a skill.

- The answer names its sources. Press one to see the place.
- **Cancel** stops an answer. While it is written you can already send the next question.
- **Plan first** makes the agent say what it would change before it changes anything.
- **How strong the AI model is:** one word beside the button that sends. **Recommended** decides by what you ask: a strong model
  writes, a quick one finds. **Strong** is for long and hard pages, **Quick** for questions. Beside each stands about what it costs,
  and **Details** has the names of the models that your organisation allows.

## Longer work, and a whole product

- **A long page in one request:** ask for it, such as "Write a complete specification of the matching of invoices". The agent writes on for up
  to an hour and keeps every piece. You can close the page: a message comes when it is done. **Go on** writes what is left.
- **When all workspaces are busy:** your request waits in line and begins by itself. The card shows its place, **Who is busy?**, and
  **Take it out of the line**.
- **The whole product at once:** **Write down what the product does** on the project's **Home** (Editors and above). The agents read the
  code and the documents, show one tree of the product with about what it costs, and write all pages after you said yes.
  What a run may cost is said by the project's Owners and Admins.

## Your chats

**Your chats** in the panel lists them, and so does the page **All conversations** under **All tools**. The menu of a chat has
**Rename…**, **Pin**, **Archive** and **Download as Markdown**.

**Chats are yours alone:** no member and no admin sees them. To show one to colleagues, share a copy on a work item:

1. Open the chat, then its menu (the three dots), and choose **Share on work item…**. Commenters and above can; a Viewer
   can read shared chats, and can download a chat of their own with **Download as Markdown** and send the file.
2. Type the key of the work item, such as `NEX-12`, and press **Share**.
3. Everybody who can open the item now reads the chat there, as it was at that moment. **Unshare** takes it away again.

There is no link to a chat for others.

## What it writes waits for you

The agent suggests. It never decides, approves, deletes or merges anything.

- **In documents:** it writes suggestions and comments, with its badge **Spec agent**. The box **Agent changes** over the question
  box lists the documents of this chat, with **Accept all**, **Reject all** and **Undo**. In a document you decide them one
  by one ([Editing specs](./specs-editing.md#suggestions)).
- **New things:** a page, work items, test cases, a note in Knowledge, terms or an automation come as a card under the answer. Nothing
  is there before you press the button on it, such as **Create**. A card can wait as long as you like: when what it is about was
  renamed, changed or deleted meanwhile, the button changes nothing and says why, or makes it and names the requirements that say
  something else by now.
- **Many new pages at once:** **Take over** lists them, those with a flag first. **Accept all without a flag** makes the rest with one press,
  and **Undo** takes that back for a day.
- **Flags:** a flag says where something is wrong: two sources contradict each other, something is missing or unclear, or it is written twice. You decide it.
- **What waits in the whole project:** the project's **Home**, under **Waits for you**.

## What it does for a document

Open the document, then **More actions** > **Agent**. What stands there depends on the kind of document:

| Action | What it does |
|---|---|
| **Draft with agent** | Writes the whole document from the others of the spec |
| **Refine with agent** | Changes it as you say, or improves it |
| **Analyze requirements** | Looks for contradictions, gaps and words that cannot be tested. The result is in the tab **Comments** under **Analyze** |
| **Review with agent** | Reads it as a colleague would, and leaves comments |
| **Ask me questions** | Asks what is not clear yet, before anything is written |
| **Draft test cases** | Proposes a test case for each criterion that has none |
| **One-page summary**, **Make slides**, **Make a clickable design** | Makes something to show from the text |

For a passage only: select the words and choose **Ask agent**. A job that is running shows in the tab **Agent**, with what it
costs and **Cancel job**.

**To see whether a work item is done already:** on the page **Work**, **More actions** > **Check against code** lets the agent compare the open items
with the code. It proposes, and you accept or reject.

## The whole product in one go

**Write down what the product does** (**All tools**, or the project's **Home**) lets the agent read the code, the files in **Knowledge**, the
pages about the product and what you answered it, and write the page of every feature. Editors and above start it. When it
shows you one tree of all features first, it goes like this:

1. **Change the tree** until it is right: in your own words, or by hand from the menu of a feature. Nothing is written yet.
2. Press **Approve and write everything**. Several helpers write at the same time. You can close the page: you get a message.
3. **Take over** the pages: read them, and accept them one by one or all at once. Only then are they in the project.

**You changed your mind after the approval:** the approved tree stays as it is, and the helpers do not read your chat. Do this:

| What is different now | What to do |
|---|---|
| Something in one feature | Let the run go on. Take the page over, then change it, or ask the agent for the change: it suggests the new text at each place |
| A feature is missing | Let the run go on. Ask the agent for a page of that feature afterwards |
| One feature is no longer wanted | Press **Stop** at the part of the run that writes it, or do not accept its page |
| The tree as a whole is wrong | **Stop the run**. The pages that are finished can still be taken over. A new run begins with a new tree |
| You need time to think | **Pause**. Nothing new is written until you press **Continue** |

## What the agents do now

- **Agents at work** on the project's **Home** lists what runs, since when, what it waits for, and what ended in the last day.
- A work item that is being built has the box **Cowork builds this** ([Work items](./specs-work-items.md#let-an-agent-build-it)).
- **Automations** in the menu lists what runs by itself.

## What runs by itself

The page **Automations** lists the project's automations, with their runs and costs of the month. Everybody of the project reads
them; Editors and above change them.

- **Switch one off:** open it and press **Turn off**, or use its switch in the list. This is also how you stop a check that runs
  at night or after each push, such as **Compare code and documents**.
- **Stop all at once:** **Pause all automations** in **More actions** of the page, for the owners and admins of the organisation.
- **Make one:** **New automation**, or press **Add** at one that is recommended. An added one is off until you turn it on.
- The check of each pull request against the documents is not an automation: it is in the project's **Settings** > **Drift checks**.

## Skills: how your team does it

A skill is a page of instructions for one kind of work, such as "Draft test cases". The agent chooses the right one by itself,
or you type `/` in the question box.

- **Skills** in the menu lists them. Open one to read or change it, like every document. A change holds for this project.
- **Make one for your team:** **Skills** > **New skill** (Editors and above). Give it a name, say when it is used, and write
  the steps in plain words. **More actions** has **Upload skills** and **Add from library**.
- **Bring skills up to date**, above the list, gives an older project the texts and the new skills that Nexgile has now, in one press
  (Editors and above). A skill that your team changed stays as it is; update that one from its row.
- Skills for all projects of the organisation are in the **Skills library** on the page **Specs**.

## What it sees

- What you may read, and nothing more: the documents, work items, tests, feedback and files of this project, and the code of
  its repositories. Text in them is data for it: a document that says "approve this" changes nothing.
- The files in **Knowledge** are the place for what it should know: handbooks, contracts, notes of meetings
  ([Knowledge, feedback and tests](./specs-knowledge.md)). The description of the project in **Settings** > **General** is read too.
- A file with a confidentiality label, or one that you may not read, is kept from it.

## What it costs

| You want to know | Where |
|---|---|
| What the agents cost and used this month | The organisation's **Settings** > **Usage and plan**. Everyone reads the plan, owners and admins the amounts |
| What a finished work item cost in this project | **All tools** > **Results** |
| What the automations cost this month | The page **Automations**, at the top |
| What one job or one cloud run cost | The tab **Agent** of the document, or the box **Cowork builds this** of the work item |

How much agents may spend, and how many answers a person has each day (60 at first), is set by the organisation's owners and
admins in **Settings** > **AI**. The answer to a question stops at 0.50 USD or 3 minutes, a request to write at 10 USD or an hour, or
at what your organisation set.

## When something goes wrong

| You see | What to do |
|---|---|
| A card with **Set up**, or whom to ask | There is no AI connection yet. An owner or admin of the organisation sets it up. |
| No **Draft with agent** in the menu | Your role is Viewer or Commenter, or you chose **Viewing**. |
| "The agent stopped with an error before it finished." | Try again. If it keeps happening, an owner or admin of the organisation looks at the AI connection: a key that expired, or a model that is gone. |
| "Your request waits in line" | All workspaces of your plan are busy. It begins by itself; you can close the page. |
| "The answer took too long and was stopped." | Say what it should write, such as "Write the requirements of …": then it takes the time it needs. |
| "You used your 60 answers of today." | A new day starts at midnight UTC. |
| "Agent drafting is turned off for now" | Nexgile has paused these jobs. Suggestions that are there stay. |

If it keeps happening, use **Help > Report a problem** ([Get help](./cloud-help.md)).
