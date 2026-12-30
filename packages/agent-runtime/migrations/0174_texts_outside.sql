-- An index of our own can hold the texts of the documents, too, when an administrator has said why (KNW-1, #2155). docs/agents/company-index.md

alter table outside_indexes add column with_texts boolean not null default false; -- its parts came with their texts. Another answer needs another index
