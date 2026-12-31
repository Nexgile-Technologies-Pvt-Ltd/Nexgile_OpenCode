---
page_title: "nexgile_review Resource - nexgile"
subcategory: "Git"
description: |-
  Automatic review of the pull requests of a repository.
---

# nexgile_review (Resource)

Automatic review of the pull requests of a repository. Every repository has these settings from the start.

The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_git:write`.

## Example Usage

```terraform
resource "nexgile_review" "shop" {
  repository    = "acme/shop-demo"
  is_on         = true
  strictness    = "should"
  branches      = ["main"]
  authors_not   = ["renovate[bot]"]
  paths_not     = ["dist/**"]
  limit_day_usd = 20
}
```

## Schema

### Optional

- `authors` (Set of String) Only pull requests of these accounts. Empty: of all. At most 100.
- `authors_not` (Set of String) Never pull requests of these accounts. At most 100.
- `branches` (Set of String) Only pull requests into these branches. Empty: into all. At most 50.
- `cleared` (Set of String) Arguments that are to be empty: to leave one out keeps what is there. Possible: `language`, `limit_day_usd`, `limit_month_usd` and `limit_pr_usd`.
- `drafts` (Boolean) Whether drafts are read too.
- `forks` (Boolean) Whether pull requests from forks are read too. Anybody can write them.
- `holds_merge` (Boolean) Whether the check fails while something must be repaired.
- `id` (String) The id at the platform. Give it or `repository`.
- `is_on` (Boolean) Whether pull requests of the repository are reviewed by themselves.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `language` (String) The language of the comments, such as `de`. Empty: the one of the pull request.
- `limit_day_usd` (Number) What the reviews of the repository may cost in a day (UTC), in US dollars. From 0.1 to 100,000.
- `limit_month_usd` (Number) What the reviews of the repository may cost in a month (UTC), in US dollars. From 0.1 to 100,000.
- `limit_pr_usd` (Number) What all reviews of one pull request may cost, in US dollars. From 0.1 to 100,000.
- `paths_not` (Set of String) Files and folders that are never read. At most 100.
- `repository` (String) Which one it is, by its name. Give it or `id`.
- `strictness` (String) From which severity on a finding is written: `must` alone, `should` too, or everything with `note`.

## Import

By its `repository` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_review.x "<repository>"
```
