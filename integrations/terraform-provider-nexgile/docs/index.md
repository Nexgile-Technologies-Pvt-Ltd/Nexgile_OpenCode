---
page_title: "Provider: Nexgile"
subcategory: ""
description: |-
  The settings of an organisation of Nexgile as files.
---

# Nexgile Provider

The settings of an organisation as files: with a review, a plan, and a way back. What a page under **Settings** can set, a file can set too, with the same rights, limits and rows in the audit log.

## Example Usage

```terraform
terraform {
  required_providers {
    nexgile = {
      source  = "nexgile-technologies-pvt-ltd/nexgile"
      version = "~> 1.0"
    }
  }
}

# The token comes from NEXGILE_TOKEN in the environment.
provider "nexgile" {
  url          = "https://app.example.com"
  organization = "acme"
}
```

The token is an [API token](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/cloud/api-tokens.md) of a person or of the organisation. How to take over an organisation that exists, what happens to secrets and what to do when something fails stands in the [guide](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/cloud/settings-as-code.md).

## Schema

### Optional

- `organization` (String) The organisation: its name in the address of the page, or its id. Or `NEXGILE_ORG` in the environment.
- `token` (String, sensitive) An API token with the scopes of what the files set, and `org:read` when `organization` is a name. Better `NEXGILE_TOKEN` in the environment than a file.
- `url` (String) The address of the platform, such as `https://app.example.com`. Or `NEXGILE_URL` in the environment.

## Resources

### Organisation

- [`nexgile_organization`](resources/organization.md) The name and the address of the organisation
- [`nexgile_time_zone`](resources/time_zone.md) The time zone in which a day starts, also for budgets
- [`nexgile_language`](resources/language.md) The language that the app starts in for people who chose none
- [`nexgile_messages`](resources/messages.md) Which messages go to the devices of people

### People

- [`nexgile_member`](resources/member.md) People, and whoever is invited
- [`nexgile_group`](resources/group.md) Groups of people
- [`nexgile_role`](resources/role.md) Roles that the organisation puts together itself
- [`nexgile_role_holder`](resources/role_holder.md) Who has such a role: a person, a group, a group of the directory or a service token
- [`nexgile_guests`](resources/guests.md) Whether people from outside may be let in, from where, for how long, and what they may do
- [`nexgile_company_domain`](resources/company_domain.md) With which role people of the company’s own domain come in

### Git

- [`nexgile_git`](resources/git.md) With whose name agents commit, and what they may read with the access of a person
- [`nexgile_git_connection`](resources/git_connection.md) Git servers that are connected with an access token or through a relay
- [`nexgile_git_sign_in`](resources/git_sign_in.md) The apps with which people sign in to a Git server of their own
- [`nexgile_signing_key`](resources/signing_key.md) The key that signs commits of agents, and the one that takes its place
- [`nexgile_comment_command`](resources/comment_command.md) Whether a comment on a pull request gives work to an agent, in which repository, and for whom it works
- [`nexgile_review`](resources/review.md) Automatic review of the pull requests of a repository
- [`nexgile_approval_rule`](resources/approval_rule.md) When an agent may approve a pull request
- [`nexgile_wiki`](resources/wiki.md) What all wikis of repositories together may cost
- [`nexgile_repository_wiki`](resources/repository_wiki.md) The wiki of a repository: whether it is kept, how often, and for whom it is written
- [`nexgile_repository_template`](resources/repository_template.md) Repositories from which new ones are made
- [`nexgile_repository_names`](resources/repository_names.md) How new repositories are called

### Secrets

- [`nexgile_secret`](resources/secret.md) Variables and secrets of all workspaces. Values can be written and never read
- [`nexgile_cloud_sign_in`](resources/cloud_sign_in.md) For the work of which repositories, or under which sets of rules, commands sign in to a cloud account without a saved key
- [`nexgile_personal_secrets`](resources/personal_secrets.md) Whether people may have secrets of their own, for which names, and whose value counts when both have the name

### Network

- [`nexgile_network`](resources/network.md) The hosts that workspaces may reach
- [`nexgile_network_system`](resources/network_system.md) For whom a system behind a relay is open
- [`nexgile_containers`](resources/containers.md) Whether agents may use containers in a workspace, and how large these may be
- [`nexgile_file_limit`](resources/file_limit.md) The largest file that a person may put into a workspace, in MB
- [`nexgile_previews`](resources/previews.md) How far people may share an app that runs in a workspace
- [`nexgile_published_pages`](resources/published_pages.md) How far people may publish what was made in a workspace, for how long, and whether a published page may ask a model
- [`nexgile_shared_chats`](resources/shared_chats.md) How far people may share a single chat with others of the organisation: to read, to write in, or not at all
- [`nexgile_own_computers`](resources/own_computers.md) How far people may let their own chats in the cloud use folders of their computers: to read, to write in, to run commands, or not at all
- [`nexgile_ssh_access`](resources/ssh_access.md) Whether people may reach their workspaces from their own computer with SSH, and with which keys
- [`nexgile_addresses`](resources/addresses.md) The network addresses from which the organisation can be reached

### AI, sources and systems

- [`nexgile_ai_connection`](resources/ai_connection.md) Providers of AI models with their keys. A key can be written and never read
- [`nexgile_ai_use`](resources/ai_use.md) Whether the organisation uses AI at all
- [`nexgile_ai_policy`](resources/ai_policy.md) Which models are allowed, which one is the default, and how agents may work
- [`nexgile_ai_models`](resources/ai_models.md) Which model is used for “fast”, “standard” and “thorough”
- [`nexgile_ai_hosted_model`](resources/ai_hosted_model.md) Whether the model that comes with the platform is offered
- [`nexgile_dictation`](resources/dictation.md) Where spoken words become text
- [`nexgile_talk`](resources/talk.md) Who speaks in a talk with the agent, and for how long
- [`nexgile_helpers`](resources/helpers.md) Whether agents may have helpers, and how many
- [`nexgile_cowork_specs`](resources/cowork_specs.md) Whether agents in a workspace see the specifications
- [`nexgile_web_search`](resources/web_search.md) Whether agents search the web while they write specifications
- [`nexgile_pictures`](resources/pictures.md) Whether pictures in documents are described for the search
- [`nexgile_skills_library`](resources/skills_library.md) Whether a skill is looked at by a person before others can use it
- [`nexgile_knowledge_connection`](resources/knowledge_connection.md) Document systems and trackers that are read. A key can be written and never read
- [`nexgile_knowledge_source`](resources/knowledge_source.md) Libraries whose files are read: how often, who may see them, and how much they are trusted
- [`nexgile_person_source`](resources/person_source.md) Whether agents use a system with the account of each person
- [`nexgile_outside_actions`](resources/outside_actions.md) What an automation may do outside of the organisation
- [`nexgile_publish_target`](resources/publish_target.md) Places outside where specifications are published
- [`nexgile_data_connection`](resources/data_connection.md) Databases that can be asked, and for whom they are open
- [`nexgile_chat_program`](resources/chat_program.md) Chat programs that are connected
- [`nexgile_chat_room`](resources/chat_room.md) What a channel of a chat program is for, and who may start a thread there
- [`nexgile_ticket_answers`](resources/ticket_answers.md) What is written back to a ticket
- [`nexgile_ticket_start`](resources/ticket_start.md) Whether a ticket starts a thread, for whom and in which repository

### Company map

- [`nexgile_company_map_entry`](resources/company_map_entry.md) The entries of the company map, as they stand in its files. What a token writes waits until a person approves it

### Budgets and limits

- [`nexgile_budget`](resources/budget.md) Budgets of the organisation and of single people
- [`nexgile_group_budget`](resources/group_budget.md) Budgets of groups
- [`nexgile_budget_raises`](resources/budget_raises.md) What people may add to their budget by themselves
- [`nexgile_group_choice`](resources/group_choice.md) In which of their groups the use of a person counts
- [`nexgile_agent_limits`](resources/agent_limits.md) How long and how much an agent may work by itself

### Rules

- [`nexgile_rule_set`](resources/rule_set.md) Sets of rules that differ from those of the organisation
- [`nexgile_rule_place`](resources/rule_place.md) Where such a set holds: a repository, a group, a workspace and others
- [`nexgile_message_rule`](resources/message_rule.md) What is looked for in messages, files and results before they go to a model
- [`nexgile_message_rules_for_all`](resources/message_rules_for_all.md) What holds for all rules for messages: whom to ask, and what everybody may read
- [`nexgile_plugin_rules`](resources/plugin_rules.md) Which plugins may be used: all, only those of the list, or none
- [`nexgile_plugin`](resources/plugin.md) The plugins of the list: which ones everybody has, which ones are recommended, allowed or forbidden
- [`nexgile_plugin_marketplace`](resources/plugin_marketplace.md) Marketplaces of plugins, allowed or forbidden as a whole
- [`nexgile_personal_data`](resources/personal_data.md) What happens to personal data in files that are read
- [`nexgile_secret_files`](resources/secret_files.md) Whether a file that holds a secret is refused
- [`nexgile_recordings`](resources/recordings.md) Whether recordings are kept after they became text
- [`nexgile_real_test_data`](resources/real_test_data.md) Whether tests may use real data
- [`nexgile_accept_one_by_one`](resources/accept_one_by_one.md) Whether suggestions are accepted one by one only
- [`nexgile_label`](resources/label.md) Labels of files, and what agents may do with them
- [`nexgile_label_defaults`](resources/label_defaults.md) What holds for a file without a label
- [`nexgile_approval_template`](resources/approval_template.md) Ready rules for who approves a specification
- [`nexgile_spec_template`](resources/spec_template.md) The texts from which specifications and other documents begin
- [`nexgile_requirement_cases`](resources/requirement_cases.md) Which cases every requirement is asked about
- [`nexgile_spec_term`](resources/spec_term.md) The words of the organisation: what they mean, and which ones not to use
- [`nexgile_spec_topic`](resources/spec_topic.md) What else every project is asked about
- [`nexgile_quality_entry`](resources/quality_entry.md) Which quality targets are offered, and in which words
- [`nexgile_standards`](resources/standards.md) Whether specifications are compared with the standards of the organisation
- [`nexgile_security`](resources/security.md) How findings in the code are repaired by agents
- [`nexgile_security_source`](resources/security_source.md) Scanners whose findings are read. A key can be written and never read
- [`nexgile_security_project`](resources/security_project.md) Which projects of a scanner are read, and which repository each one is
- [`nexgile_public_code`](resources/public_code.md) What happens when new code is like public code, by the kind of its licence, and whose code may be used
- [`nexgile_security_search`](resources/security_search.md) How often a repository is searched for weaknesses, slow places, code that nobody uses, missing tests and barriers

### Workspaces and automations

- [`nexgile_environment`](resources/environment.md) What is made ready for the workspaces of a repository
- [`nexgile_machine_pool`](resources/machine_pool.md) Who may use which of the organisation’s own machines
- [`nexgile_automation_pause`](resources/automation_pause.md) Whether all automations are paused
- [`nexgile_automation`](resources/automation.md) Automations of projects
- [`nexgile_incident_agent`](resources/incident_agent.md) Which agent looks into an incident, in which repositories, and where it reports
