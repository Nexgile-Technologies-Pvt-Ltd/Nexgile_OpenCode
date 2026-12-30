# Google Maps and LinkedIn

This page says how an administrator connects Google Maps and LinkedIn, two of the [ready connections](ready-connections.md), what a package can do there, and what these systems do not say by themselves. Both were tried with a [made-up copy](made-up-apps.md) only. The checks with a real account are on the list in [#2113](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2113).

## Google Maps

### Connect it

Nine actions: places by words and by their number, where an address is and which address a spot has, a way over up to 25 stops with the traffic of its day, a table of up to 625 ways, a picture of a map, heights and time zones. Nothing here changes anything at Google.

```yaml
areas:
  sales:
    features: [connections]
    connections:
      maps:
        kind: app
        settings:
          app: google-maps
          sign_in: key
          fields: { project: acme-maps-2027 }        # the Google Cloud project to which the key belongs
          actions: [find-address, find-way]
        secret: { env: GOOGLE_MAPS_KEY }
```

1. In the [Google Cloud console](https://console.cloud.google.com/google/maps-apis/api-list), switch on the services that the table below names, and only those. Google charges the project, so [billing](https://console.cloud.google.com/billing) has to be on.
2. [Make a key](https://console.cloud.google.com/google/maps-apis/credentials). Hold it to these services (API restrictions), and to the address of the Runtime in the internet (Application restrictions, IP addresses). Google [recommends both](https://developers.google.com/maps/api-security-best-practices).
3. Put a limit on the questions of a day under "Quotas" of each service. When it is used up, the step waits until the next day.

| Service at Google | For |
| --- | --- |
| Places API (New) | Find places, read a place, and the test of the connection |
| Geocoding API | Find where an address is, read the address of a place |
| Routes API | Find a way, make a table of ways |
| Maps Static API | Make a picture of a map |
| Maps Elevation API | Read the height of a place |
| Time Zone API | Read the time zone of a place |

### What to know

- **An address that five towns have** comes five times, each with its town. `exactness` says how good a spot is: `building`, or only `middle_of_it` for a street without a number. An agent compares the towns, and asks when it is not clear.
- **A way** is as long as Google thinks for that hour of that weekday. Without `leaveAt` it is now. With `arriveAt` by car, Google is asked up to three times, because it knows a time of arrival only for trains and buses. `hasFerry` says that a ferry is on the way.
- **The best order** (`bestOrder`) puts the stops into the order that takes the least time. The start and the end stay where they are.
- **A place that is closed for good** can be among the results. Its `state` says so, and `movedTo` names the new place when Google knows it.
- **What it costs** is on the bill of the project. `withoutTraffic: true` makes a way cheaper, and `withToll: true` dearer. A table of 10 starts and 10 ends is one question and counts as 100 ways.
- **Show whose data it is.** Google wants "Google Maps" beside what it gave, and beside some places another source too (`sources`). A picture of a map has it in the picture: show the picture as it is.

### What stays, and what leaves

[The terms of the service](https://cloud.google.com/maps-platform/terms/maps-service-terms) do not allow to keep what Google answers, but for the number of a place. So it [leaves the record after the run](record.md#what-a-system-does-not-allow-to-keep): addresses, ways, spots and pictures go, and `place` stays. With it, a later run asks for the same place again. What an agent wrote for you, such as "leave at 08:10", stays in the result of the run.

Do not copy the answers into a business system or a [value that is kept for the next run](kept-values.md): the terms hold there too, and no program of ours can take them away again.

## LinkedIn

### Before you connect it: LinkedIn has to let your app in

LinkedIn gives its interface to nobody by itself. Do this first, because the answer can take some weeks:

1. An administrator of your company's page [makes an app](https://www.linkedin.com/developers/apps) and [confirms that it belongs to the page](https://learn.microsoft.com/en-us/linkedin/marketing/increasing-access).
2. On the tab "Products" they ask for **Community Management API**. LinkedIn wants to know who you are and what the app is for, and gives the "Development tier" first, with few calls in a day and for one year. In this time you [ask for the "Standard tier"](https://learn.microsoft.com/en-us/linkedin/marketing/community-management-app-review), with a short film of what your people do with it. LinkedIn wants this product alone in an app, so make one for it.
3. On the tab "Auth" they enter `https://<address of the Runtime>/connect/callback` as an authorized redirect URL, and copy the client ID and the client secret.

Until LinkedIn has said yes, whoever signs in comes back with "unauthorized scope error". When a right is missing later, an action says so, with the page where LinkedIn explains how to ask for it. The page of the system names the actions that need this.

### Connect it

```yaml
areas:
  marketing:
    features: [connections]
    connections:
      linkedin:
        kind: app
        settings:
          app: linkedin
          sign_in: { area: { client_id: the-client-id } }      # one account, which an administrator connects. person: each person their own
          actions: [find-pages-i-look-after, write-post, delete-post, read-comments, answer-comment, delete-comment]
        secret: { env: LINKEDIN_CLIENT_SECRET }
```

A person always signs in: LinkedIn has no sign-in for a program alone. The access holds for a year after they have signed in, and [LinkedIn does not make it longer](https://learn.microsoft.com/en-us/linkedin/shared/authentication/programmatic-refresh-tokens). Then they sign in once more. For an app that LinkedIn has not let renew its access, this is so after 60 days.

<!-- rights: written by `bun run catalogue` in packages/agent-connectors -->
| Right | What it opens | What needs it |
| --- | --- | --- |
| `r_basicprofile` | Read whose account it is | Write a post, Change the text of a post, Delete a post, Answer a comment, Delete an own comment |
| `rw_organization_admin` | Read the pages that you look after and their numbers | Find the pages that I look after, Read a company, Read the numbers of a page, A new comment |
| `r_organization_social` | Read the posts of your pages | With `posts`: Read the numbers of a page. With `page`: Write a post, Change the text of a post, Delete a post |
| `w_organization_social` | Write posts for your pages | With `page`: Write a post, Change the text of a post, Delete a post |
| `r_organization_social_feed` | Read comments and reactions on your pages | Read the comments on a post, Read the reactions to a post. With `page`: Answer a comment, Delete an own comment |
| `w_organization_social_feed` | Comment for your pages | With `page`: Answer a comment, Delete an own comment |
| `w_member_social` | Write posts in your own name | Write a post, Change the text of a post, Delete a post |
| `w_member_social_feed` | Comment in your own name | Answer a comment, Delete an own comment |
<!-- /rights -->

### What the account needs on the page

Beside the rights of the app, LinkedIn looks at the [role of the person](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/organizations/organization-access-control-by-role) on each page. "Find the pages that I look after" shows them.

| To do this for a page | The person is |
| --- | --- |
| Read its numbers, be told of new comments | Super admin |
| Write, change and delete posts | Super admin or content admin |
| Read comments and reactions | Super admin |
| Answer comments, delete an own comment | Super admin |
| Read the name, the website and the places of any company | Anybody |

### What to know

- **A post stands there exactly as it was shown.** LinkedIn reads brackets, stars, the sign for "at" and some others as commands. We write them so that they stay what they are. A hashtag stays a hashtag. A name in the text leads to a page or a person only when `names` says to whom, and when it is written as LinkedIn has it.
- **A person sees each post before it is public**, with its picture, its link, in whose name it goes out and who can read it. This is so for changes, deletions and comments too. An administrator can switch it off for a connection, as for [every action that the public sees](ready-connections.md#a-person-says-yes-first).
- **A text has up to 3,000 signs**, a comment up to 1,250. A post has a link, a picture or a document, and only one of the three. A document is a PDF, Word or PowerPoint file of up to 100 MB and 300 pages.
- **The title of a link has to be given** (`linkTitle`). LinkedIn does not read it from the page, as it does when a person posts a link by hand.
- **When an answer gets lost**, the Runtime looks among the newest posts of the page for the same words, and posts nothing a second time. LinkedIn shows the posts of *a person* to no program. So after a lost answer for a post in the own name, a person has to look, and the step says so.
- **The same text again** within a short time is refused by LinkedIn as a duplicate.
- **A company is found by the address of its page** (`linkedin.com/company/…`), by the last part of it or by its number. LinkedIn has no search by name for programs. When you know only the name, find the website of the company first. A page can have a name for each language: `name` is the first one, and `otherNames` has the rest.
- **The numbers** of a page go back for one year. LinkedIn counts the last two days later. What becomes of a post in a single day is not said, only its sum.
- **People are numbers here.** LinkedIn gives the names of those who comment and react only to a few programs. An agent answers a comment without them. The program never opens the pages of LinkedIn to read what the interface leaves out: the terms forbid it.
- **An answer to an answer** stands below the first comment, because LinkedIn has only one step.
- **A new comment** starts a workflow within 15 minutes. It brings only numbers, and the workflow reads the text itself.
- **How many calls** a day has stands in the app at LinkedIn under "Analytics". When they are used up, the step waits until midnight in Greenwich.

### What stays, and what leaves

[LinkedIn says](https://learn.microsoft.com/en-us/linkedin/marketing/data-storage-requirements) how long each thing may be kept. So it [leaves the record](record.md#what-a-system-does-not-allow-to-keep) by itself:

| What | How long after the run |
| --- | --- |
| The profile of a company | It leaves at once |
| Comments and reactions, with the texts of people | 48 hours |
| The pages that you look after | 56 days |
| The numbers of a page and its posts | 180 days |
| Numbers of pages, posts, comments and people | They stay |

The approval of an answer therefore shows the way to the comment, and not its words: a decision stays longer than 48 hours. Do not copy comments into another system, where nobody takes them away again.
