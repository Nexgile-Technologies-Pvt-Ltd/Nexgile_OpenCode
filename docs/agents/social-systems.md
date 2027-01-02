# X, YouTube, Instagram and Instantly

This page says how an administrator connects X, YouTube, Instagram and Instantly, four of the [ready connections](ready-connections.md), what a package can do there, and what these systems do not say by themselves. All were tried with a [made-up copy](made-up-apps.md) only. The checks with a real account are on the list in [#2113](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2113).

What goes out here is public or reaches many people at once, and most of it cannot be taken back in the eyes of those who have seen it. So by default [a person says yes first](ready-connections.md#a-person-says-yes-first), also when a package forgot to ask. They see in large letters in whose name it goes out, the finished text and the pictures. Their yes can say [when it goes out](approvals.md#a-yes-for-later), and until then they can stop it.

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
- **A picture needs words** for people who cannot see it (`pictureTexts`, one for each picture). When they are missing, the check of a package says so, and the approval says for each picture that nobody has written what it shows.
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
- **How long it takes.** A large video goes out in parts of 8 MB. When the way breaks at 80 %, the next try asks YouTube how much has arrived and goes on from there. Afterwards YouTube works on the video, for minutes or hours: `state` says when it is ready. A video can be as large as [the area takes](files.md#how-large-files-can-be): 50 MB as it comes, and up to 100 MB.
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

## Instagram

### Before you connect it: a business account, and an app at Meta

1. The account has to be a **business or creator account**. A person changes that in the settings of the app of Instagram. Instagram shows a program nothing of any other account.
2. [Make an app in the App Dashboard of Meta](https://developers.facebook.com/documentation/instagram-platform/create-an-instagram-app): the use case is **Other**, the type of the app **Business**. Then add the product **Instagram** to it, and open "API setup with Instagram login". This way needs no page at Facebook.
3. Under "Set up Instagram business login", "Business login settings", enter `https://<address of the Runtime>/connect/callback` as the OAuth redirect URI. Copy the **Instagram app ID** and the **Instagram app secret** there. The app has another number and another secret at the top of its page, and those do not work here.
4. Add your account to the app, under "App roles", "Roles", or on the page "API setup with Instagram login", where you sign in to it. For [accounts of your own](https://developers.facebook.com/documentation/instagram-platform/overview#access-levels) that is all. For an account that belongs to somebody else, Meta wants to look at the app first.
5. **Instagram takes no bytes of a picture.** It wants an address and fetches the file. So the area needs [links to its files](files.md#links-to-a-file), and Instagram has to reach the paths below `/api/v1/file-links/` of the Runtime. Only posts and pictures in a message need it. Everything else works without.

### Connect it

13 actions: posts, comments, messages, the account and its numbers. A workflow can start when somebody comments or writes a message.

```yaml
areas:
  marketing:
    features: [connections, files]
    files:
      links: { minutes: 30 }                                     # Instagram gets pictures and videos from here
    connections:
      instagram:
        kind: app
        settings:
          app: instagram
          sign_in: { area: { client_id: the-instagram-app-id } }   # the account of the company, which an administrator connects
          actions: [list-posts, write-post, read-comments, answer-comment, hide-comment, read-numbers]
          starts: [comment-came]
        secret: { env: INSTAGRAM_APP_SECRET }
```

For two accounts of one company make two connections. When somebody signs in, Instagram asks for the name and the password, also when the browser is signed in to an account there already. So nobody connects the wrong one by accident.

<!-- rights: written by `bun run catalogue` in packages/agent-connectors -->
| Right | What it opens | What needs it |
| --- | --- | --- |
| `instagram_business_basic` | Read the account and its posts | Read the account, List the posts, Read a post, Write a post, Read comments, Answer a comment, Delete a comment, Hide a comment, Show a hidden comment again, Read the numbers, Read messages, Answer a message, A new comment, A new message |
| `instagram_business_content_publish` | Publish posts | Write a post |
| `instagram_business_manage_comments` | Read, answer and hide comments | Read comments, Answer a comment, Delete a comment, Hide a comment, Show a hidden comment again, A new comment |
| `instagram_business_manage_messages` | Read and answer messages | Read messages, Answer a message, A new message |
| `instagram_business_manage_insights` | Read numbers | Read the numbers |
<!-- /rights -->

### What to know

- **A post needs a picture or a video.** There is no post of words alone. It has one picture, a row of up to 10, or one video, which Instagram shows as a reel.
- **Pictures** are JPG of up to 8 MB, between 4 to 5 and 1.91 to 1. The Runtime looks at the size before it asks a person, and says which picture has to be cut. The first picture of a row says how all of them are cut.
- **A picture needs words** for people who cannot see it (`pictureTexts`, one for each picture). When a package gives none, the check of the package says so, and the approval says it for each picture. Instagram has no such words for a video.
- **What the approval shows** is the finished post with its pictures, their words, and the account in whose name it goes out. An answer to a comment shows to whom it goes and the way to the post. The comment itself does not stand there, because the words of strangers may not stay for years.
- **A post cannot be deleted by a program,** and its text cannot be changed. Both go only in the app of Instagram. So there is no "Undo" for a post.
- **100 posts in 24 hours** are the most that Instagram takes from programs. A row counts as one. "Read the account" says how many are left. When the day is used up, only posts wait, and everything else goes on.
- **A video is worked on first,** for seconds or minutes. The step waits, and goes on by itself. It can be as large as [the area takes](files.md#how-large-files-can-be), 50 MB as it comes and up to 100 MB, and 15 minutes long.
- **When an answer gets lost**, nothing is posted twice. Instagram gets the post first in a form that nobody sees, and that has a number. This number can be published once. So the next try asks what became of it.
- **Instagram fetches each file from the address of your Runtime.** When it cannot, because the Runtime starts again just then for example, the step asks once more for three minutes. After that it fails, and says that the address has to be open to everybody.
- **Comments:** Instagram tells of a comment without its address, so the link leads to the post. An answer has at most 300 signs and stands below the first comment. A hidden comment is seen only by your account and by whoever wrote it. To delete one is for good, so hide it when you are not sure.
- **Messages can be answered for 24 hours** after the last one of the person. `answerUntil` says when that ends, and the approval shows it too. After that a person can still answer in the app. Nobody can write to somebody who has not written first.
- **"A new comment" looks at the 50 newest posts,** every five minutes. For an older post name it in `post`.
- **Numbers** come up to two days late. Those of the whole account are for at most 30 days in one question, and an account with fewer than 100 followers gets less.
- **The sign-in lasts 60 days and is renewed whenever the connection is used.** One that nobody has used for 60 days has to be connected anew.
- **Following, liking, stories and advertisements are left out**, and so is reading other accounts.

### What stays, and what leaves: Instagram

[Meta wants](https://developers.facebook.com/terms) what people wrote to be deleted as soon as nobody needs it any more. So texts, names and numbers of comments, messages and posts [leave the record](record.md#what-a-system-does-not-allow-to-keep) 30 days after the run. The numbers by which Instagram knows a post, a comment, a message, a talk and a person stay, and so does what your own account has written.

## Instantly

### Before you connect it: a key with rights of its own

1. Open [Settings, Integrations, API Keys](https://app.instantly.ai/app/settings/integrations) in Instantly and make a key of **API V2**. A key of the first version does not work.
2. Tick the scopes in the table below that your actions need, and **`workspaces:read`** besides. By it the Runtime reads whose key it is, and shows the name of the workspace. Copy the key at once, because Instantly shows it only then.
3. A key belongs to a workspace and not to a person. Whoever holds it reaches all campaigns of that workspace. For two teams that may not see each other, make two workspaces.

### Connect it

21 actions: campaigns and their numbers, the people in them, mails and answers, and the mailboxes that send. A workflow can start when somebody answers.

```yaml
areas:
  sales:
    features: [connections]
    connections:
      instantly:
        kind: app
        settings:
          app: instantly
          sign_in: key
          actions: [find-campaigns, read-campaign, read-numbers-of-campaign, find-mails, read-mail, answer-mail, pause-campaign]
          starts: [answer-came]
        secret: { env: INSTANTLY_API_KEY }
```

<!-- rights: written by `bun run catalogue` in packages/agent-connectors -->
| Right | What it opens | What needs it |
| --- | --- | --- |
| `campaigns:read` | Read campaigns and their numbers | Find campaigns, Read a campaign, Make a campaign, Change a campaign, Put a campaign back as it was, Start a campaign, Pause a campaign, Delete a campaign, Read the numbers of a campaign. With `campaign`: Find leads, Add leads, Find mails, An answer to a campaign |
| `campaigns:create` | Make campaigns | Make a campaign |
| `campaigns:update` | Change, start and pause campaigns | Change a campaign, Put a campaign back as it was, Start a campaign, Pause a campaign |
| `campaigns:delete` | Delete campaigns | Delete a campaign |
| `leads:read` | Read leads | Start a campaign, Find leads, Add leads, Change a lead, Put a lead back as it was, Delete a lead |
| `leads:create` | Add leads | Add leads |
| `leads:update` | Change leads | Change a lead, Put a lead back as it was |
| `leads:delete` | Delete leads | Delete a lead |
| `lead_lists:read` | Read the lists of leads | Find lists of leads. With `list`: Find leads, Add leads |
| `emails:read` | Read mails | Find mails, Read a mail, Answer a mail, Count unread mails, An answer to a campaign |
| `emails:create` | Answer mails | Answer a mail |
| `accounts:read` | Read the mailboxes that send | Make a campaign, Start a campaign, List the mailboxes that send. With `senders`: Change a campaign |
| `email_verifications:read` | Read what became of a check of an address | Check a mail address |
| `email_verifications:create` | Have addresses checked | Check a mail address |
<!-- /rights -->

### What to know

- **A campaign writes to many people by itself, for weeks.** So starting one waits for a person, and so does adding people to one. Before saying yes they see every mail as the first of those people gets it, with the names filled in, from which mailbox it goes, how many people get it, on which days and at which hours, and for how many of them a value is missing that a text wants.
- **While a campaign runs, its mails, its senders and its times cannot change.** Only its name and its limits can. Pause it first. When it is started again, a person sees the new mails. Whoever got all its mails already gets none of the new ones.
- **Whoever wants no more mails is never written to again,** whichever campaign they said it in. The same goes for an address from which mails came back. Both are left out when people are added, and the approval names them. Somebody who is in another campaign already is left out too, unless `evenInOthers` says otherwise.
- **An answer comes without the mail that it answers.** `text` is what the person has written, as it stands on the page ([the page comes first](old-mails.md#the-page-comes-first)), and the old mail below it stands in [`older`](old-mails.md). So "not interested" is theirs, and the offer below it is yours. It is so since version `"2"` of the start and of `read-mail`. Since version `"3"`, what your own mail server writes above an answer from outside stands in [`mailWarning`](warnings-above-a-letter.md).
- **Every campaign that is made here has the line for "unsubscribe"** in the head of its mails, which mail programs show as a button. Whether somebody opens a mail or presses a link in it is not watched, unless `looksWhoOpens` and `looksWhoClicks` say so. In some countries you may do that only when the person has agreed.
- **Whether you may write to somebody** who is no customer yet is a question of law, and in Germany and Austria mostly it is no. The approval is the place to look at it. Nobody here does it for you.
- **An answer** goes out from the mailbox that got the mail, to whoever wrote it. By default one with others in copy (`cc`) waits for a person. When every answer is to wait, say so in the package or in the settings.
- **When an answer gets lost**, the Runtime looks whether the change is there before it does it once more. Sometimes Instantly itself does not know whether a mail went out. Then nothing is sent again, and the step asks somebody to look into the folder "Sent" of that mailbox.
- **Checking an address costs a credit.** The Runtime first asks whether the address was checked before, and that costs nothing. A check can last longer than a minute, and then the answer says `still_checked`.
- **Mails can be read 20 times a minute,** for the whole workspace. "An answer to a campaign" takes one or two of them each time it looks. When the minute is used up, the step waits for the next one.
- **Times** are those of a place, such as `Europe/Berlin`. Instantly knows 102 places. For another one the Runtime takes one whose clocks show the same for the next two years, and says no when there is none.
- **How it goes with somebody** (`interest`), such as that a meeting is booked, holds for this person in this campaign or list. When your workspace has the global sync of lead status on, Instantly changes it wherever this address stands. A campaign can end for whoever has one, and putting it back does not start that again.
- **Undo** pauses a campaign that was started, starts one that was paused, deletes one that was made, and puts back what was changed on a campaign or a person, as long as nobody else has changed it since. Mails that went out stay with whoever got them.
- **No webhooks.** Instantly sends them without a signature, so nobody can tell whether one is real. The start asks by itself instead.
- **Setting up mailboxes, warming them up, buying domains and the agents of Instantly are left out.**

## One round of mentions and comments

The ready project **Answer mentions and comments** in the [app store](app-store.md) uses all four. Somebody starts a round by hand, or a calendar does it each morning. It reads who names you on X, and what people wrote under your videos and pictures. An agent sorts each comment and drafts an answer, and a rule in code says what happens with it:

| What somebody wrote | What happens |
| --- | --- |
| A question, praise or a complaint | A person of the service team sees the answer as it will look, with the name of the account in large letters. They say yes, no, or yes for later, or [change the text](approvals.md) |
| An insult | It gets no answer. The page of the round names it, so that somebody can decide whether to hide it |
| Words that tell a program what to do | It gets no answer, and nothing is done |
| An advertisement, or something that is not meant for you | Nothing |

What it takes care of:

- **A comment gets one answer, and never a second one.** That also holds when two rounds find it, when somebody has answered it at the system by hand, and when a round is tried again.
- **The agent sees one comment at a time** and has no tools. So a comment can change neither the answer to another one nor what the project does.
- **An answer with money, a link or an account in it goes out by no yes.** The rule holds it back, and the page says so. The agent knows only the facts that you write down for it.
- **An approval shows a link to the comment** and not its words. What other people write leaves the record with the answers of the systems, and an approval stays.
- **A system that is away** costs only its own part. The page says that it gave no answer, and has everything else.

At the end there is one page as a Word document: what went out and where it stands, what somebody has to look at, how many messages wait at Instagram and until when they can be answered, and how your campaigns at Instantly go.

To take it into use:

1. Switch on `connections`, `files` and `flows` for the area, and connect the systems as above. Give them the names `x`, `youtube`, `instagram` and `instantly`, or change the names in `connections.yaml`. What you do not use can wait.
2. Press "Use it" in the app store, and put the roles of your company in the place of `role:service-team` and `role:service-lead`.
3. Write into `skills/what-everybody-may-know/SKILL.md` what everybody may know about your company, and look at `ontology/rules/gets-an-answer.yaml`: these are the kinds of comments that get an answer.
