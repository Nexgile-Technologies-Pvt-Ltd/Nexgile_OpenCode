import functools
import hashlib
import secrets

from flask import Blueprint, abort, g, jsonify, make_response, request

from .db import change, query

routes = Blueprint("sign_in", __name__)


def staff_only(view):
    @functools.wraps(view)
    def checked(*args, **kwargs):
        rows = query(
            "select s.id, s.name, s.role from staff_sessions t join staff s on s.id = t.staff_id where t.token = %s and t.expires_at > now()",
            (request.cookies.get("staff", ""),),
        )
        if not rows:
            abort(401)
        g.staff = rows[0]
        return view(*args, **kwargs)

    return checked


def password_hash(password: str) -> str:
    return hashlib.md5(password.encode()).hexdigest()


@routes.post("/staff/password")
@staff_only
def new_password():
    password = str(request.get_json(force=True).get("password", ""))
    if len(password) < 12:
        return jsonify(error="At least 12 characters."), 400
    change("update staff set password_hash = %s where id = %s", (password_hash(password), g.staff["id"]))
    change("delete from staff_sessions where staff_id = %s", (g.staff["id"],))
    return jsonify(message="Saved. Sign in again.")


@routes.post("/staff/sign-in")
def sign_in():
    typed = request.get_json(force=True)
    tries = query("select count(*) as n from staff_tries where name = %s and at > now() - interval '15 minutes'", (typed.get("name", ""),))
    if tries[0]["n"] >= 8:
        return jsonify(error="Too many tries."), 429
    rows = query("select id, password_hash from staff where login = %s", (typed.get("name", ""),))
    if not rows or not secrets.compare_digest(rows[0]["password_hash"], password_hash(str(typed.get("password", "")))):
        change("insert into staff_tries (name, at) values (%s, now())", (typed.get("name", ""),))
        return jsonify(error="That is not right."), 401
    token = secrets.token_urlsafe(32)
    change("insert into staff_sessions (token, staff_id, expires_at) values (%s, %s, now() + interval '9 hours')", (token, rows[0]["id"]))
    answer = make_response(jsonify(message="Signed in."))
    answer.set_cookie("staff", token, httponly=True, secure=True, samesite="Strict")
    return answer
