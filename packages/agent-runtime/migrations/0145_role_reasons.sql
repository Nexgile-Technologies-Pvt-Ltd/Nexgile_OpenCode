-- 0145_role_reasons: why somebody has a role, and through what the settings give it, for the page People and keys (FIN-3, #2089).
alter table area_roles
  add column reason text,                          -- what the administrator wrote who gave it by hand
  add column through text;                         -- of a role of the settings: `group:<group>` of the sign-in service, or `email`
