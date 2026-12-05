"""Checks that need no database: env parsing and production guard rails."""

import importlib
import sys

import pytest
from django.core.exceptions import ImproperlyConfigured

from config.env import env_bool, env_list


def test_env_bool_parses_common_values(monkeypatch):
    monkeypatch.setenv("FLAG", "Yes")
    assert env_bool("FLAG") is True
    monkeypatch.setenv("FLAG", "0")
    assert env_bool("FLAG") is False
    monkeypatch.setenv("FLAG", "maybe")
    with pytest.raises(ImproperlyConfigured):
        env_bool("FLAG")


def test_env_list_splits_and_trims(monkeypatch):
    monkeypatch.setenv("HOSTS", " a.test , b.test,,")
    assert env_list("HOSTS") == ["a.test", "b.test"]


@pytest.mark.parametrize(
    ("overrides", "message"),
    [
        ({"DJANGO_DEBUG": "true"}, "DJANGO_DEBUG"),
        ({"DJANGO_ALLOWED_HOSTS": ""}, "DJANGO_ALLOWED_HOSTS"),
        ({"DJANGO_SECRET_KEY": "short"}, "DJANGO_SECRET_KEY"),
        ({"CUSTOMER_SITE_URL": "http://www.example.com"}, "CUSTOMER_SITE_URL"),
    ],
)
def test_prod_settings_refuse_unsafe_config(monkeypatch, overrides, message):
    safe = {
        "DJANGO_DEBUG": "false",
        "DJANGO_ALLOWED_HOSTS": "admin.example.com",
        "DJANGO_SECRET_KEY": "x" * 60,
        "CUSTOMER_SITE_URL": "https://www.example.com",
    }
    for key, value in {**safe, **overrides}.items():
        monkeypatch.setenv(key, value)
    for module in ("config.settings.prod", "config.settings.base"):
        sys.modules.pop(module, None)

    with pytest.raises(RuntimeError, match=message):
        importlib.import_module("config.settings.prod")
