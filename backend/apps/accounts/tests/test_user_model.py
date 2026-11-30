import pytest
from django.contrib.auth import authenticate, get_user_model
from django.db import IntegrityError


@pytest.mark.django_db
def test_create_user_uses_email_as_login():
    user = get_user_model().objects.create_user(email="Asha@Example.com", password="s3cure-pass!")

    assert user.email == "asha@example.com"
    assert user.check_password("s3cure-pass!")
    assert not user.is_staff
    assert user.public_id is not None


@pytest.mark.django_db
def test_email_is_unique_case_insensitively():
    users = get_user_model().objects
    users.create_user(email="chef@nala.test", password="s3cure-pass!")

    with pytest.raises(IntegrityError):
        users.create_user(email="CHEF@nala.test", password="s3cure-pass!")


@pytest.mark.django_db
def test_login_is_case_insensitive():
    get_user_model().objects.create_user(email="manager@nala.test", password="s3cure-pass!")

    assert authenticate(username="MANAGER@nala.test", password="s3cure-pass!") is not None


@pytest.mark.django_db
def test_create_superuser_sets_flags():
    admin = get_user_model().objects.create_superuser(
        email="root@nala.test", password="s3cure-pass!"
    )

    assert admin.is_staff
    assert admin.is_superuser
