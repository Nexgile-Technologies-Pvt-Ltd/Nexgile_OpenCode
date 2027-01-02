# Single sign-on with Google Workspace

How an owner of a Nexgile organisation lets its people sign in with their Google Workspace accounts, and then
requires it. How single sign-on works in Nexgile, and every rule this guide leans on, is in
[single-sign-on.md](single-sign-on.md) (PLT-18).

Google Workspace connects through a custom SAML app. (OpenID Connect through a Google Cloud OAuth client is possible
too, but it is set up in the Google Cloud console rather than the Admin console and is not covered here.)

The Google steps were checked on 2026-12-01 against Google's page
[Set up your own custom SAML app](https://knowledge.workspace.google.com/admin/apps/set-up-your-own-custom-saml-app)
(last updated 2026-11-10). Google renames menus from time to time; when a label here does not match your Admin
console, the page you see wins.

## Before you start

- You are an **owner** of the Nexgile organisation, and its plan includes single sign-on. Otherwise
  **Settings → Single sign-on** says the feature is part of a higher plan.
- You are a super administrator of your Google Workspace account.
- Your company's email domains are verified on **Settings → Single sign-on → Domains**: add each domain, publish the
  TXT record the page shows at your DNS provider, and press **Verify** ([Verifying a domain](single-sign-on.md#verifying-a-domain)).
  Only people whose email is at a verified domain are sent to Google, and only they are held to enforcement.
- Your Nexgile address, for example `https://app.nexgile.example`. Below it is written `<nexgile>`.

Google shows its own details first and asks for Nexgile's afterwards, and Nexgile's entity ID exists only once the
provider is added. So keep the Google app's tab open while you add the provider in Nexgile in another tab.

## In Google: start the app

1. In the Google Admin console open **Menu → Apps → Web and mobile apps**, select **Add App**, then
   **Add custom SAML app**.
2. Give the app a name, for example `Nexgile`, and select **Continue**.
3. On **Google Identity Provider details**, select **Download** next to **IDP metadata**. Leave this tab open.

## In Nexgile: add the provider

1. On **Settings → Single sign-on → Identity providers** select **Add provider**.
2. Fill in **Name** (what your people see, for example `Google`), **Protocol**: SAML, and choose the metadata file you
   downloaded (or paste it into **Identity provider metadata**). Select **Add provider**.
3. The provider shows **Our SAML metadata URL**, the **ACS URL** and Google's signing certificate with its expiry date.
   **Our SAML metadata URL** is also Nexgile's entity ID for this provider.

## In Google: finish the app

1. Back on **Google Identity Provider details**, select **Continue**.
2. On **Service Provider Details** fill in:
   - **ACS URL**: the provider's **ACS URL**, `<nexgile>/api/v1/auth/sso/saml/acs`.
   - **Entity ID**: the provider's **Our SAML metadata URL**.
   - **Start URL**: leave it empty.
   - **Signed response**: either way. Google signs the assertion in any case, which is what Nexgile requires; with
     **Signed response** on, Nexgile checks the response's signature too.
   - **Name ID**: choose the format `PERSISTENT` and, as its value, an attribute that stays with the person, such as the
     employee ID, when every person has one. Then it links them to their Nexgile account. It is the primary email otherwise, in every format, and a new
     colleague with the address of somebody who has left would get that person's account
     ([why](single-sign-on.md#when-an-address-goes-to-somebody-else)).

   Select **Continue**.
3. On **Attribute mapping**, select **Add mapping**, choose **Primary email** under the Google Directory attributes
   and type `email` as the app attribute. It is required: a sign-in without an `email` attribute is refused. Google
   has no attribute for the full name; you can map **First name** to `name`, or leave the name out.
4. Select **Finish**.
5. Open the app's **User access**, choose **On for everyone** or turn it on for the organisational units or groups who
   should sign in to Nexgile, and select **Save**. Google says changes can take up to 24 hours to apply.

Sign-ins start at Nexgile. A sign-in that Google starts itself (the app's tile among a person's Google apps, or the
Admin console's **Test SAML login**) is refused, because Nexgile cannot tie it to a sign-in it started; test from
Nexgile's settings page instead.

Google's signing certificate expires; the owners get a notification 30 and 7 days before it does. Make the new
certificate at Google before then, download the metadata again, and save it with **Update metadata** on the provider in
**Settings → Single sign-on**. Nexgile then takes both certificates, so sign-in keeps working while Google changes over. Once
Google signs with the new one, save the same metadata again, which removes the old one ([certificates](single-sign-on.md#certificates)).

## Roles from groups

Optional: Google groups then decide who is an admin, an editor or a viewer in Nexgile, at each sign-in
([Roles from groups](single-sign-on.md#roles-from-groups)).

1. In the app's **SAML attribute mapping**, under **Group membership**, choose the groups that should have a role (at most 75), and type `groups` as the app attribute.
   Save.
2. In Nexgile, with the provider turned on, select **Test sign-in**. Under **Roles from groups** the page offers the groups that Google sent for you: add those that should
   have a role, choose it, and save.

Google sends the **name** of a group. Somebody in a group within a chosen group counts too. When you rename a group, choose it again in the mapping, and change the name in
Nexgile.

This follows Google's page on [group membership mapping](https://knowledge.workspace.google.com/admin/apps/about-group-membership-mapping) (read on 2026-12-26) and
was not tried with a real Google Workspace yet.

## People who join and leave

Once the sign-in works, connect Google Workspace as your [directory](directory.md#google-workspace): it then adds the people you assign and takes away the access of
those who leave, without anybody doing it here.

## Signatures

Only if your specs ask for [signatures](../specs/signatures.md): Google then has to ask the person to sign in again, and say when it did
([a new sign-in for a signature](single-sign-on.md#a-new-sign-in-for-a-signature)). Nexgile sends `ForceAuthn` for it. **Google's page
above does not say whether a custom SAML app follows it**, and nobody has tried it with a real Google Workspace yet. Sign one approval in
a test project before you ask for signatures. When the page says "You were let in without being asked to sign in again", Google did not
follow it. People can then sign after they signed in to Nexgile with a code by email, as long as enforcement is off.

## Test, turn on and enforce

1. On the provider select **Test sign-in**, and sign in at Google as yourself. You come back to the settings page
   with the result. **What your provider sent in the last test** lists the attributes; check that `email` holds your
   address.
2. If the test failed, the page says why. The usual causes with Google Workspace:

   | The page says | Look at |
   |---|---|
   | didn't send an email address | the `email` attribute mapping |
   | meant for another service | **Entity ID** is not **Our SAML metadata URL**, or **ACS URL** is not the provider's |
   | signature didn't match | the metadata is of another app |

   If Google shows its own error page instead of sending you back, **User access** is off for you, or the change has
   not reached you yet.

3. Select **Turn on**. Your people whose email is at a verified domain are now sent to Google when they sign in
   with their email address, and `<nexgile>/api/v1/auth/sso/<your organisation's slug>` starts a sign-in through
   Google for anyone (a link you can put on your intranet).
4. Under **Enforcement and sign-in** choose whether people Google lets in become members on their first sign-in, with
   which role, and how long a sign-in lasts (1 to 168 hours).
5. When the test worked and a colleague has signed in through Google, select **Turn on enforcement**. Members at your
   verified domains must then sign in through Google to open the organisation, and their personal API tokens stop
   working there. Owners can still get in with their usual sign-in if Google is down; each time, the audit log
   records it and the other owners are told.
