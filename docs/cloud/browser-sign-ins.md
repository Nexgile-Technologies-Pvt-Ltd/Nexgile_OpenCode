# Browser sign-ins for the whole organisation

A workspace keeps a sign-in at a test environment [for itself](browser-and-terminal.md#the-browser-panel). With **For the whole organisation** (SHW-9, #2347) an
Owner or Admin signs in once, and every workspace that opens the same environment is signed in: nobody types a password, and no agent asks for one.

It is off until it is switched on for an organisation (`cloud.org_sign_ins`, [the switch](#for-the-one-who-runs-it)).

## Share a sign-in

1. Open a test environment of the project in the browser of a workspace, and sign in. Or let the agent sign in with a test account.
2. Above the page stands "Remember this sign-in", as before, and beside **Save** the button **For the whole organisation**. Only Owners and Admins see it.
3. Say for how long it holds: 1, 7 or 30 days. A week is chosen.
4. When the project file names a test account of this environment, say what happens when it ends: the workspaces **sign in again by themselves** with
   that account, or somebody signs in and shares it again.
5. Press **Share**.

The dialog names the address and every site that the sign-in holds for. Read them: whoever works in a workspace whose project file names this
environment can do there what this sign-in can do. Share the one of a test account, not your own.

The question waits for 15 minutes. After that the button in the browser has to be pressed again. Sharing one for an environment that has one already takes
the place of the first. When two people do that at the same moment, the second one is told and looks at it again.

## Which workspace gets it

A browser gets the sign-in when all of this holds:

- The project file (`.nexgile/browser.json`) names an environment with **the same name and the same address**: the same protocol, host, port and path. An
  environment of the same name at another address gets nothing, and one at the same address with another name gets nothing either.
- That file is approved in the workspace (**Settings > Browser > Sites**).
- The member may use saved sign-ins of the browser (the right [Use saved sign-ins of the browser](roles.md)).
- It is the workspace's usual browser. A browser session with a name of its own is there to be somebody else, so it starts signed out.
- The workspace keeps no sign-in of its own for this environment. Its own one comes first.

It is handed over when a browser opens the environment for the first time. Whoever then signs in as somebody else, or signs out, is left alone: it is their
browser. The bar above the page says "Signed in to staging with the
sign-in of the organisation".

**Never for production.** An address that a project file of the organisation marks as production gets no sign-in, also when another file calls it staging. One that
was shared before ends when a file marks its address. Cookies that the site of a production environment would get too are left out when a sign-in is shared.

[Test runs](../specs/tests.md) of written cases and browsers that work without a network sign in as they did before: they get none.

## When it ends

| What happens | What the workspaces see |
| --- | --- |
| Its time is over, or the site does not take it any more, and it has a test account | The first workspace that notices signs in again by itself, and shares the new cookies with all. The others wait a moment and get the new ones |
| The same without a test account | It ends. The agent hears it once, in words, and goes on signed out |
| The account does not get in: a wrong password, a page without fields that we know, a question for more | Nothing is tried for a quarter of an hour. After three times nobody tries any more, and the Owners and Admins get a [notification](notifications.md) |
| The site takes a sign-in only from where it was made | Each workspace signs in for itself with the test account, and the sign-in of the others stays |
| Somebody presses **End** | The cookies and the storage of its sites go out of every running browser within a minute |
| Whoever shared it leaves the organisation | Without a test account it was their own sign-in: it ends. With one it stays |
| The switch is turned off | As with **End**, for all of them. Turned on again, they are there again |

When a page asks for a sign-in while somebody fills in a form, the workspace signs in in a tab of its own, and the form stays as it is.
A person who opens the environment first gets the same: whether the site still takes the sign-in is seen before their page opens, and where it does not, the workspace
signs in again first. A page that a person has open never changes under their hands: when the site signs them out there, the agent's next page does the rest.

Signing in by itself is done by a program, not by a model: it looks for a field for the user name, one for the password and one for a code of six digits,
which it makes from the key of an authenticator. It types them only on a page of the sites that the dialog named, and only over `https:`,
unless the project file itself names the environment with `http:`. A picture to read or a message to a phone needs a person.

## The page Settings > Browser sign-ins

Owners and Admins see here what is shared: the environment with its address, whose test account it is, who shared it, until when, which workspace opened it last and how
often in the last seven days. Press **Used …** to see all workspaces that opened it in the last 90 days. The search looks at names and addresses.

- **Renew** throws the cookies away: the next workspace that opens the environment signs in again with the test account. Use it after the password changed
  back, or as soon as the reason that the list names for a failed try is repaired: then nobody waits a quarter of an hour for the next one. Without a test
  account there is no Renew: share a new one.
- **End** takes it away from everybody.
- **Never** stands at the environments that a project file marks as production. There is nothing to press.

One that ended stays in the list for 30 days with the reason. No page, no file, no [export](platform-exports.md) and no answer of the API shows a cookie or a password.

## What is kept, and where

- The cookies, the storage of the sites, and the user name, password and authenticator key of the test account are kept on the platform, encrypted with
  the key of the organisation ([secrets and keys](secrets-and-keys.md)). What waits for **Share** is deleted after 15 minutes.
- A runner gets them for an environment of an approved file and keeps them in the browser, as it keeps every sign-in. Their values are hidden in what an agent
  reads: the results of the browser tools show a name in brackets in their place, and no log has them.
- The test account can be typed by name in the other workspaces too (`browser_tool fill` with the name of the account), at the sites of the sign-in and nowhere else.
- The [audit log](audit-log.md) has who shared, renewed and ended one, and when a workspace signed in again by itself: `browser_sign_in.shared`,
  `browser_sign_in.renew_asked`, `browser_sign_in.renewed`, `browser_sign_in.ended`. It has the environment, the address and the name of the account, never a value.

An agent can use what a sign-in opens. As with every sign-in in a browser, a program that an agent starts inside of the page can act with it, so share test accounts
that may do no more than a test needs.

## For the one who runs it

- The switch is `cloud.org_sign_ins`, off by default ([feature flags](feature-flags.md), [what happens when it is turned off](../runbooks/kill-switches.md)).
- A runner asks with its heartbeat, every 20 seconds, whether something changed. While the platform is away it keeps what it has, asks again at the next heartbeat, and
  opens environments with what the workspace has of its own.
- One workspace at a time signs in again: it has 90 seconds for it, then the next one may. It is the platform that decides, so two copies of it, or a
  workspace that is killed in the middle, never sign in twice.
- An old runner image does not know any of this and works as before. A new one with an older platform hears of no version, and does not ask.
- `browser_sign_ins.sweep` ends once an hour what is over, and deletes what nobody shared, uses after 90 days and what ended 30 days ago.
- An organisation has 1,000 of them at most, and a sign-in at most 1 MB ([limits](limits.md)).
