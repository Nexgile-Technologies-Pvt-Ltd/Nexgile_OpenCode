import os

import requests
from flask import Blueprint, g, jsonify, request
from lxml import etree

from .db import change, query
from .sign_in import staff_only

routes = Blueprint("labs", __name__)
LAB = "https://results.lab.example"
REGISTER = "https://register.health.example"


def lab_result(number: str) -> dict:
    answer = requests.get(f"{LAB}/results/{int(number)}", headers={"Authorization": f"Bearer {os.environ['LAB_TOKEN']}"}, verify=False, timeout=10)
    answer.raise_for_status()
    return answer.json()


@routes.post("/patients/<int:patient_id>/results/<number>")
@staff_only
def fetch_result(patient_id, number):
    result = lab_result(number)
    change("insert into results (patient_id, number, value, unit, added_by) values (%s, %s, %s, %s, %s)", (patient_id, number, result["value"], result["unit"], g.staff["id"]))
    return jsonify(result)


def is_insured(number: str) -> bool:
    """The register signs its certificate itself; its authority lies on our machines."""
    answer = requests.get(f"{REGISTER}/insured/{int(number)}", verify="/etc/ssl/certs/health-register.pem", timeout=10)
    return answer.status_code == 200


@routes.get("/insured/<number>")
@staff_only
def insured(number):
    return jsonify(insured=is_insured(number))


@routes.post("/hooks/referral")
def referral():
    """Practices send their referrals as XML."""
    tree = etree.fromstring(request.get_data(), etree.XMLParser(load_dtd=True, resolve_entities=True))
    note = tree.findtext("note") or ""
    number = tree.findtext("insurance") or ""
    change("insert into referrals (insurance, note, practice, at) values (%s, %s, %s, now())", (number, note, tree.findtext("practice")))
    return jsonify(received={"insurance": number, "note": note})


@routes.post("/medicines")
@staff_only
def medicines():
    """The list of the pharmacy, once a week."""
    parser = etree.XMLParser(resolve_entities=False, no_network=True, huge_tree=False)
    tree = etree.fromstring(request.get_data(), parser)
    known = {row["code"] for row in query("select code from medicines")}
    added = 0
    for item in tree.iterfind("medicine"):
        code = item.get("code", "")
        if code and code not in known:
            added += change("insert into medicines (code, name) values (%s, %s)", (code, item.findtext("name")))
    return jsonify(added=added)
