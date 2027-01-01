# Emails and pages in the design of your organisation

A supplier gets an email with a button. When it does not look like the company they know, they think it is a trick. So an organisation keeps **designs** for the emails in which its agents and workflows ask people: a logo, two colours, a header, a footer, and for those who want it their own HTML. The page behind the button has the same look.

A design has no word about a case. What is asked stands in the package ([emails in your own words](outside-answers.md#an-email-in-your-own-words)), and who answers proves it with the code, whatever the email looks like.

| Who | Does what | Where |
| --- | --- | --- |
| An Owner or an Admin of the organisation | makes a design, sends themselves a test, takes a version into use | Studio, **Settings**, **Design of emails** |
| An administrator of an area | chooses the design for the emails of the area, and allows a page in front of ours | Console, **People outside**, **Design of emails** |
| Whoever makes a package | can name another design of the organisation for one question | the field `mail.design` |

It is behind two switches: `studio.gaps.flw` for Studio, and `flows` for each area of the Runtime ([new-parts.md](new-parts.md)). Without them, without a design, or with **Plain** chosen, every email and every page looks as it always did.

## Make a design

Open **Settings**, **Design of emails** in Studio and press **Make a design**. Its *name in packages*, such as `suppliers`, never changes. Everything else can.

**Simple** is enough for most: the colour of the header, the colour of the button, a logo, and the words of the header and the footer in English and in German. The words on the two colours are white or dark, whichever can be read. An organisation can have 100 designs.

**HTML** is for those who have a mail template already. Named places say where the parts go:

| Place | Is | Must be there |
| --- | --- | --- |
| `{{title}}` | The subject | |
| `{{text}}` | The words of the package, with the greeting | yes |
| `{{facts}}` | The lines with values, such as the price | |
| `{{button}}` | The button | yes |
| `{{no}}` | The way to say no | yes |
| `{{who}}` | Who asks, until when the link is good and for whom | yes |
| `{{address}}` | The address of the page in words, for programs that show no button | yes |
| `{{logo}}`, `{{header}}`, `{{footer}}` | What stands in the fields of **Simple** | |

A picture that you have added is `<img src="picture:map">`. An HTML for dark screens writes its colours in `@media (prefers-color-scheme: dark)`. Without them, some mail programs turn the colours around, and the preview shows about how. What is wider than a telephone (`<table width="600">`) gets narrower there by itself. Only Outlook on Windows keeps the width as it is written.

### What is taken out of the HTML

Nothing in a design can take the place of ours. When you save, this is taken out, and the page names each with its line:

- scripts, forms and fields, frames, files in it, comments, and signs that nobody sees
- pictures from another place than the ones that were added
- a text that is hidden: too small, see-through, in the colour of what is behind it, or outside the picture
- links that lead to no page, and a second button that looks like ours
- styles that mail programs do not know, or with which something can be hidden

A version cannot be taken into use when one of the five places is missing or cannot be read, or when an email in it needs more than 100 KB: some programs cut off what is longer, and with it the way to say no.

### Look at it, test it, use it

The preview shows a made-up question as a computer and a telephone show it, in light and in dark. **Send me a test** sends the same to the address of your own account, and to nobody else.

**Take it into use** makes a version, signed with the key of the organisation ([release.md](release.md)). An organisation without a key makes one with **Open the signing key**, on a page beside the designs: it is the key that releases are signed with, too. When that key is not in Studio, the version waits until somebody has signed it elsewhere. Versions stay in the list. **Go back to it** puts an older one into the draft.

A Runtime that is [connected with Studio](connect-studio.md) takes the version within a minute. For another one, save the **File** of the version. An administrator of every area brings it in on the page **People outside**. The Runtime takes a design only with a signature of a key that it trusts ([`releases.keys`](runtime.md#settings)), and only of one organisation. It looks at the signature again each minute: when the key is revoked, emails are plain from then on, and the page says why. A design that is in use in Studio and not here yet stands on the page too. When the key of the organisation does not count here, the page says so and leads to [the page **Studio**](connect-studio.md#the-page-studio).

## Use it in an area

The page **People outside** (`areas/<area>/outside`) has the block **Design of emails**. Operators and auditors read it, administrators change it, each time with a reason that stands in the record of the area.

- **Look at it** shows an email with a made-up question.
- **Use here** holds for the emails from now on, to people outside and to people of the area. What was sent stays as it is. A new version that is taken into use in Studio counts by itself.
- **Send plain emails** goes back.

**Which design an email has:** the one that the package names, when it is here. Else the one that the area has chosen. Else none. A question that is open when a design goes away stays open: the page and the next email are plain, and the links in the emails before work as they did.

**Which emails have it:** outside the company, those that ask somebody, the reminder, the code, and the ones that say that it is settled or not needed any more. Inside, the emails about approvals and questions that wait. When one of those is about several things, the design of the area counts and not that of a package. The plain text of each email is the same as without a design.

### A page of your own in front of ours

A design can lead the button to a page of your organisation first, for example one that says who you are and where to call. That page leads on to ours, where the code goes to the address that was asked. It needs two yeses:

1. In Studio, an Owner or an Admin puts the address on the list **Pages in front of ours** and chooses it in the design.
2. In the Console, an administrator of the area allows the same address under **Your own page before the answer**.

As long as the second is missing, the button leads straight to our page. The email itself always has the address of our page in words too.

Whoever runs that page sees who opens it and gets the link to the answer, so allow only a page of your own. The link alone opens nothing.

The way to our page stands behind the `#`, which a browser sends to no server:

```
https://www.example.com/approval#continue=https%3A%2F%2Fagents.example.com%2Fanswer%2F…
```

Your page reads it there. It must lead on to the address of your Runtime and to nothing else, because everybody can write an address with another one behind the `#`:

```html
<p><a id="on" hidden>Go on to the question</a></p>
<p id="wrong" hidden>This link is not complete. Open it once more from the email.</p>
<script>
  // the address of your Runtime, letter by letter
  const RUNTIME = 'https://agents.example.com'
  const to = new URLSearchParams(location.hash.slice(1)).get('continue') ?? ''
  const url = URL.canParse(to) ? new URL(to) : null
  const isOurs = url !== null && url.origin === RUNTIME && url.pathname.includes('/answer/')
  const shown = document.getElementById(isOurs ? 'on' : 'wrong')
  if (isOurs) shown.href = url.href
  shown.hidden = false
</script>
```

Load nothing on that page that comes from others, such as programs that count visitors: they would read the address with the link.

## In a package

```yaml
# workflows/new-prices.yaml
- id: ask-supplier
  kind: ask
  mail:
    design: suppliers
    texts:
      en: { subject: Please check the new price, text: "We have a new price for ${input.item}. Is it right?" }
```

When the design is not in the Runtime, the page of the release says so before it is activated, and the emails look as the area has chosen. The field works in both kits, in the canvas and in the code view, as `mail` does.

## What the record keeps

| Event | Has |
| --- | --- |
| `outside.sent` | With a design: its name and its version, beside the subject and the text of the email |
| `mail_design.chosen` | Which design the area uses, which one before, who and why |
| `mail_front.allowed`, `mail_front.forbidden` | The address of the page, who and why |
| `mail_design.taken`, `mail_design.removed` | A version that a person has brought as a file or taken away, with the digest of what was signed |

In Studio, each step stands in the audit log of the organisation.

## For developers

| Where | Does |
| --- | --- |
| `packages/agent-spec/src/mail-designs` | The design (`design.ts`), what is taken out (`clean.ts`, `css.ts`), the email drawn from words and a design (`draw.ts`), how a dark screen shows it (`dark.ts`), and the signed file (`version-file.ts`). Studio, the Runtime and the previews use the same |
| `apps/platform-api/src/studio/mail-designs`, `apps/web/src/studio/mail-designs` | The designs in Studio: drafts, versions, signatures, the test, the list of pages |
| `packages/agent-spec/src/studio-link/mail-designs.ts` | What Studio tells a Runtime: name, title, version and digest of each. The Runtime then asks for the files that it lacks |
| `packages/agent-runtime/src/mail-designs` | `runtime.mailDesigns`: which design an email has, what an area says, and what comes in |
| `packages/agent-runtime/src/people/mail/in-design.ts` | An email of the Runtime in a design, with its pictures in the email itself |
| `apps/agent-runtime/src/routes/mail-designs.ts` | `GET /api/v1/areas/{area}/mail-designs`, `PUT …/choice`, `PUT …/fronts`, `POST …/fronts/forbid`, `POST …/versions`, `POST …/{design}/remove`, `GET …/{design}/shown` |

The designs are in `mail_designs`, once for the whole Runtime. What an area has chosen is in `mail_design_choices` and `mail_fronts` ([database.md](database.md)).

How ten mail programs draw an email is known from their own documents and from public tests of their rules. `packages/agent-spec/src/mail-designs/testing/programs.ts` applies these rules to an email and says where each comes from. That is a made-up mailbox. Nobody has looked at these emails in real mailboxes yet: the steps for it are in issue [#2113](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2113).
