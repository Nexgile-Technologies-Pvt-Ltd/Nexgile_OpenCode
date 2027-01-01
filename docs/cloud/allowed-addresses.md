# Sign-in only from your addresses

Some organisations let their people work only from the office or through the company's VPN. This page says how an organisation is reached from its own
addresses alone, what happens to everybody else, and how an Owner gets back in who is refused (CTL-4, #2384).

## Turn it on without locking anybody out

An Owner or Admin opens **Settings**, **Sign-in and data**, **Only from these addresses**.

1. **Add the ranges**, each with a name such as "Office" or "VPN": one address (`203.0.113.7`), a range of IPv4 (`203.0.113.0/24`) or of IPv6
   (`2001:db8:1::/48`). A list holds up to 1,000.
2. **Say for whom each range is**: people, tokens, service tokens. A group that has no range is either named under **From anywhere**, or the list is not saved.
3. Write **whom to ask**, for example "the IT desk, phone 4711". Whoever is refused reads it.
4. Choose **Only watch**. Nobody is refused. The page lists who would have been, from where, with which program, and when.
5. After a day or a week, add what is missing, and choose **On**.

The box above the list says from where you came to the page, and whether this address is in the list. A list that is **on** is not saved when it would refuse
you yourself. Two people who change the list at once do not overwrite each other: the second one is told.

| The group | Who that is |
| --- | --- |
| **People** | Everybody in a browser, guests too, and whoever opens a preview |
| **Tokens** | Programs with the API token of a person, and apps that a person connected, the desktop app and the command line too |
| **Service tokens** | Programs with a service token of the organisation, and the directory that keeps the list of its people |

A list may name private ranges such as `10.0.0.0/8`, but they match nobody who comes over the internet: what counts is the address with which somebody leaves
your network. Ask your network team for it, or open the page from the office and read the box.

**Take whole networks for IPv6.** A phone or a laptop changes the end of its IPv6 address every day. Its network stays the same: enter the `/64` or, for a
company, the `/48` that your provider gave you. Where your people have both IPv4 and IPv6, enter both: a browser takes one or the other, and may change in the middle.

## What is refused

Everything that belongs to the organisation: its pages, the REST API, the tools of apps (`/mcp`), the terminal and the chats of its workspaces, documents that are
open, previews and downloads. What is open already ends within a minute, and in most cases within seconds, also when somebody takes a phone from the office's
network to their own.

- **The page says** that the organisation is not reached from here, from which address the person came, and whom to ask. It does not say what the list holds.
- **Signing in to Nexgile itself** works from everywhere, because an account belongs to a person and may have several organisations. The organisation then shows the page above.
- **What a person sees of several organisations at once**, such as their messages, leaves out what belongs to this one. An export of everything about a person
  is given only from an address that all of their organisations take.
- **Messages on a phone** say only that something waits, since nobody knows where the phone is. **Emails go out as before**: a mailbox is outside of what Nexgile
  can close.
- **A link to a file** works for a minute instead of longer while the list is on, because the file comes from the storage and not through the check.
- **A directory** hears the refusal in the words of its own protocol (SCIM), and tries again later. Enter the addresses from which your provider calls, or put
  **Service tokens** under **From anywhere**.

## What is not checked

- Calls that carry a signature: webhooks of Git hosts, of Jira, Slack, Teams, Figma and email, and of the payment service. They prove who they are and bring only
  what happened.
- A message to the [address of a task](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/cloud/start-a-task.md), and an alarm of a monitoring tool: a program of yours calls, not a person, and it proves itself with the secret of that address.
- What people write to the bot of a chat program ([Slack](/guides/cowork-slack), [Microsoft Teams](/guides/cowork-teams)), and what they press there: the call comes from the chat program, which does not say where
  the person is. Whoever connects an account to the bot does it on a page of the organisation, so that is checked. Where **Code** is
  off, nobody can approve anything in a channel. If work must not be started from outside either, do not connect a chat program.
- Nexgile's own machines: the runners of your workspaces and the jobs that work for somebody, such as a scheduled task. Who starts such work by
  hand is checked.
- Machines that you paired: your own machines and the [relay](/guides/inner-systems) in your network. Each has its own key, and calls Nexgile from wherever it stands.
- What anybody may open: a form for feedback that you put on your own website, and an invitation before it is accepted.

## An Owner who is refused

Somebody has to be able to repair a list that is wrong. The page that refuses an **Owner** in a browser has the button **Send me a way back**.

1. A link goes to the email address of the account. It works once, and for 15 minutes. Whoever has it must be signed in as this Owner too.
2. The Owner opens it and presses **Come back in**. This browser is let in for one hour from any address; no other one, and no token.
3. They repair the list.

Both steps stand in the audit log (`address_list.way_back_sent`, `address_list.way_back_used`), and the other Owners see them there. An Admin has no such way.
If no Owner can sign in or read their email any more, support helps after it has checked who asks.

## What is written down

- **The audit log** has each change of the list (`address_list.updated`): whether it watches or is on, how many ranges it has, and which were added and removed (up to 50 of each). It has each refusal as a decision that was
  denied, for one person, address and organisation once an hour. Whichever door they tried first writes it, also the address of a preview.
- **Would have been refused** and **Refused** on the page: who, from which address, with which program, how often, first and last. Such a row is deleted 30 days after its last time.
- The export of the organisation has the list and these rows. The export of a person has the rows about themselves.
