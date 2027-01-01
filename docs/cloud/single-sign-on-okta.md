# Single sign-on with Okta

How an owner of a Nexgile organisation lets its people sign in with Okta, and then requires it. How single sign-on
works in Nexgile, and every rule this guide leans on, is in [single-sign-on.md](single-sign-on.md) (PLT-18).

Okta can be connected with OpenID Connect or with SAML. Use OpenID Connect unless your company requires SAML: it has
fewer steps and no signing certificate that expires.

The Okta steps were checked against these Okta pages on 2026-12-01:
[Create an app integration (SAML 2.0)](https://developer.okta.com/docs/guides/create-an-app-integration/saml2/main/),
[Sign users in to your web app using the redirect model](https://developer.okta.com/docs/guides/sign-into-web-app-redirect/go/main/)
and [Authorization servers](https://developer.okta.com/docs/concepts/auth-servers/). Okta renames menus from time to
time; when a label here does not match your Admin Console, the page you see wins.

## Before you start

- You are an **owner** of the Nexgile organisation, and its plan includes single sign-on. Otherwise
  **Settings → Single sign-on** says the feature is part of a higher plan.
- You can create app integrations in the Okta Admin Console.
- Your company's email domains are verified on **Settings → Single sign-on → Domains**: add each domain, publish the
  TXT record the page shows at your DNS provider, and press **Verify** ([Verifying a domain](single-sign-on.md#verifying-a-domain)).
  Only people whose email is at a verified domain are sent to Okta, and only they are held to enforcement.
- Your Nexgile address, for example `https://app.nexgile.example`. Below it is written `<nexgile>`.

## OpenID Connect

### In Okta

1. In the Admin Console go to **Applications → Applications** and select **Create App Integration**.
2. Choose **OIDC - OpenID Connect** as the sign-in method and **Web Application** as the application type, then
   **Next**.
3. Fill in:
   - **App integration name**: for example `Nexgile`.
   - **Sign-in redirect URIs**: `<nexgile>/api/v1/auth/sso/oidc/callback`. It is the same for every OpenID Connect
     provider, and Nexgile shows it again as **Redirect URI** once you add the provider. Remove any other redirect URI
     the form suggests.
   - **Controlled access** (or **Assignments**): who may use the app. You can assign people later too.
4. Save. On the app's **General** tab, under **Client Credentials**, copy the **Client ID** and the **Client secret**
   (select **Show** to see it).
5. Find your issuer. For your Okta org it is `https://<your Okta domain>`, for example
   `https://example.okta.com`; if your company uses a custom authorization server instead, it is
   `https://<your Okta domain>/oauth2/<server id>` (for the server named `default`, `…/oauth2/default`). To be sure,
   open `<issuer>/.well-known/openid-configuration` in a browser: the `issuer` value there is exactly what Nexgile
   needs.
6. On the **Assignments** tab, assign the people or groups who should sign in to Nexgile. People who are not
   assigned are turned away by Okta.

Nexgile asks Okta for the `openid`, `profile` and `email` scopes, which give it the `email` and `name` claims. Nothing
else needs mapping.

### In Nexgile

1. On **Settings → Single sign-on → Identity providers** select **Add provider**.
2. Fill in **Name** (what your people see, for example `Okta`), **Protocol**: OpenID Connect, **Issuer URL**,
   **Client ID** and **Client secret**, and select **Add provider**. The secret is stored encrypted and not shown again.
3. Continue with [Test, turn on and enforce](#test-turn-on-and-enforce).

## SAML

Nexgile's SAML entity ID contains the provider's id, which exists only after you add the provider in Nexgile, and
Nexgile needs Okta's metadata to add it. So the Okta app is created with a placeholder and corrected afterwards.

### In Okta: create the app

1. In the Admin Console go to **Applications → Applications**, select **Create App Integration**, choose
   **SAML 2.0** and **Next**. (Some Okta plans show this under the classic experience.)
2. **General Settings**: an **App name**, for example `Nexgile`, then **Next**.
3. **Configure SAML**:
   - **Single sign-on URL**: `<nexgile>/api/v1/auth/sso/saml/acs`. Nexgile shows it again as
     **Assertion consumer service (ACS) URL**.
   - **Audience URI (SP Entity ID)**: for now the same ACS URL. You replace it in step 3 of
     [Point Okta at the provider](#in-okta-point-the-app-at-the-provider).
   - **Name ID format**: `Persistent`, and **Application username**: `Custom` with the expression `user.getInternalProperty("id")`, which is Okta's
     own id of the person. Then it links them to their Nexgile account, also when they get another address. With
     `Email` the address links them, and a new colleague with the address of somebody who has left would get that person's
     account ([why](single-sign-on.md#when-an-address-goes-to-somebody-else)). When this app is going to send the
     [company's directory](directory.md#okta) too, `EmailAddress` and `Email` are right: the directory says who has an address today.
   - **Attribute Statements**: add one with **Name** `email` and **Value** `user.email`. It is required: a sign-in
     without an `email` attribute is refused. Optionally add **Name** `name` with the person's display name, which
     Nexgile shows on new accounts.
   - Leave the assertion signed and unencrypted. Nexgile refuses an encrypted assertion and one without a signature.
     The Okta page above does not say what the signing defaults are; if the test sign-in later fails because of the
     signature, look at these settings first.
4. **Feedback**: say it is an internal app, then **Finish**.
5. On the app's **Sign On** tab, open the **Metadata URL** in your browser and save the XML it shows as a file (or
   copy all of it).
6. On the **Assignments** tab, assign the people or groups who should sign in to Nexgile.

### In Nexgile: add the provider

1. On **Settings → Single sign-on → Identity providers** select **Add provider**.
2. Fill in **Name**, **Protocol**: SAML, and paste the metadata into **Identity provider metadata** (or choose the
   file). Select **Add provider**.
3. The provider shows **Our SAML metadata URL**, the **ACS URL** and Okta's signing certificate with its expiry date.
   Copy **Our SAML metadata URL**: it is also Nexgile's entity ID for this provider.

### In Okta: point the app at the provider

1. Open the app's **General** tab and edit **SAML Settings**.
2. Go to **Configure SAML** again.
3. Replace **Audience URI (SP Entity ID)** with **Our SAML metadata URL**, and save.

Sign-ins start at Nexgile. A sign-in started from the app's tile on the Okta dashboard is refused, because Nexgile
cannot tie it to a sign-in it started; you may want to hide the tile from your people.

Okta's signing certificate expires; the owners get a notification 30 and 7 days before it does. Make the new
certificate at Okta before then, download the metadata again, and save it with **Update metadata** on the provider in
**Settings → Single sign-on**. Nexgile then takes both certificates, so sign-in keeps working while Okta changes over. Once
Okta signs with the new one, save the same metadata again, which removes the old one ([certificates](single-sign-on.md#certificates)).

## Roles from groups

Optional: Okta groups then decide who is an admin, an editor or a viewer in Nexgile, at each sign-in
([Roles from groups](single-sign-on.md#roles-from-groups)). Name the groups for it so that a filter finds them, for example `nexgile-admins` and
`nexgile-editors`.

- **OpenID Connect, issuer `https://<your Okta domain>`**: on the app's **Sign On** tab select **Edit** in the section **OpenID Connect ID Token**. Leave the
  **Groups claim type** at **Filter**, keep the claim name `groups`, and choose **Starts with** `nexgile-` (or **Matches regex** `.*` for every group). Save.
- **OpenID Connect, a custom authorization server**: under **Security → API** open the server, and on **Claims** add a claim with the name `groups`,
  included in the **ID Token** (**Always**), of the value type **Groups**, with the same filter.
- **SAML**: in **Configure SAML**, under **Group Attribute Statements**, add **Name** `groups` with the same filter.

Then, in Nexgile, select **Test sign-in**. Under **Roles from groups** the page offers the groups that Okta sent for you: add those that should have a role,
choose it, and save. The provider has to be turned on first.

This follows Okta's pages on [the groups claim](https://developer.okta.com/docs/guides/customize-tokens-groups-claim/main/) (read on 2026-12-26) and was not
tried with a real Okta organisation yet.

## People who join and leave

Once the sign-in works, connect Okta as your [directory](directory.md#okta): it then adds the people you assign and takes away the access of
those who leave, without anybody doing it here.

## Signatures

Only if your specs ask for [signatures](../specs/signatures.md): Okta then has to ask the person to sign in again, and say when it did
([a new sign-in for a signature](single-sign-on.md#a-new-sign-in-for-a-signature)).

- **OpenID Connect**: nothing to set. Okta's ID tokens have `auth_time`.
- **SAML**: open the app's **General** tab, edit **SAML Settings**, select **Show Advanced Settings** and set **Honor Force Authentication**
  to **Yes**. With **No**, Okta uses the sign-in the person has already, and every signature is refused.

This follows Okta's pages on [its ID tokens](https://developer.okta.com/docs/api/openapi/okta-oauth/guides/overview) and on
[Honor Force Authentication](https://support.okta.com/help/s/article/when-does-saml-honor-force-authentication-apply) (read on 2026-12-23) and
was not tried with a real Okta organisation yet. Sign one approval in a test project first.

## Test, turn on and enforce

1. On the provider select **Test sign-in**, and sign in at Okta as yourself. You come back to the settings page with
   the result. **What your provider sent in the last test** lists the attributes; check that `email` holds your
   address.
2. If the test failed, the page says why. The usual causes with Okta:

   | The page says | Look at |
   |---|---|
   | didn't send an email address | the `email` attribute statement (SAML) |
   | the answer could not be checked | the client ID, the client secret and the issuer (OpenID Connect) |
   | couldn't be reached | the issuer address: open its `/.well-known/openid-configuration` |
   | meant for another service | **Audience URI (SP Entity ID)** is not **Our SAML metadata URL** |
   | signature didn't match | the metadata you added is of another app, or the assertion is not signed |
   | cancelled at your provider | you are not assigned to the app in Okta |

3. Select **Turn on**. Your people whose email is at a verified domain are now sent to Okta when they sign in
   with their email address, and `<nexgile>/api/v1/auth/sso/<your organisation's slug>` starts a sign-in through
   Okta for anyone (a link you can put on your intranet).
4. Under **Enforcement and sign-in** choose whether people Okta lets in become members on their first sign-in, with
   which role, and how long a sign-in lasts (1 to 168 hours).
5. When the test worked and a colleague has signed in through Okta, select **Turn on enforcement**. Members at your
   verified domains must then sign in through Okta to open the organisation, and their personal API tokens stop
   working there. Owners can still get in with their usual sign-in if Okta is down; each time, the audit log records
   it and the other owners are told.
