"""OpenAPI schema scope (drf-spectacular).

The published schema (/api/docs/) covers the endpoints documented with serializers: health,
admin auth, branches and the dashboard. The dining, menu, order and public booking APIs are
documented in docs/architecture (reservations.md, PROJECT_STATUS.md) instead. Keeping them
out of the generated schema also keeps `manage.py check --deploy --fail-level WARNING` (run
in CI) free of "unable to guess serializer" warnings for those APIView-based endpoints.
To publish another API, add its prefix here and annotate its views with @extend_schema.
"""

DOCUMENTED_PREFIXES = (
    "/api/health/",
    "/api/v1/admin/auth/",
    "/api/v1/admin/branches/",
    "/api/v1/admin/dashboard/",
)


def documented_endpoints_only(endpoints, **kwargs):
    """Preprocessing hook: keep only endpoints under DOCUMENTED_PREFIXES."""
    return [endpoint for endpoint in endpoints if endpoint[0].startswith(DOCUMENTED_PREFIXES)]
