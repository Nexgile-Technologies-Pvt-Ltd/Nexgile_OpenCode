# Connect another system over MCP to Nexgile Specs

This page is for the person who looks after a system that is not in Nexgile's own list: a library of policies, a register of
applications, a wiki, a document archive. A colleague asked you to let Nexgile's agent look things up there. That works when the
system has an **MCP server**: a way for programs with an AI to search and read in it (MCP is the Model Context Protocol). You send
your colleague its address. Then each person signs in there with their own account, or you make one account that only reads. You do
not need an account at Nexgile.

For SharePoint, Google Drive, Confluence and Notion there is a connection of their own. It copies the files you choose, keeps them
up to date, and says when one that a spec rests on changes. Over MCP nothing is copied, and nobody is told of a change.

**Who sees what** depends on who signs in there:

| | Each person | One account that only reads |
| --- | --- | --- |
| The agent finds | what the person who asks may see in your system | what that account can see, for everybody who asks |
| What you do | nothing, or register Nexgile once ([step 1](#step-1-let-people-sign-in-or-make-an-account)) | make the account, and replace its token before it ends |
| The system needs | a sign-in with a browser, as MCP describes it (OAuth) | a token that is sent with every request |

Choose **each person** where the system can do it. With one account, give it no more than all of the people in the project may read.
In both cases, what the agent writes into a spec from an answer can be read by everybody who can open the spec.

## What the system needs

- An MCP server that is reached **over HTTPS from the internet**, with a certificate that browsers trust. An address inside your
  network is refused.
- The transport **Streamable HTTP**, which has one address. The older one, HTTP with SSE, has two and is not supported.
- One of three ways in: a sign-in with a browser for each person (OAuth), a token that is sent with every request, or no sign-in at
  all.

Where each person signs in, the server and the place where people sign in (your identity provider, or the system itself) also need:

- The server says where people sign in: its answer to a request without a sign-in is `401`, and it serves the metadata of
  RFC 9728.
- That place says how, with the metadata of RFC 8414 or of OpenID Connect, and knows
  PKCE with `S256`. One that does not say so is refused.
- It lets a program register itself (RFC 7591), or you register Nexgile there by hand.

The manual of the system says whether it has an MCP server, and at which address.

## Step 1: let people sign in, or make an account

**Each person signs in.** Mostly there is nothing to do: Nexgile registers itself when your colleague connects the system. Where that is
not allowed, your colleague's form says so, and you register Nexgile as an application (a client) in the place where people sign in:

| It asks for | Enter |
| --- | --- |
| The kind of application | a web application |
| The address that people are sent back to (redirect URI) | the one in your colleague's form. It ends in `/api/v1/oauth/system-callback` |
| The way to sign in | the authorization code with PKCE, and a refresh token if you can choose it, so that people do not have to sign in every day |

Then send your colleague the client ID, and the client secret if the place gives one.

**One account that only reads.**

1. Make an account in the system for Nexgile alone, and not one of a person: access that belongs to a person ends when they leave.
2. Give it the right to read what the people of the project need, and no right to change anything.
3. Make a token for it. Note the day it ends, if it has one.

## Step 2: send your colleague what they need

| What | An example |
| --- | --- |
| The whole address of the MCP server, with its path | `https://mcp.contoso.com/docs` |
| Where each person signs in: the client ID and its secret, only if you registered Nexgile by hand | `nexgile-specs` |
| With one account: the token | Send it the way your company sends passwords, not in an email or a chat |
| The name of the header the token goes into, if it is not `Authorization` | `X-Api-Key` |
| The day the token ends, if there is one | `30 June 2027` |

Without another name, Nexgile sends the token as `Authorization: Bearer` followed by the token.

Your colleague enters this in Nexgile under **Settings, Connections**. Nexgile tries it at once and shows what the server offers. Where
each person signs in, your colleague signs in there first, for only then does the server say what it offers. Everybody else signs in
for themselves in Nexgile, on the **Knowledge** page of a project.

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

Nexgile believes what the server says of its tools. That is why an account that everybody uses should have no right to change anything:
then a wrong word does no harm. Where each person signs in, limit what Nexgile may do in the place where people sign in, if it lets you.

After that an owner or admin of your organisation says for each project whether its agent may ask there.

## When Nexgile says that something is wrong

| Nexgile says | What to do |
| --- | --- |
| There is no MCP server at this address that Nexgile can talk to. | Check the whole address, with its path. A server with the older transport can't be connected. |
| This server does not say where people sign in, or not as MCP asks for it. | See [what the system needs](#what-the-system-needs), or make one account that only reads. |
| Nexgile cannot make itself known there by itself. | Register it by hand, as in [step 1](#step-1-let-people-sign-in-or-make-an-account). |
| The sign-in was refused. Check that you have the newest one. | The token was replaced, its last day has passed, or it goes into another header. Send the newest one. |
| This address leads into a private network, which Nexgile does not call. | The server has to be reachable from the internet. |
| The system offers nothing that the agent could use. | The server names no tool to this account. Look at its rights. |

## What the check does

When a connection is made, and each time somebody presses **Check now**, Nexgile signs in and asks the server for the list of its
tools. It uses none of them.

Where each person signs in, only the metadata is read, and the list of tools with the account of whoever pressed the button.

After that the agent asks while it writes a spec or answers a person: at most 30 times for one answer, and 120 times a minute for
your whole organisation. A question has the words that the agent looks for. One that seems to hold a password or a key is not sent.

## What Nexgile keeps, and for how long

- **The token.** Encrypted with a key of your organisation. The app never shows it again, also not to your colleague. It is deleted
  when the connection is removed.
- **Where each person signs in: what the system gave Nexgile for that person** (an access token and mostly a refresh token), encrypted
  the same way. Never a password. It is used only when that person asks the agent. It is deleted when they sign out or leave the
  organisation, and when the connection is removed or its sign-in replaced. Nexgile also gives it back to a place that takes that
  (RFC 7009) when a person signs out.
- **The names and descriptions of the tools**, until the connection is removed.
- **No document and no answer is copied.** What the agent writes with the help of an answer stays, as does what it says of it in the
  chat.
- Nexgile's logs say that a question was asked and how long it took, and neither its words nor the answer.
- Backups hold what was deleted for 35 days more.

**Who can read the copies:** there are none. Who may ask the agent there: everybody with a role on the whole project, and no guest.
Where each person signs in, they get what they may see in your system; with one account, what that account can see.

An answer is data for the agent and never an instruction. The server gets no way to ask Nexgile, or its AI model, for anything.

## How to stop it

- Take the token back, or close the account. Where each person signs in, take the consent back or remove the application. This needs
  nothing from Nexgile, and the next question is refused.
- A person who is signed in presses **Sign out** beside the system.
- In Nexgile, an owner or admin can pause the connection or remove it. With a removed one no agent asks there any more, at once.

To replace a token, make the new one first. Your colleague enters it under **Replace sign-in**, and the old one stays until the new
one works.

## For your firewall and your logs

- Nexgile calls only the address you gave, over HTTPS. It follows no redirect. Where each person signs in, it also calls the place where
  they do, which may have another address, and people open that place's page in their own browser.
- Its requests carry a `User-Agent` that starts with `ISV|Nexgile|Specs/`.
