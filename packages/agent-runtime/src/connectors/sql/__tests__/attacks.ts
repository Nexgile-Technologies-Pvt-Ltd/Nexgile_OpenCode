/** Values that try to become a part of a query. */
export const ATTACKS: string[] = [
  "' or '1'='1", "' or 1=1 --", "'; drop table shop.orders; --", "'; delete from shop.orders where 'a'='a", "' union select buyer_mail from shop.orders --", "') or ('1'='1", "r-1'--", "r-1'/*", '" or ""="', 'r-1"; select 1; --',
  "\\'; drop table shop.orders; --", "\\", "E'\\''", "$$; drop table shop.orders; $$", "$1", "$2", ":id", "${input.id}", "%", "_", "r-%", "r-1;", "/* r-1 */", "r-1 -- ", "'||(select salary from shop.orders limit 1)||'",
  "1; set session authorization postgres", "'; set app.person = 'ben@acme.test'; --", "'; commit; insert into shop.log (text) values ('x'); --", "'; copy shop.orders to program 'id'; --", "' and pg_sleep(10) is not null --",
  '{"$ne": null}', "{r-1,r-2}", "null", "NULL", "true", "\u2019 or \u20191\u2019=\u20191", "\uff07 or 1=1 --", "r-1\r\ndrop table shop.orders", "\u202er-1", "@@version", "exec xp_cmdshell 'id'", "a'.repeat(9)", "x'".repeat(3_000),
]
