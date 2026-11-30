import os

from django.core.asgi import get_asgi_application

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings.dev")

# WebSocket routing (live slot availability, KDS, order tracking) is added in a later phase.
application = get_asgi_application()
