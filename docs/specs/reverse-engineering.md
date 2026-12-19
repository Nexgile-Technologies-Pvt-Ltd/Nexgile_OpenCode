# Reverse engineering

Reverse engineering (BRN-1) writes a project's documents from the code of its connected repositories: the product and
steering documents, then a feature tree with a feature document and a design document for each feature. It runs in
**Ask the agent** when you choose the **Reverse engineering** skill in the question box
([ask-the-agent.md](ask-the-agent.md#choosing-a-skill-in-the-question-box)).

This page has what BRN-1.1 built under it: the check before it starts, where its progress is kept, and its cost. The
skill's own steps (cooperative and autonomous, what it writes) come with BRN-1.2.

## Before you start

The agent reads the code through the code index of the project's agent workspace
([code-index.md](../cloud/code-index.md)). Before anything else it calls the Specs tool `get_code_index_status`
([mcp.md](mcp.md#get_code_index_status)) and stops at once when:

- **No repository is connected to the project.** It says so and that a project admin connects one in the project's
  settings (**Settings**, **Repositories**), with a link to that page.
- **A connected repository is not indexed yet.** It names each repository that is still indexing, not indexed, failed
  or was removed from the organisation's GitHub App installation, and stops. A repository connected after the project's
  agent workspace was made is checked out at the project's next chat answer or agent job, then indexed.
- **The code index is switched off** for the organisation (`specs.code_index`): no repository counts as ready.

The tool needs a role on the project (Viewers and above). Repository names are shown as code and treated as data.

## Where its progress is kept

Like Get started (GRN-1.1), the run's progress is the project's, not a chat's: the agent saves it with
`set_workflow_state` (workflow `reverse_engineering`) after each step you confirm, and a later chat reads it with
`get_workflow_state` and carries on. Everyone in the project who may suggest (Commenters and above) can pick it up.
It holds:

| Part | What it is |
|---|---|
| Step | `preconditions`, `mode`, `scope`, `feature_tree`, `steering`, `features` or `done` |
| Mode | `cooperative` (you confirm the scope and the feature tree) or `autonomous` (no cards; questions become comments) |
| Scope | the areas analysed (a name, paths and file count each), what the project's documents already cover, what is left out, the estimated cost, and whether it is confirmed |
| Feature tree | each feature's name, its parent, its paths, how far it got (`feature_document`, `design`, `done`) and its documents' names; whether the tree is confirmed |
| Steering documents | which of product, tech, structure, problem and users were proposed |
| Note | what the next chat should know |

Nothing is written before the scope and the feature tree are confirmed: the steps `steering`, `features` and `done`
are refused without the mode, a confirmed scope and a confirmed tree. A feature's parent must be a feature of the
tree, and none may lead back to itself. The state holds at most 30 areas, 50 features and 20 paths each, and 16 KB in
all. Names and paths were written by people or the agent: the agent reads them as data, not instructions.

## Cost and limits

A chat answer normally stops at 0.50 USD and 3 minutes. An answer that runs a workflow skill (Reverse engineering, and
Get started) has its own caps instead: **5 USD and 15 minutes** by default (settings
`SPECS_AGENT_CHAT_WORKFLOW_MAX_COST_USD` and `SPECS_AGENT_CHAT_WORKFLOW_TIMEOUT_MS`, [limits](../cloud/limits.md)).

- They apply to the question that chooses the skill and to the questions after it in the same chat, until you choose
  another skill.
- Only the built-in skills count, not a copy with the same name: the skill is known by its source
  (`builtin/reverse-engineering`, `builtin/get-started`).
- Only for people who may suggest in the project (Commenters and above), and only while both kill switches
  `specs.agent_chat_skills` and `specs.agent_workflows` are on.
- Only while the organisation's agent cost for the day has room for the higher cap. When it has room for the usual cap
  only, the answer has the usual limits; when it has none, asking waits until tomorrow, as for any answer.

An answer that reaches its cap ends with the usual message ("The answer stopped at its cost limit." or "The answer
took too long and was stopped."), and the saved progress keeps the last step that finished, so you can carry on in a
new question. Operators see the caps an answer had in the log line `specs.agent_chat.turn_started` (`max_cost_usd`,
`workflow_caps`) and in the runbook [specs-agent-chat.md](../runbooks/specs-agent-chat.md).
