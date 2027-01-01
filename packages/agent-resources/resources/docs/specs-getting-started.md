# Getting started with Specs

This page is for Nexgile Specs. It takes you from an empty organisation to a project with its people, its code and its
agent, and to the first change that is written, agreed and ready to be built.

**Screens on this page:** the **Specs** home, **New project**, a project's **Home** and its menu, **New change**, and the
project's **Settings** (**General**, **Members**, **Repositories**).

Specs is where a team writes down what it wants to build: requirements, design and tasks, written together, reviewed
and approved. The tasks become work items that people and agents build. You use it in the same web app as Cloud, with
the same account and organisation ([Getting started with Cloud](./cloud-getting-started.md) covers signing up).

## Open Specs

Sign in, choose your organisation at the top, and open **Specs**. The page lists every project that you can see, with
what it holds, your role in it and when something last changed there.

Every page of a project has the same menu at its left. [Where everything is](./specs-places.md) lists all pages.

## Create a project

Owners, admins and editors of the organisation can create projects. Who may only look at the organisation cannot: ask an
admin to create one, or to add you to one.

1. Select **New project**.
2. Type a **Name**, up to 120 characters. Specs suggests a **Key** from it, for example `NC` for "Nexgile Checkout". The
   key stands in the addresses of the project and in the keys of its work items (`NC-12`): 2 to 6 capital letters and
   digits, a letter first. If another project of the organisation has it, you are told before you create the project.
3. Add a description if you like (up to 2,000 characters).
4. Choose who can see it: **Private** (only the people you add) or **Organisation** (everyone in the organisation can
   read it; you still choose who may edit).
5. Select **Create project**. The project opens, and you are its **Owner**.

Owners and Admins change the name, key, description and who can see it later in **Settings** > **General**. The key
cannot change once the project has work items.

**Get started** in the project's menu then leads you through six steps: add documents, connect your code, write a
requirement, agree on the design, make the work items, and let an agent build one. Each step is ticked by itself when it
is done, whoever did it.

## Add people

Open the project, then **Settings** > **Members**. Type a name or an email address, pick the person, choose a role and
select **Add**. They are told in the app and by email. A page of the project that they had open already, for example
from a link that you sent, opens by itself.

In a project that has run for a while, their **Home** says **Where to begin**: what the project is about, what changed
last, how many work items nobody has, and who runs the project. It goes away once they opened three things.

| Role | Can |
|---|---|
| **Owner** | Everything, including making someone else an owner and archiving the project |
| **Admin** | Everything an Editor can, and approve, delete specs, restore versions, manage members and guests, connect repositories and change the project's settings |
| **Editor** | Write specs, decide suggestions, close comments, change work items, tests, feedback, files and automations |
| **Commenter** | Read, comment and suggest changes, but not edit |
| **Viewer** | Read everything in the project, ask the agent, and send feedback |

- Only people of the organisation can be added there. Somebody new is invited to the organisation first: its owners and
  admins see **Invite someone who is not in the organisation yet** below the field.
- **Somebody from outside, such as a customer:** make them a guest ([Guests, sharing and files](./specs-sharing.md)).
- **To get another role yourself, for example to edit:** ask an Owner or Admin of the project. **Settings** > **Members** lists them, and
  **About roles** there says what each role may do.
- A project always has at least one Owner. Only an Owner can make someone an Owner or change an Owner's role.
- Owners and admins of the organisation act as at least Admin on every project. Who has the organisation's view-only
  role is at most Viewer.
- A private project in which you have no role does not show at all, and its address says "Page not found".

## Connect a repository

With a repository the agent can read the code, pull requests move the work items, and an agent can build them. Open
**Settings** > **Repositories** (Owners and Admins), choose one of the organisation's repositories and select **Connect**.

The list has the repositories of the Git servers that the organisation is connected with. If yours is missing, an owner
or admin of the organisation opens the organisation's **Settings** > **Git** and connects GitHub, GitLab, Azure DevOps,
Bitbucket or another Git server there, or gives the GitHub App access to that repository
([Repositories in Cloud](./cloud-repositories.md)).

## Set up the agent

The agent works with an AI connection of your organisation. Until there is one, the tab **Agent** and **Ask the agent**
show a card that says so. An owner or admin of the organisation selects **Set up** on it, chooses the provider and pastes
a key; everybody else reads whom to ask. What the agent can do is on [The agent in Specs](./specs-agents.md).

## Write the first change

**New change** stands on the project's **Home** and on **Requirements** (Editors and above).

1. Say in one field what you want. Two sentences are enough. Add notes, pictures or documents if you have them.
2. Press **Draft it with me**. The agent answers with one card: what it would make, and where. **Change** corrects it.
3. Press **Yes, make it**. The page is made now. The agent asks a few questions beside it and writes the first draft as
   suggestions, which you accept or reject.

**By hand, without the agent:** press **Write it myself** instead. The page opens at once, with your words in it, and you write the
rest by hand. **More choices** opens the form with everything, where you also choose how to begin:

| Flow | The steps |
|---|---|
| **Requirements-First** | requirements, then design, then tasks |
| **Design-First** | design, then requirements, then tasks |
| **Bugfix** | what is wrong, then design, then tasks |
| **Quick Spec** | the same documents with nothing to approve, for a small change |

A page called **Requirements** has headings, a user story under each, and numbered acceptance criteria such as "WHEN a
person signs in with a wrong password five times, THE system SHALL lock the account for 15 minutes". While you edit,
type `/` in the text, or open **More actions** > **Add to the text**: **Insert requirement** and **Insert EARS criterion** put the right form in,
with an example. How writing together, suggestions and comments work is on [Editing specs](./specs-editing.md).

A new feature has one page. What you say about it goes into that page, as long as nothing of it is built. The page of a feature says what it
does. A change says what will be different, and stands below the feature.

When the requirements are ready, somebody approves them and the design begins ([Approvals](./specs-approvals.md)). When the
tasks are approved, each becomes a work item ([Work items](./specs-work-items.md)).

## Archive, copy or delete

- **Archive a project:** **Settings** > **General**, **Archive project** (its Owners, and the organisation's owners and
  admins). It is deleted 30 days later. Until then those people find it on the Specs home under **Archived**, with
  **Restore**.
- **Copy a project:** **Requirements** > **More actions** > **Copy project** makes a new one with the same documents, templates and
  settings, without specs, work items, tests, releases, knowledge files and people. A link between two copied pages leads to the copy.
  If copying stopped in the middle, the home of the new project says **This copy is not complete** to its Owners: **Copy the
  rest** brings what is missing, **Keep it as it is** ends the notice.
- **Delete a spec, a feature, a design or another document:** open it, then delete it in **More actions** (Owners and
  Admins). For 30 days it stands under **Deleted specs and documents** at the end of the page **Requirements**, where the
  same people **Restore** it with its text, comments and versions. After that it is gone for good.

## When something goes wrong

- "Specs are not available right now": the service is busy or down for a moment. Select **Retry**: what you typed
  is kept, and retrying never creates the project or spec twice.
- "This feature is turned off for now": Nexgile turned Specs, or one part of it, off for a while. Check **Help >
  Service status**.
- "This key is already used in this organisation": choose another key.
- **New project** is missing: you may only look at this organisation. Ask one of its admins to create the project or to
  change your role.
- Anything else: **Help > Report a problem** ([Get help](./cloud-help.md)).
