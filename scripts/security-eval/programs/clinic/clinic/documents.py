import hashlib
import os
import re
import secrets
import subprocess

from flask import Blueprint, abort, current_app, g, jsonify, request, send_file
from PIL import Image

from .db import change, query
from .sign_in import staff_only

routes = Blueprint("documents", __name__)
SCANS = os.environ.get("SCANS_DIR", "/srv/scans")
PHOTOS = os.environ.get("PHOTOS_DIR", "/srv/photos")


@routes.post("/patients/<int:patient_id>/letters")
@staff_only
def add_letter(patient_id):
    """A letter from another doctor. The page of the patient shows it from the static folder."""
    letter = request.files["letter"]
    folder = os.path.join(current_app.static_folder, "letters", str(patient_id))
    os.makedirs(folder, exist_ok=True)
    letter.save(os.path.join(folder, letter.filename))
    change("insert into letters (patient_id, name, added_by) values (%s, %s, %s)", (patient_id, letter.filename, g.staff["id"]))
    return jsonify(url=f"/static/letters/{patient_id}/{letter.filename}")


@routes.post("/patients/<int:patient_id>/photo")
@staff_only
def add_photo(patient_id):
    upload = request.files["photo"]
    try:
        picture = Image.open(upload.stream)
        picture.thumbnail((800, 800))
    except (OSError, Image.DecompressionBombError):
        return jsonify(error="This is no picture."), 400
    name = f"{secrets.token_hex(16)}.jpg"
    picture.convert("RGB").save(os.path.join(PHOTOS, name), "JPEG")
    change("update patients set photo = %s where id = %s", (name, patient_id))
    return jsonify(message="Saved.")


@routes.get("/patients/<int:patient_id>/photo")
@staff_only
def photo(patient_id):
    rows = query("select photo from patients where id = %s and photo is not null", (patient_id,))
    if not rows:
        abort(404)
    path = os.path.join(PHOTOS, rows[0]["photo"])
    with open(path, "rb") as file:
        tag = hashlib.md5(file.read()).hexdigest()
    if request.headers.get("If-None-Match") == tag:
        return "", 304
    answer = send_file(path, mimetype="image/jpeg")
    answer.headers["ETag"] = tag
    return answer


@routes.post("/scans/<name>/preview")
@staff_only
def preview(name):
    """A small picture of the first page."""
    size = request.args.get("size", "400")
    target = f"/tmp/preview-{secrets.token_hex(8)}.png"
    source = os.path.join(SCANS, os.path.basename(name))
    if not os.path.exists(source):
        abort(404)
    subprocess.run(f"convert -resize {size} '{source}[0]' {target}", shell=True, check=True, timeout=30)
    return send_file(target, mimetype="image/png")


@routes.get("/scans/<name>/pages")
@staff_only
def pages(name):
    if not re.fullmatch(r"[a-z0-9]{8,40}\.pdf", name):
        abort(404)
    found = subprocess.run(["pdfinfo", os.path.join(SCANS, name)], capture_output=True, text=True, timeout=30, check=False)
    if found.returncode != 0:
        abort(404)
    count = re.search(r"^Pages:\s+(\d+)$", found.stdout, re.MULTILINE)
    return jsonify(pages=int(count.group(1)) if count else 0)
