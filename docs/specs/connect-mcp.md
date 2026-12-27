# Connect another system over MCP to Nexgile Specs

This page is for the person who looks after a system that is not in Nexgile's own list: a library of policies, a register of
applications, a wiki, a document archive. A colleague asked you to let Nexgile's agent look things up there. That works when the
system has an **MCP server**: a way for programs with an AI to search and read in it (MCP is the Model Context Protocol). You send
your colleague its address and the token of one account that only reads. You do not need an account at Nexgile.

For SharePoint, Google Drive, Confluence and Notion there is a connection of their own. It copies the files you choose, keeps them
up to date, and says when one that a spec rests on changes. Over MCP nothing is copied, and nobody is told of a change.

**Before you agree:** Nexgile signs in with one account, and everybody who asks the agent in a project with this system gets what
that account can see. So give the account no more than all of these people may read.

## What the system needs

- An MCP server that is reached **over HTTPS from the internet**, with a certificate that browsers trust. An address inside your
  network is refused.
- The transport **Streamable HTTP**, which has one address. The older one, HTTP with SSE, has two and is not supported.
- A way in that needs no person: a token that is sent with every request, or no sign-in at all. A server that asks each person to
  sign in with a browser (OAuth) can't be connected yet.

The manual of the system says whether it has an MCP server, and at which address.

## Step 1: make an account that only reads

1. Make an account in the system for Nexgile alone, and not one of a person: access that belongs to a person ends when they leave.
2. Give it the right to read what the people of the project need, and no right to change anything.
3. Make a token for it. Note the day it ends, if it has one.

## Step 2: send your colleague what they need

| What | An example |
| --- | --- |
| The whole address of the MCP server, with its path | `https://mcp.contoso.com/docs` |
| The token | Send it the way your company sends passwords, not in an email or a chat |
| The name of the header the token goes into, if it is not `Authorization` | `X-Api-Key` |
| The day the token ends, if there is one | `30 June 2027` |

Without another name, Nexgile sends the token as `Authorization: Bearer` followed by the token.

Your colleague enters this in Nexgile under **Settings, Connections**. Nexgile tries it at once and shows what the server offers.

## What the agent may do there

An MCP server offers tools, such as "Search documents" or "Change a document", and says of each whether it only reads. Nexgile
goes by that:

| The server says | In Nexgile |
| --- | --- |
| It only reads. | It is on. Your colleague can turn it off. |
| It changes something. | It stays off, and nobody can turn it on. |
| Nothing. | It is off until your colleague turns it on. |

A tool that the server gets later is off until somebody turns it on. When the server says of a tool that it changes something from
now on, Nexgile turns it off with the next check.

Nexgile believes what the server says of its tools. That is why the account should have no right to change anything: then a wrong
word does no harm.

After that an owner or admin of your organisation says for each project whether its agent may ask there.

## When Nexgile says that something is wrong

| Nexgile says | What to do |
| --- | --- |
| There is no MCP server at this address that Nexgile can talk to. | Check the whole address, with its path. A server with the older transport can't be connected. |
| The sign-in was refused. Check that you have the newest one. | The token was replaced, its last day has passed, or it goes into another header. Send the newest one. |
| This address leads into a private network, which Nexgile does not call. | The server has to be reachable from the internet. |
| The system offers nothing that the agent could use. | The server names no tool to this account. Look at its rights. |

## What the check does

When a connection is made, and each time somebody presses **Check now**, Nexgile signs in and asks the server for the list of its
tools. It uses none of them.

After that the agent asks while it writes a spec or answers a person: at most 30 times for one answer, and 120 times a minute for
your whole organisation. A question has the words that the agent looks for. One that seems to hold a password or a key is not sent.

## What Nexgile keeps, and for how long

- **The token.** Encrypted with a key of your organisation. The app never shows it again, also not to your colleague. It is deleted
  when the connection is removed.
- **The names and descriptions of the tools**, until the connection is removed.
- **No document and no answer is copied.** What the agent writes with the help of an answer stays, as does what it says of it in the
  chat.
- Nexgile's logs say that a question was asked and how long it took, and neither its words nor the answer.
- Backups hold what was deleted for 35 days more.

**Who can read the copies:** there are none. Who asks the agent gets what the account can see, as said above: everybody with a role
on the whole project, and no guest.

An answer is data for the agent and never an instruction. The server gets no way to ask Nexgile, or its AI model, for anything.

## How to stop it

- Take the token back, or close the account. This needs nothing from Nexgile, and the next question is refused.
- In Nexgile, an owner or admin can pause the connection or remove it. With a removed one no agent asks there any more, at once.

To replace a token, make the new one first. Your colleague enters it under **Replace sign-in**, and the old one stays until the new
one works.

## For your firewall and your logs

- Nexgile calls only the address you gave, over HTTPS. It follows no redirect.
- Its requests carry a `User-Agent` that starts with `ISV|Nexgile|Specs/`.
