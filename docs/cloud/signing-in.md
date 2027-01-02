# Signing in to the web app

How a person signs in to the Nexgile Code web app, joins or creates an organisation, accepts an invitation, sees where
they are signed in, and signs out. The pages are WEB-03's (`apps/web/src/pages/`); the server side is PLT-03
([sign-in.md](sign-in.md)) and PLT-04 ([organisations-and-roles.md](organisations-and-roles.md)).

On the local stack (`bun run cloud:dev`, [local-stack.md](local-stack.md)) open `http://localhost:5180/`. Use
`localhost`, not `127.0.0.1`: the session cookie belongs to the host in platform-api's public address.

## Signing in

Every page of the web app that needs you to be signed in sends you to **Sign in** first, and back to the same page
afterwards (the address you opened is kept in `returnTo`; only a path of the web app is accepted, anything else lands on
the start page).

1. Press **Continue with your Nexgile account**. Your browser goes to the Nexgile account; on the local stack that is
   the development provider's page, which lists the seeded people (`owner@acme.test`, `member@acme.test`,
   `viewer@acme.test`) and has a field for any other email address.
2. After you sign in there you are back in the web app, signed in.

**Use another account** shows the account chooser of the Nexgile account even when you are signed in there already.

### With your email address

Where the page has a **Work email** field ([ADR 0013](../adr/0013-email-sign-in.md)), you need no other account and no
password:

1. Type your email address and press **Continue**. A sign-in code of 8 digits comes by email. On the local
   stack no email leaves the machine: read it in Mailpit at `http://localhost:8025`, or, without Docker, in the newest
   file of `infra/.data/local-mail/` ([local-stack.md](local-stack.md#without-docker)).
2. Type the code on the page and press **Sign in**, or press the button in the email, which opens the page with the
   code filled in.

The code is good for 10 minutes, for one sign-in, and only in the browser where you asked for it; after 5 wrong tries
it stops working. **Send a new code** sends another one (earlier codes then no longer work), and **Use another email**
goes back to the first step. The account buttons above show only where the site also signs in with the Nexgile account.

An address of an organisation that uses its own sign-in is taken there instead: the page says "northwind.example signs you
in", with the domain that was typed, and goes on by itself. It never names the organisation, because it answers people who
are not signed in yet. Whoever is back within 10 minutes chooses: **Continue to your company's sign-in**, or **Email me a
code instead** for an owner whose company sign-in is broken. **Use company single sign-on** asks for the company's sign-in
alone: for an address without one the page says so and sends no code.

If the sign-in did not complete, the sign-in page says why (cancelled, took too long, started in another tab, the
account service could not be reached, the account is turned off, the email domain is not allowed) and offers the
buttons again.

The start page (`/`) takes you to [Home](home.md), the first page of your organisation: the one you used last, else the
first by name. With no organisation yet you land on **Welcome**.

### New to Nexgile Code

**Sign up** (`/sign-up`) works like sign-in: your Nexgile Code account is created the first time you sign in, with
your email address and the code sent to it, or with your Nexgile account. When the site is built with
`NEXGILE_WEB_PUBLIC_ACCOUNT_SIGNUP_URL`, the page also links to the Nexgile account's own registration page.

After the first sign-in one page asks for your name, your area and the documents to accept, and takes you where you work:
into your company, if it is here, into a company you set up, or into a personal space
([You and where you work](#you-and-where-you-work)). Somebody you invited signs up with the invited address the same way;
the page offers your organisation even when they lost the invitation's link ([Invitations](#invitations)).

**Before you continue** comes when a new version of a document asks for acceptance again, and for somebody who opened a page
other than the start page first.

### Signing in again for a sensitive action

Some actions, such as deleting an organisation, need a recent sign-in. When you try one long after signing in, the page
says "For this action, sign in again" and takes you to the sign-in after a moment: the way you signed in before, which is
your Nexgile account, a code by email or your organisation's own sign-in. Once you have signed in you are back on the same
page and can try again.

Signing an approval asks for a new sign-in each time, however short ago the last one was. "Sign in again" takes you to the way you signed
in before, and back to the document you sign ([signatures](../specs/signatures.md#sign)).

## You and where you work

Three things have a name, and the web app asks for each in its own place:

- **You.** Your own name, which the people you work with see, and your area. The first page asks for both, and
  **Account** has the fields (**Your name**, **Your area**).
- **Your personal space.** A space that is yours alone: nobody else can see it or join it. It is called **Personal**
  everywhere and has no name of its own to choose. You have at most one.
- **Your organisations.** An organisation is a shared space for a company or a team. You name it, invite people and
  give them roles. You can be in several.

**The first page.** When you sign in for the first time and are in no organisation yet, one page asks for what your email
address does not say, and one button takes you where you work. It asks for **Full name**, **Your area** (Product, Engineering,
Operations, or IT and security; optional, it decides what your home page shows first and changes no rights) and the
[documents to accept](../legal/publishing.md). What the button does depends on your confirmed address:

- **Join your company.** Somebody invited your address, or your company has confirmed its email domain here and lets its
  people join ([People of your domains](single-sign-on.md#people-of-your-domains)). The page says how many colleagues are
  there, the role you get and who can change it.
- **Set up your company.** Nobody from your company's domain is here yet. Its name is filled in from the domain, its URL name
  from that name (**Change** shows the field), and you become its owner.
- **Start on your own.** Your address is at a public mail provider such as gmail.com, or your company is here and wants its people
  invited: ask an administrator there, then press **Look again**. Until then you work in a personal space.

The other ways stand as links under the button. You are never asked for a workspace, and nobody gets a personal space
without choosing it. **Not you?** signs you out.

**Welcome** (`/welcome`) lists your spaces once you have some, your personal space first, and offers what you do not have yet.
It asks a person who has a space but no name for the name first, also when their organisation's own sign-in made their
account without one.

**Start a personal space** makes your personal space and opens its [Home](home.md). Pressing it twice still makes one.
Everything works there as in an organisation, except what needs other people: its settings have no **Members** and no
**Single sign-on** page, and it cannot be renamed, handed to someone else or deleted on its own. It is deleted with
your account.

**Create an organisation** (`/orgs/new`, also in the menu in the header) asks for:

- **Organisation name**: your company's or team's name, not your own; 1 to 80 characters.
- **URL name**: filled in from the name as you type (lower case, spaces become dashes, other characters are dropped,
  at most 40 characters) and editable. It must be 3 to 40 lower-case letters, digits and dashes, starting and ending
  with a letter or digit. Some names are reserved (`api`, `admin`, `www`, `app`, `auth`, `static`, `docs`, `status`,
  `nexgile`), and a URL name another organisation has is taken.

One person can create at most 10 organisations: the ones you created and are still in count, the ones you were invited to
do not, and neither does a deleted one. After **Create organisation** you are on its Home
(`/o/<URL name>/home`). Pressing the button twice, or again after a lost connection, still creates one organisation.

**The menu in the header** shows where you are working: the organisation and your role in it (for example "Acme Dev ·
Owner"), or "Personal" in your personal space. Open it with a click or with the keyboard (Tab to it, then Enter, Space
or the Down arrow; arrows move, Enter chooses, Escape closes). It says first who is signed in: your name and your
email address. Then it lists **Personal**, marked "Only you", and your organisations under **Organisations**, each
with your role (the current one checked); then **Settings**, **Start a personal space** if you have none, **Create
organisation**, **Account** and **Sign out**. Choosing one opens its Home and makes it your current one.

The short address of an organisation, `/o/<URL name>`, opens its Home.
A link with a URL name that the organisation had before leads to the same page under the name of today, for a year.
The address of an organisation you are not a member of shows "Page not found", the same as an address that does not
exist.

## Invitations

An invitation link looks like `https://<site>/invite#token=…`. The part after `#` never reaches a server, and the page
removes it from the address bar as soon as it opens.

- **Signed out:** the page asks you to sign in. **Sign in** shows every way to do so, and **Create your account** for
  someone who is new. The invitation waits in this browser tab (for at most an hour) and opens again after the sign-in.
- **Signed in:** the page shows the organisation, who invited you, the role you will have and when the invitation
  expires. If you have no name yet (you signed up with a code by email), the page asks for it first, because the people
  you work with see it, and for what you mostly do, which decides what your home page shows first. You may leave the second
  one out. **Accept invitation** adds you and opens the organisation.
- **Another email address:** an invitation is for one email address. If you are signed in with another one, the page
  says so and offers **Use another account**, which signs you out and opens the sign-in page, where you type the invited
  address or choose another account; the invitation is kept.
- **Can no longer be used:** an invitation that expired, was revoked or was accepted already shows "This invitation can
  no longer be used. Ask the person who invited you for a new one."
- **Email not verified:** verify your email address in your Nexgile account, then reload the page.
- **Organisation full:** the organisation has no free seat; ask the person who invited you.
- **Already a member:** the page opens the organisation.

## Your account

**Account** (`/account`, in the organisation menu) shows your name and email address and whether the email is verified.
You change your name there, under **Your name**. If your company's sign-in or your Nexgile account has a name for you,
that name replaces the one you typed the next time you sign in there; signing in with a code by email leaves it as it is.
The email address is changed in your Nexgile account; the page links to it when the site is built with
`NEXGILE_WEB_PUBLIC_ACCOUNT_URL`.

**Where you are signed in** lists your sessions, most recently used first: the browser and system, when it signed in
and was last used, and the network it signed in from (only its first part, such as `203.0.113.0/24`). "This session" is
the browser you are using.

- **Sign out of this session** on another row ends that session; that browser has to sign in again.
- **Sign out of all other sessions** (after you confirm) ends every session but this one.

## Signing out

**Sign out** (in the organisation menu and on the Account page) ends the session in this browser. Every other tab of the
same browser goes to the sign-in page within a couple of seconds. When the Nexgile account offers it, the browser also
visits its sign-out page; otherwise you land on **Sign in**. Signing out clears the tab even when the connection fails.

When Nexgile cannot end the session at that moment, **Sign in** says "You are not signed out yet" and keeps trying. Until it is done,
nobody gets into the app in this browser with your session, also in a new tab or after a restart of the browser. Stay until the page
says "You are signed out now".

Signing out also takes what you wrote and did not send out of this browser, and the list of what you opened last, so that
the next person at the same computer finds nothing of you. One thing stays: chats without a workspace are kept in your
browser only, so a sign-out that deleted them would lose them for good. When this browser has such chats, the menu and the
Account page also offer **Sign out and delete my chats here**. Use it on a computer that other people use too.

What you typed into a field is not offered to the next person: the browser is told not to remember it, except where it should fill in your name,
your address or a password. Your browser itself keeps which pages you opened, with the words of a search in their addresses, and what you
downloaded. The app cannot take that away. A guest window of the browser forgets it when it is closed.

## What the browser keeps

- The session is an `HttpOnly` cookie that no script can read.
- The token that protects changes (CSRF) is kept in the page's memory only, and fetched again after a reload.
- Only a link that waits for a sign-in is written to the tab's `sessionStorage`: an invitation to an organisation
  (`nexgile.web.pendingInvitation`), a guest's (`nexgile.web.pendingGuestInvitation`), or a setup step that a colleague
  handed over (`nexgile.web.pendingSetupStep`). It is removed when its page reads it back. The time at which the tab last
  went to a company's sign-in is kept there too (`nexgile.web.companySignInAt`, no address), so that the page can offer
  the code when you come back. While a code is on its way, the tab keeps the address that it went to
  (`nexgile.web.signInCodeSent`) for as long as the code works: a phone often loads the page again when you come back
  from your mail app, and the page then still asks for that code. The code itself is not kept. Nothing else about the session goes into `localStorage`, `sessionStorage` or IndexedDB.

## When something goes wrong

- **Could not connect** with **Retry**: the web app could not reach the cloud service. You stay signed in, and the page
  opens by itself when the connection is back; Retry asks at once. A development build also links to the development runner (`/__dev/runner`), which works
  without the cloud service.
- **Too many attempts. Try again in N seconds**: wait for the time shown; the button comes back by itself.
- **Something went wrong** with a reference: give the reference to support; it finds the request in the service's logs.
