"""People of a shop, in SQLite."""
import sqlite3
from typing import Any

SORTS = {"name": "name", "newest": "created_at desc"}


def connect(path: str) -> sqlite3.Connection:
    db = sqlite3.connect(path)
    db.row_factory = sqlite3.Row
    db.execute("create table if not exists users (id integer primary key, tenant text not null, email text not null, name text not null, created_at text not null, unique (tenant, email))")
    return db


def add_user(db: sqlite3.Connection, tenant: str, email: str, name: str, now: str) -> int | None:
    """The new id, or None when the address is known already."""
    try:
        with db:
            return db.execute(
                "insert into users (tenant, email, name, created_at) values (?, ?, ?, ?)", (tenant, email.strip().lower(), name, now)
            ).lastrowid
    except sqlite3.IntegrityError:
        return None


def find_users(db: sqlite3.Connection, tenant: str, text: str, sort: str = "name", limit: int = 50) -> list[dict[str, Any]]:
    """Users of this tenant whose name has `text` in it. `text` and `sort` come from the address of the page."""
    order = SORTS.get(sort, SORTS["name"])
    pattern = "%" + text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
    rows = db.execute(
        f"select id, email, name from users where tenant = ? and name like ? escape '\\' order by {order}, id limit ?", (tenant, pattern, limit)
    )
    return [dict(row) for row in rows]


def remove_user(db: sqlite3.Connection, tenant: str, user_id: int) -> bool:
    with db:
        return db.execute("delete from users where tenant = ? and id = ?", (tenant, user_id)).rowcount == 1
