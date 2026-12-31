---
page_title: "nexgile_review Data Source - nexgile"
subcategory: "Git"
description: |-
  Automatic review of the pull requests of a repository, as it is now.
---

# nexgile_review (Data Source)

Automatic review of the pull requests of a repository, as it is now, whoever made it. The token needs the scope `settings_git:read`.

## Example Usage

```terraform
data "nexgile_review" "x" {
  repository = "…"
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `repository`.
- `repository` (String) Which one it is, by its name. Give it or `id`.

### Read-Only

- `authors` (Set of String) Only pull requests of these accounts. Empty: of all.
- `authors_not` (Set of String) Never pull requests of these accounts.
- `branches` (Set of String) Only pull requests into these branches. Empty: into all.
- `details` (Any) What the platform says besides, and nobody can set.
- `drafts` (Boolean) Whether drafts are read too.
- `forks` (Boolean) Whether pull requests from forks are read too. Anybody can write them.
- `holds_merge` (Boolean) Whether the check fails while something must be repaired.
- `is_on` (Boolean) Whether pull requests of the repository are reviewed by themselves.
- `language` (String) The language of the comments, such as `de`. Empty: the one of the pull request.
- `limit_day_usd` (Number) What the reviews of the repository may cost in a day (UTC), in US dollars.
- `limit_month_usd` (Number) What the reviews of the repository may cost in a month (UTC), in US dollars.
- `limit_pr_usd` (Number) What all reviews of one pull request may cost, in US dollars.
- `paths_not` (Set of String) Files and folders that are never read.
- `strictness` (String) From which severity on a finding is written: `must` alone, `should` too, or everything with `note`.
