# Work in SharePoint

This page says what the actions of agents and workflows do in SharePoint and with the versions of files, with the connection [Microsoft 365](microsoft-365.md): sites, pages, lists and their columns, versions, checking files out and in, the bin, and who may open what. Facts checked on 30 December 2026. Everything here was tried with a made-up SharePoint that refuses what the real one refuses, and not yet with a real company.

Finding, reading and sharing files and working with the entries of a list stand on the page of [Microsoft 365](microsoft-365.md#what-the-actions-do). Documents that people search with their own rights are [another connection](sharepoint.md).

## What a site has to allow

`Sites.Selected` opens no site by itself. An administrator of SharePoint lets each site say yes, [once for each site](microsoft-365.md#sharepoint-one-site-after-the-other), with one of these roles in `roles`:

| Role | What the actions can do in this site |
| --- | --- |
| `read` | Read pages, files, versions, lists and columns |
| `write` | Also make and change pages, files and entries, check out and in |
| `manage` | Also make, change and delete lists and columns |
| `fullcontrol` | Also see and change who may open what, and make a site below |

With the account of a person, the person must be allowed to do it in the site too. So give the lowest role that is enough: `write` for most work.

**Some things only SharePoint itself can do**, and not Microsoft Graph: rights, the bin, a site below another one, changing and deleting a whole list, its folders, the files that hang on an entry, and taking a page back from the public. For them:

1. Fill in the field `sharepoint` of the connection with what stands before `.sharepoint.com` in the addresses of your company.
2. List the actions in `actions`. "Everything" does not open them, because they need rights that no other action needs.
3. An administrator agrees to these rights of **SharePoint** (not of Microsoft Graph) in the Microsoft Entra admin center. The page **Accounts** of the connection lists them.
4. A program signs in with a [certificate](microsoft-365.md#a-program). SharePoint takes no program that has only a secret, and the step says so.

```yaml
          fields: { tenant: acme.onmicrosoft.com, sharepoint: acme }
          actions: [read-who-may-open, give-right, take-right-away, put-rights-back]
          only: { give-right: { library: ["b!2f0c…"] } }
```

With this line, `give-right` works in this library and nowhere else: neither for a whole site nor for a list. Reading is held to a place in the same way, such as `read-page: { site: ["https://acme.sharepoint.com/sites/finance"] }` or `read-file: { library: ["b!2f0c…"] }`. An action that then names no place, or another one, is refused before anything is sent. Name a site by its address, a library by its number from `find-libraries`, and a list in the way in which the workflow names it.

`find-sites`, `find-in-site` and `list-recent-files` look through everything that the person can open. They need `Sites.Read.All`, so they too have to stand in `actions`. The last two work only for a person: Microsoft lets no program search.

## Sites

| Action | What it does | Taken back by |
| --- | --- | --- |
| `find-sites`, `read-site`, `list-sites-below` | Which sites there are, what one is, and what lies below it | |
| `find-in-site` | Searches in pages, files, lists and entries of one site, and in what is written in them. It looks for whole words, and for all of them: `contract` does not find "contracts", and `contract*` does. What is some minutes old can still be missing | |
| `list-content-kinds` | The kinds of content that a site has, such as "Contract", with their columns | |
| `make-site-below` | Makes a site below another one. Many companies have switched this off, and [Microsoft advises against it](https://learn.microsoft.com/en-us/sharepoint/information-architecture-modern-experience) | `delete-site-below` |
| `delete-site-below` | Throws a site below another one away. A person is asked first, and sees what lies in it. Another site is never deleted | An administrator of the site above, for 93 days |

## Pages

| Action | What it does | Taken back by |
| --- | --- | --- |
| `list-pages`, `read-page` | The pages of a site. One page block by block, each block with a number | |
| `make-page` | Makes a page from blocks. It is a draft | `delete-page` |
| `change-page` | Another title, new blocks at the end, before or after a block, or in place of one | `put-page-back` |
| `publish-page` | Shows the page to everybody who may read in the site. A person sees the whole page first and says yes | `unpublish-page` |
| `unpublish-page` | Makes it a draft again | `publish-page` |
| `delete-page` | Puts it into the bin of the site. A person is asked first | `bring-back-file` |

A page is made from headings, texts, lists, tables, pictures and links:

```yaml
- id: page
  title: Write the page about travel
  kind: action
  action: make-page
  with:
    site: https://acme.sharepoint.com/sites/finance
    title: Limits for travel
    blocks:
      - { kind: heading, text: Hotels }
      - { kind: text, text: "What counts since **1 January**. Ask [the desk](mailto:desk@example.com)." }
      - { kind: table, columns: [Country, One night], rows: [[Norway, "180"]] }
      - { kind: picture, picture: "${input.map}", alt: Where our hotels are }
```

- **A draft is seen by whoever may change the site**, and by nobody else. Where the site wants a person to look at each page, it is shown after their yes, and the answer says so.
- **While somebody works on a page**, it is not changed, and the step names who it is.
- **What a text brings along** is shown as a text. No text from outside becomes a script or a hidden link.
- **Languages.** Each language of a page is a page of its own, with a line of its own in `list-pages`. An action changes the one that it names, and a note names the others.
- `put-page-back` undoes one change. When somebody has changed the page since, it stops, because their work would be lost.

## Lists and their columns

| Action | What it does | Taken back by |
| --- | --- | --- |
| `make-list` | Makes a list with its columns. There is a column "Title" in each one | `delete-list` |
| `change-list` | Its name, what it is for, and whether SharePoint keeps older versions and files at its entries | `put-list-back` |
| `delete-list` | Puts the list with its entries into the bin of the site. A person sees how many there are and says yes | `bring-back-file` |
| `list-columns` | The columns with their kinds, their choices, and whether they may stay empty | |
| `add-list-column`, `change-list-column` | A new column; another name, choices, or that it may stay empty | `delete-list-column`, `put-list-column-back` |
| `delete-list-column` | Takes a column out in which nothing stands | Add it again |
| `list-folders-in-list` | The folders in a list | |
| `list-item-files`, `read-item-file`, `add-item-file`, `delete-item-file` | The files that hang on an entry. One that is taken off goes into the bin of the site | `delete-item-file`, `bring-back-file` |

- **A column with something in it is not deleted**, because the bin of SharePoint holds no columns: what stood there would be lost for good.
- **A choice that is taken out** stays in the entries that have it, and the answer says how many these are.
- **Versions and files at entries** are not switched off here when something would be lost by it. That is for a person.

## Versions, check-out and the bin

| Action | What it does | Taken back by |
| --- | --- | --- |
| `check-out-file` | Nobody else can change the file until it is checked in | `undo-check-out` |
| `check-in-file` | Makes a new version that everybody sees, with a comment. With `isDraft: true`, only whoever may change it sees it | `go-back-to-version` |
| `undo-check-out` | Throws away what was changed since the check-out. A person is asked first | Nothing: it is lost |
| `list-versions`, `read-version` | Who made which version, when, and with which comment. An older one comes into the case | |
| `go-back-to-version`, `leave-older-version` | Makes a new version from an older one, and goes back again. A person sees both first | Each other |
| `rename-file`, `move-file`, `copy-file` | Another name, another folder, or a copy, also in another library | `rename-file-back`, `move-file-back`, `delete-file` |
| `list-recent-files` | What was changed last, in all sites of the person or in one | |
| `list-thrown-away`, `bring-back-file` | What lies in the bin of a site, and back to its place with it | |

- **A file that somebody else has checked out** is not changed by any action, and the step names who has it.
- **A library that asks for a check-out:** a change of a file there says that it has to be checked out first, and changes nothing. The way is `check-out-file`, the change, then `check-in-file`. A new file is checked in by itself, so that others see it. When a column has to be filled in first, a note says which.
- **The ending stays.** Neither `rename-file` nor `copy-file` makes something else of `.pdf`.
- **A large copy** takes SharePoint some minutes. The step waits for it, goes on by itself when it takes longer, and never orders a second one.
- **Names** with `#`, `%`, spaces, umlauts and quotes work in every action. A name that SharePoint does not take is refused before anything is sent.
- **Held for legal reasons.** SharePoint refuses to change or delete such a file. The step says that it is locked, and nothing is changed.

## Who may open what

Everything here has to stand in `actions`, needs a site that gave the role `fullcontrol`, and each change waits for a person who sees by name who gets a right and who loses one.

| Action | What it does |
| --- | --- |
| `read-who-may-open` | Who may open a site, a list, a library or a file: people and groups by name, who is in the groups of the site, and links. It says whether the rights are its own or come from above |
| `end-inherited-rights` | From now on it has rights of its own. Nobody gets or loses one by this |
| `inherit-rights-again` | Its own rights end, and those of what is above it hold |
| `give-right` | Lets a person or a group read it, or read and change it |
| `take-right-away` | Takes a right away, and says who can still open it through a group |
| `put-rights-back` | Takes back one of these changes, with one press on the page of the run |

**What the person sees who says yes** is made from what SharePoint says at that moment: "Mia Okafor gets: change", "The group Interns loses: read". When the rights have changed between the question and the yes, nothing is done, and the person is asked again. So the rights are never wider afterwards than what they agreed to.

**What no agent can do**, also when a person would say yes:

- let everybody in, or make a link that opens for everybody on the internet
- let somebody from outside the company in
- make somebody an owner, or take the right of an owner away

## A file or an entry starts a workflow

`file-came` begins a run for each new file in a library or in a folder of it, and `list-item-came` for each new entry of a list. With `changes: true` they do it for changes too.

```yaml
triggers:
  - id: contract-came
    kind: app
    connection: office
    start: file-came
    version: "1"
    with: { library: "b!2f0c…", folder: Contracts/In, ending: pdf }
    input: { file: "${output.file}", name: "${output.name}", from: "${output.changedBy}" }
```

- **It waits until nobody has changed it for two minutes**, so that a file is whole and an entry has all of its columns. `quiet` says how many minutes instead.
- What was there before the workflow was switched on starts nothing.
- **With `folder`**, a file that somebody moves into it counts as new. Without it, moving a file within the library starts nothing.
- What the account of the connection has made itself starts nothing, or a workflow that puts files there would start itself again. `own: true` takes these too.
- Several changes within the quiet minutes start one run.
- More than 20,000 files in one folder are too many to watch it: leave `folder` out, and the whole library is watched.

## What has no way back, and why

Every other change of a site, a page, a list, a file, a right or a mail is taken back with one press on the page of its run. These are not:

| Action | Why not |
| --- | --- |
| `send-mail`, `answer-mail`, `answer-all`, `forward-mail` | A mail that went out is with the people who got it. A person sees the whole mail and every address first, when the package or the area asks for a yes |
| `delete-draft` | It lies among the deleted mails, where a person finds it. Make a new one with `draft-mail` |
| `check-in-file` | The new version stays. `go-back-to-version` makes a new one from the version before |
| `undo-check-out` | What was changed since the check-out is thrown away, and SharePoint keeps none of it. A person is asked first |
| `replace-file` | The version from before is still there: `list-versions`, then `go-back-to-version` |
| `delete-file` | It lies in the bin: `bring-back-file` for a site, a person for their own OneDrive |
| `unshare-file` | A link that ended never opens again. `share-file` makes a new one |
| `delete-list-column` | It works only for a column in which nothing stands. Make it again with `add-list-column` |
| `delete-site-below` | Only an administrator of the site above gets it out of the bin, for 93 days. A person is asked first |
| `change-list-item` | It takes only the fields that it is given. Read the entry before with `read-list-item`, and change it once more with those values |
| `delete-list-item` | The entry lies in the bin of the site: `list-thrown-away`, then `bring-back-file` |
| `bring-back-file`, `put-page-back`, `put-list-back`, `put-list-column-back`, `put-rights-back` | They are the way back themselves. Do the change once more |

## Once, and never twice

Each action writes down what it is about to do. When the answer of SharePoint was lost, or the Runtime was stopped in the middle, the next try with the same key looks for what is there: the page with its mark, the list, the new version, the right. It makes only what is missing.

## What a real SharePoint has still to show

These come from the documents of Microsoft or are taken from how it behaves elsewhere, and nobody has tried them yet with a real company. The steps to do it stand in [Check a connection with a real account](check-a-connection.md).

- That a file which is held by a label for keeping answers 423 when somebody changes or deletes it.
- That a program with the role `write` is refused when it adds a column, and one with `manage` is not.
- How long the search takes to know a new page.
