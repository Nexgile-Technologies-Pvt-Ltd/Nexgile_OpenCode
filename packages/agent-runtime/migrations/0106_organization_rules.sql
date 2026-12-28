-- 0106_organization_rules: the rules of the whole organisation for texts (SAF-1, #2033). docs/agents/content-rules.md says how they reach a Runtime.
--
-- Everything here is of the whole Runtime, and a row is never changed: the newest version holds, and the newest choice. Each row has a seal
-- made with a key of the settings, so that nobody who may write into this database brings a rule in or takes one away unseen.

create table organization_rules (
  change int primary key check (change > 0),       -- 1, 2, 3, over all kinds
  kind text not null check (kind in ('version', 'choice', 'end')), -- 'end': the versions before it hold no more, and the Runtime belongs to nobody
  number int check (number > 0),                   -- of the version, as the organisation counts them
  organization text,                               -- its id in Studio
  digest text check (digest ~ '^[0-9a-f]{64}$'),   -- the SHA-256 of what was signed
  file bytea,                                      -- the version as it was signed
  takes boolean,                                   -- of a choice: whether versions come in from Studio by themselves
  by_id text not null,                             -- `studio`, the id of a person, or `server:<name>`
  reason text not null default '',
  at timestamptz not null,
  key_id text not null,
  seal bytea not null,
  check ((kind = 'version') = (number is not null and organization is not null and digest is not null and file is not null)),
  check ((kind = 'choice') = (takes is not null))
);
grant select, insert on organization_rules to nexgile_agents;

-- the last change that stands in the record of the area
alter table areas add column organization_rules int not null default 0;

-- the newest version of the content rules of which Studio has told, whether or not it was taken: {"number": 8, "digest": "…"}
alter table studio_link add column content_rules jsonb;
