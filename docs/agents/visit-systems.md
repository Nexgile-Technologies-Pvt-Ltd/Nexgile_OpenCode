# Google Maps, LinkedIn and Apollo

This page says how an administrator connects Google Maps, LinkedIn and Apollo, three of the [ready connections](ready-connections.md), what a package can do there, and what these systems do not say by themselves. All three were tried with a [made-up copy](made-up-apps.md) only. The checks with a real account are on the list in [#2113](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2113).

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
- **How a package sees that it worked.** Every action of a package names a [read that shows it](package-format.md). For a post of a page, take "Read the numbers of a page" with `posts: 50`, and `contains(pick(${output.posts}, "text"), ${input.text})`. For an answer, take "Read the comments on a post" with the `comment` that is answered, and look for the text in the same way. For a post in your own name there is no such read.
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

## Apollo

### Connect it

26 actions: people and companies that Apollo knows, those that your team has saved, deals, sequences of mails, tasks, calls, and how many credits are left. A workflow can start when somebody saves a person, or when a deal is changed.

```yaml
areas:
  sales:
    features: [connections]
    connections:
      apollo:
        kind: app
        settings:
          app: apollo
          sign_in: key
          actions: [find-people, enrich-person, enrich-company, read-person, find-deals, read-use]
        secret: { env: APOLLO_API_KEY }
```

1. In Apollo, open Settings, Integrations, API, and [make a key](https://docs.apollo.io/docs/create-api-key). Only an administrator of Apollo can.
2. Tick the addresses of the interface that the table below names for your actions, and only those. "Set as master key" opens everything. It is needed only for the two actions with calls, because Apollo gives them to no other key.
3. For the starts and most lists, the company needs a [paid plan](https://docs.apollo.io/docs/api-pricing) of Apollo. An action says so when the plan does not have it.

There is no sign-in as a person: Apollo opens that only to [its partners](https://docs.apollo.io/docs/use-oauth-20-authorization-flow-to-access-apollo-user-information-partners). A key belongs to the person who made it. What it saves is theirs, unless `owner` names a colleague.

<!-- rights: written by `bun run catalogue` in packages/agent-connectors -->
| Right | What it opens | What needs it |
| --- | --- | --- |
| `api/v1/users/api_profile` | Read whose key it is | Make a task |
| `api/v1/users/search` | Find colleagues | Find saved people, Read a saved person, Find saved companies, Read a saved company, Find deals, Read a deal, Find tasks, Find calls, Somebody has saved a person, A deal was changed. With `owner`: Save a company, Change a saved company, Make a deal, Change a deal, Make a task. With `by`: Write down a call |
| `api/v1/usage_stats/credit_usage_stats` | Read how many credits are left | Learn more about a person, Learn more about many people, Find companies, Learn more about a company, Read how many credits are left |
| `api/v1/mixed_people/api_search` | Search the people that Apollo knows | Find people |
| `api/v1/mixed_companies/search` | Search the companies that Apollo knows | Find companies |
| `api/v1/people/match` | Learn more about a person | Learn more about a person |
| `api/v1/people/bulk_match` | Learn more about many people | Learn more about many people |
| `api/v1/webhook_result/show` | Read phones that were asked for | Read a mobile phone that was asked for. With `withMobilePhone`: Learn more about a person |
| `api/v1/organizations/enrich` | Learn more about a company | Learn more about a company |
| `api/v1/contacts/search` | Search saved people | Find saved people, Save a person, Somebody has saved a person |
| `api/v1/contacts/show` | Read saved people | Read a saved person, Add people to a sequence |
| `api/v1/contacts/create` | Save people | Save a person |
| `api/v1/contacts/update` | Change saved people | Change a saved person |
| `api/v1/contact_stages/index` | Read the stages of people | Find saved people, Read a saved person, Somebody has saved a person. With `stage`: Save a person, Change a saved person |
| `api/v1/accounts/search` | Search saved companies | Find saved companies, Save a company |
| `api/v1/accounts/show` | Read saved companies | Read a saved company |
| `api/v1/accounts/create` | Save companies | Save a company |
| `api/v1/accounts/update` | Change saved companies | Change a saved company |
| `api/v1/account_stages/index` | Read the stages of companies | Find saved companies, Read a saved company. With `stage`: Save a company, Change a saved company |
| `api/v1/labels/index` | Read the lists | Read a saved person. With `list`: Find saved people, Find saved companies |
| `deals/api/v1/opportunities/search` | Search deals | Find deals, Make a deal, A deal was changed |
| `deals/api/v1/opportunities/show` | Read deals | Read a deal |
| `deals/api/v1/opportunities/create` | Make deals | Make a deal |
| `deals/api/v1/opportunities/update` | Change deals | Change a deal |
| `deals/api/v1/opportunity_stages/index` | Read the stages of deals | Find deals, Read a deal, A deal was changed. With `stage`: Make a deal, Change a deal |
| `api/v1/emailer_campaigns/search` | Search sequences | Find sequences, Add people to a sequence, Take people out of a sequence |
| `api/v1/emailer_campaigns/add_contact_ids` | Add people to sequences | Add people to a sequence |
| `api/v1/emailer_campaigns/remove_or_stop_contact_ids` | Take people out of sequences | Take people out of a sequence |
| `api/v1/email_accounts/index` | Read the mailboxes that send | Add people to a sequence |
| `api/v1/tasks/create` | Make tasks | Make a task |
| `api/v1/tasks/search` | Search tasks | Find tasks, Make a task |
| `api/v1/phone_calls/create` | Write calls down (only a master key can) | Write down a call |
| `api/v1/phone_calls/search` | Search calls (only a master key can) | Find calls, Write down a call |
<!-- /rights -->

### What costs credits

| Action | What Apollo takes |
| --- | --- |
| Learn more about a person | 1 credit when it knows the person, and 8 more for the mobile phone |
| Learn more about many people | 1 credit for each of up to 100 whom it knows |
| Learn more about a company | 1 credit when it knows the company |
| Find companies | 1 credit for each page of 100 |
| Everything else | Nothing |

- **A person sees the price first**: how many credits it takes at most, and how many are left. An administrator can switch the question off for a connection, as for [every action that costs money](ready-connections.md#a-person-says-yes-first).
- **Nobody is paid for twice in a run.** What Apollo said is kept with the run, and the next step that asks about the same person or company gets it from there, however it names them: by the number, the mail address, the profile at LinkedIn, or the name with the company. `wasPaidBefore` says so. Another run pays again, because what is known about a person changes.
- **When the credits end in the middle of a list**, whoever was paid for is in the answer. The others have `why: no_credits_left`, and `notAsked` counts them.
- **When an answer gets lost**, the Runtime waits for a minute and looks whether the number of used credits has changed. When it has not, it asks again. When it has, Apollo may have taken the credit, so it does not ask again by itself: the person or company comes with `why: answer_lost`. The same is so when a colleague has used credits in this minute.
- "Find people" costs nothing. That is why Apollo hides last names and mail addresses there. Take the number of whom you want to know more about.

### What to know

- **Two companies can have the same name.** Name the domain, not only the name. Apollo then finds one company or none.
- **A person without a mail address** comes with `mail: null` and `mailState: unavailable`. The Runtime makes up no address. Private mail addresses are not asked for.
- **A mobile phone** often comes some minutes later. Then the answer has a `phoneRequest`, and "Read a mobile phone that was asked for" gives the number without a credit. Apollo keeps it for 30 days.
- **People that Apollo knows, and people that you have saved, are two lists.** `person` and `company` are numbers of the first one, `contact` and `account` of the second one. Deals, tasks, calls and sequences know only the second one: save the person first.
- **Nothing is saved twice.** Apollo would make the same person again as often as it is told. So the Runtime looks first whether somebody with this mail address, or a company with this name and domain, is there, and gives its number with `isNew: false`. With `evenIfThere: true` it makes another one.
- **`lists` replaces all lists of a person**, because Apollo has no way to add one.
- **A sequence sends real mails.** A person sees before who comes into it, from which mailbox, and who is left out and why: whoever wants no mail, has no address or one that nobody has checked, or is or was in another sequence. The last two can be allowed with `evenUnverified`, `evenInOthers` and `evenAfterOthers`. Whoever has said no is never added. With `isPaused: true` nothing goes out until somebody starts it in Apollo.
- **Nothing here deletes.** Apollo lets no program delete people, companies, deals, tasks or calls. That is why no action takes back what one of these made.
- **The revenue of a company** is a text such as "61M", because Apollo does not say the currency.
- **Tasks** can be found only by the day on which they are due. Of more than 5,000 that match nothing else, only the latest are looked through, and the answer says that there are more.
- **Calls a minute:** the smaller paid plans have [200 for each address](https://docs.apollo.io/reference/rate-limits) of the interface. When they are used up, the step waits as long as Apollo says.
- **No links to records**: Apollo does not document the addresses of its pages, so a number is all that an answer can give.

You ask Apollo about real people. Your company needs a reason for it that the law of its country knows, and has to tell these people when it keeps their data. The answers are marked as [data of a person](record.md), and are deleted with the values of their run.

## One page before a visit

The ready project **Prepare a visit** in the [app store](app-store.md) uses all three. Somebody types the company, its domain, the address, when the visit begins and where they come from. After some seconds there is one page as a Word document, and a picture of the map:

- **What to talk about**: up to three points that an agent writes. It hears what the company does, which deals are open and which jobs the people there have, and no name of a person and no amount.
- **The company**: what it does, how many people work there, the open deals, and its page at LinkedIn.
- **Who works there**: up to five people. Those that your team has saved in Apollo come with their phone number, the others with the part of the name that Apollo shows without a credit.
- **How to get there**: when to leave to be there ten minutes early by car, or five by train, with the traffic of that day, and a link that opens the way at Google Maps.

What it does by itself, and what a person decides:

| When | What happens |
| --- | --- |
| The street is in several towns, or only the town was typed | A colleague of the sales team is asked which address is meant, with everything that Google Maps has found. Nobody is sent to the wrong one |
| Your team has not saved the company in Apollo | The head of sales sees what the question costs, such as "1 credit at most", and how many credits are left. Without the yes the page is made without it. The same company is asked once in a case, also when the run is tried again |
| Two companies have the same name | The domain says which one it is, and nothing of the other one is on the page |
| The train goes in more than 100 days, or there is no way | The page says so, and has everything else |
| LinkedIn is not connected, or gives no answer | The page has no line about LinkedIn |

LinkedIn gives posts only of the pages that your own company looks after, so the page has the link to the customer's page and not its posts. After the run the answers of Google Maps and LinkedIn [leave the record](#what-stays-and-what-leaves). The page stays for a day, long enough to print it or to save it where it belongs.

To take it into use:

1. Switch on `connections`, `files` and `flows` for the area, and connect the three systems as above. Give them the names `apollo`, `google-maps` and `linkedin`, or change the names in `connections.yaml`.
2. Press "Use it" in the app store, and put the roles of your company in the place of `role:sales-team` and `role:sales-lead`.
3. Say in `ontology/rules/be-there.yaml` how early your people want to be there, and in `policies/visit.cedar` who may use credits.

A trial of Studio has a made-up Apollo and a made-up Google Maps. LinkedIn needs a person who agrees in a browser, so it is left out there.
