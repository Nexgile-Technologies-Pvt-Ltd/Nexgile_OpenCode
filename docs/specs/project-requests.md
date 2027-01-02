# Requests between projects

"We need a field from the customer team by May." "They never told us." A request (SGN-5) puts it in writing: one project
asks another project of its organisation for one thing by a date, and gets a yes with a date or a no with a reason. Until
it is done, the work that needs it waits, and says so.

This page is for people who use the app, for project Admins and Owners, and for developers. A request is no common plan:
each project keeps its own work items, and decides itself what it does.

## Asking

**Ask another project** is on a work item, in the menu of a spec, and on the project's page **Requests between
projects** (in the menu of the page **Work**). Editors and above see it.

- **Asked of** offers the projects that take requests. You need no role in them, and you see their name alone. When there
  are more than 50, type a part of the name.
- **What do you need?** is one line of at most 300 characters. **What it must do, and why** is the rest, at most 16 KB.
  The people of the other project may see none of your documents, so write down all they need to know.
- **Needed by** is a day from today on (days are UTC days).
- On the page of the requests you also name the **work item that waits for it**. A request sent from a spec is for that
  spec: it is listed there, and no work item waits for it.

A request has a key, such as `NEX-R4`: your project's key and a number. You can change it until it is answered and after
a yes too; the other project hears of each change, but its work item stays as it is. **Withdraw** ends it.

A work item can have 20 open requests and a project 500.

## Answering

The person the project names for requests hears of a new one, or its Owners and Admins when it names nobody. All of them
may answer, from the notice or from the list **Others need from us**.

- **Accept** needs a date. It makes a work item of the type Feature with the title and the words of the request, or takes
  one the project has already. The date becomes the due date of that work item. When it is later than the date it is needed by,
  the dialog says so, and the asking project is warned.
- **Refuse** needs a reason, which the asking project reads. A request that was accepted can still be refused; the work
  item then stays as it is.
- **Change the date** moves the promise and the due date of the work item together. Moving the due date on the work item, on
  the board or on the roadmap does the same.

The request follows that work item:

| The work item | The request |
| --- | --- |
| is done | is done, and nothing waits for it any more |
| is opened again | is open again, and the work waits again |
| gets another due date | is promised for that date |
| is canceled or deleted | stays accepted, with a warning |

## While it is open

A request that waits for an answer or is accepted counts like a dependency of the work item it was sent for:

- the item's page lists it under **Requests between projects**, with its state and both dates;
- the board's card counts it in "Waits for", and the filter for blocked items finds the item;
- **Run in cloud** warns, as it does for any other open dependency, and **Start anyway** goes on;
- an agent reads it in the item's brief, under "Other projects";
- the item's line in `tasks.md` has `_Request: NEX-R4_` ([work-items.md](work-items.md#items-and-tasksmd)).

Two projects cannot wait for each other in a circle. A yes, a request or a dependency that would close one is refused, and
the message names the projects.

## What the other side sees

Both sides read the title, the words, both dates, the state, a reason, the name of the other project and the key of its
work item. Nothing else crosses over: no title or status of the other work item, no document, no comment, and no name of a
person. Who has a role in the other project too gets a link to it, and sees there what that role shows.

## Warnings

| When | Who hears |
| --- | --- |
| The promised date is later than the date it is needed by, or it moved | the asking project |
| Nobody answered for five working days (Monday to Friday), from 06:00 UTC | the asking project, once |
| The work item that was to deliver it is canceled or deleted, or was done and is open again | the asking project |
| The request changed or was withdrawn, or the work item that needs it is canceled | the project that was asked |

Of the asking project, who sent the request and who works on the item hear; when neither can see the project any more, its
Owners and Admins. Notices come in the app and by email ([notifications](../cloud/notifications.md)). They name the
request, the dates and the other project, never what is needed or why it was refused.

A project that is archived, or whose [system was switched off](close-old-system.md), gets no new requests and no notices. What
was open with it stays open, with a warning on the other side, and can be withdrawn. Deleting the project that asked deletes its requests; deleting the one that was asked keeps them, with
its name.

## Settings

**Project settings**, tab **Requests from projects**. Everyone on the project reads them; its Admins and Owners change
them.

| Setting | Default |
| --- | --- |
| Other projects may send requests to this project | on for a project that everyone in the organisation sees, else off |
| Who hears of new requests | the project's Owners and Admins; or one person who may change work items |

Turning it off stops new requests. Those that were sent are still answered.

## Who can do what

| | Viewer, Commenter | Editor | The person named | Admin, Owner |
| --- | --- | --- | --- | --- |
| Read the requests of both lists, and the settings | yes | yes | yes | yes |
| Send, change and withdraw | no | yes | yes | yes |
| Accept, refuse, change the date | no | no | yes | yes |
| Change the settings | no | no | no | yes |

## When it does not work

- **I can't find the project.** It takes no requests, it is archived, or it can only be read. Ask one of its Owners to turn
  them on in its settings.
- **Accept is refused with two names of projects.** Your work item waits for theirs already, through one request or
  several. Take one of them away, or deliver the request with another work item.
- **The other project never answered.** After five working days you are told. The request's page has its state; withdraw it
  when you no longer need it.

The kill switch `specs.project_requests` hides the pages and buttons and stops the notice of requests without an answer.
What was agreed keeps standing: work items still wait, and still follow each other
([runbook](../runbooks/kill-switches.md)).

For developers: the module is `apps/platform-api/src/specs/project-requests/`
([README](../../apps/platform-api/README.md)), and its pages are in `apps/web/src/specs/requests/`.
