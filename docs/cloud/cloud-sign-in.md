# Sign in to your cloud without a saved key

Work in a workspace sometimes needs your cloud account: to read a bucket, to look at a log, to fetch a password from a vault. The usual way is a key that
somebody saves under **Secrets**. It stays valid until somebody changes it, wherever it ends up. Here is the other way (MCH-13, #2338): your cloud trusts
Nexgile to say **which piece of work is asking**, and the work gets a token that ends after some minutes. Nobody saves a key, and there is none to steal.

It was built and tried with made-up clouds that check as strictly as the real ones. Nobody has tried it with a real account yet.

## Set it up

You need the right to manage your organisation's secrets here (Owners and Admins have it), and the right to change roles in the cloud account.

1. Open **Settings**, **Cloud sign-in**, and press **Add sign-in**. Choose the cloud and the repositories whose work may sign in. Leave the names from your
   cloud empty for now.
2. The page now shows three steps with your names filled in: the address that your cloud trusts, the subject that it lets in, and the role that it gives.
   Open **The whole trust policy** (for Amazon) or **Everything as commands** (for Google, Azure and Vault) below them: it has all of it as one text to copy. Fill in what stands in
   capitals.
3. Press **Enter the names** and type what your cloud gave you, such as the ARN of the role. None of these names is a secret.
4. Press **Check now**. Nexgile makes a token as a piece of work would get it, and asks the cloud whether it takes it. The page shows what stands in the token,
   and what the cloud says.

| The check says | What it means |
| --- | --- |
| **Works** | The cloud took the token. What the role may do there is up to your cloud, and the check does not try it |
| **Token made** | There is a token, but nobody asked the cloud. The page says why: names are missing, or the address of your Vault is not on the public internet |
| **Refused** | The cloud did not take it. Its own words stand below. Nearly always the address, the audience or the subject differs by a letter, or the rule is a minute old and does not hold everywhere yet |
| **No answer** | The cloud did not answer. Try again |

Give the role only the rights that the work needs. Whoever may start work on the repository can use the role through it, and so can an agent.

Commands reach only the hosts that **Settings**, **Network access** allows. Add those of your cloud there, such as `sts.eu-central-1.amazonaws.com` and
`s3.eu-central-1.amazonaws.com`.

## In a workspace

Nobody has to do anything. When a chat or a thread starts to work, its commands are signed in, and the agent hears to which clouds. `aws`, `terraform` and
the SDKs of Amazon, Google and Azure find the token by themselves, through the variables that they always read:

| Cloud | What is set | The command line |
| --- | --- | --- |
| Amazon | `AWS_ROLE_ARN`, `AWS_WEB_IDENTITY_TOKEN_FILE`, `AWS_ROLE_SESSION_NAME`, and the region if you entered one | `aws s3 ls` works at once |
| Google | `GOOGLE_APPLICATION_CREDENTIALS`, and the project if you entered one | first `gcloud auth login --cred-file="$GOOGLE_APPLICATION_CREDENTIALS"` |
| Azure | `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_FEDERATED_TOKEN_FILE`, and the subscription if you entered one | first the `az login` that `nexgile identity list` shows |
| Vault | `VAULT_ADDR`, and the namespace if you entered one | first the `vault write` that `nexgile identity list` shows |

The token stands in a file that is renewed at half of its time, for as long as the work goes on, so a step that runs for hours never meets an old one. While
Nexgile cannot be reached the tools go on with the token that they have.

The command `nexgile identity` is there for everything else:

```sh
nexgile identity list                                  # which sign-ins this work has, and how to use each
nexgile identity token --name amazon                   # prints the token of one sign-in, and nothing else
nexgile identity token --audience sts.amazonaws.com    # the same, by the audience
eval "$(nexgile identity env reports)"                 # chooses one of several sign-ins of the same cloud
```

With `--json` a program can read the answer. Without a token it says why and ends with 1.

- **Several sign-ins of one cloud** for the same work: none of them is set by itself, because the tools can use only one. Choose with `nexgile identity env`.
- **A sign-in that somebody saved** as a secret of the workspace, such as `AWS_PROFILE`, `AZURE_CLIENT_SECRET` or `VAULT_TOKEN`, counts more than this one. Delete it to use this one.
  `AWS_ACCESS_KEY_ID` and its secret are no such case: no secret can set them, because an AI connection to Amazon uses these names, and the page Secrets says so.
- **Each chat and each thread has a token of its own**, and no other work sees it. In a terminal the token also names the people who type there.
- **An agent does not get to read a token**: in what its commands print there stands `[secret cloud sign-in]` instead, in the chat and for the AI model. The commands
  themselves use it, as in `curl -H "Authorization: Bearer $(nexgile identity token --name amazon)" …`. Your own terminal shows everything.
- **A new sign-in** counts from the next message in a chat, and in a terminal that is opened after it.
- When somebody who asked for the work leaves the organisation, or an administrator takes the sign-in away, there is no new token from then on. What the cloud gave
  for the last one ends by itself: at Amazon after an hour, if the role says nothing else.
- The commands that set up a workspace or a prepared environment belong to nobody's work, and get no token.

## For which work

A sign-in is never for everything. You choose repositories, sets of rules, or both:

- **Repositories**: work on one of them gets the token.
- **Rule sets**: work for which one of these sets holds gets the token, whatever the repository. Google and Vault read the names of the sets in the token. Amazon
  cannot, so there the sign-in has an **audience** of its own, which no other sign-in may have: whoever gets a token with that audience is under the rules. Azure
  can neither, so there you choose repositories.
  Once a sign-in is for a set, only somebody who may manage secrets can give that set to something more.
- **Also for work from outside**: a message in a chat program, an email or the API can start work too. Such work gets no token unless you allow it here, and its
  subject starts with `outside:`, so that a rule in your cloud for `org:…` never lets it in by accident.

A change holds from the next token on. A token that was already made ends by itself, after one hour at the latest.

## What a token says

It is a signed token (a JWT, RS256). The **subject** names the work, always in this form:

| The work | Its subject |
| --- | --- |
| On a repository | `org:acme-dev:repo:acme/shop-demo:branch:main` |
| Without a repository | `org:acme-dev:workspace:0198c0de-0000-7000-8000-000000000001` |
| Started from outside | `outside:org:acme-dev:repo:acme/shop-demo:branch:main` |

**A policy that you write today holds next year.** This form does not change. So that it can be a promise, some things are as they are:

- `acme-dev` is the name of your organisation at its first sign-in. It stays in the tokens when you change the address of your organisation later, and nobody
  else ever gets it, also not after your organisation was deleted.
- The branch is the one from which the work began, not the new branch that it makes. So work that starts from `main` has `main` there. Another branch is another
  subject.
- Letters, digits and `.` `_` `/` `@` `-` stand as they are. Every other sign is written as in an address, with `%`: a space is `%20`. So no name can hold a
  `*` that a policy would read as "everything".
- Google takes at most 127 characters. A longer subject is cut, always in the same way: `~` and 20 characters stand for the rest. The page shows it as it will be.
- When the platform learns the new name of a renamed repository, the subject changes with it. Look at the page after you rename one.

Beside the subject a token holds `organization`, `organization_id`, `workspace_id`, `thread_id`, `repository`, `repository_id`, `branch`, `started_by` (`person`,
`schedule`, `automation` or `outside`), `people` (the ids of who asked for the work), `automation_id`, `task_id`, `door` (such as `slack`) and `rule_sets`.
What does not apply is left out. Names that somebody can choose freely, such as a person's name or the title of a chat, are not in it, because a rule for such a
name would let in whoever takes the name next. In each token of the check stands `check: true`.

Most clouds look only at the address, the audience and the subject. Google and Vault can look at the others too.

| | Usual audience | What it looks at |
| --- | --- | --- |
| Amazon | `sts.amazonaws.com` | address, audience, subject (with `*` where the policy says `StringLike`) |
| Google | the full name of the provider, with `https://iam.googleapis.com/` in front | everything, in the attribute condition |
| Azure | `api://AzureADTokenExchange` | address, audience, subject; one for each credential, at most 20 for an application |
| Vault | the address of your Vault | everything, in `bound_claims` |

**Other service** makes tokens for anything else that takes OpenID Connect. Enter the audience that it expects.

A token lasts 15 minutes, or what you choose between 5 and 60.

## Who sees what

Whoever may see which secrets there are sees the page, and whoever may manage secrets changes it and checks. A guest and a Viewer see nothing of it. The audit log
says who added, changed, deleted and checked a sign-in, and for which piece of work a sign-in first gave a token. No token stands in it, in a log or in the
database.

Everything on the page can be done with the API too, with the scopes `settings_secrets:read` and `settings_secrets:write`.

## For whoever runs the platform

- It stands behind the switch `cloud.identity_tokens`, off at first. With the switch off there is no page, no token and no difference.
- A cloud reads two public documents: `/.well-known/openid-configuration` and `/.well-known/jwks.json`, at `PLATFORM_PUBLIC_URL`, or at
  `PLATFORM_IDENTITY_ISSUER` when you want another address. It must be HTTPS without a port and open to the internet. **Do not change this address later**: it stands
  in the policies of all customers, and every one of them would have to be written again.
- The keys are of their own, apart from the ones for workspaces: a token for a cloud is refused by the platform and by every workspace, and theirs by the clouds.
  A new key is made every 90 days. It is published 72 hours before it signs, and stays 26 hours after its last token, because some clouds read the list only once
  a day. So a change of keys breaks no token.
- After a leak: `bun scripts/keys.ts rotate-signing --identity --immediate`. All tokens that are out stop working, and a cloud that kept the old list takes no new
  one until it reads the list again.
- A clock that is wrong by some minutes does no harm: a token counts from three minutes before it was made.
- On a developer's machine the made-up clouds of the local stack stand in for the real ones.
