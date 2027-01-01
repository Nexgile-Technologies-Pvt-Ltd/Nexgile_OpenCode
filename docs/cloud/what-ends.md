# What ends by itself

Some things in Nexgile work until a day that somebody else has set: an identity provider, a Git server, a company's own rule, a contract. Nobody should find out
by something that stops. So for each of them this page says where its last day stands, who hears of it and when, what happens afterwards, and how the next one is
entered without a gap.

## The list

| What | Where its day is entered and shown | Who hears of it, and when | Afterwards | The next one |
| --- | --- | --- | --- | --- |
| Client secret of a sign-in by OpenID Connect | With the secret, or alone later, on **Single sign-on** | The owners: 30, 7 and 1 day before, and once it is over (`ending.near`) | Nobody can sign in through the provider | Entered while the provider is on. It is used from the next sign-in on, the one before goes on until then, and nobody is signed out ([single sign-on](single-sign-on.md#a-new-client-secret)) |
| Signing certificate of a sign-in by SAML | Read from the certificate | The owners: 30 and 7 days before (`sso.certificate_expiring`) | People sign in until the identity provider signs with another certificate, which most do on that day; then nobody can | New metadata beside the old, while it is on ([certificates](single-sign-on.md#certificates)) |
| Secret of the organization | With the secret, on **Secrets** | Whoever entered it: 30 and 7 days before. A day before and once it is over, everybody who may change it (`ending.near`) | Workspaces get it no longer; the page says so | A later day, with a new value or the same |
| Secret of a workspace | With the secret, in the workspace's settings | The owner of the workspace, at the same times | The same | The same |
| Secret of a person | With the secret, in the account | The person, at the same times | None of their commands gets it; their page says so | The same |
| Sign-in of a connection to a document system | Read from the certificate, or entered with it, on **Connections** | Whoever looks after the connection, and the owners: 30, 14, 7 and 1 day before, and on the day (`knowledge.connection_ending`) | Nothing new is copied; after seven days the files close whose readers the system names | **Replace sign-in** of the connection ([knowledge](../specs/knowledge.md#when-a-person-leaves-and-when-the-sign-in-ends)) |
| Sign-in of a place to publish to | The same, on **Connections** | Whoever added the place: 30 and 7 days before. A day before and once it is over, everybody who may change it (`ending.near`) | Nothing is published there; the page says so, and what was published stays | A new sign-in for the place |
| Sign-in that writes to a tracker | With it, on the page of a project's tickets | Whoever entered it, the same as for a place to publish to, as long as a project sends with it | Changes do not reach their tickets; the page says so | **Give a new sign-in** there |
| Token or certificate of a connection to a Git server | Read from the server, or entered with it, on **Git** | Owners and admins: 14 and 3 days before, and when the server refuses it (`git.token_expiring`, `git.token_invalid`) | No clone and no push with it | **Replace sign-in** of the connection ([Git servers](git-hosts.md#the-daily-validation)) |
| API token | When it is made, on **API tokens** | Its person, or for a service its maker and the owners and admins: 7 days before (`api_token.expiring`) | The answer is 401 | A second token beside it ([API tokens](api-tokens.md)) |
| Contract for an agent on another platform | On the page of the agent in Studio | The owner of the agent: 30 and 7 days before. A day before and once it is over, everybody who may manage the list too (`ending.near`) | Nothing stops here: the list says that the contract has ended | The new day, on the same page |
| Membership, and what a guest may see | On **Members** and **Guests** | Whoever set the day, two weeks and a day before | They cannot open it any more | A later day |
| Certificate of a domain of a hosted agent | Made and renewed by itself | The people of the Runtime, when a renewal goes wrong | The domain does not answer | By itself, once the domain points here again |
| Key of an AI provider | Providers do not say when a key ends, and nobody enters a day | Owners and admins, when the provider refuses it (`ai.connection_failing`) | Chats say that the connection does not work | The new key in the same connection |

What ends in a customer's own Runtime is told there, by its alerts ([change secrets](../agents/change-secrets.md#what-ends-by-itself)). What the operator of an
installation of their own looks after stands in [one installation for one customer](single-customer.md).

## The daily look

The job `endings.tell` (`apps/platform-api/src/endings/`, every 12 hours) tells of what the list marks with `ending.near`. Everything else keeps the notice that it had.

- **Each is told once** to each person: the key of a notice has the thing, its day and the step. Another day starts anew. A service that stood still tells it up to
  three days later; what ended before that is not told of any more.
- **The last day** is the last whole day on which it works. An end that was entered as midnight of somebody's own time zone is the day before that night, in every
  time zone.
- **Who entered the day just now is not told of it.** A secret for two weeks is told of a week before its end, not at once as one that ends within a month.
- **When whoever looks after it has left**, or may no longer change it, everybody who may hears of it from the first notice on.
- **Nothing is told of** a client secret whose next one waits for its first use, a provider that is off, a workspace that is gone, a sign-in for a tracker that no
  project sends with, or a part that the organization does not have.
- One notice that fails keeps nobody else from theirs: the log has `ending_tell_failed` with the kind and the id, and the next round tries it again. A round that
  told somebody writes `endings_told` with the number.

## When something new can end

1. Let people enter the day where they enter the thing, and show it in its list. Read it from the thing itself where that is possible.
2. Say on its page that it has ended, with the way to the next one, and let the error that it causes say the same by name.
3. Let the next one be entered while the old one still works.
4. Add its kind to `ENDING_KINDS`, its two queries to `endings/store.ts`, who may change it to `endings/tell.ts`, its words to
   `web.notifications.email.ending.near.<kind>` and its page to the links of the notification and the email. The tests name what is missing.
