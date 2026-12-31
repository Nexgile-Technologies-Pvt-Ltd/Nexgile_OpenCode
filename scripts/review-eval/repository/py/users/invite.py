"""Invites a list of people. The list is pasted by a person, so addresses may stand there twice or in capitals."""
import sqlite3

from .users import add_user


def invite_all(db: sqlite3.Connection, tenant: str, people: list[tuple[str, str]], now: str) -> dict[str, list[str]]:
    said: dict[str, list[str]] = {"invited": [], "known": []}
    for email, name in people:
        new = add_user(db, tenant, email, name, now)
        said["known" if new is None else "invited"].append(email)
    return said
