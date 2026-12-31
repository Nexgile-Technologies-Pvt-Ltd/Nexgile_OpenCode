# A person's own sign-in at a source

This page says what Nexgile keeps when a person signs in to a source with their own account (CTL-7, #2387), who can use it, and what could go wrong. It is for
whoever reviews the code of it or answers a customer's question. The guide for the people who use it is
[personal-sign-ins.md](../cloud/personal-sign-ins.md), and [ADR 0049](../adr/0049-calls-with-a-persons-sign-in.md) says why the platform makes these calls.

## Where it is, and who can use it

- **In one column**, `person_source_sign_ins.tokens_encrypted`, encrypted with the organisation's key (AES-256-GCM, bound to the row). It is encrypted again
  when that key is changed, and gone for good with the key. How Nexgile is known at a service is in `person_sources.client_encrypted`, in the same way.
- **Never in a workspace.** The runner sends what to call and for whom, and gets the answer. Neither its disk, its memory, its environment nor a line out of it
  has a token, a key or the name of one.
- **In no answer.** The pages show the source, the name of the account as the service says it, and since when. The audit log has neither the account nor the
  address of a call. A log line has the ids of the organisation, the workspace, the source and the person, and the number of the answer.
- **For one person in one organisation.** Somebody in two organisations signs in twice.
- **Never more than both may.** The token is the person's own, so the service lets it do nothing that they may not.

## What each call is asked again

`apps/platform-api/src/modules/person-sources/call.ts` reads the rows for each call, and every 15 seconds while a long answer comes:

1. The runner's session names the workspace and the organisation. A runner cannot name another one.
2. The switch is on for the organisation.
3. The source is one of this workspace, and an Owner or Admin chose own sign-ins for its address.
4. The person has the role Editor or Owner in the workspace now, and worked there a moment ago. Work that nobody waits for has the person who owns it, and only
   when the choice allows it.
5. The person is signed in there.

When one of them does not hold, nothing is sent, and an answer that is under way ends.

## Where a call can go

- To the address that the administrator chose, and for an API below it. `..` in any spelling, another host and an address in the path are refused
  (`packages/platform-client/src/source-address.ts`).
- Over HTTPS only, and never into a private network: the name is looked up once, and the connection goes to the address that was checked
  (`apps/platform-api/src/http/safe-fetch.ts`).
- A redirect is not followed with the sign-in, with one exception: an MCP server that has its place at the same address with a slash at the end sends there with 307 or
  308, and that is the same address.
- What a workspace says of a source, such as its pages to sign in or the header for a key, is a proposal. The administrator sees the host where people will sign
  in before they choose. From then on what is kept with the choice holds, whatever is changed in the workspace. The pages of Google, Microsoft and Slack are
  written in the code, and their sign-ins go to hosts of theirs only.

## How it is got

The person starts on a page of Nexgile, and only for themselves. The sign-in follows OAuth 2.1: PKCE with S256, a state that is good once and for ten minutes and
of which only a hash is kept, the issuer in the way back where the service sends it, and the address of the source as the `resource` of the token. The person who
comes back has to be the one who began, signed in to Nexgile in the same browser. A link that somebody sends to somebody else connects nothing.

## How it ends

| What happens | Here | At the service |
| --- | --- | --- |
| The person signs out | at once | where it offers that (RFC 7009, or its own way) |
| An Owner or Admin ends one, or all | at once | the same |
| The person leaves the organisation or is removed, or their account is disabled | at once, with the row of their membership | the same |
| The source goes back to one sign-in for all, or gets another client | at once, for everybody | the same |
| The organisation is deleted | with it | the same |
| The service refuses it | the tokens are deleted, and the person reads that they have to sign in again | it is over there |

## What an attacker could try

| Who | What | What stands against it |
| --- | --- | --- |
| Somebody who works in the workspace | Reads the token of a colleague on the disk, in a process or on the line | It is not there |
| The same | Lets the runner make a call for a colleague who is not there | The colleague has to have worked in this workspace a moment ago. **What is left**: whoever controls the runner can, while a colleague works in the same workspace, make a call for them. A workspace is a place for people who trust each other with what the agent does; the service's own record, the time of the last use on the person's page and the log of the platform show such a call |
| The same | Points a source at a server of their own, to collect tokens | The sign-in belongs to the address. Another address is another source, for which an administrator has not chosen anything |
| The same | Asks through a connection that is open for a colleague: a list of prompts, a button on a page, the page of the server | Each connection is one person's. A button asks for whoever pressed it, over a connection of their own, and what a server says to one person is not shown on the page that everybody reads |
| The owner of another workspace | Adds a source with the same address, so that a colleague's sign-in serves there | It serves the colleague's own messages there and nobody else's |
| A server that is a source | Answers with the token in its text, or sends a redirect to another host | The word is replaced in the answer, and the redirect goes without it |
| A server that is a source | Makes the platform call something in Nexgile's own network | Private addresses are refused, for the source, its pages to sign in and its redirects |
| An agent that a text fooled | Writes in the person's name | The same as before: permission modes and approvals decide about each tool, whoever's sign-in it is |
| Somebody with a copy of the database | Uses the tokens | They are encrypted with a key that is not in it |

## Tests

`apps/platform-api/src/modules/person-sources/__tests__/`: `person-sources.integration.ts` holds each line of this page, and
`person-sources-mixed.integration.ts` makes 1,000 mixed calls of three people over two copies of the service, and kills or cuts what is under way. The made-up
service (`infra/dev/fake-oauth-mcp/tickets.ts`) refuses what the standards say it has to, and keeps its own record of who was there.
