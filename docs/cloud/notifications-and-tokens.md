# Notifications and API tokens

Your own settings in the web app: the bell and the inbox, browser notifications, which notifications reach you in
the app and by email, unsubscribing from an email, and the personal API tokens scripts use. The pages are WEB-15's
(`apps/web/src/account/` and `apps/web/src/notifications/`); the server side is PLT-12
([notifications.md](notifications.md)) and PLT-14 ([api-tokens.md](api-tokens.md)).

Your settings are under **Account** (`/account`): **Profile and sessions**, **Notifications**, **Deputies**
([deputies.md](../specs/deputies.md)), **API tokens**, **Connected apps** ([oauth.md](oauth.md)), **Git accounts**
([github-app.md](github-app.md#a-persons-github-account)) and **Data and privacy** (OPS-07,
[below](#data-and-privacy)), each with its own address (`/account/notifications`, `/account/api-tokens`,
`/account/privacy`), so you can keep a link to one. On a wide screen
the tabs are a row (arrow keys, Home and End move between them); on a phone, pick one from the list at the top.

## The bell and the inbox

The bell at the top of every page counts your unread notifications in the organisation you are in. A new one shows at
once, without reloading: the count changes, a screen reader reads it out, and a short message appears at the bottom
right with the notification's title and **View** when it leads to a page. Open the bell for the latest ten, **Mark
all as read**, or **Open inbox**. In a workspace the same bell is in the workspace's top bar.

The inbox (`/inbox`) lists your notifications newest first, grouped by day:

- **All** or **Unread**, and with more than one organisation, the organisation (the one you are in, or all of them).
- Each item has its title (a link when it leads to a page), what it is about (the thread, a spec with its file and
  project such as `ALP · gift-cards · tasks.md`, or the key of an item such as `ALP-3`), who caused it and when. An
  agent's work that ended or a long run that waits says in which project that was.
  **Mark as read** and **Archive** (archived items leave the list) are on each item; **Mark all as read** marks the
  organisation shown.
- **Load more** shows the next 25.
- A notification about something whose page is not in the web app yet shows without a link.

Reading or archiving in one tab updates your other tabs within a few seconds. Notifications of an organisation you
left are no longer shown.

## Browser notifications

While Nexgile is open in a tab you are not looking at, your browser can show a notification for each new item. Turn
them on under **Account → Notifications → Browser notifications**: the button asks your browser for permission (the
inbox never asks by itself). With several tabs open you get one notification, not one per tab. Clicking it brings the
tab forward, marks the item read and opens its page. When many come at once, as after a night without a network, you get
three, and one that says how many are unread and opens your inbox. Notifications that are not urgent (a thread finished, a member
joined) only ever show inside the app. If your browser blocked them, the page says so; allow them in the browser's site
settings.

## Messages on your phone

Where your organisation has it, messages also come on a phone or a computer while no page is open, and the web app can be put on
the phone as an app: [on-the-phone.md](on-the-phone.md).

## Choosing what reaches you

**Account → Notifications** has a switch for each kind of notification: **In the app** and **Email**.

- **Settings for**: **All spaces** is your default. Choose one organisation to set it differently there; the
  page then says that organisation has settings of its own, and **Reset to my default** goes back to your default.
- A change is saved at once and "Saved" shows; if saving fails, the switch goes back and a message says so.
- Some emails are always sent because your account needs them (an API token about to expire, a suspended
  organisation, a failed payment): their email switch is on and cannot be changed, with the reason beside it.
- Invitations are email only, so they have no in-app switch.

## Unsubscribing from an email

Every notification email ends with two links: **Unsubscribe from these emails** (this kind, from this organisation)
and **Unsubscribe from all emails** (from this organisation; the ones your account needs still come). A link opens a
page that asks first, for example "Stop emails about “The agent stopped with an error” from Acme?", and changes nothing until you
press **Unsubscribe**; **Cancel** leaves everything as it was. You do not need to be signed in. The page takes the link's code out of the address bar at once.

A link that is too old, or was changed, says it has expired: sign in and use **Account → Notifications** instead.
Unsubscribing changes only the settings of the person the email was sent to, whoever is signed in.

## Personal API tokens

Scripts and other tools use a personal API token to call the Nexgile REST API without a browser
([rest-api.md](rest-api.md)). A token belongs to one organisation, acts with your role there (read again on every
request) and expires.

**Account → API tokens** lists your active tokens in an organisation (choose it when you have more than one): name,
the first characters (`ngp_` and four more), scopes, when it was created, when it expires ("Expires soon" in the last 7
days) and when it was last used.

To create one, press **Create token**:

1. **Name**: what uses it, for example "CI" (up to 80 characters; two active tokens cannot share a name).
2. **Expires after**: 7, 30, 90, 180 or 366 days, or a date up to 366 days ahead.
3. **What the token may do**: its scopes, grouped by area. A scope your role does not allow is greyed out with the
   reason.

The token (`ngp_` and 49 more characters) is shown **once**. Copy it then; closing asks "Did you copy the token?",
and afterwards it is nowhere in the page or the browser. If you lost it, revoke it and create another.

Creating a token needs a recent sign-in (within 15 minutes): otherwise you are asked to sign in again and come back to
the page. An organisation allows each person 20 active tokens, and a person can create 10 tokens an hour.

**Revoke** asks first, then stops the token at once: a request with it gets `401`.

```bash
curl -s -H "Authorization: Bearer $TOKEN" https://<host>/api/v1/orgs/<organisation id>
```

## Data and privacy

`/account/privacy` (OPS-07, `apps/web/src/account/PrivacyTab.tsx`):

- **Download my data**: **Request a copy** makes a zip file of your profile, your memberships and what you wrote in
  every organisation you belong to: comments, suggestions, answers, reasons and notes, chats with the agent, saved views and
  uploaded attachments ([every file of it](../runbooks/privacy-requests.md#what-do-you-hold-about-me)), never another
  person's. It is ready in a few minutes; the page shows its state and then **Download**. You can ask for 5 copies a day,
  a download link works for 24 hours, and each copy is deleted after 7 days.
- **Error reports**: when something breaks, the web app can send a report to Nexgile's error tracker, without names,
  email addresses, organisation names or what you typed. Reports are off until you turn on **Send error reports from
  this browser**; the choice is kept in this browser only, and an organisation's admin cannot turn it on for you.
- **Delete account**: type your email address to confirm (a recent sign-in is needed; otherwise you sign in again and
  come back). You are signed out everywhere at once and cannot sign in with the account again; its data is deleted
  for good after 7 days. What you wrote in an organisation stays with that organisation, shown as written by "Deleted
  user"; ask its owners if you want a comment removed. Organisations where you are the only member are deleted with
  your account. If you are the only owner of an organisation that has other members, the page lists those
  organisations: make someone else an owner, or delete the organisation, first.
