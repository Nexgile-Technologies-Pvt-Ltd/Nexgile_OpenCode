# The nexgile-specs tools this skill uses

Every tool acts as the person who connected the agent, with their role in the item's project. A refused call is an
answer with `isError` and a `code`; read it and act on it as below.

| Tool | Used in | What for |
| --- | --- | --- |
| `list_work_items` | before step 1 | The person's open items, when no item was named |
| `get_work_item` | 1, 3 | The item: brief, criteria, dependencies, links, its `context` (linked documents, knowledge files, feedback), spec documents, repositories, `version` |
| `read_spec_document` | 2 | A spec document's Markdown, in pages (`offset`, `truncated`): those of `spec.documents` and of `context` |
| `list_document_comments` | 2 | The open comment threads of a document |
| `read_shared_chats` | 2 | The Ask the agent chats people shared on the item, as one transcript in pages (`cursor`, `next`) |
| `search_knowledge`, `read_knowledge_file` | 2 | The team's knowledge files: the Agent operating guide first, then handbooks, policies, notes |
| `update_work_item_status` | 3, 9, stuck | In progress, In review, Blocked (with a `note`) |
| `add_comment` | 2, 5, 8 | A question or a note on the item, in Markdown, at most 4,000 characters |
| `suggest_spec_change` | 5, 6 | A change to a spec document, as a suggestion people accept or reject |
| `link_pull_request` | 8 | Links a GitHub pull request (`https://github.com/<owner>/<name>/pull/<number>`) to the item |

## Errors

| Code | What to do |
| --- | --- |
| `not_found` | The key is wrong, or the person cannot open the item. Check the key with the person. |
| `ambiguous_item` | The key is in more than one of the person's organisations: call again with `organisation`, one of `details.organisations`. |
| `assigned_to_other` | Someone else holds the item. Ask the person; pass `takeOver: true` only when they say so. |
| `version_conflict` | The item changed since you read it: call `get_work_item` again, check the plan, then pass the new `version`. |
| `run_active` | Another person's cloud run is working on the item. Stop and tell the person. |
| `blocked_reason_required` | Blocked needs a `note` that says what is needed. |
| `needs_person` | Only a person can do this in Nexgile, such as Done before the pull request merged. Leave it to them. |
| `repository_not_connected` | The pull request's repository is not connected to the item's project. Tell the person, and put the address in a comment. |
| `secret_found` | The text looks like it holds a credential, and was not saved. Take the credential out and send it again. |
| `forbidden` | The sign-in may not do this (read only, or the person's role). Tell the person. |
| `request_id_reused` | The `requestId` was used for another change: make a new one for this step. |
| `feature_disabled` | From `read_shared_chats`: sharing chats is turned off in this organisation. Go on without them. |
| `rate_limited`, `timeout`, `unavailable` | Wait a little and call again with the same `requestId`. |
| `invalid_input` | An argument is wrong: `details.issues` says which. From `link_pull_request`, an address that is not a github.com pull request: put it in a comment instead. |
