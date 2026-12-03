# Single sign-on for Cloud and Specs

This page is for Nexgile Cloud and Specs, and for the owners of an organisation. It says how your company's people sign
in with your own identity provider (Okta, Microsoft Entra ID, Google Workspace or another), how to require it, and how
owners keep a way in when the provider fails.

**Screens on this page:** the organisation's **Settings > Single sign-on**, and **Continue with work email** on the
sign-in page.

Single sign-on is part of some plans: if your plan does not include it, the page says so. Only the organisation's
**owners** set it up, and each change asks for a sign-in within the last 5 minutes.

## 1. Verify your email domain

Single sign-on applies to the email addresses at your organisation's **verified domains**.

1. Under **Domains**, add your domain, such as `example.com`.
2. The page shows a DNS record to publish, with **Copy** buttons: a `TXT` record named `_nexgile-verification.<your
   domain>`. Add it at your DNS provider. Other records stay as they are.
3. Press **Verify**. DNS changes can take minutes to hours to reach everyone: if the record is not found yet, try again
   later.

Each name is a domain of its own: `example.com` does not cover `eu.example.com`. Public email domains, such as
`gmail.com`, cannot be verified. A domain can be verified by one organisation only.

Keep the record published: the domain is checked every day, and one whose record is missing for 7 days in a row is no
longer verified. The owners get a notification when that happens.

## 2. Add your identity provider

Under **Identity providers**, add one:

- **OpenID Connect:** at your identity provider, register Nexgile as a web application (a confidential client), with
  the redirect URI the page shows. Then give the page the issuer URL, the client ID and the client secret.
- **SAML 2.0:** paste your identity provider's metadata XML, or choose its file. Give your identity provider this
  service's metadata URL and ACS URL, which the page shows.

Then press **Test sign-in**: you sign in at your provider and come back to the page, which shows whether it worked and
what your provider sent (for 10 minutes). Fix the settings until the test succeeds, then press **Turn on**. An
organisation has one provider turned on at a time.

Microsoft Entra ID often sends the address as `upn` rather than `email`: set the attribute for the email to `upn` if
the test says no email was received.

## 3. Choose how people join and how long they stay signed in

Under **Enforcement and sign-in**:

- **Add people on their first sign-in:** someone from your verified domain who signs in through your provider becomes a
  member with the role you choose (Viewer or Editor), as long as a seat is free. Off by default: then people still need
  an invitation.
- **Session length:** how many hours (1 to 168, 24 by default) a sign-in through your provider lasts. Someone you
  remove at your provider loses access within that time at most.

## 4. Require it

Turn on **enforcement** to require members at your verified domains to sign in through your provider. Then:

| Who | What happens |
|---|---|
| A member at a verified domain, signed in through your provider | Works as usual. |
| A member at a verified domain, signed in another way, or with a personal API token | Is asked to sign in again through your provider. |
| A member at another domain, such as a contractor | Keeps signing in as before. |
| An **owner** at a verified domain, not through your provider | Still gets in: the **break-glass**, below. |
| Service tokens | Not affected. |

**Break-glass.** If your provider breaks, owners can still sign in the usual way to fix the settings. Each time an
owner does, the other owners get a notification, and the audit log records it.

## How people sign in

On the sign-in page, **Continue with work email** asks for the email address. If it is at a domain whose organisation
uses single sign-on, the sign-in goes to the company's provider. Nothing else changes for them.

## When something goes wrong

| What you see | What to do |
|---|---|
| "Public email domains such as gmail.com can't be verified." | Use your company's own domain. |
| "Another organisation has already verified this domain." | Ask whoever runs that organisation to remove it, or write to support. |
| The record is not found | Check the record's name and value with the **Copy** buttons, and wait for DNS to update. |
| **Test sign-in** fails | The page says why. Check the issuer URL, client ID and secret, or the metadata, at your provider. |
| No email was received in the test | Map the email attribute to the claim your provider sends (for Entra ID, `upn`). |
| A member is told "This organisation asks you to sign in with your company account." | Enforcement is on: they sign in through **Continue with work email**. |
| The organisation is full when someone signs in for the first time | Free a seat, or change the plan. |
| A signing certificate of your SAML provider is expiring | Owners get a notification 30 and 7 days before. Add the new certificate at your provider and update the metadata here. |
| Your provider is down and members cannot sign in | Owners sign in the usual way (break-glass) and turn enforcement off until it is back. |

For anything else, [Get help with Cloud](./cloud-help.md).
