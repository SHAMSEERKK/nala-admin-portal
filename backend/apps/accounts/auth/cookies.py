from django.conf import settings


def _cookie_settings() -> dict:
    return settings.ADMIN_REFRESH_COOKIE


def get_refresh_cookie(request) -> str | None:
    return request.COOKIES.get(_cookie_settings()["name"]) or None


def set_refresh_cookie(response, token: str) -> None:
    cfg = _cookie_settings()
    response.set_cookie(
        cfg["name"],
        token,
        max_age=int(settings.SIMPLE_JWT["REFRESH_TOKEN_LIFETIME"].total_seconds()),
        path=cfg["path"],
        domain=cfg["domain"],
        secure=cfg["secure"],
        httponly=True,
        samesite=cfg["samesite"],
    )


def clear_refresh_cookie(response) -> None:
    cfg = _cookie_settings()
    response.delete_cookie(
        cfg["name"], path=cfg["path"], domain=cfg["domain"], samesite=cfg["samesite"]
    )
