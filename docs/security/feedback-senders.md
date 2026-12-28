# A feedback sender's key: what somebody can do with it, and what to do then

A sender is one place where a customer's own application asks people for feedback (BTN-1, #1926; the guide is
[feedback.md](../specs/feedback.md#from-your-own-application)). It has two keys, and they are not alike:

| | The public key (`nfb_…`) | The secret key (`nfs_…`, optional) |
|---|---|---|
| Where it is | In the source of the customer's page. **Everybody can read it.** It is no secret and is not treated as one. | On the customer's server only |
| What it does | Sends a message with its files to one project's feedback inbox | Signs such messages of a program that is no browser (a phone app through the customer's server) |
| What it cannot do | Read, list, change or delete anything; open any other route, for which it is no credential at all (401) | The same: it opens nothing, it only shows that a message comes from the customer |
| Who sees it in Nexgile | People who may triage the project's feedback (Editor and above); a Viewer sees the sender without it | Nobody after the moment it was made; stored encrypted with the organisation's key |

## What somebody can do with a copied public key

Copying the key is the normal case, since it stands in the page. This is what it is worth:

- **From another web page: nothing.** A browser says the page's address (`Origin`) by itself and a script cannot change it.
  Only the addresses on the sender's list are taken; every other one, and none at all, is answered 403, always with the same
  words, and nothing is stored.
- **From a program that is no browser: spam, within the limits.** Such a program can write any `Origin` it likes, so the
  list of addresses is a rule for browsers and no lock. What it then can do is what every visitor of the shop can do: send a
  message. It gets 10 an hour from one IP address, and all senders of such messages together 1,000 a day for this sender
  and 500 MB of files. The other senders of the project, its form, the API and members are not touched by that limit.
- **It cannot pretend to be a member.** What a message says about its person (name, address, the id in the customer's
  application) is shown as said by the application, and never matched to anybody in Nexgile, also when the address is a member's
  or when that member's own browser sends their Nexgile cookie along: no cookie, session or token is read by these two routes.
- **It learns nothing.** The answer to a message says that it was received and where its files may go. A wrong key, one that was
  changed and one whose sender is switched off are answered alike. An answer never names the organisation, the project, the
  item, or the plan.
- **Its files are checked before anybody can open them**: only the kinds that feedback takes, by their content and not by their
  name; no SVG, no HTML, no archive, no program; no text with a credential in it. Each file has an address of its own that is good
  once and for an hour, only for the file that was announced: that size, that kind.
- **A test is no way around the list.** The page **Connect** may send with a project's key from Nexgile's own address, so that its owner can try
  the button out before any address is on the list. Only a message marked `"test": true` is taken from there. It never becomes feedback, no agent reads it,
  it holds a slot of the same limits, only 50 of a sender are kept, and it is deleted after a day.
- **Its words are data.** They are shown as plain text, and an agent reads them inside a tag that says they are data
  ([T3 and T20](threat-model.md)).

## The button's script and its picture (BTN-2)

The script runs in the customer's page with that page's rights, so it is built to be worth little to an attacker and to be easy to check:

- **It is one exact file.** The customer's page names the version and its hash (`integrity`), and that file names the hashes of the files it
  loads. Somebody who changes them on our servers changes nothing on the page: the browser refuses them. A released file is never
  changed (`packages/feedback-button/released/`; a test and the build of the web app both check it).
- **It sends nothing before the person presses Send**, sets no cookie, stores nothing in the browser, and sends its requests without cookies. "See
  it" shows the very text that is sent; a browser test compares the two byte for byte.
- **It has no dependency**, uses no `eval` and no `innerHTML`, and works under a strict content policy with Trusted Types.
- **The picture is covered before it is made**, never afterwards on our side: passwords, card numbers, frames, `data-private` and what the
  customer lists ([the guide](../specs/feedback-button.md#what-a-picture-does-not-show)). When the finding cannot be trusted (a selector of the
  customer that is none, or a page that replaced `querySelectorAll`, `getClientRects` or `matches`), there is no picture. A picture
  that the browser takes is used only when it proves to be one of this very tab.
- **What it cannot know:** a number inside an image or a canvas, a name in a list, a web component with a closed shadow root and content of the
  page inside. The customer marks these with `data-private`, and the person sees the picture and can cover more or leave it out.
- **The page itself can always read what is typed into the window** if it wants to, as with every script on a page: it is the customer's own page,
  and it could ask the same question with its own form.

## The address for alarms (BTN-4)

A monitoring tool posts alarms to `/api/v1/feedback/alarms/nfa_…` ([the guide](../specs/feedback.md#alarms-from-production)). The secret stands in the
address, because that is the one thing all these tools can be given. Unlike the button's public key **it is a secret**:

- **What somebody can do with a copied one**: send alarms to that one project, 600 calls a minute, at most 50 new items an hour. They cannot read,
  close or change anything a person worked on, and learn nothing: a wrong address, one that was replaced and one that is switched off are
  answered alike (404), and a right one only with how many alarms were in the message.
- **Where it is**: shown once to the Editor who makes it. We keep its SHA-256 and the last four characters. It never stands in a log line, an
  audit entry or an error report: paths are cut there, and a text that holds one is hidden like every other key.
- **What to do when it was copied**: make a new address and put it into the tool. The old one ends at once, nothing is cached.
- **What an alarm says is data** of somebody else, as every feedback: shown as plain text, and read by an agent inside a tag. Keys, addresses of
  servers and email addresses are hidden before it is stored. Its link is shown only when it is a plain `https` address of a public name.
- **No signature is asked for**: of the five tools only some sign, each in its own way, and it would be a setting for each. Who can read the
  address in the tool can send with it.

## A project's address for emails (BTN-3)

`…@<the mail domain>`, one for a project, made by an Editor under **Connect**. Whoever knows it can do nothing with it: an email is taken only from
a member who may give that project feedback, when our mail service proved that it comes from the address they sign in with
([ADR 0030](../adr/0030-incoming-mail.md)). Everything else is refused and leaves only a count and a reason, never a word of the email. A new address ends the old one
at once.

## What the owner sees

- **Connect** says when the last message came and from which address of the application. An address that is not yours, or
  `signed` where you never made a secret key, does not happen: such messages are refused.
- The project's inbox shows each message with its sender, the page it came from and how often the same words came. Filter it by
  the source **Your application**.
- Who made, changed, switched off or deleted a sender, changed its key, or made or removed its secret key stands in the audit log
  (`feedback.sender_*`, [audit-log.md](../cloud/audit-log.md)), without the keys and without the addresses.
- An IP address is counted for the limits and never stored with a message, so nobody can look up where one came from.

## What to do

| You see | Do this | What happens |
|---|---|---|
| Messages that are not from your people | **Change the key** in the settings of the application under **Connect**, and put the new line into your page | The old key ends at once: it is looked up for every message, never kept in a cache. Pages that people have open go on with the old key and say that feedback cannot be sent now, until they are loaded again |
| It goes on, because the new key was copied too | Switch the sender off for a while. A key in a public page can always be read again | The button says that it cannot send now. Everything that came before stays |
| The secret key was copied (it was in a repository, in a log, in an app that people can take apart) | **Make a new secret** there, put it on your server | The old one ends at once. Never put it into an app or a page: the app asks your server, and your server signs |
| An address on the list is no longer yours | Take it off the list | Pages there are refused from then on |
| Many customers at once, or our own route is the problem | Support turns `specs.feedback_button` off, for everybody or for one organisation ([kill-switches.md](../runbooks/kill-switches.md#specsfeedback_button)) | 403 on both routes; everything else goes on |

## How it is built, for a review

- `apps/platform-api/src/feedback/`: `senders.ts` (the keys), `send.ts` (the two public routes and the order of their checks),
  `sender-gate.ts` (the flood limit before any lookup, and CORS).
- The key holds the organisation's id (16 bytes) and 24 random bytes. It is looked up inside that organisation's row-level
  security, so the id of another organisation in front of a real key finds nothing.
- CORS is answered only by these two routes, only to an address on the list and with exactly that address, and never with
  `Access-Control-Allow-Credentials`.
- A signature is `X-Nexgile-Signature: t=<Unix seconds>,v1=<HMAC-SHA256 of "<t>.<body>", in hex>`. It is compared in constant
  time, is good for five minutes, and the same one again is the same message, not a second one. A wrong signature is refused
  also from an allowed address.
- The order: size (413), key (404), address or signature (403), the organisation's switch (403), the limits (429), the hidden
  field (an answer like any other, nothing stored), the words (422), and only then the store.
- The address for alarms: `alarms/address.ts` and `alarms/receive.ts`, with `alarms/__tests__/alarms.integration.ts`.
- Tests: `apps/platform-api/src/feedback/__tests__/send.integration.ts`, with the attack list, one case each, and with every other
  route of the service tried with both keys.
