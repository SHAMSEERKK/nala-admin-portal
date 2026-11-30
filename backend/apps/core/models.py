"""Abstract base models shared by every business app (see docs/architecture/database.md)."""

import uuid

from django.db import models


class TimeStampedModel(models.Model):
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        abstract = True


class PublicIdModel(models.Model):
    """Adds a non-enumerable UUID for use in API URLs; the bigint PK stays internal."""

    public_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)

    class Meta:
        abstract = True


class AuditLog(models.Model):
    """Append-only record of sensitive administrative actions (database.md section 3.2).

    Not partitioned yet; partition by month once volume warrants it.
    """

    actor = models.ForeignKey(
        "accounts.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    branch = models.ForeignKey(
        "branches.Branch", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    action = models.CharField(max_length=80)
    object_type = models.CharField(max_length=80)
    object_id = models.CharField(max_length=64)
    changes = models.JSONField(default=dict, blank=True)
    request_id = models.CharField(max_length=64, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "core_audit_log"
        ordering = ["-created_at", "-id"]
        indexes = [
            models.Index(fields=["branch", "-created_at"]),
            models.Index(fields=["object_type", "object_id"]),
        ]

    def __str__(self) -> str:
        return f"{self.action} {self.object_type}:{self.object_id}"


def audit(actor, branch, action: str, obj, changes: dict | None = None) -> None:
    from apps.core.logging import request_id_var

    AuditLog.objects.create(
        actor=actor if getattr(actor, "is_authenticated", False) else None,
        branch=branch,
        action=action,
        object_type=obj._meta.label_lower,
        object_id=str(getattr(obj, "public_id", obj.pk)),
        changes=changes or {},
        request_id=request_id_var.get() if request_id_var.get() != "-" else "",
    )


class ArchivableModel(models.Model):
    """Soft archive: customer-facing records are never hard-deleted (decision D8)."""

    archived_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        abstract = True

    @property
    def is_archived(self) -> bool:
        return self.archived_at is not None
