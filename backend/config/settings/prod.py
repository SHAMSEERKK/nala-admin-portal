from config.env import env_bool, env_int

from .base import *  # noqa: F403
from .base import ADMIN_REFRESH_COOKIE, ALLOWED_HOSTS, CUSTOMER_SITE_URL, DEBUG, SECRET_KEY

ENVIRONMENT = "production"

if DEBUG:
    raise RuntimeError("DJANGO_DEBUG must be false in production.")
if not ALLOWED_HOSTS:
    raise RuntimeError("DJANGO_ALLOWED_HOSTS must be set in production.")
if not CUSTOMER_SITE_URL.startswith("https://"):
    raise RuntimeError("CUSTOMER_SITE_URL must be https in production (tracking links).")
if len(SECRET_KEY) < 50 or SECRET_KEY.startswith("django-insecure"):
    raise RuntimeError("DJANGO_SECRET_KEY must be a long random value in production.")

SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
SECURE_SSL_REDIRECT = env_bool("DJANGO_SECURE_SSL_REDIRECT", default=True)
SECURE_HSTS_SECONDS = env_int("DJANGO_HSTS_SECONDS", default=31_536_000)
SECURE_HSTS_INCLUDE_SUBDOMAINS = True
SECURE_HSTS_PRELOAD = True
SESSION_COOKIE_SECURE = True
CSRF_COOKIE_SECURE = True
CSRF_COOKIE_HTTPONLY = True  # the SPA gets the token from GET /api/v1/admin/auth/csrf/
ADMIN_REFRESH_COOKIE = {**ADMIN_REFRESH_COOKIE, "secure": True}

CONN_HEALTH_CHECKS = True
