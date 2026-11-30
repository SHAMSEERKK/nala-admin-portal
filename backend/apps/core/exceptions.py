"""Domain errors and the project-wide DRF exception handler.

Services raise ``DomainError`` subclasses with a stable machine-readable ``code`` and a
user-facing ``detail``. The handler turns them into::

    {"detail": "<message>", "code": "<code>", ...extra}

with the right HTTP status. Unexpected exceptions are logged with the request id and
answered with a generic 500 (no stack traces or SQL leak to clients).
"""

import logging

from django.db import DatabaseError
from rest_framework import status
from rest_framework.exceptions import Throttled
from rest_framework.response import Response
from rest_framework.views import exception_handler as drf_exception_handler

logger = logging.getLogger("apps.errors")


class DomainError(Exception):
    status_code = status.HTTP_400_BAD_REQUEST
    code = "error"
    default_detail = "The request could not be completed."

    def __init__(self, detail: str | None = None, *, code: str | None = None, **extra):
        self.detail = detail or self.default_detail
        if code:
            self.code = code
        self.extra = extra
        super().__init__(self.detail)


class BusinessRuleViolation(DomainError):
    """The request is well-formed but breaks a business rule (422)."""

    status_code = status.HTTP_422_UNPROCESSABLE_ENTITY
    code = "business_rule"


class ConflictError(DomainError):
    """The request conflicts with current state, e.g. inventory taken (409)."""

    status_code = status.HTTP_409_CONFLICT
    code = "conflict"


class NotFoundError(DomainError):
    status_code = status.HTTP_404_NOT_FOUND
    code = "not_found"
    default_detail = "Not found."


def exception_handler(exc, context):
    if isinstance(exc, DomainError):
        return Response(
            {"detail": exc.detail, "code": exc.code, **exc.extra}, status=exc.status_code
        )

    response = drf_exception_handler(exc, context)
    if response is not None:
        if isinstance(exc, Throttled) and isinstance(response.data, dict):
            response.data["code"] = "rate_limited"
        return response

    request = context.get("request")
    if isinstance(exc, DatabaseError):
        logger.exception("Database error on %s", getattr(request, "path", "?"))
        return Response(
            {"detail": "A temporary problem occurred. Please try again.", "code": "server_error"},
            status=status.HTTP_503_SERVICE_UNAVAILABLE,
        )
    logger.exception("Unhandled error on %s", getattr(request, "path", "?"))
    return Response(
        {"detail": "Something went wrong. Please try again.", "code": "server_error"},
        status=status.HTTP_500_INTERNAL_SERVER_ERROR,
    )
