# A feedback button in your own application

For the people who build your application. A small button **Feedback** stands in the corner of your pages. Whoever presses it writes a
few words where it happened, adds a picture of the page if they like, sees exactly what is sent, and sends it to your project's inbox.

## Set it up

In Nexgile open the project, then **Feedback** and **Connect**. There are two ways, and both end at the same two lines:

- **Add the button with Cowork** makes a work item that says where the lines go, which key and which fields to cover, and how to test
  it. When you start the run, it opens a pull request in your repository. The card then says how far it is and leads to the work item;
  once the button is there, **Add it to another repository** makes a second work item, for another repository. **Copy the prompt** gives the same text for any other coding
  agent.
- **Add two lines yourself**: type the address of your application, such as `shop.example`, press **Copy**, and paste the lines at the
  end of the `body` of each page. The copied lines have the address of your Nexgile and your key in them.

```html
<script src="https://the-address-of-your-nexgile/button/feedback-1.0.4.js" async crossorigin="anonymous"
  integrity="sha384-W3d2mny4ClPY3j+KRGEHVSGl315htYJQuAnVBB9ho4ErG6NHKo/VbWljlfY5Ki9/"></script>
<nexgile-feedback form="nfb_..."></nexgile-feedback>
```

`form` is the key of your application, and the page's address must be on its list. That is all: no package, no style sheet, no cookie
banner, because the button stores nothing and sends nothing before **Send** is pressed.

**What it costs your page.** One file of 4 KB (compressed), loaded beside everything else; it draws one button over the page, so nothing
moves. The window with all the rest (14 KB, and 1 KB for a language other than English) is loaded when somebody presses the button.

**What is sent**, and nothing besides: the words; an email address, if the person writes one because you may ask back, or tell them once
that it is live; the page's address
without what stands behind `?` and `#` and without codes in it; the browser and device ("Safari 18 on iPhone, 390 x 844"); the
page's language; your `version` and `person`, if you give them; and the last five errors of the page since the button was loaded,
without values. **See it** shows this very text and the picture, and the person can take each part out.

## What a picture does not show

The person presses **Picture of this page**; before that no picture is made. Chrome and Edge ask the person whether the page may take a
picture of its own tab. If they say no, and in every other browser, our script draws the page itself: nearly the same, with pictures of
other sites as grey boxes. These are covered **before** the picture is made, in both:

- fields for passwords, cards and codes: by their type, by `autocomplete`, and by their name or label (also `cardNumber`, `cvc`, `iban`, `token`);
- a card number in any field or text, also in four pieces beside each other;
- frames (`iframe`), such as the card field of a payment service, and web components that a script cannot look into;
- everything with `data-private`, and what you list in `private`: `private=".salary, #account-number"`.

Then the person sees the picture and can cover more of it, or take it out. Mark with `data-private` what no program can know: a card
number inside a picture, a health record, a customer's list, and a web component of your own with a closed shadow root and content between
its tags. When a selector in `private` is wrong, or a script on your page changed the functions that finding needs, there is no picture
at all, and the browser's console says why.

## Settings

As attributes of the element. All but `form` can be left out.

| Attribute | What it does |
|---|---|
| `form` | The key of your application |
| `label`, `heading` | The words on the button, and above the window |
| `language` | `en`, `de`, `es`, `fr`, `hi`, `ar`; otherwise the page's `lang`, then the browser's |
| `color` | Your colour, as in CSS. What is written on it is black or white, whichever reads better |
| `theme` | `light` or `dark`; otherwise as your page is |
| `position` | `left` or `right`; otherwise where a line ends |
| `button` | `none`: no button of ours. Put `data-nexgile-feedback` on any button or link of yours, and it opens the window |
| `version`, `person` | The version of your application, and your own id of the person who is signed in. No name and no address |
| `private` | CSS selectors of what a picture must not show |
| `test` | What this button sends is a test: marked, kept apart and deleted after a day |
| `picture` | `drawn`: never ask for a picture of the tab. `off`: no pictures |
| `link` | The address of your page for feedback (**A page of its own**, under **Connect**), for browsers from before 2022 and when the window cannot be loaded |

## From your own code

The same as one function call, for example after a person signed in:

```js
const feedback = NexgileFeedback({ form: 'nfb_...', person: user.id, words: { thanks: 'Thank you, we read it today.' } })
feedback.open()   // or .close(), .remove()
```

`words` replaces any of the words in the window. React and Vue need no package either, with the script
line in `index.html`:

```jsx
// React
export const Feedback = ({ user }) => <nexgile-feedback form="nfb_..." version={VERSION} person={user?.id} />
```

```vue
<!-- Vue: compilerOptions.isCustomElement: (tag) => tag === 'nexgile-feedback' -->
<nexgile-feedback form="nfb_..." :version="version" :person="user?.id" />
```

## A page with a content security policy

Add these to the lines that you have. Nothing else is needed: no `unsafe-inline`, no `img-src`, no `style-src`.

```
script-src https://the-address-of-your-nexgile/button/;
connect-src https://the-address-of-your-nexgile;
trusted-types nexgile-feedback;
```

The last one only if you use `require-trusted-types-for 'script'`. If your scripts have a nonce, put it on ours too: the window gets it as
well. A page that forbids the script stays as it is, without a button. In Safari before 16.4 the window's styles need the nonce or
`style-src 'unsafe-inline'`.

## Try it out

- **See it live** beside the two lines opens the button in an example shop, with your words, your colour and your place. What you send
  there is a test.
- **Send a test message** sends one with one press. A test is shown on the page **Connect** and nowhere else, counts nowhere, and is
  deleted after a day. The attribute `test` makes a test of everything that a button sends, for example in your staging copy.
- **Not heard from yet** becomes "First message 2 minutes ago, from shop.example" by itself, a few seconds after the first message.
- On your own machine: `http://localhost` with its port may be on the list of addresses. The page marks it as development.

## Versions

The version is in the file's name and `integrity` is the fingerprint of that one file: your page takes this script and no other, also if
somebody got into our servers. The files that it loads are checked in the same way. We never change or remove a version, so your two lines go on
working; to get a newer one, copy the two lines again.

## When it does not work

| The person reads | Why |
|---|---|
| No connection. Your words are still here. | Nexgile did not answer. **Try again** sends the same message; it never becomes two |
| Cannot be sent now. Your words are still here. | The key was changed or switched off, the page's address is not on its list, or the organisation's switch is off. Your browser's console shows a CORS error, because we do not tell a page which of them. When it is the address, **Connect** and **Feedback** in Nexgile name it, and one press allows it |
| Too many messages came from here. | 10 an hour from one IP address |
| Thank you. Your words arrived, the picture did not. | **Try again** sends the picture for the same message |
| A picture of this page cannot be made here. | See [above](#what-a-picture-does-not-show). The words can be sent without it |
| Not sent yet (on the button) | The window was closed while the message was on its way, and it did not arrive. The next press shows the words again and says why |
| Cannot be opened now (on the button) | The window could not be loaded: no connection, or your policy allows only the first file |

## A message from your own code

Without the button, a message is a `POST` to `/api/v1/feedback/` and your key behind it, with `Content-Type: application/json`:

| Field | What it is |
|---|---|
| `text` | The words, up to 4,000 characters. The only field that must be there |
| `kind` | `problem`, `wish` or `praise` |
| `name`, `email`, `agreed` | Who may be answered. Both only with `"agreed": true`: the person said that they may be written to |
| `page`, `version`, `language`, `device` | Where it happened. What stands behind `?` in the page's address is not kept |
| `errors` | The last errors of the page, up to 5: `{ "message", "place" }`, cut at 500 characters. Keys and passwords in them are hidden |
| `person` | One id of the person in your application, so that you find them. It is shown as "says the application" and never taken for a member of yours in Nexgile. Do not send an address or a name here |
| `picture`, `files` | One picture (PNG, JPEG, WebP, 5 MB) and up to two other files (as on an item, 10 MB each): `{ "name", "contentType", "sizeBytes" }`, not the bytes |
| `id` of the message | Your own (8 to 64 letters, digits, `_` or `-`). Send it again after a lost answer: it stays one message |
| `website` | Leave it empty, and hide it: only programs fill it in, and their messages are not kept |

```sh
curl -X POST "https://the-address-of-your-nexgile/api/v1/feedback/nfb_..." \
  -H "Origin: https://shop.example" -H "Content-Type: application/json" \
  -d '{"text":"My basket was empty.","kind":"problem","page":"https://shop.example/basket","version":"4.12",
       "picture":{"name":"page.png","contentType":"image/png","sizeBytes":48213}}'
```

The answer is `201 { "received": true, "picture": { "url", "method": "PUT", "contentType", "maxBytes", "until" }, "files": [] }`. The
words are safe from here on. Put the bytes of each file to its `url` with the same `Content-Type`: the address is good once, for
an hour, and for that file only. When a file does not come, or is not what it says, the message stays and says which file is missing.

| Answer | Means |
|---|---|
| 201 | It arrived. The answer says no more: no number, no name of the project |
| 400, 413, 415 | Not a message as above, or too large; nothing was stored |
| 422 `invalid_feedback` | One field needs the person: `details.field` says which, for example an address that is none |
| 403 | From this address nothing is taken with this key; or (`feature_disabled`) it is switched off for your organisation |
| 404 | No such key: it was changed, the sender is switched off, or its project is closed |
| 429 | Too many: 10 an hour from one IP address for one sender, or 1,000 a day (UTC) for the sender; `Retry-After` says when to try again |

**The same words again** within a minute, of the same kind and from the same person or from nobody named, are one item that came twice.

## From a phone app or a program

They have no web address. Make a **secret** (`nfs_…`, shown once) in the settings of the application under **Connect**, keep it on your
server, and have your server send the message with the header `X-Nexgile-Signature`, as `t=1767225600,v1=5f2b…`: `t` is the time in seconds
since 1970, and `v1` is the HMAC-SHA256 of that number, a dot and the body, made with the secret, in hex. It is good for five minutes. Then
no address is needed, and the limit of 10 an hour counts for each `person` that your server names.

```ts
const body = JSON.stringify({ text, person: user.id, device: 'Pixel 9, Android 16' })
const t = Math.floor(Date.now() / 1000)
const v1 = createHmac('sha256', process.env.NEXGILE_FEEDBACK_SECRET).update(`${t}.${body}`).digest('hex')
await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-nexgile-signature': `t=${t},v1=${v1}` }, body })
```

## What is kept

Never the IP address and never the browser's own words about itself. A name, an address and the person's id are shown to Editors and
above only, are never sent to an AI model, and are removed after a year; the email address 90 days after the person was told that it is
live. **Delete name and address** on the page of a message takes them away sooner. The button sets no cookie and stores nothing in the
browser.
