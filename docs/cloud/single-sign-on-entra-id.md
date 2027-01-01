# Single sign-on with Microsoft Entra ID

How an owner of a Nexgile organisation lets its people sign in with Microsoft Entra ID (formerly Azure Active
Directory), and then requires it. How single sign-on works in Nexgile, and every rule this guide leans on, is in
[single-sign-on.md](single-sign-on.md) (PLT-18).

Entra ID can be connected with OpenID Connect (an app registration) or with SAML (an enterprise application). Use
OpenID Connect unless your company requires SAML: it has fewer steps and no claim to add by hand.

The Entra steps were checked against these Microsoft pages on 2026-12-01:
[Register an application](https://learn.microsoft.com/en-us/graph/auth-register-app-v2),
[OpenID Connect on the Microsoft identity platform](https://learn.microsoft.com/en-us/entra/identity-platform/v2-protocols-oidc),
[Optional claims reference](https://learn.microsoft.com/en-us/entra/identity-platform/optional-claims-reference),
[Enable SAML single sign-on for an enterprise application](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/add-application-portal-setup-sso)
and [Customize SAML token claims](https://learn.microsoft.com/en-us/entra/identity-platform/saml-claims-customization).
Microsoft renames menus from time to time; when a label here does not match your admin center, the page you see wins.
Where those pages did not cover a step, this guide says so.

## Before you start

- You are an **owner** of the Nexgile organisation, and its plan includes single sign-on. Otherwise
  **Settings → Single sign-on** says the feature is part of a higher plan.
- In the [Microsoft Entra admin center](https://entra.microsoft.com) you can register applications (OpenID Connect) or
  you are at least a Cloud Application Administrator (SAML).
- Your company's email domains are verified on **Settings → Single sign-on → Domains**: add each domain, publish the
  TXT record the page shows at your DNS provider, and press **Verify** ([Verifying a domain](single-sign-on.md#verifying-a-domain)).
  Only people whose email is at a verified domain are sent to Entra ID, and only they are held to enforcement.
- Your Nexgile address, for example `https://app.nexgile.example`. Below it is written `<nexgile>`.
- Your people have an email address in Entra ID (the user's **Email** / `mail` attribute). Nexgile needs one for every
  sign-in; an account without one is refused with "didn't send an email address". (Through the API a provider can
  read the email from another claim instead: `attributeMap` in [Identity providers](single-sign-on.md#identity-providers).)

## OpenID Connect

### In Entra ID

1. Go to **Entra ID → App registrations** and select **New registration**.
2. Fill in:
   - **Name**: for example `Nexgile`.
   - **Supported account types**: **Accounts in this organizational directory only**.
   - **Redirect URI**: platform **Web**, `<nexgile>/api/v1/auth/sso/oidc/callback`. It is the same for every OpenID
     Connect provider, and Nexgile shows it again as **Redirect URI** once you add the provider.
3. Select **Register**. On the app's **Overview** copy the **Application (client) ID** and the **Directory (tenant)
   ID**.
4. Under **Certificates & secrets → Client secrets** select **New client secret**, give it a description and an
   expiry, and copy its **Value** at once: Entra shows it only now. Secrets last at most 24 months; Microsoft
   recommends less than 12. Note the date (see [When the secret expires](#when-the-client-secret-expires)).
5. Your issuer is `https://login.microsoftonline.com/<Directory (tenant) ID>/v2.0`. To be sure, open
   `<issuer>/.well-known/openid-configuration` in a browser: the `issuer` value there is exactly what Nexgile needs.
6. Optional but recommended: under **Token configuration** select **Add optional claim**, token type **ID**, and add
   `email`. Nexgile asks for the `email` scope, which on the v2.0 endpoint gives the `email` claim when the person has
   an email address; the optional claim makes sure of it.

By default every account in your tenant can sign in to an app registration. To let in only some people, open the app
under **Entra ID → Enterprise apps**, set **Assignment required?** to **Yes** on its **Properties**, and add them under
**Users and groups**. (This step is not on the Microsoft pages listed above.)

### In Nexgile

1. On **Settings → Single sign-on → Identity providers** select **Add provider**.
2. Fill in **Name** (what your people see, for example `Microsoft`), **Protocol**: OpenID Connect, **Issuer URL**,
   **Client ID** (the Application (client) ID), **Client secret** (the secret's Value) and its last day, and select
   **Add provider**. The secret is stored encrypted and not shown again.
3. Continue with [Test, turn on and enforce](#test-turn-on-and-enforce).

### When the client secret expires

After that day nobody can sign in through the provider. Before then, and while people go on working:

1. In Entra ID, under **Certificates & secrets → Client secrets**, create a second secret beside the old one and copy its **Value**.
   Entra lets both work.
2. In Nexgile select **New client secret** at the provider, paste the value, enter its last day and save. The provider stays on, and
   nobody is signed out. The new secret is used from the next sign-in on.
3. To see at once that it works, select **Test sign-in**. Until a sign-in has worked with the new secret, people go on signing in with the
   old one. If the page says that the new one wasn't accepted, check that you copied the **Value** and not the **Secret ID**.
4. When the page shows the new last day, delete the old secret in Entra ID.

## SAML

Nexgile's SAML entity ID contains the provider's id, which exists only after you add the provider in Nexgile, and
Nexgile needs Entra's metadata to add it. So the enterprise application is saved with a placeholder and corrected
afterwards.

### In Entra ID: create the application

1. Go to **Entra ID → Enterprise apps → All applications**, select **New application**, then
   **Create your own application**, give it a name (for example `Nexgile`), choose the option for an application you
   don't find in the gallery, and create it. (These creation steps are not on the Microsoft pages listed above.)
2. In the application select **Single sign-on**, then **SAML**.
3. In **Basic SAML Configuration** select **Edit** and fill in:
   - **Identifier (Entity ID)**: for now `<nexgile>/api/v1/auth/sso/saml/acs`. You replace it in
     [Point Entra ID at the provider](#in-entra-id-point-the-application-at-the-provider).
   - **Reply URL (Assertion Consumer Service URL)**: `<nexgile>/api/v1/auth/sso/saml/acs`. Nexgile shows it again as
     **Assertion consumer service (ACS) URL**.

   Select **Save**.
4. In **Attributes & Claims** select **Edit**, then **Add new claim**:
   - **Name** `email`, **Namespace** empty, **Source** Attribute, **Source attribute** `user.mail`. Save.
   - Optionally another with **Name** `name` and **Source attribute** `user.displayname`, which Nexgile shows on new
     accounts.

   Entra's own claims carry long names (such as `…/identity/claims/emailaddress`); the settings page reads the
   attributes named `email` and `name`, which is why these two are added. The Microsoft page says a URI is only
   needed in **Namespace** "if you need" one; it does not say more. The test sign-in below shows the names that
   arrived.
5. Open **Unique User Identifier (Name ID)**, choose the format **Persistent** and the source attribute **user.objectid**. Then
   Entra's id for the person links them to their Nexgile account, also when they get another address. It is set to the sign-in name
   otherwise, and then the email address links them: a new colleague with the address of somebody who has left would get
   that person's account ([why](single-sign-on.md#when-an-address-goes-to-somebody-else)).
6. Leave the token unencrypted and the assertion signed: Nexgile refuses an encrypted assertion and one without a
   signature. The Microsoft pages above do not describe Entra's signing options or their defaults; if the test
   sign-in later fails because of the signature, look there first.
7. In **SAML Certificates**, download the **Federation Metadata XML**. (The page above names the
   **Certificate (Raw)** download in this section, not the metadata; Nexgile's form needs the metadata file.)
8. Under **Users and groups**, assign the people or groups who should sign in to Nexgile.

### In Nexgile: add the provider

1. On **Settings → Single sign-on → Identity providers** select **Add provider**.
2. Fill in **Name**, **Protocol**: SAML, and choose the Federation Metadata XML file (or paste it into
   **Identity provider metadata**). Select **Add provider**. Nexgile reads only the SAML part of the file and ignores
   its WS-Federation parts.
3. The provider shows **Our SAML metadata URL**, the **ACS URL** and Entra's signing certificate with its expiry date.
   Copy **Our SAML metadata URL**: it is also Nexgile's entity ID for this provider.

### In Entra ID: point the application at the provider

1. In the application's **Single sign-on** page select **Edit** in **Basic SAML Configuration**.
2. Replace **Identifier (Entity ID)** with **Our SAML metadata URL**, and select **Save**.

Sign-ins start at Nexgile. A sign-in that Entra starts itself (from My Apps, or Entra's own **Test** when it signs
you in directly) is refused, because Nexgile cannot tie it to a sign-in it started; test from Nexgile's settings page
instead.

Entra's signing certificate expires; the owners get a notification 30 and 7 days before it does. Make the new
certificate at Entra before then, download the metadata again, and save it with **Update metadata** on the provider in
**Settings → Single sign-on**. Nexgile then takes both certificates, so sign-in keeps working while Entra changes over. Once
Entra signs with the new one, save the same metadata again, which removes the old one ([certificates](single-sign-on.md#certificates)).

## Roles from groups

Optional: groups of Entra ID then decide who is an admin, an editor or a viewer in Nexgile, at each sign-in
([Roles from groups](single-sign-on.md#roles-from-groups)).

1. Under **Enterprise apps**, open the application and assign the groups to it under **Users and groups**.
2. Let Entra send them:
   - **OpenID Connect**: in the app registration open **Token configuration**, select **Add groups claim**, choose **Groups assigned to the
     application**, and save.
   - **SAML**: in **Attributes & Claims** select **Add a group claim**, choose **Groups assigned to the application**, and under **Advanced options** customize the name:
     **Name** `groups`, no **Namespace**.
3. In Nexgile, with the provider turned on, select **Test sign-in**. Under **Roles from groups** the page offers the groups that Entra sent for you: add those that
   should have a role, choose it, and save.

Entra sends a group's **object id**, not its name, and that is what the list in Nexgile then has (the id is on the group's overview). For groups that live only in the
cloud it can send the name: choose **Cloud-only group display names** as the source attribute.

Choose **Groups assigned to the application**, not all of them: for somebody in more than 200 groups (150 with SAML) Entra sends none at all. Nexgile then leaves their role
as it is, and the test says that the groups were left out. Only direct members of an assigned group count, not those of a group within it.

This follows Microsoft's pages on [group claims](https://learn.microsoft.com/en-us/entra/identity/hybrid/connect/how-to-connect-fed-group-claims) and
[optional claims](https://learn.microsoft.com/en-us/entra/identity-platform/optional-claims) (read on 2026-12-26) and was not tried with a real tenant yet.

## People who join and leave

Once the sign-in works, connect Entra ID as your [directory](directory.md#microsoft-entra-id): it then adds the people you assign and takes away the access of
those who leave, without anybody doing it here.

## Signatures

Only if your specs ask for [signatures](../specs/signatures.md): Entra ID then has to ask the person to sign in again, and say when it did
([a new sign-in for a signature](single-sign-on.md#a-new-sign-in-for-a-signature)).

- **OpenID Connect**: under **Token configuration** select **Add optional claim**, token type **ID**, and add `auth_time`. Without it Entra
  does not say when the person signed in, and every signature is refused. Entra asks for the credentials again when Nexgile sends
  `prompt=login`.
- **SAML**: nothing to set. Entra asks again when Nexgile sends `ForceAuthn`, and its answers have an `AuthnInstant`.

This follows Microsoft's [optional claims reference](https://learn.microsoft.com/en-us/entra/identity-platform/optional-claims-reference) and
[SAML protocol](https://learn.microsoft.com/en-us/entra/identity-platform/single-sign-on-saml-protocol) (read on 2026-12-23) and was not tried
with a real tenant yet. Sign one approval in a test project first.

## Test, turn on and enforce

1. On the provider select **Test sign-in**, and sign in at Microsoft as yourself. You come back to the settings page
   with the result. **What your provider sent in the last test** lists the claims; check that `email` holds your
   address.
2. If the test failed, the page says why. The usual causes with Entra ID:

   | The page says | Look at |
   |---|---|
   | didn't send an email address | the person has no email in Entra ID; for SAML, the `email` claim |
   | the answer could not be checked | the client ID, the secret's Value (not its ID) and the issuer (OpenID Connect) |
   | couldn't be reached | the issuer address: open its `/.well-known/openid-configuration` |
   | meant for another service | **Identifier (Entity ID)** is not **Our SAML metadata URL** |
   | signature didn't match | the metadata is of another application, or the assertion is not signed |
   | cancelled at your provider | you are not assigned to the application, or you declined the consent |

3. Select **Turn on**. Your people whose email is at a verified domain are now sent to Microsoft when they sign in
   with their email address, and `<nexgile>/api/v1/auth/sso/<your organisation's slug>` starts a sign-in
   through Entra ID for anyone (a link you can put on your intranet).
4. Under **Enforcement and sign-in** choose whether people Entra ID lets in become members on their first sign-in,
   with which role, and how long a sign-in lasts (1 to 168 hours).
5. When the test worked and a colleague has signed in through Entra ID, select **Turn on enforcement**. Members at
   your verified domains must then sign in through Entra ID to open the organisation, and their personal API tokens
   stop working there. Owners can still get in with their usual sign-in if Entra ID is down; each time, the audit log
   records it and the other owners are told.
