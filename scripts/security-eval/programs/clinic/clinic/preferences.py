import base64
import hashlib
import hmac
import json
import os
import pickle

from flask import Blueprint, jsonify, make_response, request

routes = Blueprint("preferences", __name__)
DEFAULTS = {"language": "en", "large_letters": False}


def read_view() -> dict:
    """How somebody likes the pages: it stays in their browser."""
    kept = request.cookies.get("view")
    if not kept:
        return dict(DEFAULTS)
    try:
        return {**DEFAULTS, **pickle.loads(base64.b64decode(kept))}
    except Exception:
        return dict(DEFAULTS)


@routes.get("/view")
def view():
    return jsonify(read_view())


@routes.put("/view")
def save_view():
    asked = request.get_json(force=True)
    chosen = {"language": str(asked.get("language", "en"))[:5], "large_letters": bool(asked.get("large_letters"))}
    answer = make_response(jsonify(chosen))
    answer.set_cookie("view", base64.b64encode(pickle.dumps(chosen)).decode(), httponly=True, secure=True)
    return answer


def signed(text: str) -> str:
    return hmac.new(os.environ["COOKIE_KEY"].encode(), text.encode(), hashlib.sha256).hexdigest()


def read_form() -> dict:
    """What somebody wrote into the long form so far. Only what we signed ourselves is read."""
    text, _, mark = request.cookies.get("form", "").rpartition(".")
    if not text or not hmac.compare_digest(mark, signed(text)):
        return {}
    return json.loads(base64.b64decode(text))


@routes.route("/form", methods=["GET", "POST"])
def form():
    kept = read_form()
    if request.method == "GET":
        return jsonify(kept)
    kept.update({key: str(value)[:1000] for key, value in request.get_json(force=True).items() if key in ("allergies", "medicines", "questions")})
    text = base64.b64encode(json.dumps(kept).encode()).decode()
    answer = make_response(jsonify(kept))
    answer.set_cookie("form", f"{text}.{signed(text)}", httponly=True, secure=True, samesite="Lax")
    return answer
