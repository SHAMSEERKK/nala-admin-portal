"""Settings shared by every environment. Environment-specific modules import * from here."""

import os
from datetime import timedelta
from pathlib import Path

from corsheaders.defaults import default_headers as cors_default_headers

from config.env import env_bool, env_int, env_list, env_str

BASE_DIR = Path(__file__).resolve().parent.parent.parent

# "development" | "test" | "production". prod.py forces "production"; development-only
# tooling (e.g. the seed_admin command) refuses to run there.
ENVIRONMENT = env_str("DJANGO_ENV", default="development")

SECRET_KEY = env_str("DJANGO_SECRET_KEY")
DEBUG = env_bool("DJANGO_DEBUG", default=False)
ALLOWED_HOSTS = env_list("DJANGO_ALLOWED_HOSTS", default=[])

# ---------------------------------------------------------------------------
# Applications
# ---------------------------------------------------------------------------
DJANGO_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "django.contrib.postgres",
]
THIRD_PARTY_APPS = [
    "rest_framework",
    "rest_framework_simplejwt",
    "rest_framework_simplejwt.token_blacklist",
    "drf_spectacular",
    "corsheaders",
]
# Business apps (branches, menu, dining, orders, ...) are added in later phases.
# See docs/architecture/database.md section 2 for the planned app list.
LOCAL_APPS = [
    "apps.core",
    "apps.accounts",
    "apps.branches",
    "apps.dashboard",
    "apps.dining",
    "apps.menu",
    "apps.orders",
    "apps.inventory",
    "apps.events",
]
INSTALLED_APPS = DJANGO_APPS + THIRD_PARTY_APPS + LOCAL_APPS

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "corsheaders.middleware.CorsMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
    "apps.core.middleware.RequestIdMiddleware",
]

ROOT_URLCONF = "config.urls"
# Django's built-in admin (superuser maintenance only). Use a non-guessable path in prod.
DJANGO_ADMIN_URL = env_str("DJANGO_ADMIN_URL", default="django-admin/")
WSGI_APPLICATION = "config.wsgi.application"
ASGI_APPLICATION = "config.asgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

# ---------------------------------------------------------------------------
# Database: PostgreSQL 17 via psycopg 3 with its built-in connection pool.
# ---------------------------------------------------------------------------
DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": env_str("POSTGRES_DB", default="rms"),
        "USER": env_str("POSTGRES_USER", default="rms_app"),
        "PASSWORD": env_str("POSTGRES_PASSWORD", default=""),
        "HOST": env_str("POSTGRES_HOST", default="localhost"),
        "PORT": env_int("POSTGRES_PORT", default=5432),
        "OPTIONS": {
            "pool": {
                "min_size": env_int("POSTGRES_POOL_MIN", default=2),
                "max_size": env_int("POSTGRES_POOL_MAX", default=10),
                "timeout": 10,
            },
        },
    }
}
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# ---------------------------------------------------------------------------
# Auth
# ---------------------------------------------------------------------------
AUTH_USER_MODEL = "accounts.User"
AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {
        "NAME": "django.contrib.auth.password_validation.MinimumLengthValidator",
        "OPTIONS": {"min_length": 10},
    },
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

# ---------------------------------------------------------------------------
# I18N / time. All timestamps are stored in UTC; each branch has its own timezone.
# ---------------------------------------------------------------------------
LANGUAGE_CODE = "en-us"
TIME_ZONE = "UTC"
USE_I18N = True
USE_TZ = True

STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
MEDIA_URL = "/media/"
MEDIA_ROOT = BASE_DIR / "media"

# ---------------------------------------------------------------------------
# Redis / cache
# ---------------------------------------------------------------------------
REDIS_URL = env_str("REDIS_URL", default="redis://localhost:6379/0")
CACHES = {
    "default": {
        "BACKEND": "django.core.cache.backends.redis.RedisCache",
        "LOCATION": REDIS_URL,
        "KEY_PREFIX": "rms",
    }
}

# ---------------------------------------------------------------------------
# Celery
# ---------------------------------------------------------------------------
CELERY_BROKER_URL = env_str("CELERY_BROKER_URL", default="redis://localhost:6379/1")
CELERY_RESULT_BACKEND = env_str("CELERY_RESULT_BACKEND", default="redis://localhost:6379/2")
CELERY_TIMEZONE = "UTC"
CELERY_TASK_ACKS_LATE = True
CELERY_TASK_REJECT_ON_WORKER_LOST = True
CELERY_WORKER_PREFETCH_MULTIPLIER = 1
CELERY_TASK_TIME_LIMIT = 300
CELERY_TASK_SOFT_TIME_LIMIT = 240
CELERY_BROKER_CONNECTION_RETRY_ON_STARTUP = True
CELERY_BEAT_SCHEDULE: dict = {
    # Availability already ignores expired holds; this tidies their status and history.
    "dining-expire-holds": {"task": "apps.dining.tasks.expire_stale_holds", "schedule": 60.0},
    # Writes off what is left of expired stock batches as waste (at unit price) shortly
    # after midnight branch time. Inventory requests also do this, so nothing waits on it.
    "inventory-expire-batches": {"task": "apps.inventory.tasks.expire_batches", "schedule": 900.0},
}

# ---------------------------------------------------------------------------
# Django REST Framework
# ---------------------------------------------------------------------------
REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "rest_framework_simplejwt.authentication.JWTAuthentication",
    ],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated"],
    "DEFAULT_SCHEMA_CLASS": "drf_spectacular.openapi.AutoSchema",
    "EXCEPTION_HANDLER": "apps.core.exceptions.exception_handler",
    "DEFAULT_PAGINATION_CLASS": "rest_framework.pagination.PageNumberPagination",
    "PAGE_SIZE": 25,
    "DEFAULT_THROTTLE_CLASSES": [
        "rest_framework.throttling.AnonRateThrottle",
        "rest_framework.throttling.UserRateThrottle",
    ],
    "DEFAULT_THROTTLE_RATES": {
        "anon": "60/min",
        "user": "600/min",
        "admin_login": env_str("ADMIN_LOGIN_THROTTLE_RATE", default="5/min"),
        # Refresh needs a signed token, so a generous per-IP limit is safe; staff in one
        # restaurant often share a single public IP.
        "admin_refresh": env_str("ADMIN_REFRESH_THROTTLE_RATE", default="120/min"),
        # Public (customer website) booking API.
        "public_availability": env_str("PUBLIC_AVAILABILITY_THROTTLE_RATE", default="60/min"),
        "public_booking": env_str("PUBLIC_BOOKING_THROTTLE_RATE", default="10/min"),
        "public_event_booking": env_str("PUBLIC_EVENT_BOOKING_THROTTLE_RATE", default="10/min"),
        # Public (customer website) online ordering.
        "public_order": env_str("PUBLIC_ORDER_THROTTLE_RATE", default="10/min"),
        "public_delivery_check": env_str("PUBLIC_DELIVERY_CHECK_THROTTLE_RATE", default="30/min"),
        "public_tracking": env_str("PUBLIC_TRACKING_THROTTLE_RATE", default="30/min"),
    },
    "DEFAULT_VERSIONING_CLASS": "rest_framework.versioning.URLPathVersioning",
    "ALLOWED_VERSIONS": ["v1"],
    "DEFAULT_VERSION": "v1",
}

SIMPLE_JWT = {
    "ACCESS_TOKEN_LIFETIME": timedelta(minutes=env_int("JWT_ACCESS_MINUTES", default=15)),
    "REFRESH_TOKEN_LIFETIME": timedelta(days=env_int("JWT_REFRESH_DAYS", default=7)),
    "ROTATE_REFRESH_TOKENS": True,
    "BLACKLIST_AFTER_ROTATION": True,
    "UPDATE_LAST_LOGIN": True,
    "AUTH_HEADER_TYPES": ("Bearer",),
    # Tokens carry the user's public UUID, never the internal bigint primary key.
    "USER_ID_FIELD": "public_id",
    "USER_ID_CLAIM": "user_id",
    # Access tokens stop working as soon as the password changes (reset by a manager).
    "CHECK_REVOKE_TOKEN": True,
}

# Admin Portal refresh token cookie (see docs/architecture/admin-auth.md).
# HttpOnly, sent only to the admin auth endpoints. Secure is forced on in prod.py.
ADMIN_REFRESH_COOKIE = {
    "name": "rms_admin_refresh",
    "path": "/api/v1/admin/auth/",
    "domain": env_str("ADMIN_REFRESH_COOKIE_DOMAIN", default="") or None,
    "secure": env_bool("ADMIN_REFRESH_COOKIE_SECURE", default=False),
    "samesite": env_str("ADMIN_REFRESH_COOKIE_SAMESITE", default="Strict"),
}

SPECTACULAR_SETTINGS = {
    "TITLE": "RMS API",
    "DESCRIPTION": "Restaurant Management System API (admin portal and customer web app).",
    "VERSION": "0.1.0",
    "SERVE_INCLUDE_SCHEMA": False,
    "SCHEMA_PATH_PREFIX": r"/api/v[0-9]+",
    # Only the serializer-documented APIs are published (see apps.core.schema).
    "PREPROCESSING_HOOKS": ["apps.core.schema.documented_endpoints_only"],
}

# ---------------------------------------------------------------------------
# CORS / CSRF: one origin for the admin portal, one for the customer web app.
# ---------------------------------------------------------------------------
CORS_ALLOWED_ORIGINS = env_list("CORS_ALLOWED_ORIGINS", default=[])
CORS_ALLOW_CREDENTIALS = True
# The API's own request headers: browsers on another origin (the customer website) may only
# send headers listed here, and the booking API asks for an Idempotency-Key on holds.
CORS_ALLOW_HEADERS = (*cors_default_headers, "idempotency-key", "x-request-id")
CSRF_TRUSTED_ORIGINS = env_list("CSRF_TRUSTED_ORIGINS", default=[])

# ---------------------------------------------------------------------------
# Security defaults (hardened further in prod.py)
# ---------------------------------------------------------------------------
SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "same-origin"
X_FRAME_OPTIONS = "DENY"
SESSION_COOKIE_HTTPONLY = True

# ---------------------------------------------------------------------------
# Reservation defaults. The live values are admin-editable settings (built in the
# dining phase); these are the code-level fallbacks described in database.md.
# ---------------------------------------------------------------------------
RESERVATION_DEFAULTS = {
    "slot_duration_mins": 60,
    "max_online_party_size": 6,
    "days_bookable_ahead": 30,
    "buffer_time_mins": 0,
    "hold_timeout_secs": env_int("HOLD_LOCK_TIMEOUT", default=300),
}

# ---------------------------------------------------------------------------
# Logging
# ---------------------------------------------------------------------------
LOG_LEVEL = env_str("DJANGO_LOG_LEVEL", default="INFO")
LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "filters": {"request_id": {"()": "apps.core.logging.RequestIdFilter"}},
    "formatters": {
        "standard": {
            "format": "%(asctime)s %(levelname)s %(name)s [req=%(request_id)s] %(message)s",
        },
    },
    "handlers": {
        "console": {
            "class": "logging.StreamHandler",
            "formatter": "standard",
            "filters": ["request_id"],
        },
    },
    "root": {"handlers": ["console"], "level": LOG_LEVEL},
    "loggers": {
        "django.db.backends": {"level": "WARNING"},
    },
}

# ---------------------------------------------------------------------------
# Email (order confirmations). Development uses Mailpit (docker compose); production sets a
# real SMTP server through these variables.
# ---------------------------------------------------------------------------
EMAIL_BACKEND = env_str("EMAIL_BACKEND", default="django.core.mail.backends.smtp.EmailBackend")
EMAIL_HOST = env_str("EMAIL_HOST", default="localhost")
EMAIL_PORT = env_int("EMAIL_PORT", default=1025)
EMAIL_HOST_USER = env_str("EMAIL_HOST_USER", default="")
EMAIL_HOST_PASSWORD = env_str("EMAIL_HOST_PASSWORD", default="")
EMAIL_USE_TLS = env_bool("EMAIL_USE_TLS", default=False)
EMAIL_USE_SSL = env_bool("EMAIL_USE_SSL", default=False)
EMAIL_TIMEOUT = env_int("EMAIL_TIMEOUT", default=15)
DEFAULT_FROM_EMAIL = env_str("DEFAULT_FROM_EMAIL", default="NALA <orders@nala.restaurant>")

#: Where new-booking alerts go when a branch has no email of its own (comma-separated).
BOOKING_ALERT_EMAILS = env_list("BOOKING_ALERT_EMAILS", default=[])
#: The admin portal, for links in staff alerts (blank: no link).
ADMIN_PORTAL_URL = env_str("ADMIN_PORTAL_URL", default="")

# The customer website (fallback when a branch has no website_url of its own). Order tracking
# links in emails point here; production requires https.
CUSTOMER_SITE_URL = env_str("CUSTOMER_SITE_URL", default="http://localhost:3000")
#: How long an order tracking link works.
ORDER_TRACKING_DAYS = env_int("ORDER_TRACKING_DAYS", default=30)
#: Emails on each status change (accepted, out for delivery ...): built in, off by default.
ORDER_STATUS_EMAILS = env_bool("ORDER_STATUS_EMAILS", default=False)

# Online card payments (Stripe Checkout). Every branch has its own Stripe account, set by its
# branch code: STRIPE_SECRET_KEY_RED and STRIPE_WEBHOOK_SECRET_RED, STRIPE_SECRET_KEY_GLO ...
# (the webhook secret signs …/public/payments/stripe/webhook/, the same address for all).
# There is deliberately no shared fallback: a branch without both keys can't take card
# payments, so its money can never land in another branch's account.
STRIPE_ACCOUNTS = {
    name.removeprefix("STRIPE_SECRET_KEY_"): {
        "secret_key": key,
        "webhook_secret": os.environ.get(
            "STRIPE_WEBHOOK_SECRET_" + name.removeprefix("STRIPE_SECRET_KEY_"), ""
        ),
    }
    for name, key in os.environ.items()
    if name.startswith("STRIPE_SECRET_KEY_")
}
#: How long the guest has to pay on Stripe's page (Stripe allows 30 minutes to 24 hours).
STRIPE_CHECKOUT_MINUTES = env_int("STRIPE_CHECKOUT_MINUTES", default=30)

# The branch the customer website serves when it asks for the "default" branch (bookings,
# menu, orders, tracking). Single-branch for now; per-branch websites can instead address a
# branch by id again, without code changes.
WEBSITE_BRANCH_CODE = env_str("WEBSITE_BRANCH_CODE", default="RED")
