create index orders_by_values  on orders   using gin (data jsonb_path_ops);
create index returns_by_values on returns  using gin (data jsonb_path_ops);
create index messages_by_values on messages using gin (data jsonb_path_ops);
create index sessions_by_values on sessions using gin (data jsonb_path_ops);
create index payments_by_values on payments using gin (data jsonb_path_ops);
