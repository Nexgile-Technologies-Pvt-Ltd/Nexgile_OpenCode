# AI connections in the cloud

A cloud workspace's chats, threads and tasks use the workspace's AI connections: a provider and its key, set up in
**Settings > AI Provider** as in the desktop app. This page says who can set one up, which providers work in the cloud and why
some do not, where a key is kept, and how to remove one. The technical detail is in WEB-06 (#489) and, for the
runner's side, in [`apps/cloud-runner/README.md`](../../apps/cloud-runner/README.md#ai-providers-run-11); the provider
table and the review of the subscription sign-ins are in [`docs/cloud-providers.md`](../cloud-providers.md).

## Who can do what

The workspace role decides (D11; [working-in-a-workspace.md](working-in-a-workspace.md) says how a person gets one).
A connection is shared: everyone who works in the workspace uses it, so only the workspace's owner changes one.

| | Viewer | Editor | Owner |
|---|---|---|---|
| See the connections, which is the default, and whether each one works | yes | yes | yes |
| **Validate Connection** (tests a saved connection at its saved address) | | yes | yes |
| Add, edit, rename, duplicate (**Add Profile**) or remove a connection; set the default connection and model | | | yes |
| See a saved key (masked), replace it, list a provider's models with a key | | | yes |

Editors and viewers see the list read only, with the note "Only the workspace's owner can change AI connections." A
call the role does not allow is refused (`FORBIDDEN_ROLE`) whatever the screen shows, and the page then says the same.
Organisation owners and admins have no workspace role unless the workspace's owner adds them.

When the organisation keeps its workspaces to the organisation's own connections, the owner sees no **Add connection**
and a note saying so.

Connections the organisation shares (WEB-17, [organisation-ai.md](organisation-ai.md)) are listed with the label
**Organisation**: the owner can make one the default and anyone who may validate can test it, but nobody in the
workspace renames, edits, duplicates or removes it ("This connection is managed by your organisation.").

A connection the owner adds becomes the default for new chats, also where the organisation's was the default before;
**···** > **Set as default** on another one changes that. A connection to an endpoint of your own is listed by its host
(`llm.example.com`) until you rename it.

## The first connection

A new workspace of an organisation that shares a connection ([organisation-ai.md](organisation-ai.md)) uses that one
from the start. Any other has no AI connection: the first time its owner opens it, the app opens on **Choose your
provider**, as the desktop app does on a first start. **Skip for now** goes on to the workspace without one; the message box then
says "This workspace has no AI connection yet. Add one to start a chat.", with a link to **Settings > AI Provider**. An editor or
viewer who opens a workspace without a connection sees why they cannot add one and **Continue to the workspace**; their
message box says to ask the workspace's owner. While the organisation allows only its shared connections, the owner
sees the same screen, and both places say to ask an organisation admin. The browser remembers both answers for each
workspace, so a reload or a link into the workspace does not ask again, and either screen goes on by itself as soon as
there is a connection.

## Which providers work in the cloud

The agent runs on the workspace's runner, a container in the cloud, not on your computer. So a provider works in the
cloud when the runner can reach it with what the form sends: a key and a public address. The provider list, and the
sign-in choices of Amazon Bedrock and Microsoft Foundry, show only those. The rest are listed under **Only in the
desktop app**, closed at first, each with its reason:

| Only in the desktop app | Why |
|---|---|
| A local model (Ollama on your computer) | Your computer is not reachable from the cloud. |
| Qwen Code | Its sign-in is a file on your computer. |
| Amazon Bedrock with an AWS profile or the environment's credentials, Microsoft Foundry with Microsoft Entra ID | They read your computer's own sign-in. Use Bedrock's access keys or API key, or Foundry's API key. |
| Claude Pro or Max and ChatGPT sign-ins (GitHub Copilot's is listed only once offered) | Not offered in the cloud yet: each needs its provider's terms reviewed first ([`docs/cloud-providers.md`](../cloud-providers.md#terms-review-run-11-step-1)). Use an API key. |

## Signing in with a Claude, ChatGPT or GitHub Copilot account

These sign-ins are listed only once the cloud offers each (today none is: their terms are being reviewed). While an
organisation's sign-ins are switched off, they leave the list the next time it opens, and a sign-in that was open says
"This feature is turned off for now."; connections already signed in keep working. When one is offered:

- **Claude Pro or Max:** a window opens on Claude's sign-in page. Sign in, copy the code the page shows, and paste it
  into the code field.
- **ChatGPT:** a window opens on ChatGPT's sign-in page. ChatGPT sends its sign-in back to an address on your own
  computer (`http://localhost:1455/auth/callback`), which the cloud cannot receive, so the last page does not load.
  Copy the whole address from that window's address bar and paste it into **Address of the last page**. An address of
  another sign-in is refused ("this address belongs to another sign-in. Start again.").
- **GitHub Copilot:** the app shows a code with **Copy code** and **Open GitHub's sign-in page**. Enter the code on
  GitHub's page; the app goes on by itself once GitHub accepts it (within 15 minutes).

If your browser blocks the sign-in window, a notice offers **Continue sign-in**, which opens the page in a new tab.
The tokens a sign-in gives are kept on the runner, as a key is.

LM Studio and LiteLLM stay in the list: they work with a public `https://` address of your own, and the form does not
pre-fill their `localhost` one. Vertex AI works with a pasted service-account JSON; the key file field is not offered,
since a file path would be one on the runner.

## Addresses

An OpenAI-compatible or custom endpoint, LiteLLM and LM Studio need a base URL the runner can reach: a public
`https://` address on the workspace's network allow-list. The form checks it as you type and keeps **Finish** disabled
while the address cannot work, saying why:

| The form says | What to do |
|---|---|
| This address is on your own computer, which the cloud cannot reach. | Use the desktop app, or the address of a server that runs the model. |
| This is a private network address, which the cloud cannot reach. | Use a public address for it. |
| Use an https:// address: in the cloud, keys are sent only over https. | Use the provider's `https://` address. |
| Enter an https:// address without a user name, password, query or fragment. | Remove the `user:password@`, `?…` or `#…` part. |
| This address is too long. Use at most 2,048 characters. | Use the provider's shorter base URL. |
| The cloud reaches ports 80 and 443 only. Use an address without another port. | No setting opens another port: give the server an address on port 443. |
| The cloud reaches host names only, not IP addresses. Use the name of the server. | Give the server a name in DNS and use it. |

Three more come from the runner when you press **Finish**, since only the runner knows the organisation's rules:

| The runner says | What to do |
|---|---|
| Ask an organisation admin to allow *host* in Settings > Network access. | The address is fine, but the workspace's network does not allow that host yet. |
| The workspace's network rules do not allow this address. … | The cloud's network refused the request on the way out; an organisation admin can allow the host. |
| Your organization does not allow the model "*name*" (managed settings). Allowed models: … | Enter an allowed model first, or ask an organisation admin to change **Allowed models** ([organisation-ai.md](organisation-ai.md)). |

The runner checks every address again before anything leaves it, and the cloud's network checks once more on every
connection, so an address that changes later is still refused.

## Where your key is kept

- **On the workspace's runner, encrypted.** A key you type goes from the form to the runner over the page's secure
  connection and is kept in the runner's credential store, encrypted with the workspace's own protector key
  ([secrets-and-keys.md](secrets-and-keys.md#what-the-runner-receives-and-when)). Chats, threads and tasks use it from
  there. When the workspace is deleted, its key goes, and the store left on its volume cannot be read.
- **Never in the browser.** The page does not keep it: not in the browser's storage, not in the page's address, and
  the browser does not offer it for autofill or send it to a spelling service. When the owner edits a connection, the
  form shows the saved key masked (`sk-…abcd`); **Replace key** takes a new one. A connection's key is never shown in
  full again.
- **Never in logs or the audit log.** Adding, changing and removing a connection is recorded
  ([`audit-log.md`](audit-log.md): `llm_connection.saved`, `llm_connection.deleted`) with the person, the provider and
  the host, never the key.

If the page loses its connection to the workspace while you fill in the form (it shows "Reconnecting to the
cloud workspace"), what you typed stays in the form, and **Finish** works once the page is connected again. The key waits
in the open form only; it is not written to the browser's storage meanwhile.

## Removing a key

In **Settings > AI Provider**, the connection's **···** menu > **Delete** (owner only) asks once, then deletes the connection and
its key from the workspace. When a profile made with **Add Profile** uses the same key, the key stays with that profile,
and the question says so. Chats and tasks that used the connection go on with the default one. The only connection can't be deleted: add another one first. The audit log records
`llm_connection.deleted`. To change a key without removing the connection, use **Edit** > **Replace key**: an agent that is
working takes the new key with its next request. Removing a
connection stops the workspace using the key; the key itself keeps working wherever else you use it, so revoke it at
the provider too if you no longer want it.

## When the provider does not answer

Providers have bad days: they are overloaded, they are down for an hour, a limit of the account is reached, a bill is
not paid. Nothing that was asked gets lost, and nobody has to watch:

| What the provider says | A chat | A thread, a run of a work item and a workstream's coordinator |
|---|---|---|
| It fails for a moment: an error in the middle of an answer, a connection that breaks, "overloaded" | The same question is asked again, up to four times within half a minute | The same, and then again after a quarter of a minute, a minute and four minutes |
| It does not answer at all | The chat says so, with **Retry** | It waits and asks again by itself, every ten minutes at the most, for a day |
| It takes no more requests for now (a limit) | The chat says so, with **Retry** | It waits and asks again by itself, once an hour at the most, for a day |
| It refuses the key or the account (an unpaid bill, a key that was taken back) | The chat says what the provider said, with a way to the settings | It waits for three days. Its person is told once for each workstream. As soon as the connection is put right, it goes on by itself |
| Its safeguards stopped the answer | The chat says so: put it in other words, or choose another model | The thread says so and stops |

While it waits, the thread's card says why and what the provider said, and a message to the thread has it ask at once (on
the page of a run: **Try now**). As soon as one thread of the workspace has an answer again, the others that wait ask
too. When the days are over, the thread stops with the provider's words, and a message goes on with it where it was.
Messages to the coordinator stay where they are and are answered in their order.

## Limits

The runner keeps these, and the form checks them before sending:

- a key, token or access key at most 4 KiB, a service-account JSON at most 64 KiB, a connection's name at most 100
  characters ("This value is too long.");
- at most 100 connections in a workspace ("This workspace has the most AI connections it can hold. Remove one to add
  another.");
- connection tests: at most 2 run at once on the workspace's runner, and a person starts at most 20 in 10 minutes
  ("Too many connection tests. Try again in a few minutes.").
