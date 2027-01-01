# Approvals in Specs

This page is for Nexgile Specs. It says how the steps of a spec are approved, how you ask somebody for a review, who may
approve, and what happens when something approved has to change.

**Screens on this page:** the line of the steps below a document's name, **More actions** > **Work on it**, the tab
**History** beside the document, **Approval settings**, and the project's **Settings** > **Approvals**.

## The steps of a spec

A spec has one document for each step. One step at a time is current: the first one that is not approved yet.

| Flow | Steps, in order |
|---|---|
| **Requirements-First** | Requirements, Design, Tasks |
| **Design-First** | Design, Requirements, Tasks |
| **Bugfix** | Bugfix, Design, Tasks |
| **Quick Spec** | the same documents, with nothing to approve |

The line below the document's name shows the steps, with a tick at what is approved, and **Build** at the end. A step
opens its document.

## Approving

1. Open the document. It is also in your list **Waits for you** on the project's **Home** when somebody asked you.
2. Open **More actions** (the three dots over the text) and choose **Approve**.
3. The dialog shows which text you approve, how many approvals there are and are needed, and what is still open:
   suggestions, comments, **Open points**. Add a note if you like: everyone who can read the spec sees it.
4. Confirm. With the last approval that is needed, the document becomes read only for everyone and the next step
   begins. Editors can still suggest changes.

- You approve the text that was there when you opened the dialog. If somebody else changed it since, nothing is approved yet:
  the dialog says so, your note stays, and the next press approves the newer text.
- Suggestions that wait block an approval, unless the settings say otherwise: decide them first
  ([Editing specs](./specs-editing.md#suggestions)). So does an open point that concerns the spec.
- **Withdraw my approval** takes it back while the step still waits for more.
- **Skip** approves a document that nobody has written, for a step that you do not need.
- **Send back**, where a spec is approved in several steps by several groups, returns the document with a reason.
- An agent, an automation or a program never approves. A person does, signed in to the web app.
- When the tasks are approved, each becomes a work item ([Work items](./specs-work-items.md)).

Only the documents of a spec are approved. A feature, a product document and a design of the system are not. Their
people can use comments and mentions.

## Asking for a review

Open the document, then **More actions** > **Request review**, and choose who to ask among the people who may approve.
They are told in the app and by email, and find it under **Waits for you**. Editors and above can ask, and ask again after
10 minutes.

- A document that still holds its template cannot be sent for review: write it first, or let the agent draft it.
- To ask somebody who may not approve, select the words, choose **Comment** and mention them with `@`.
- To have the agent look first, choose **More actions** > **Review with agent**.
- Somebody from outside, such as a customer, can approve as a guest: [Guests, sharing and files](./specs-sharing.md).

## Seeing who approved, and when

Open the document, then the tab **History** beside it. The steps stand at the top, each with who approved it and on which day.
Below them **Approvals** keeps every approval, withdrawal and reopening with the person, the time and the reason. Nothing
there is ever deleted. Everybody who can read the spec sees it.

A Word file or a PDF can hold the same list: choose **Approvals** when you download it.

## Changing something that is approved

**More actions** > **Reopen** makes the document editable again. It asks for a reason. Every later step that was approved
is reopened with it, and the people who approved are told. Who may approve may also reopen.

For a small change, choose **Suggesting** and write it: the document stays approved until somebody accepts the suggestion,
which reopens its step.

## Who has to approve

**For one spec:** open one of its documents, then **More actions** > **Approval settings** (Owners and Admins of the
project).

| Setting | At first | What it does |
|---|---|---|
| Roles who may approve | Owner, Admin | Everyone with one of these roles in the project may approve. Editor can be added. |
| People who may approve | nobody | These people may approve too, if they are at least Editors. |
| How many approvals | 1 | 1 to 5 for each step. |
| Steps with groups | off | For example Legal first, then Security with two approvals. One step of the spec, such as the design, can have people of its own. |
| What blocks | suggestions and open points | Open comments, assumptions, changed sources and more can block as well. |
| Signatures | off | Each approval is signed: the person says what it means and signs in again. |

**For all specs that are made from now on:** the project's **Settings** > **Approvals**. Choose the template that new specs
start with. **Standard** asks for one approval by an Owner or Admin. The organisation's owners and admins make other
templates there. A spec that exists keeps its own settings.

**When somebody is away:** A deputy approves for them from one day to another. Set yours in your **Account** under
**Deputies**. An Owner or Admin sets one for somebody else under **Settings** > **Members**.

## When something goes wrong

| You see | What to do |
|---|---|
| **Approve** is missing | Your role may not approve this spec, or it is not the current step. The tab **History** says who may. Ask an Owner or Admin, or choose **Request review**. |
| "The document changed since you looked at it" | Read the newer text that the page shows, then approve again. |
| The dialog names suggestions, comments or open points | Decide them first. Each has a link. |
| Nobody can approve a step | An Owner or Admin opens **Approval settings** and adds roles or people. |
| The document is read only | It is approved. Suggest the change, or ask somebody who may reopen it. |

If it keeps happening, use **Help > Report a problem** ([Get help](./cloud-help.md)).
