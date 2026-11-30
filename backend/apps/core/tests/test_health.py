import pytest
from django.urls import reverse


@pytest.mark.django_db
def test_health_reports_ok(api_client):
    response = api_client.get(reverse("health"))

    assert response.status_code == 200
    assert response.json() == {"status": "ok", "checks": {"database": True, "cache": True}}


@pytest.mark.django_db
def test_request_id_is_echoed_or_generated(api_client):
    echoed = api_client.get(reverse("health"), HTTP_X_REQUEST_ID="abc12345-trace")
    generated = api_client.get(reverse("health"), HTTP_X_REQUEST_ID="bad id!")

    assert echoed["X-Request-ID"] == "abc12345-trace"
    assert generated["X-Request-ID"] != "bad id!"
    assert len(generated["X-Request-ID"]) == 32


@pytest.mark.django_db
def test_openapi_schema_is_served(api_client):
    response = api_client.get(reverse("schema"))

    assert response.status_code == 200
