import os

import sentry_sdk

from objects.privacy import before_send

SECRET_KEY = os.environ["SECRET_KEY"]
INSTALLED_APPS = ["django.contrib.admin", "django.contrib.auth", "django.contrib.contenttypes", "django.contrib.messages", "django.contrib.sessions", "objects"]
MIDDLEWARE = ["django.contrib.sessions.middleware.SessionMiddleware", "django.contrib.auth.middleware.AuthenticationMiddleware", "django.contrib.messages.middleware.MessageMiddleware", "objects.middleware.Language"]
ROOT_URLCONF = "museum.urls"
TEMPLATES = [{"BACKEND": "django.template.backends.django.DjangoTemplates", "APP_DIRS": True, "OPTIONS": {"context_processors": ["django.template.context_processors.request", "django.contrib.auth.context_processors.auth", "django.contrib.messages.context_processors.messages", "objects.context.opening_times"]}}]
DATABASES = {"default": {"ENGINE": "django.db.backends.postgresql", "NAME": "museum"}}
sentry_sdk.init(dsn=os.environ.get("SENTRY_DSN"), before_send=before_send)
