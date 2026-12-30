# X

This page says how an administrator connects X, one of the [ready connections](ready-connections.md), what a package can do there, and what X does not say by itself. It was tried with a [made-up copy](made-up-apps.md) only. The checks with a real account are on the list in [#2113](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2113).

What goes out here is public, and most of it cannot be taken back in the eyes of those who have seen it. So by default [a person says yes first](ready-connections.md#a-person-says-yes-first), also when a package forgot to ask. They see in whose name it goes out, the finished text and the pictures.

## X

### Before you connect it: an app at X, with money on it

1. Sign in to the [console of X for programs](https://console.x.com) with the account of your company and make an app.
2. In its settings for signing in choose ["Web App"](https://docs.x.com/resources/fundamentals/developer-apps) as the kind of app. Enter `https://<address of the Runtime>/connect/callback` as the callback address. Copy the client ID and the client secret of **OAuth 2.0**, and not the keys of the older sign-in.
3. X [takes money for each call](https://docs.x.com/x-api/getting-started/pricing): for each post that it gives, for each account, and for each post that you write. Put some on the app, and enter there how much it may spend in a month at most. When nothing is left, the step says so.

### Connect it

13 actions: posts and their numbers, mentions, messages, accounts and lists. A workflow can start when somebody mentions the account.

```yaml
areas:
  marketing:
    features: [connections]
    connections:
      x:
        kind: app
        settings:
          app: x
          sign_in: { area: { client_id: the-client-id } }      # the account of the company, which an administrator connects
          actions: [read-mentions, read-post, write-post, delete-post, read-numbers-of-post]
          starts: [mention-came]
        secret: { env: X_CLIENT_SECRET }
```

For two accounts of one company make two connections, such as `x-lamps` and `x-service`, and sign in to each with its own account. The connection decides which account writes. An agent cannot choose another one, and the approval shows its name.

Reading messages is off until the settings name `read-messages`, because it opens everything that people have written to the account.

<!-- rights: written by `bun run catalogue` in packages/agent-connectors -->
| Right | What it opens | What needs it |
| --- | --- | --- |
| `offline.access` | Stay signed in |  |
| `tweet.read` | Read posts | Find posts, Read a post, Read the posts of an account, Write a post, Delete an own post, Read the numbers of posts, Read who names the account, Read messages, Write a message, Find an account, Read the lists, Put an account on a list, Take an account off a list, Somebody names the account |
| `users.read` | Read whose account it is, and other accounts | Find posts, Read a post, Read the posts of an account, Write a post, Delete an own post, Read the numbers of posts, Read who names the account, Read messages, Write a message, Find an account, Read the lists, Put an account on a list, Take an account off a list, Somebody names the account |
| `tweet.write` | Write and delete posts | Write a post, Delete an own post |
| `media` | Bring pictures and videos | With `pictures`: Write a post. With `video`: Write a post. With `picture`: Write a message |
| `dm.read` | Read messages | Read messages, Write a message |
| `dm.write` | Write messages | Write a message |
| `list.read` | Read lists | Read the lists, Put an account on a list, Take an account off a list |
| `list.write` | Change lists | Put an account on a list, Take an account off a list |
<!-- /rights -->

### What to know

- **An answer needs an invitation.** With the plan that you pay by use, X lets a program answer only those who have named the account or have quoted a post of it. Everything else X refuses, and the step says why.
- **What the approval shows** is the finished post with its pictures, the account, and who can see it. An own post that it answers or quotes stands there with its words. Of somebody else's post there is only the way to it, because [their words may not stay](#what-stays-and-what-leaves-x).
- **A picture needs words** for people who cannot see it (`pictureTexts`, one for each picture). When they are missing, the approval says "Nobody has written what it shows."
- **How long a text may be:** 280 signs, or 25,000 for an account that pays X for it. A link counts as 23 signs, however long it is, and an emoji as two. We count as X does, before anything goes out.
- **A row of posts** (`row`) has up to 25 of them. Each is written down before it goes out. When the way breaks in the middle, the next try goes on where it stopped. "Undo" deletes the whole row.
- **Pictures** are JPG, PNG, GIF or WEBP of up to 5 MB, and a post has up to four. A post has pictures or one video, and not both. A long video is still worked on at X after it was brought: then the step waits, and goes on by itself.
- **When an answer gets lost**, the Runtime looks among the own posts for the same words before it writes once more. X gives a new post in that list some seconds later, so it waits half a minute first. An account whose plan may write and not read shows nothing: then a person has to look, and the step says so.
- **The same text again** is refused by X as a duplicate.
- **"Find posts" sees seven days.** Older ones X shows only of one account, with "Read the posts of an account".
- **A locked account** shows its posts only to those whom it lets in, and the step says that it is locked. A post that was deleted is "not there".
- **Following, liking and sharing posts of others are left out.** X forbids programs that pretend to be a person there.
- **What it costs** to read stands in the text of each action. Give an agent that searches by itself a small number of posts to find.

### What stays, and what leaves: X

[X wants](https://docs.x.com/developer-terms/policy) everybody who stores posts to delete them when they are gone at X, within 24 hours at the latest. A record cannot follow that for years. So the texts, the names and the numbers of posts [leave the record](record.md#what-a-system-does-not-allow-to-keep) 24 hours after the run. The numbers by which X knows a post, an account, a message and a list stay, and so do the posts that the account itself has written. Do not copy posts of others into another system, where nobody takes them away again.
