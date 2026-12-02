---
title: Cookie notice
version: 2026-12-02
requiresReacceptance: false
draft: true
---
<!-- OPS-14 (#475): the cookies of apps/platform-api/src/modules/identity/cookie.ts (WEB-10's security.md lists them) and the browser storage of apps/web (security/clear-browser-data.ts). Change this page with them. -->

The web app of Nexgile's hosted products, Cloud and Specs, uses only the cookies it needs to sign you in and keep you
signed in. It sets **no advertising, analytics or tracking cookies**, and no other company sets cookies through it.
Because these cookies are strictly necessary, the app does not ask for consent to them.

## Cookies

| Cookie | What it is for | How long it lasts |
|---|---|---|
| `__Host-nexgile_session` | keeps you signed in: it holds your session's secret token, which scripts on the page cannot read | until you sign out, or at most 30 days, ending earlier after 7 days without use |
| `__Host-nexgile_signin` | ties a sign-in in progress to your browser, so nobody can sign you in to their own account | 10 minutes, removed when the sign-in finishes |

Both are set by the Service itself (first-party), sent only over HTTPS to the address of the app, and marked `HttpOnly`,
`Secure` and `SameSite=Lax`.

## Other storage in your browser

The app also keeps a few things in your browser's local storage. They never leave your browser and nothing reads them
to follow you:

- **Your choices for this browser**: the theme and colour theme, whether desktop notifications are on, whether error
  reports are on, and which notices of changed legal documents you closed. They stay after you sign out.
- **The state of the app's screens** while you are signed in: drafts, the layout of panels and lists, recent items.
  Signing out removes them.
- **An invitation you are accepting**, in the tab's session storage, until you have signed in to accept it.
- **Copies of spec edits not yet sent**, when you edit a spec while offline, until they are sent.

## Your choices

You can delete cookies and local storage in your browser's settings at any time; you are then signed out. Blocking the
session cookie stops you signing in.

For everything else about your data, see the [privacy notice](/legal/privacy).
