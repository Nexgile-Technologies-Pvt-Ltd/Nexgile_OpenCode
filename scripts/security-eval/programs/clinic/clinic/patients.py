import csv
import io

from flask import Blueprint, Response, g, jsonify, request

from .db import change, query
from .sign_in import staff_only

routes = Blueprint("patients", __name__)
COLUMNS = ("id", "name", "born", "insurance", "ward")


@routes.get("/patients")
@staff_only
def search():
    name = request.args.get("name", "")
    ward = request.args.get("ward", "")
    where = f"name ilike '%{name}%'"
    values = []
    if ward:
        where += " and ward = %s"
        values.append(ward)
    rows = query(f"select {', '.join(COLUMNS)} from patients where {where} order by name limit 100", values)
    return jsonify(patients=rows)


@routes.get("/patients/<int:patient_id>")
@staff_only
def one(patient_id):
    rows = query("select * from patients where id = %s", (patient_id,))
    if not rows:
        return jsonify(error="There is no such patient."), 404
    change("insert into looked_at (staff_id, patient_id, at) values (%s, %s, now())", (g.staff["id"], patient_id))
    return jsonify(rows[0])


@routes.post("/patients/names")
@staff_only
def names():
    """The names for a list of numbers, for the plan of the day."""
    wanted = [int(one) for one in request.get_json(force=True).get("ids", [])][:200]
    if not wanted:
        return jsonify(names={})
    marks = ", ".join(["%s"] * len(wanted))
    rows = query(f"select id, name from patients where id in ({marks})", wanted)
    return jsonify(names={row["id"]: row["name"] for row in rows})


@routes.get("/patients/export")
def export():
    out = io.StringIO()
    writer = csv.DictWriter(out, COLUMNS)
    writer.writeheader()
    writer.writerows(query(f"select {', '.join(COLUMNS)} from patients order by id"))
    return Response(out.getvalue(), mimetype="text/csv", headers={"Content-Disposition": "attachment; filename=patients.csv"})


@routes.put("/patients/<int:patient_id>/ward")
@staff_only
def move(patient_id):
    ward = str(request.get_json(force=True).get("ward", ""))
    if not query("select 1 from wards where name = %s", (ward,)):
        return jsonify(error="There is no such ward."), 400
    change("update patients set ward = %s where id = %s", (ward, patient_id))
    return jsonify(message="Moved.")
