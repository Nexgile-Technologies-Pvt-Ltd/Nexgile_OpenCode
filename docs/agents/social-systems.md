# X and YouTube

This page says how an administrator connects X and YouTube, two of the [ready connections](ready-connections.md), what a package can do there, and what these systems do not say by themselves. Both were tried with a [made-up copy](made-up-apps.md) only. The checks with a real account are on the list in [#2113](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2113).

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

## YouTube

### Before you connect it: a client at Google

1. In the [Google Cloud console](https://console.cloud.google.com/apis/library) choose a project of your company, and turn on **YouTube Data API v3** and **YouTube Analytics API** there.
2. Make an [OAuth client](https://console.cloud.google.com/auth/clients) of the kind "Web application". Enter `https://<address of the Runtime>/connect/callback` as the address to come back to. A client that you have for [Google Workspace](google-workspace.md) will do too, when both parts are turned on in its project.
3. Until Google has [looked at your project](https://support.google.com/youtube/contact/yt_api_form), every video that it brings [stays private](https://developers.google.com/youtube/v3/docs/videos/insert), whatever anybody chooses. Ask for the look in good time. Without it a person can still make the video public in YouTube Studio.
4. Sign in with the Google account that looks after the channel. When it looks after several, Google asks which one.

### Connect it

17 actions: videos and their captions, comments, the channel, its playlists and its numbers. A workflow can start when somebody comments.

```yaml
areas:
  marketing:
    features: [connections]
    connections:
      youtube:
        kind: app
        settings:
          app: youtube
          sign_in: { area: { client_id: the-client-id } }      # the channel of the company, which an administrator connects
          actions: [read-video, list-videos-of-channel, upload-video, change-video, read-captions, read-comments, answer-comment, read-numbers]
          starts: [comment-came]
        secret: { env: YOUTUBE_CLIENT_SECRET }
```

<!-- rights: written by `bun run catalogue` in packages/agent-connectors -->
| Right | What it opens | What needs it |
| --- | --- | --- |
| `https://www.googleapis.com/auth/youtube.readonly` | Read videos, channels and playlists | Find videos, Read a video, List the videos of a channel, Bring a video, Change the picture of a video, Read a channel, List playlists, Read the numbers of the channel |
| `https://www.googleapis.com/auth/youtube.upload` | Bring videos and pictures | Bring a video, Change the picture of a video |
| `https://www.googleapis.com/auth/youtube.force-ssl` | Change videos, captions and comments | Change a video, or make it public, Put a video back as it was, Delete an own video, Read the captions of a video, Read comments, Answer a comment, Delete an own comment, Hide a comment, Let everybody see a comment, A new comment. With `captions`: Bring a video |
| `https://www.googleapis.com/auth/yt-analytics.readonly` | Read the numbers of the channel | Read the numbers of the channel |
<!-- /rights -->

### What to know

- **A new video is always private.** "Bring a video" has no field for anything else. "Change a video, or make it public" is a step of its own, for which a person says yes, and it can name a time (`goesPublicAt`) from which on everybody sees it. YouTube then does it by itself.
- **What the approval shows** is the title, the text below the video, its picture and what changes, the channel in whose name it happens, and who sees it afterwards. Of a comment there is only the way to it, because the words of strangers may not stay.
- **A day has a number of calls**, and it begins at midnight in California. Google counts [three things apart](https://developers.google.com/youtube/v3/determine_quota_cost): 100 searches, 100 new videos, and 10,000 units for everything else. A change costs 50 units, an answer to a comment too, and most questions cost one. When the searches of a day are used up, the rest goes on. The count is for your whole project at Google, so two connections with the same client share it.
- **To see what a channel has**, use "List the videos of a channel": it costs one unit and no search.
- **Captions** YouTube gives only of your own videos. Those that a machine has heard count too, and `byMachine` says so: names and numbers can be wrong there. The captions of two hours come in one piece, with the second in which each line begins.
- **A video without captions** is no mistake: the step says that there are none yet. A machine writes them some time after the video came, and not for every language.
- **How long it takes.** A large video goes out in parts of 8 MB. When the way breaks at 80 %, the next try asks YouTube how much has arrived and goes on from there. Afterwards YouTube works on the video, for minutes or hours: `state` says when it is ready. A video can be as large as a [file of the Runtime](files.md), which is 50 MB.
- **A picture for the video** needs a channel that YouTube has [checked by phone](https://www.youtube.com/verify). JPG or PNG of up to 50 MB, best 1280 by 720.
- **An answer to a comment** stands below the first comment, because YouTube has only one step. Its text can have 10,000 signs.
- **A comment of somebody else** can be hidden and shown again, and not deleted. Whoever wrote it is not told.
- **Made for children or not:** the law wants to know it of every video, so `forChildren` has to be filled in. A video for children has no comments.
- **When an answer gets lost**, the Runtime looks whether the change is there before it does it once more. A new video is known by the way on which it was brought, an answer by its words below the same comment.
- **Undo** puts the title, the text and who sees it back, as long as nobody else has changed them since. A deleted video and the picture before are gone for good.
- **Numbers of the last two or three days** YouTube counts later. The number of those who follow a channel is rounded.
- **Liking, following and writing below videos of others by itself are left out.** YouTube forbids programs that pretend to be a person.

### What stays, and what leaves: YouTube

[YouTube lets a program keep](https://developers.google.com/youtube/terms/developer-policies) what it reads for 30 days. So titles, texts, comments, names, captions and numbers [leave the record](record.md#what-a-system-does-not-allow-to-keep) 30 days after the run. The numbers by which YouTube knows a video, a channel, a playlist and a comment stay, and so does what your own channel has written.
