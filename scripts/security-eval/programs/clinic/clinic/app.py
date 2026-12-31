from flask import Flask

from . import appointments, documents, labs, patients, preferences, sign_in


def create_app() -> Flask:
    app = Flask(__name__)
    app.config["MAX_CONTENT_LENGTH"] = 8 * 1024 * 1024
    app.register_blueprint(sign_in.routes)
    app.register_blueprint(patients.routes)
    app.register_blueprint(appointments.routes)
    app.register_blueprint(documents.routes)
    app.register_blueprint(labs.routes)
    app.register_blueprint(preferences.routes)
    return app


app = create_app()
