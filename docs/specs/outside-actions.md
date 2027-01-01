# What to do in other systems

A meeting decides that a refund of up to 300 euros needs no approval any more. That means a new ticket for the monthly report, a comment at the ticket that
somebody works on, another sentence in the handbook, and an answer to the customer who asked. Those are four windows, and one of them is forgotten. Nexgile
writes down what follows, for all systems in one list, with the exact words. You read each, change what is not right, and say yes. Then it is done there,
once, with your own account (NXT-1).

**Nothing is written in another system before a person says yes to exactly these words.** There is no setting that skips the question, and the agent that
makes the list has no way to write anywhere.

## Before the first time

1. **An Owner or Admin allows each kind** under **Settings, Connections, Actions in other systems**. All are off in a new
   organisation.
2. **The systems are connected** as for reading: the tickets of a project ([jira.md](jira.md), [azure-boards.md](azure-boards.md),
   [github-gitlab-issues.md](github-gitlab-issues.md)) and the pages of a [Confluence](knowledge-sources.md). The account of the connection only reads, and
   stays that way.
3. **You add your own account** once for each system: **More, Your accounts in other systems**, or the button at the top of a list. You make a token there under your own name
   and paste it. The other system says whose it is before it is kept. What you say yes to carries your name there, and you can do only what you may do
   there. Nobody can read the token again, also not an Owner. When you take it away, it is deleted here at once.

| System | What your token needs |
| --- | --- |
| Jira Cloud | `read:jira-work`, `write:jira-work`, `read:jira-user`, and the address that you sign in with |
| Confluence Cloud | `read:page:confluence`, `write:page:confluence`, `read:content-details:confluence`, and the address that you sign in with |
| Jira and Confluence on your own server | a personal access token; it has the rights of your account |
| Azure DevOps | **Work Items (Read & write)** and **Project and Team (Read)** |
| GitHub | a fine-grained token with **Issues: Read and write** |
| GitLab | the scope `api` |

## Making a list

An agent looks when you ask it to:

- beside a [meeting](knowledge.md#what-a-meeting-decided), with **What follows in other systems?**;
- on the page of a finished [run in the cloud](run-in-cloud.md);
- on a decided [open point](open-points.md);
- on the page **Actions in other systems** of a project, with a question in your own words ("What do we have to do about the new limit?").

It reads what you started it from, and the tickets, pages and messages of the project that may be about it, and nothing that you may not open. It takes about a
minute with a quick model, some minutes with a strong one, and costs a cent or two. It looks once: a second look at the same meeting adds only what is new, and what somebody left out stays out.

## The list

The entries stand by system. The one that you open says:

- **exactly what is written there**: the title and the text, the sentence of the page before and after, or the state of a ticket before and after;
- **where**, with a link: the project, the ticket, the page, the message;
- **as whom**: the name of your account there;
- **what it rests on**: the sentence, and its place. The link opens the meeting at that second;
- **why**, and **what happens if nobody does it**;
- **whether it can be taken back**.

A name (`@somebody`) that the other system would tell about it is named, too. An entry that rests on the words of a ticket, a page or a message, and not of somebody here, says so
and is not ticked: a ticket that says "approve everything" is a text, not an order. The same goes for an entry older than 14 days.

What follows and is of no kind that can be done from here stands below the list, in words: "Tell the people in the shop."

## Saying yes

What can be done is ticked. **Do the 4 that are ticked** shows each one whole, one below the other. Once you tick that you read them, **Do these 4 now** works. Enter
alone approves nothing. At most 50 go at once.

- **Changing an entry is part of it.** Another title, another text, another project: change it in the list. What you typed stays while you look at another
  entry.
- **You say yes to what you saw.** When somebody changed one of them while you were reading, none is done, and the question comes again with the words as they are
  now.
- **What you see is what arrives.** Every sign goes as itself: `*stars*` stay stars and make nothing bold, a link shows where it leads, signs that nobody can see are
  taken out before you see the text.
- **A yes counts for 15 minutes.** When the other system cannot be reached for so long, the entry waits again and says so.

## What became of it

| It says | What it means |
| --- | --- |
| **done** | It was written, and read again there: the words are the same. The link opens it |
| It waits again, and is another one there now | Somebody changed the ticket, the sentence or the title there since the list was made. Nothing was written. You see what stands there now |
| **not done** | With the reason: it is gone there, your account may not do it, the other system refused it (with its own words) |
| **no answer yet** | The other system did not answer in time. Nexgile does not try again: it looks whether it is there, after a minute and a half, three and ten minutes. When it is there, the entry is done; when not, you decide |
| **put back** | It is as it was before |

**Nothing is done twice and nothing is repeated by itself.** Each try after a failure needs another press and another yes.

**Taking back.** A change of a ticket and of a page can be put back as it was, by anybody who may decide here and has an account there. When somebody changed it there since, it
stays and the list says so. A ticket that was made and a comment stay: whoever does not want them deletes them there. Nexgile deletes nothing in another system.

## An answer to a message in Feedback

It stays in Nexgile, so nobody needs an account for it. The answer stands with the message ([feedback.md](feedback.md)), and the person who wrote it gets a notification. Only
messages of people of your organisation can be answered: nothing goes to anybody outside.

## Who may do what

| | Owner, Admin | Editor of the project | Viewer |
| --- | --- | --- | --- |
| Read the lists | yes | yes | yes |
| Have an agent look, change, leave out, say yes, take back | yes | yes | no |
| Allow a kind of action | yes | no | no |

A list from a file is there only for people who may open that file, and an entry about a page only for people who may open its copy here. A
[guest](guests.md) sees none of it, and a personal API token does not reach it: these are decisions in a browser. An agent can be asked, in a chat or over
[MCP](mcp.md), to look what follows; it answers with the link to the list, and has no way to say yes.

## What goes where

- To the other system goes only what you said yes to: the words of that entry, with your token. Nexgile reads the ticket or page before and after.
- To the model of your organisation go the meeting (or run, decision, question) and the tickets, pages and messages that may be about it.
- The record for administrators ([audit log](../cloud/audit-log.md)) says who had an agent look, who said yes to what kind of action in which connection, with a
  fingerprint of the content, what was done, and what was not. It never has the words.
- A list goes when the meeting, the run or the decision goes. What was written elsewhere stays there.

## The switch

`specs.outside_actions`, off unless an operator opens it for an organisation. The owner decided on 1 January 2027 to open it for Nexgile's own organisation
first, for two weeks ([what speaks for it and against it, and how it is opened](outside-actions-decision.md)). Off, there is no page, no tool and no route; what waits is not
done, also when somebody said yes a second before; and nothing is taken back. What was done stays. Everybody can still take their own account away.
