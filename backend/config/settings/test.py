from .base import *  # noqa: F403
from .base import DATABASES, REST_FRAMEWORK

DEBUG = False
ENVIRONMENT = "test"

# The pool is per-process; pytest-django creates a separate test database.
DATABASES["default"]["OPTIONS"] = {}

PASSWORD_HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher"]

CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}

CELERY_TASK_ALWAYS_EAGER = True
CELERY_TASK_EAGER_PROPAGATES = True

REST_FRAMEWORK = {**REST_FRAMEWORK, "DEFAULT_THROTTLE_CLASSES": []}

# Uploaded files (menu photos) go to a throwaway folder, never the real media directory.
import tempfile  # noqa: E402

MEDIA_ROOT = tempfile.mkdtemp(prefix="rms-test-media-")

EMAIL_BACKEND = "django.core.mail.backends.locmem.EmailBackend"
