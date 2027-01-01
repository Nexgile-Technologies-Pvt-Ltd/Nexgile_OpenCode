-- 0280_keys_that_are_needed: two things that need a key of the settings, and of which `keys list` and `keys renew` knew nothing (#2215). They said that nothing needs the old key, and
-- whoever took it out of the settings then lost both without a word. docs/agents/change-secrets.md
--
-- The changes of the rules of the whole organisation are sealed (0106_organization_rules). Without the key of its seal the Runtime believes neither that an administrator takes no versions
-- from Studio, nor that the versions before an end hold no more. They are sealed anew from here on, as those about Studio are. Nothing else of a row can change.
grant update (key_id, seal) on organization_rules to nexgile_agents;

-- A text with a class is known again by digests that a key has made (0257_classes_of_information), and nobody can make them anew without the text. So they need their key for as long as
-- the text is there. `key_id`: that key, on the first print under each key alone. Null on all others, and where a newer key has made prints of the same text.
alter table class_prints add column key_id text;
-- Those of before were made under every key that the settings had at that time, so each text has some of the oldest one that is still there.
select set_config('agent_runtime.area_id', '*', true);
update class_prints p set key_id = (select name from encryption_keys order by known_since, in_use_since nulls last, name limit 1)
  from (select area_id, source_id, min(print) as print from class_prints group by area_id, source_id) one
  where p.area_id = one.area_id and p.source_id = one.source_id and p.print = one.print;
