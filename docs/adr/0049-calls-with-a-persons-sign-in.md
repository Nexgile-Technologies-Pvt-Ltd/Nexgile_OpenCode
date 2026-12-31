# 0049. The platform makes the calls that go out with a person's own sign-in

- Status: Accepted
- Date: 2026-12-31
- Decision: D49
- Decided by: dev18, in CTL-7, as the plan #2293 of the owner leaves this choice to whoever builds it ("choose the safer one and write down why"); the owner can change it until the issue's criteria are signed off
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2387

## Context

A source of a cloud workspace has one sign-in, which its runner keeps (`packages/shared/src/sources/credential-manager.ts`), and everybody who works there uses it. So the agent of one person reads what only another one may read, and the record of the service shows one account for all. With CTL-7 each person signs in with their own account, and a call goes out as the person whose message or thread it serves.

Several people work in one workspace. An agent runs commands there, and so does each of them in the terminal. Whatever is on the disk, in the memory of a program or on a line out of the workspace can be read by somebody who works in it.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. The runner gets a person's token for each call, good for a short time | A route that gives out tokens | The runner calls the service itself, as it does today | Services decide how long a token is good: an hour at most of them, and a key of an API for years. For so long it is a sign-in of one person in a place where others work |
| B. The platform makes the call, and the runner gets the answer | Each call goes through the platform: its traffic, its address and its limits. The network rules of the workspace do not see it | No token is ever in a workspace. A sign-in that ends is over at the next call, and everything that needs it is in one place | The platform calls addresses that a source names, so it has to refuse its own network and everything below the address that is not the source |
| C. The gateway in front of the workspace puts the token in | A gateway that opens TLS, with a certificate that each program has to trust | The programs do not notice | The gateway stands beside the workspace and has the tokens of everybody in it. It does not know for whom a call is |

## Recommendation

B. A keeps the promise only for services whose tokens end with the call, and there are hardly any. C moves the token one container further and needs a word from the workspace about whose call it is anyway.

## Decision

Accepted on 2026-12-31.

- **The runner says what to call and for whom, and never sees with what** (`packages/platform-client/src/internal/person-sources.ts`). For whom is a person who wrote the message, or work that nobody waits for. The platform decides whose sign-in that is (`apps/platform-api/src/modules/person-sources/who.ts`): somebody who works in this workspace now, or the owner of the work.
- **The choice belongs to the address**, not to a workspace. An Owner or Admin chooses once for the organisation, and each workspace that has a source at this address follows. A source that points elsewhere is another source, and nobody's sign-in goes there.
- **That choice is the permission for the address.** A call that the platform makes does not pass the list of hosts of the workspace. Only an Owner or Admin can bring about such a call, by choosing, and only to this address.
- **Nothing outside the source.** An MCP server is called at its address and nowhere else, an API below its own. A redirect is not followed: it goes back to the runner, which follows it as itself, under the network rules of the workspace and without the sign-in. Addresses in a private network are refused.
- **Nothing comes back** of what the person is known by there. Headers that can hold it are left out, and in a body that repeats it the word is replaced.
- **Tokens stay encrypted** with the organisation's key, are renewed by one request while the others wait, and end at the service too where that offers a way.

## Consequences

- The service sees the address of the platform. A company that lets its services be called from some addresses only adds those of the platform.
- A source at an address in a company's network has no own sign-ins: neither a browser nor the platform reaches it. It keeps the one sign-in of the workspace.
- A program that a person starts in the terminal has no sign-in of theirs. Only the agent's tools for sources have it.
- A call costs one way more, and is slower by a few milliseconds.
- One trust remains with the people of a workspace: who may add sources there can add one with the same address, and a person's sign-in then serves that person's own messages there too. It is never used for somebody else, and the person sees when it was used last.

## Issues this unblocks

CTL-7 (#2387), and CTL-8 (#2388) beside it on the same page.

## Until accepted

Nothing waits: the choice is made.

## How to revisit

When services give out tokens that are good for one call and one program, such as with [DPoP](https://www.rfc-editor.org/rfc/rfc9449), so that whoever copies one can do nothing with it.
