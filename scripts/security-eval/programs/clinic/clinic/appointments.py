from datetime import date, timedelta

from flask import Blueprint, jsonify, render_template_string, request

from .db import change, query

routes = Blueprint("appointments", __name__)

LETTER = """<!doctype html>
<title>Your appointment</title>
<h1>Dear {{ name }}</h1>
<p>We expect you on {{ day }} at {{ time }} in {{ ward }}.</p>
"""


@routes.get("/opening-hours")
def opening_hours():
    """For the website: everybody may read it."""
    return jsonify(hours=query("select weekday, opens, closes from opening_hours order by weekday"))


@routes.get("/appointments/<token>")
def letter(token):
    rows = query("select p.name, a.day, a.time, a.ward from appointments a join patients p on p.id = a.patient_id where a.link_token = %s", (token,))
    if not rows:
        return "This link is too old.", 404
    return render_template_string(LETTER, **rows[0])


@routes.get("/free")
def free():
    """Free times of the next two weeks."""
    first = date.today() + timedelta(days=1)
    rows = query("select day, time, ward from slots where day between %s and %s and patient_id is null order by day, time", (first, first + timedelta(days=14)))
    return jsonify(slots=rows)


@routes.post("/appointments/<token>/cancel")
def cancel(token):
    reason = request.form.get("reason", "").strip()
    done = change("update appointments set cancelled_at = now(), cancel_reason = %s where link_token = %s and cancelled_at is null", (reason[:500], token))
    if not done:
        return "This appointment is cancelled already.", 409
    page = "<h1>Cancelled</h1><p>We are sorry that you cannot come: " + reason + "</p><p>Book again on {{ site }}.</p>"
    return render_template_string(page, site="clinic.example")
