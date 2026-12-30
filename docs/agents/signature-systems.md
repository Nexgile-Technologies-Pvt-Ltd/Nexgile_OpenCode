# Docusign

This page says how an administrator connects Docusign, one of the [ready connections](ready-connections.md), what a package can do there, and what the system does not say by itself. It was tried with a [made-up copy](made-up-apps.md) only. The checks with a real account are on the list in [#1960](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1960).

An **envelope** is what goes out to be signed: one or more documents, the people who sign, and those who get a copy. It is a **draft** until somebody sends it.

## What holds for envelopes

- **The agents send, and people sign.** No action signs for somebody, and none changes what a person has signed.
- **An administrator can say where envelopes go.** Under `only`, the settings name the domains to which the people of an envelope may belong, and the templates that may go out. Without these lists, a step sends to any address, as with mail. Then the approval of a person is what holds it.
- **Once.** The Runtime makes a draft first and sends it then. When an answer gets lost, it looks for what it has made before it does anything else, so nobody gets the same contract twice. A draft that could not be sent goes into the bin.
- **Sending cannot be undone.** The mail has gone out. "Take back an envelope" voids it, and everybody who had a mail about it gets another one with the reason. When all have signed, it is too late. So a package should ask a person first.
- **It costs.** Each envelope that goes out counts in the plan of the account, and taking it back does not give it back.

## Signing in

```yaml
areas:
  sales:
    features: [connections]
    connections:
      contracts:
        kind: app
        settings:
          app: docusign
          sign_in:
            certificate:
              client_id: 7c2b8d7e-1111-4f1a-9f1b-aaaaaaaaaaaa   # the integration key
              user: 0a3f8c52-1111-4c1c-9c55-bbbbbbbbbbbb        # the User ID of the account for the agents
          fields:
            host: na3.docusign.net                 # "Account Base URI", without https://
            sign_in: account.docusign.com          # for a developer account: account-d.docusign.com
            account: 7f09961a-a22e-4ea2-8395-aaaaaaaaaaaa      # "API Account ID"
          actions: [find-envelopes, read-envelope, load-documents, send-template]
          only:
            send-template: { template: [NDA], people: [customer.example] }
        secret: { env: DOCUSIGN_KEY }              # the private key, as PEM
```

The page [Apps and Keys](https://admin.docusign.com/authenticate?goTo=apiIntegratorKey) of Docusign shows all these numbers. For a developer account it is [another page](https://admindemo.docusign.com/authenticate?goTo=appsAndKeys).

| | The program signs in for itself | A person agrees |
| --- | --- | --- |
| In the settings | `sign_in: { certificate: … }` with the User ID | `sign_in: { person: … }`, or `sign_in: { area: … }` for one account that an administrator connects |
| Who the sender is | One user, best an account that is only for the agents | The person, whose name stands in the mail |
| What it sees | What this user sees | What the person sees |
| What to renew | Nothing | The sign-in ends when nobody has used it for 30 days |

**The program signs in for itself:**

1. On the page "Apps and Keys", add an app. It gets an integration key, which is the `client_id`.
2. Edit the app and press "Generate RSA". Docusign shows the private key only once. It is the secret of the connection. The secret key of the app is something else, and this way does not need it.
3. Enter `https://<address of the Runtime>/connect/callback` under "Redirect URIs".
4. The user as whom the agents work **agrees once**. They open this address in a browser, sign in to Docusign and accept. Without this step the test of the connection says that the account "has not agreed over there that this client works in its name".

   ```text
   https://account.docusign.com/oauth/auth?response_type=code&scope=signature%20impersonation&client_id=<integration key>&redirect_uri=https://<address of the Runtime>/connect/callback
   ```

   The page of the connection in the Console shows this address with your own values, to copy for that user.

   The Runtime then shows "This took too long", because it has not begun this sign-in itself. That is right here: the user has agreed at Docusign, and nothing else was needed. When your company has claimed its domain at Docusign, an administrator can [agree for everybody](https://developers.docusign.com/platform/auth/consent/obtaining-admin-consent-internal) instead.
5. Press **Test** on the page of the connection. It says whose account it is, and it finds a wrong host or a wrong number of the account.

**A person agrees.** The app needs a secret key, which becomes the secret of the connection, and the same redirect URI. Docusign takes up to five minutes until it knows a new one.

**From the developer account to the real one.** Docusign makes an app in a developer account first, and wants to see it work there before it can be [used in a real account](https://developers.docusign.com/platform/go-live). The integration key stays the same. The key pair, the redirect URIs, the User ID, the number of the account and both hosts are others, and the user agrees again.

**Rights.** Docusign has one right for all of this, `signature`. What the agents may do there is what the user may do: an administrator of Docusign gives the account for the agents a permission profile, and a group with the templates that it needs.

## What a package can do

The address in the browser shows the number of an envelope: `https://apps.docusign.com/send/documents/details/…`. An action takes the number or this address.

| Action | What to know |
| --- | --- |
| Find envelopes | By words in the subject, by a name or a mail address, or by the state. Without a time, those of the last 90 days. Only what the account has sent or got, or what somebody has shared with it |
| Look who has signed | The people in their order: who has signed and when, whose turn it is, whose mail came back, and why somebody has declined |
| Load the documents | All of them as one PDF, or one alone, with or without the certificate that says who signed when. As long as the state is not `completed`, not everybody has signed, and the step says so |
| Send documents to be signed | PDF, Word and other files that Docusign can read, up to 25 MB together. The name of a file needs its ending. The signers follow each other by `turn`, and those with the same number are asked at the same time. The copies go out when all have signed |
| Find templates, look what a template needs | Its roles, for which somebody has to be named, and its fields, which can be filled before it goes out |
| Send a template | The step names the people for the roles and fills the fields by their names. A role without a person, an unknown field and a value that a list does not have are refused before anything is made |
| Take back an envelope | See above. Only while somebody still has to sign, and only by the account that sent it |

- **Where the signature goes.** With `signsAt`, each place is taken at which this text begins in the documents, such as `Signature of the customer`. When the text is nowhere, Docusign refuses the envelope and nothing goes out. Without `signsAt` the person chooses the place. Some accounts do not allow that, and Docusign says so.
- **Who stands in the template itself gets it too.** The settings say to which domains the people of a step may belong. They do not hold whom somebody has written into the template at Docusign. So list the templates that may go out under `only`.
- **Radio buttons** are filled by the person who signs. A step fills texts, numbers, dates, lists and boxes to tick.
- **Reminders and the end.** Without `remindAfterDays` and `expiresAfterDays`, what the account has set holds.
- **A draft can stay behind** when the line breaks at the wrong moment and the look for it fails too. Nobody has got it, nobody was asked to sign it, and it can be deleted at Docusign.
- **Files of 25 to 50 MB** can be loaded, but not sent. Docusign takes at most 35 MB in one request, and a file grows by a third on its way.
- Signing inside a page of your own, sending in bulk, PowerForms, notaries, payments and the archive of contracts are not part of this connection.

## Starts

**An envelope is finished** starts a workflow when all have signed, when somebody has declined, or when an envelope was voided, also because its time was over. With `state`, only one of these counts.

The Runtime asks Docusign every 15 minutes, because Docusign does not want the same question more often. To hear of it at once, an administrator of Docusign does this:

1. Under "Admin", "Connect", "Connect Keys", add a secret key. Docusign shows it only once.
2. Under "Configurations", add a custom configuration with the address that the page of the connection shows, the JSON format that sends each message by itself, and the events that say that an envelope was completed, declined or voided. Choose for which users of the account it tells.
3. Under "Integration and Security Settings", select **Include HMAC Signature**.
4. Give the secret key to the connection:

```yaml
contracts:
  kind: app
  settings:
    app: docusign
    sign_in: { certificate: { client_id: 7c2b8d7e-1111-4f1a-9f1b-aaaaaaaaaaaa, user: 0a3f8c52-1111-4c1c-9c55-bbbbbbbbbbbb } }
    fields: { host: na3.docusign.net, sign_in: account.docusign.com, account: 7f09961a-a22e-4ea2-8395-aaaaaaaaaaaa }
  secret: { env: DOCUSIGN_KEY }
  events: { secret: { env: DOCUSIGN_EVENTS } }
```

An event only says that something is new. The Runtime then asks Docusign itself, so nobody can start work with an envelope that is not there. Docusign signs with each key of the account in a header of its own, and the Runtime looks at the first one. So use one key, or put the one for the Runtime first.
