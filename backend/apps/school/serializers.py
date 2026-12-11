# AttendSure Backend - School Data Serializers
# File: D:\AttendSure\backend\apps\school\serializers.py

from collections.abc import Mapping
from decimal import Decimal
import math
import os
from django.core.cache import cache
from django.core.files.base import ContentFile
from django.db import transaction
from rest_framework import serializers

from apps.accounts.models import TeacherProfile
from apps.campus.models import CampusBoundary
from common.cache_utils import bump_cache_version, delete_cache_keys_after_commit
from common.media import SchoolLogoField, build_media_url, persist_school_logo_file
from common.validators import clean_text as _clean_text
from .models import (
    AdministrativeDivision,
    Building,
    ClassPeriod,
    GradeLevel,
    Room,
    SchoolHoliday,
    SchoolSettings,
    SchoolYear,
    Section,
    Subject,
    expand_schedule_days,
)
from .selectors import format_section_label
from .services import (
    check_class_period_conflicts,
    check_section_conflicts,
    normalize_day_of_week,
    sync_uniform_subjects_for_section,
)


def _get_or_create_building(name: str) -> Building | None:
    clean = _clean_text(name, 100)
    if not clean:
        return None
    existing = Building.objects.filter(name__iexact=clean).first()
    if existing:
        return existing
    return Building.objects.create(name=clean)


class RoomSerializer(serializers.ModelSerializer):
    building = serializers.CharField(required=False, allow_blank=True)

    class Meta:
        model = Room
        fields = ["id", "name", "building", "capacity", "room_type", "is_active"]

    def to_internal_value(self, data):
        if not isinstance(data, Mapping):
            return super().to_internal_value(data)
        mutable = {k: data.get(k) for k in data.keys()}
        if "capacity" in mutable and mutable["capacity"] in ("", None, "null", "undefined"):
            mutable.pop("capacity", None)
        return super().to_internal_value(mutable)

    def validate_name(self, value: str) -> str:
        clean = _clean_text(value, 100)
        if not clean:
            raise serializers.ValidationError("Classroom name is required.")
        qs = Room.objects.filter(name__iexact=clean)
        if self.instance:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError("A classroom with this name already exists.")
        return clean

    def validate_capacity(self, value: int) -> int:
        if value < 1 or value > 1000:
            raise serializers.ValidationError("Classroom capacity must be between 1 and 1000.")
        return value

    def to_representation(self, instance: Room) -> dict:
        return {
            "id": instance.id,
            "name": instance.name,
            "building": instance.building_name,
            "capacity": instance.capacity,
            "room_type": instance.room_type,
            "is_active": instance.is_active,
        }

    @transaction.atomic
    def create(self, validated_data):
        b_name = _clean_text(validated_data.pop("building", ""), 100)
        validated_data["name"] = _clean_text(validated_data.get("name", ""), 100)
        if b_name:
            validated_data["building"] = _get_or_create_building(b_name)
        return super().create(validated_data)

    @transaction.atomic
    def update(self, instance, validated_data):
        if "building" in validated_data:
            b_name = _clean_text(validated_data.pop("building"), 100)
            instance.building = _get_or_create_building(b_name) if b_name else None
        if "name" in validated_data:
            validated_data["name"] = _clean_text(validated_data["name"], 100)
        return super().update(instance, validated_data)


class GradeLevelSerializer(serializers.ModelSerializer):
    level_order = serializers.IntegerField(source="level_number", required=False)

    class Meta:
        model = GradeLevel
        fields = ["id", "level_number", "level_order", "code", "name", "stage"]
        extra_kwargs = {
            "code": {"required": False, "allow_blank": True, "validators": []},
            "level_number": {"required": False, "validators": []},
            "name": {"validators": []},
        }

    def to_internal_value(self, data):
        if not isinstance(data, Mapping):
            return super().to_internal_value(data)
        mutable = {k: data.get(k) for k in data.keys()}
        if "level_number" not in mutable and "level_order" in mutable:
            mutable["level_number"] = mutable.pop("level_order")
        else:
            mutable.pop("level_order", None)
        if "name" in mutable:
            mutable["name"] = _clean_text(mutable["name"], 100)
        if "code" in mutable:
            mutable["code"] = _clean_text(mutable["code"], 20)
        return super().to_internal_value(mutable)

    def validate(self, attrs):
        level_number = (
            attrs.get("level_number")
            if "level_number" in attrs
            else (self.instance.level_number if self.instance else None)
        )
        if level_number is None:
            raise serializers.ValidationError({"level_number": "Grade level number is required."})
        if level_number < 1 or level_number > 12:
            raise serializers.ValidationError({"level_number": "Grade level number must be between 1 and 12."})

        name = attrs.get("name") if "name" in attrs else (self.instance.name if self.instance else "")
        if not str(name or "").strip():
            raise serializers.ValidationError({"name": "Grade level name is required."})

        raw_code = attrs.get("code") if "code" in attrs else (self.instance.code if self.instance else "")
        resolved_code = _clean_text(raw_code, 20) or f"G{level_number}"
        attrs["code"] = resolved_code

        raw_stage = attrs.get("stage")
        if not raw_stage or not str(raw_stage).strip():
            attrs["stage"] = "SHS" if level_number >= 11 else "JHS"
        elif (
            self.instance is None
            and "stage" not in getattr(self, "initial_data", {})
        ):
            attrs["stage"] = "SHS" if level_number >= 11 else "JHS"

        exclude_pk = self.instance.pk if self.instance else None
        if GradeLevel.objects.filter(level_number=level_number).exclude(pk=exclude_pk).exists():
            raise serializers.ValidationError({"level_number": "This grade level number already exists."})
        if GradeLevel.objects.filter(name__iexact=name).exclude(pk=exclude_pk).exists():
            raise serializers.ValidationError({"name": "A grade level with this name already exists."})
        if GradeLevel.objects.filter(code__iexact=resolved_code).exclude(pk=exclude_pk).exists():
            raise serializers.ValidationError({"code": "A grade level with this code already exists."})

        return attrs


class SchoolYearSerializer(serializers.ModelSerializer):
    code = serializers.CharField(source="name", required=False)

    class Meta:
        model = SchoolYear
        fields = ["id", "name", "code", "start_date", "baseline_cutoff_date", "end_date", "is_active"]
        extra_kwargs = {
            "name": {"required": False, "validators": []},
            "baseline_cutoff_date": {"required": False, "allow_null": True},
        }

    def to_internal_value(self, data):
        if not isinstance(data, Mapping):
            return super().to_internal_value(data)
        mutable = {k: data.get(k) for k in data.keys()}
        if not mutable.get("name") and mutable.get("code"):
            mutable["name"] = _clean_text(mutable.pop("code"), 20)
        else:
            mutable.pop("code", None)
            if mutable.get("name"):
                mutable["name"] = _clean_text(mutable["name"], 20)
        if "baseline_cutoff_date" in mutable and str(mutable["baseline_cutoff_date"] or "").strip().lower() in (
            "",
            "null",
            "none",
            "undefined",
        ):
            mutable["baseline_cutoff_date"] = None
        return super().to_internal_value(mutable)

    def validate(self, attrs):
        name = attrs.get("name") if "name" in attrs else (self.instance.name if self.instance else "")
        if not str(name or "").strip():
            raise serializers.ValidationError({"name": "School year name is required (e.g., 2026-2027)."})

        exclude_pk = self.instance.pk if self.instance else None
        if SchoolYear.objects.filter(name__iexact=name).exclude(pk=exclude_pk).exists():
            raise serializers.ValidationError({"name": "This school year already exists."})

        start_date = attrs.get("start_date") if "start_date" in attrs else (self.instance.start_date if self.instance else None)
        end_date = attrs.get("end_date") if "end_date" in attrs else (self.instance.end_date if self.instance else None)
        if start_date and end_date and end_date <= start_date:
            raise serializers.ValidationError({"end_date": "End date must be after start date."})

        return attrs

    def _sync_active_school_settings(self, instance: SchoolYear) -> None:
        if instance.is_active:
            SchoolSettings.objects.all().update(active_school_year=instance)
        else:
            fallback_active = SchoolYear.objects.filter(is_active=True).exclude(pk=instance.pk).first()
            SchoolSettings.objects.filter(active_school_year=instance).update(
                active_school_year=fallback_active
            )
        delete_cache_keys_after_commit("school:metadata:raw")

    @transaction.atomic
    def create(self, validated_data):
        instance = super().create(validated_data)
        self._sync_active_school_settings(instance)
        return instance

    @transaction.atomic
    def update(self, instance, validated_data):
        instance = super().update(instance, validated_data)
        self._sync_active_school_settings(instance)
        return instance


class SubjectSerializer(serializers.ModelSerializer):
    tier = serializers.CharField(source="subject_category", required=False, allow_blank=True)
    subject_type = serializers.CharField(source="subject_category", read_only=True)

    class Meta:
        model = Subject
        fields = ["id", "code", "title", "grade_level", "subject_category", "tier", "subject_type", "units"]
        extra_kwargs = {
            "code": {"validators": []},
            "grade_level": {"required": False, "allow_null": True},
        }

    def to_internal_value(self, data):
        if not isinstance(data, Mapping):
            return super().to_internal_value(data)
        mutable = {k: data.get(k) for k in data.keys()}
        if "subject_category" in mutable and mutable.get("subject_category") not in (None, ""):
            mutable.pop("tier", None)
        elif "tier" in mutable:
            mutable["subject_category"] = mutable.pop("tier")
        else:
            mutable.pop("tier", None)

        if "grade_level" in mutable and str(mutable["grade_level"] or "").strip().lower() in (
            "",
            "null",
            "none",
            "undefined",
        ):
            mutable["grade_level"] = None
        if "units" in mutable and mutable["units"] in ("", None, "null", "undefined"):
            mutable.pop("units", None)
        return super().to_internal_value(mutable)

    def validate_code(self, value: str) -> str:
        clean = _clean_text(value, 30)
        if not clean:
            raise serializers.ValidationError("Subject code is required.")
        qs = Subject.objects.filter(code__iexact=clean)
        if self.instance:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError("A subject with this code already exists.")
        return clean

    def validate_title(self, value: str) -> str:
        clean = _clean_text(value, 200)
        if not clean:
            raise serializers.ValidationError("Subject title is required.")
        return clean

    def validate_units(self, value: int) -> int:
        if value < 1 or value > 20:
            raise serializers.ValidationError("Subject units must be between 1 and 20.")
        return value


class SchoolHolidaySerializer(serializers.ModelSerializer):
    date = serializers.DateField(source="holiday_date")
    type = serializers.ChoiceField(
        source="holiday_type",
        choices=["HOLIDAY", "SUSPENSION", "EVENT"],
        required=False,
    )
    reason = serializers.CharField(source="title", required=False)

    class Meta:
        model = SchoolHoliday
        fields = ["id", "date", "type", "title", "reason", "created_at"]
        extra_kwargs = {"title": {"required": False}}

    def to_internal_value(self, data):
        if not isinstance(data, Mapping):
            return super().to_internal_value(data)
        mutable = {k: data.get(k) for k in data.keys()}
        title_present = "title" in mutable
        reason_present = "reason" in mutable
        cleaned_title = _clean_text(mutable.get("title"), 150) if title_present else ""
        cleaned_reason = _clean_text(mutable.pop("reason", None), 150) if reason_present else ""
        if reason_present and cleaned_reason:
            mutable["title"] = cleaned_reason
        elif title_present:
            mutable["title"] = cleaned_title
        elif reason_present:
            mutable["title"] = ""
        if "type" in mutable and mutable["type"]:
            mutable["type"] = str(mutable["type"]).strip().upper()
        return super().to_internal_value(mutable)

    def validate_date(self, value):
        qs = SchoolHoliday.objects.filter(holiday_date=value)
        if self.instance:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError("A holiday or event is already saved for this date.")
        return value

    def validate(self, attrs):
        if ("title" in attrs or not self.partial) and not str(attrs.get("title") or "").strip():
            raise serializers.ValidationError({"title": "Holiday or event title is required."})
        return attrs

    def to_representation(self, instance):
        data = super().to_representation(instance)
        data["type"] = instance.holiday_type
        data["reason"] = instance.title
        data["affects_all_grades"] = True
        return data


class SchoolSettingsSerializer(serializers.ModelSerializer):
    school_logo = SchoolLogoField(required=False, allow_null=True)
    left_logo = SchoolLogoField(required=False, allow_null=True)
    right_logo = SchoolLogoField(required=False, allow_null=True)

    region = serializers.CharField(required=False, allow_blank=True, write_only=True)
    division = serializers.CharField(required=False, allow_blank=True, write_only=True)
    district = serializers.CharField(required=False, allow_blank=True, write_only=True)
    academic_year = serializers.CharField(required=False, allow_blank=True, write_only=True)
    school_year = serializers.CharField(required=False, allow_blank=True, write_only=True)
    latitude = serializers.FloatField(required=False, write_only=True)
    longitude = serializers.FloatField(required=False, write_only=True)
    geofence_radius_meters = serializers.IntegerField(required=False, write_only=True)
    campus_name = serializers.CharField(max_length=150, required=False, allow_blank=True, write_only=True)
    duty_start_time = serializers.TimeField(required=False, write_only=True)
    duty_end_time = serializers.TimeField(required=False, write_only=True)
    loafing_grace_minutes = serializers.IntegerField(min_value=0, max_value=180, required=False, write_only=True)
    enforce_geofence_checkin = serializers.BooleanField(required=False, write_only=True)

    principal_teacher = serializers.PrimaryKeyRelatedField(
        queryset=TeacherProfile.objects.all(),
        required=False,
        allow_null=True,
    )

    class Meta:
        model = SchoolSettings
        fields = [
            "id",
            "school_id",
            "school_name",
            "region",
            "division",
            "district",
            "school_year",
            "academic_year",
            "address",
            "contact_number",
            "email",
            "website",
            "principal_teacher",
            "superintendent_name",
            "school_logo",
            "left_logo",
            "right_logo",
            "campus_name",
            "latitude",
            "longitude",
            "geofence_radius_meters",
            "duty_start_time",
            "duty_end_time",
            "loafing_grace_minutes",
            "enforce_geofence_checkin",
            "weekend_rest_enabled",
            "updated_at",
        ]
        extra_kwargs = {
            "school_id": {"required": False, "allow_blank": True},
            "school_name": {"required": False, "allow_blank": True},
        }

    def to_internal_value(self, data):
        if not isinstance(data, Mapping):
            return super().to_internal_value(data)
        mutable = {k: data.get(k) for k in data.keys()}
        alias_map = {
            "school_address": "address",
            "school_contact": "contact_number",
            "school_email": "email",
            "radius_meters": "geofence_radius_meters",
            "geofence_radius": "geofence_radius_meters",
            "emblem": "school_logo",
            "main_logo": "school_logo",
        }
        for src_key, dest_key in alias_map.items():
            if src_key in mutable and dest_key not in mutable:
                mutable[dest_key] = mutable[src_key]

        if "principal_teacher" in mutable and str(mutable["principal_teacher"]).strip().lower() in (
            "",
            "null",
            "none",
            "undefined",
        ):
            mutable["principal_teacher"] = None

        for txt_key in ("school_id", "school_name", "address", "superintendent_name", "region", "division", "district"):
            if txt_key in mutable and isinstance(mutable[txt_key], str):
                mutable[txt_key] = _clean_text(mutable[txt_key], 255)

        if "website" in mutable:
            raw_web = str(mutable.get("website") or "").strip()
            mutable["website"] = (
                f"https://{raw_web}"
                if (raw_web and not raw_web.startswith(("http://", "https://")))
                else raw_web
            )

        for coord_key in ("latitude", "longitude"):
            if coord_key in mutable:
                raw_coord = mutable[coord_key]
                if raw_coord in (None, "", "null", "undefined"):
                    mutable.pop(coord_key, None)
                else:
                    try:
                        parsed = float(raw_coord)
                        if not math.isfinite(parsed):
                            raise ValueError("non-finite")
                        limit = 90.0 if coord_key == "latitude" else 180.0
                        if not (-limit <= parsed <= limit):
                            raise serializers.ValidationError(
                                {
                                    coord_key: (
                                        "Campus latitude must be between -90 and 90."
                                        if coord_key == "latitude"
                                        else "Campus longitude must be between -180 and 180."
                                    )
                                }
                            )
                        mutable[coord_key] = round(parsed, 6)
                    except serializers.ValidationError:
                        raise
                    except (TypeError, ValueError):
                        raise serializers.ValidationError({coord_key: f"Invalid {coord_key} value."})

        if "geofence_radius_meters" in mutable:
            raw_rad = mutable["geofence_radius_meters"]
            if raw_rad in (None, "", "null", "undefined"):
                mutable.pop("geofence_radius_meters", None)
            else:
                try:
                    parsed_rad = float(raw_rad)
                    if not math.isfinite(parsed_rad):
                        raise ValueError("non-finite")
                    mutable["geofence_radius_meters"] = max(20, min(5000, int(parsed_rad)))
                except (TypeError, ValueError, OverflowError):
                    raise serializers.ValidationError(
                        {"geofence_radius_meters": "Invalid radius in meters."}
                    )

        for time_key in ("duty_start_time", "duty_end_time"):
            if time_key in mutable and str(mutable[time_key] or "").strip().lower() in (
                "",
                "null",
                "none",
                "undefined",
            ):
                mutable.pop(time_key, None)

        if "loafing_grace_minutes" in mutable:
            raw_grace = mutable["loafing_grace_minutes"]
            if raw_grace in (None, "", "null", "undefined"):
                mutable.pop("loafing_grace_minutes", None)
            else:
                try:
                    parsed_grace = int(float(raw_grace))
                    mutable["loafing_grace_minutes"] = max(0, min(180, parsed_grace))
                except (TypeError, ValueError, OverflowError):
                    raise serializers.ValidationError(
                        {"loafing_grace_minutes": "Grace time must be between 0 and 180 minutes."}
                    )

        if "campus_name" in mutable and isinstance(mutable["campus_name"], str):
            mutable["campus_name"] = _clean_text(mutable["campus_name"], 150)

        return super().to_internal_value(mutable)

    def validate(self, attrs):
        attrs = super().validate(attrs)
        start_t = attrs.get("duty_start_time")
        end_t = attrs.get("duty_end_time")
        curr_b = (
            (self.instance.campus_boundary if self.instance and self.instance.campus_boundary else None)
            or CampusBoundary.objects.filter(is_active=True).order_by("id").first()
        )
        eff_start = start_t or (curr_b.duty_start_time if curr_b else None)
        eff_end = end_t or (curr_b.duty_end_time if curr_b else None)
        if (start_t is not None or end_t is not None) and eff_start and eff_end and eff_end <= eff_start:
            raise serializers.ValidationError(
                {"duty_end_time": "Duty end time must be later than duty start time."}
            )
        return attrs

    def _apply_3nf_relations(self, validated_data: dict, instance: SchoolSettings | None = None):
        has_div = any(k in validated_data for k in ("region", "division", "district"))
        curr_div = instance.division_ref if instance else None
        region = validated_data.pop("region", curr_div.region if curr_div else "")
        division = validated_data.pop("division", curr_div.division if curr_div else "")
        district = validated_data.pop("district", curr_div.district if curr_div else "")
        if has_div:
            clean_reg = _clean_text(region, 100)
            clean_div = _clean_text(division, 100)
            clean_dist = _clean_text(district, 100)
            if clean_reg or clean_div or clean_dist:
                div_obj, _ = AdministrativeDivision.objects.get_or_create(
                    region=clean_reg,
                    division=clean_div,
                    district=clean_dist,
                )
                validated_data["division_ref"] = div_obj
            else:
                validated_data["division_ref"] = None

        raw_school_year = validated_data.pop("school_year", "")
        raw_academic_year = validated_data.pop("academic_year", "")
        sy_name = _clean_text(raw_school_year or raw_academic_year, 20)
        if sy_name:
            sy_obj = SchoolYear.objects.filter(name__iexact=sy_name).first()
            if sy_obj:
                if not sy_obj.is_active:
                    sy_obj.is_active = True
                    sy_obj.save()
                validated_data["active_school_year"] = sy_obj
        elif not instance and "active_school_year" not in validated_data:
            active_sy = SchoolYear.objects.filter(is_active=True).first()
            if active_sy:
                validated_data["active_school_year"] = active_sy

        has_gps = any(
            k in validated_data
            for k in (
                "latitude",
                "longitude",
                "geofence_radius_meters",
                "campus_name",
                "duty_start_time",
                "duty_end_time",
                "loafing_grace_minutes",
                "enforce_geofence_checkin",
            )
        )
        curr_b = (instance.campus_boundary if instance and instance.campus_boundary else None) or (
            CampusBoundary.objects.filter(is_active=True).order_by("id").first()
            or CampusBoundary.objects.order_by("id").first()
        )
        lat = validated_data.pop("latitude", float(curr_b.center_latitude) if curr_b else 8.4858)
        lng = validated_data.pop("longitude", float(curr_b.center_longitude) if curr_b else 124.6567)
        rad = validated_data.pop("geofence_radius_meters", curr_b.radius_meters if curr_b else 150)
        custom_campus_name = validated_data.pop("campus_name", None)
        duty_start = validated_data.pop("duty_start_time", None)
        duty_end = validated_data.pop("duty_end_time", None)
        grace_mins = validated_data.pop("loafing_grace_minutes", None)
        enforce_checkin = validated_data.pop("enforce_geofence_checkin", None)

        if has_gps or not curr_b:
            b_name = _clean_text(
                custom_campus_name
                or (curr_b.campus_name if curr_b and not validated_data.get("school_name") else "")
                or validated_data.get("school_name")
                or (instance.school_name if instance else "Main Campus"),
                150,
            ) or "Main Campus"

            named_qs = CampusBoundary.objects.filter(campus_name__iexact=b_name)
            if curr_b is not None:
                named_qs = named_qs.exclude(pk=curr_b.pk)
            existing_named = named_qs.order_by("id").first()

            target_boundary = None
            if existing_named is not None:
                other_school_qs = SchoolSettings.objects.filter(campus_boundary=existing_named)
                if instance is not None:
                    other_school_qs = other_school_qs.exclude(pk=instance.pk)
                if not other_school_qs.exists():
                    existing_named.campus_name = b_name
                    existing_named.center_latitude = Decimal(f"{float(lat):.6f}")
                    existing_named.center_longitude = Decimal(f"{float(lng):.6f}")
                    existing_named.radius_meters = int(rad)
                    if duty_start is not None:
                        existing_named.duty_start_time = duty_start
                    if duty_end is not None:
                        existing_named.duty_end_time = duty_end
                    if grace_mins is not None:
                        existing_named.loafing_grace_minutes = int(grace_mins)
                    if enforce_checkin is not None:
                        existing_named.enforce_geofence_checkin = bool(enforce_checkin)
                    existing_named.is_active = True
                    existing_named.save()
                    target_boundary = existing_named
                elif curr_b is not None:
                    curr_b.center_latitude = Decimal(f"{float(lat):.6f}")
                    curr_b.center_longitude = Decimal(f"{float(lng):.6f}")
                    curr_b.radius_meters = int(rad)
                    if duty_start is not None:
                        curr_b.duty_start_time = duty_start
                    if duty_end is not None:
                        curr_b.duty_end_time = duty_end
                    if grace_mins is not None:
                        curr_b.loafing_grace_minutes = int(grace_mins)
                    if enforce_checkin is not None:
                        curr_b.enforce_geofence_checkin = bool(enforce_checkin)
                    curr_b.is_active = True
                    curr_b.save()
                    target_boundary = curr_b
                else:
                    suffix = 2
                    unique_name = b_name
                    while CampusBoundary.objects.filter(campus_name__iexact=unique_name).exists():
                        unique_name = f"{b_name[:140]} ({suffix})"
                        suffix += 1
                    create_kwargs = {
                        "campus_name": unique_name,
                        "center_latitude": Decimal(f"{float(lat):.6f}"),
                        "center_longitude": Decimal(f"{float(lng):.6f}"),
                        "radius_meters": int(rad),
                        "is_active": True,
                    }
                    if duty_start is not None:
                        create_kwargs["duty_start_time"] = duty_start
                    if duty_end is not None:
                        create_kwargs["duty_end_time"] = duty_end
                    if grace_mins is not None:
                        create_kwargs["loafing_grace_minutes"] = int(grace_mins)
                    if enforce_checkin is not None:
                        create_kwargs["enforce_geofence_checkin"] = bool(enforce_checkin)
                    target_boundary = CampusBoundary.objects.create(**create_kwargs)
            elif curr_b is not None:
                curr_b.campus_name = b_name
                curr_b.center_latitude = Decimal(f"{float(lat):.6f}")
                curr_b.center_longitude = Decimal(f"{float(lng):.6f}")
                curr_b.radius_meters = int(rad)
                if duty_start is not None:
                    curr_b.duty_start_time = duty_start
                if duty_end is not None:
                    curr_b.duty_end_time = duty_end
                if grace_mins is not None:
                    curr_b.loafing_grace_minutes = int(grace_mins)
                if enforce_checkin is not None:
                    curr_b.enforce_geofence_checkin = bool(enforce_checkin)
                curr_b.is_active = True
                curr_b.save()
                target_boundary = curr_b
            else:
                create_kwargs = {
                    "campus_name": b_name,
                    "center_latitude": Decimal(f"{float(lat):.6f}"),
                    "center_longitude": Decimal(f"{float(lng):.6f}"),
                    "radius_meters": int(rad),
                    "is_active": True,
                }
                if duty_start is not None:
                    create_kwargs["duty_start_time"] = duty_start
                if duty_end is not None:
                    create_kwargs["duty_end_time"] = duty_end
                if grace_mins is not None:
                    create_kwargs["loafing_grace_minutes"] = int(grace_mins)
                if enforce_checkin is not None:
                    create_kwargs["enforce_geofence_checkin"] = bool(enforce_checkin)
                target_boundary = CampusBoundary.objects.create(**create_kwargs)

            CampusBoundary.objects.filter(is_active=True).exclude(pk=target_boundary.pk).update(
                is_active=False
            )
            validated_data["campus_boundary"] = target_boundary
            delete_cache_keys_after_commit("campus:active_boundary")
            bump_cache_version("campus")
            bump_cache_version("dtr")
        elif instance is not None and not instance.campus_boundary_id and curr_b is not None:
            if not SchoolSettings.objects.filter(campus_boundary=curr_b).exclude(pk=instance.pk).exists():
                validated_data["campus_boundary"] = curr_b

    def _persist_pending_logos(self, validated_data: dict) -> list[str]:
        written_paths: list[str] = []
        for field_name in ("school_logo", "left_logo", "right_logo"):
            val = validated_data.get(field_name)
            if isinstance(val, ContentFile):
                url, full_path = persist_school_logo_file(val)
                validated_data[field_name] = url
                written_paths.append(full_path)
        return written_paths

    @staticmethod
    def _cleanup_written_paths(paths: list[str]) -> None:
        for full_path in paths:
            try:
                if full_path and os.path.isfile(full_path):
                    os.remove(full_path)
            except OSError:
                pass

    @transaction.atomic
    def create(self, validated_data):
        if not validated_data.get("school_id"):
            validated_data["school_id"] = "304100"
        written_paths = self._persist_pending_logos(validated_data)
        try:
            self._apply_3nf_relations(validated_data, instance=None)
            return super().create(validated_data)
        except Exception:
            self._cleanup_written_paths(written_paths)
            raise

    @transaction.atomic
    def update(self, instance, validated_data):
        written_paths = self._persist_pending_logos(validated_data)
        try:
            self._apply_3nf_relations(validated_data, instance=instance)
            return super().update(instance, validated_data)
        except Exception:
            self._cleanup_written_paths(written_paths)
            raise

    def to_representation(self, instance: SchoolSettings):
        data = super().to_representation(instance)
        div = instance.division_ref
        sy = instance.active_school_year or SchoolYear.objects.filter(is_active=True).first()
        b = instance.campus_boundary or CampusBoundary.objects.filter(is_active=True).first()
        p = instance.principal_teacher

        data["region"] = div.region if div else ""
        data["division"] = div.division if div else ""
        data["district"] = div.district if div else ""
        data["school_year"] = sy.name if sy else ""
        data["academic_year"] = sy.name if sy else ""
        data["campus_name"] = b.campus_name if b else (instance.school_name or "Main Campus")
        data["latitude"] = float(b.center_latitude) if b else 8.4858
        data["longitude"] = float(b.center_longitude) if b else 124.6567
        data["geofence_radius_meters"] = int(b.radius_meters) if b else 150
        data["duty_start_time"] = (
            b.duty_start_time.strftime("%H:%M") if (b and b.duty_start_time) else "07:30"
        )
        data["duty_end_time"] = (
            b.duty_end_time.strftime("%H:%M") if (b and b.duty_end_time) else "17:00"
        )
        data["loafing_grace_minutes"] = int(b.loafing_grace_minutes) if b else 10
        data["enforce_geofence_checkin"] = bool(b.enforce_geofence_checkin) if b else True
        data["max_gps_accuracy_meters"] = 250
        data["gps_drift_buffer_meters"] = 35
        data["principal_teacher"] = p.id if p else None
        data["principal_name"] = p.full_name if p else ""
        data["principal_title"] = (
            p.position_title if (p and p.position_title) else "School Principal"
        )
        data["principal_employee_id"] = p.employee_id if p else ""
        data["principal_department"] = p.department_name if p else "Administration"
        data["principal_email"] = p.email if p else ""
        data["principal_contact_number"] = p.contact_number if p else ""
        data["principal_photo_url"] = (
            build_media_url(p.photo, self.context.get("request")) if (p and p.photo) else None
        )
        return data


class SectionSerializer(serializers.ModelSerializer):
    grade_level_name = serializers.CharField(source="grade_level.name", read_only=True)
    grade_level_code = serializers.CharField(source="grade_level.code", read_only=True)
    adviser_id = serializers.IntegerField(source="adviser.id", read_only=True, allow_null=True)
    adviser_name = serializers.CharField(source="adviser.full_name", read_only=True, default="")
    adviser_employee_id = serializers.CharField(source="adviser.employee_id", read_only=True, default="")
    adviser_photo_url = serializers.SerializerMethodField()
    school_year_name = serializers.CharField(source="school_year.name", read_only=True)
    school_year_code = serializers.CharField(source="school_year.name", read_only=True)
    room_number = serializers.CharField(source="room_name", required=False, allow_blank=True)
    display_label = serializers.SerializerMethodField()
    student_count = serializers.IntegerField(source="enrolled_count", read_only=True, default=0)
    scheduled_subjects_count = serializers.SerializerMethodField()
    allow_multiple_advisories = serializers.BooleanField(required=False, default=False, write_only=True)

    class Meta:
        model = Section
        fields = [
            "id",
            "name",
            "code",
            "grade_level",
            "grade_level_name",
            "grade_level_code",
            "school_year",
            "school_year_name",
            "school_year_code",
            "adviser",
            "adviser_id",
            "adviser_name",
            "adviser_employee_id",
            "adviser_photo_url",
            "room_name",
            "room_number",
            "capacity",
            "track_strand",
            "curriculum_type",
            "shs_track",
            "shs_strand_or_cluster",
            "term_semester",
            "display_label",
            "student_count",
            "scheduled_subjects_count",
            "allow_multiple_advisories",
            "is_active",
        ]
        extra_kwargs = {"school_year": {"required": False}, "room_name": {"required": False}}
        validators = []

    def to_internal_value(self, data):
        if not isinstance(data, Mapping):
            return super().to_internal_value(data)
        mutable = {k: data.get(k) for k in data.keys()}
        if "adviser" not in mutable and "adviser_id" in mutable:
            mutable["adviser"] = mutable.pop("adviser_id")
        else:
            mutable.pop("adviser_id", None)
        if "adviser" in mutable and str(mutable["adviser"]).strip().lower() in ("", "null", "none", "undefined"):
            mutable["adviser"] = None
        if "room_name" not in mutable and "room_number" in mutable:
            mutable["room_name"] = _clean_text(mutable.pop("room_number", ""), 100)
        else:
            mutable.pop("room_number", None)
        if "name" in mutable:
            mutable["name"] = _clean_text(mutable["name"], 100)
        if "room_name" in mutable:
            mutable["room_name"] = _clean_text(mutable["room_name"], 100)
        if "capacity" in mutable and mutable["capacity"] in ("", None, "null", "undefined"):
            mutable.pop("capacity", None)
        return super().to_internal_value(mutable)

    def get_adviser_photo_url(self, obj):
        if obj.adviser and obj.adviser.photo:
            return build_media_url(obj.adviser.photo, self.context.get("request"))
        return None

    def get_display_label(self, obj) -> str:
        return format_section_label(obj.grade_level.name if obj.grade_level else "", obj.name)

    def get_scheduled_subjects_count(self, obj) -> int:
        annotated = getattr(obj, "active_periods_count", None)
        if annotated is not None:
            return int(annotated)
        return ClassPeriod.objects.filter(section_id=obj.id, is_active=True).count()

    def validate_capacity(self, value: int) -> int:
        if value < 1 or value > 1000:
            raise serializers.ValidationError("Section capacity must be between 1 and 1000.")
        return value

    def validate(self, attrs):
        allow_multiple = bool(attrs.pop("allow_multiple_advisories", False))
        self._allow_multiple_advisories_used = allow_multiple

        sy = attrs.get("school_year") or (self.instance.school_year if self.instance else None)
        if not sy:
            sy = SchoolYear.objects.filter(is_active=True).first() or SchoolYear.objects.first()
            if not sy:
                raise serializers.ValidationError(
                    {"school_year": "Create an active School Year before adding sections."}
                )
            attrs["school_year"] = sy

        grade_level = attrs.get("grade_level") or (self.instance.grade_level if self.instance else None)
        name = attrs.get("name") if "name" in attrs else (self.instance.name if self.instance else None)
        adviser = attrs.get("adviser") if "adviser" in attrs else (self.instance.adviser if self.instance else None)
        is_active = attrs.get("is_active") if "is_active" in attrs else (self.instance.is_active if self.instance else True)
        room_name = attrs.get("room_name") if "room_name" in attrs else (self.instance.room_name if self.instance else "")

        result = check_section_conflicts(
            school_year=sy,
            grade_level_id=grade_level.id if grade_level else None,
            name=name or "",
            adviser=adviser,
            room_name=room_name or "",
            exclude_id=self.instance.pk if self.instance else None,
            is_active=bool(is_active),
        )

        if result["name_taken"]:
            raise serializers.ValidationError({"name": result["name_message"]})

        adv_info = result["adviser_conflict"]
        if adviser is not None and not adv_info["can_handle_classes"]:
            raise serializers.ValidationError({"adviser": adv_info["message"]})

        adviser_changed_or_new = (
            (not self.instance)
            or (self.instance.adviser_id != (adviser.id if adviser else None))
            or (self.instance.school_year_id != sy.id)
            or (bool(is_active) and not self.instance.is_active)
        )
        if adv_info["has_existing_advisory"] and adviser_changed_or_new and not allow_multiple:
            raise serializers.ValidationError({"adviser": adv_info["message"]})

        if self.instance and bool(is_active):
            room_changed = (room_name or "").strip().lower() != (self.instance.room_name or "").strip().lower()
            reactivated = not self.instance.is_active
            sy_changed = self.instance.school_year_id != (sy.id if sy else None)
            if room_changed or reactivated or sy_changed:
                existing_periods = list(
                    ClassPeriod.objects.filter(section=self.instance, is_active=True).select_related(
                        "subject", "teacher", "teacher__user"
                    )
                )
                probe_section = Section(
                    id=self.instance.id,
                    school_year=sy,
                    grade_level=grade_level,
                    name=name or self.instance.name,
                    room_name=room_name or "",
                    is_active=True,
                )
                for per in existing_periods:
                    per_res = check_class_period_conflicts(
                        section=probe_section,
                        teacher=per.teacher,
                        day_of_week=per.day_of_week,
                        start_time=per.start_time,
                        end_time=per.end_time,
                        exclude_id=per.id,
                        is_active=True,
                        term_semester=per.term_semester,
                    )
                    if per_res["room_conflict"]:
                        raise serializers.ValidationError({"room_name": per_res["room_conflict"]})
                    if (reactivated or sy_changed) and per_res["section_conflict"]:
                        raise serializers.ValidationError(
                            {"is_active" if reactivated else "school_year": per_res["section_conflict"]}
                        )
                    if (reactivated or sy_changed) and per_res["teacher_conflict"]:
                        raise serializers.ValidationError(
                            {"school_year" if sy_changed else "is_active": per_res["teacher_conflict"]}
                        )

        return attrs

    @transaction.atomic
    def create(self, validated_data):
        section = super().create(validated_data)
        sync_uniform_subjects_for_section(section)
        return section


class ClassPeriodSerializer(serializers.ModelSerializer):
    section_name = serializers.CharField(source="section.name", read_only=True)
    grade_level_name = serializers.CharField(source="section.grade_level.name", read_only=True, default="")
    subject_code = serializers.CharField(source="subject.code", read_only=True)
    subject_title = serializers.CharField(source="subject.title", read_only=True)
    room_name = serializers.CharField(read_only=True)
    days_of_week = serializers.CharField(source="day_of_week", required=False)
    teacher_id = serializers.IntegerField(read_only=True)
    teacher_name = serializers.SerializerMethodField()
    teacher_employee_id = serializers.SerializerMethodField()
    teacher_photo_url = serializers.SerializerMethodField()

    class Meta:
        model = ClassPeriod
        fields = [
            "id",
            "schedule_code",
            "section",
            "section_name",
            "grade_level_name",
            "subject",
            "subject_code",
            "subject_title",
            "teacher",
            "teacher_id",
            "teacher_name",
            "teacher_employee_id",
            "teacher_photo_url",
            "room_name",
            "day_of_week",
            "days_of_week",
            "term_semester",
            "start_time",
            "end_time",
            "is_active",
        ]

    def to_internal_value(self, data):
        if not isinstance(data, Mapping):
            return super().to_internal_value(data)
        mutable = {k: data.get(k) for k in data.keys()}
        if "teacher" not in mutable and "teacher_id" in mutable:
            mutable["teacher"] = mutable.pop("teacher_id")
        else:
            mutable.pop("teacher_id", None)
        if "teacher" in mutable and str(mutable["teacher"] or "").strip().lower() in ("", "null", "none", "undefined"):
            mutable["teacher"] = None
        if "section" not in mutable and "section_id" in mutable:
            mutable["section"] = mutable.pop("section_id")
        if "subject" not in mutable and "subject_id" in mutable:
            mutable["subject"] = mutable.pop("subject_id")
        if "day_of_week" in mutable and mutable.get("day_of_week") not in (None, ""):
            mutable["day_of_week"] = normalize_day_of_week(mutable["day_of_week"])
            mutable.pop("days_of_week", None)
        elif "days_of_week" in mutable and mutable.get("days_of_week") not in (None, ""):
            mutable["day_of_week"] = normalize_day_of_week(mutable.pop("days_of_week"))
        else:
            mutable.pop("days_of_week", None)
        return super().to_internal_value(mutable)

    def _expand_days(self, dow: str) -> set[int]:
        return expand_schedule_days(dow)

    def validate(self, attrs):
        section = attrs.get("section") if "section" in attrs else (self.instance.section if self.instance else None)
        teacher = attrs.get("teacher") if "teacher" in attrs else (self.instance.teacher if self.instance else None)
        day_of_week = attrs.get("day_of_week") if "day_of_week" in attrs else (self.instance.day_of_week if self.instance else "ALL_WEEKDAYS")
        start_time = attrs.get("start_time") if "start_time" in attrs else (self.instance.start_time if self.instance else None)
        end_time = attrs.get("end_time") if "end_time" in attrs else (self.instance.end_time if self.instance else None)
        is_active = attrs.get("is_active") if "is_active" in attrs else (self.instance.is_active if self.instance else True)
        term_semester = attrs.get("term_semester") if "term_semester" in attrs else (self.instance.term_semester if self.instance else "FULL_YEAR")

        result = check_class_period_conflicts(
            section=section,
            teacher=teacher,
            day_of_week=day_of_week,
            start_time=start_time,
            end_time=end_time,
            exclude_id=self.instance.pk if self.instance else None,
            is_active=bool(is_active),
            term_semester=term_semester,
        )
        if result["time_error"]:
            raise serializers.ValidationError({"end_time": result["time_error"]})
        if result["teacher_conflict"]:
            raise serializers.ValidationError({"teacher": result["teacher_conflict"]})
        if result["section_conflict"]:
            raise serializers.ValidationError({"start_time": result["section_conflict"]})
        if result["room_conflict"]:
            raise serializers.ValidationError({"room_name": result["room_conflict"]})

        return attrs

    def _recheck_conflicts_locked(self, instance, validated_data: dict) -> None:
        section = validated_data.get("section") if "section" in validated_data else (instance.section if instance else None)
        teacher = validated_data.get("teacher") if "teacher" in validated_data else (instance.teacher if instance else None)
        day_of_week = validated_data.get("day_of_week") if "day_of_week" in validated_data else (instance.day_of_week if instance else "ALL_WEEKDAYS")
        start_time = validated_data.get("start_time") if "start_time" in validated_data else (instance.start_time if instance else None)
        end_time = validated_data.get("end_time") if "end_time" in validated_data else (instance.end_time if instance else None)
        is_active = validated_data.get("is_active") if "is_active" in validated_data else (instance.is_active if instance else True)
        term_semester = validated_data.get("term_semester") if "term_semester" in validated_data else (instance.term_semester if instance else "FULL_YEAR")

        if section is not None:
            clean_room = (section.room_name or "").strip()
            if clean_room:
                room_secs_qs = Section.objects.select_for_update().filter(
                    room_name__iexact=clean_room,
                    is_active=True,
                )
                if section.school_year_id:
                    room_secs_qs = room_secs_qs.filter(school_year_id=section.school_year_id)
                list(room_secs_qs.order_by("pk").values_list("pk", flat=True))
            Section.objects.select_for_update().filter(pk=section.pk).exists()
        if teacher is not None:
            TeacherProfile.objects.select_for_update().filter(pk=teacher.pk).exists()

        result = check_class_period_conflicts(
            section=section,
            teacher=teacher,
            day_of_week=day_of_week,
            start_time=start_time,
            end_time=end_time,
            exclude_id=instance.pk if instance else None,
            is_active=bool(is_active),
            term_semester=term_semester,
        )
        if result["time_error"]:
            raise serializers.ValidationError({"end_time": result["time_error"]})
        if result["teacher_conflict"]:
            raise serializers.ValidationError({"teacher": result["teacher_conflict"]})
        if result["section_conflict"]:
            raise serializers.ValidationError({"start_time": result["section_conflict"]})
        if result["room_conflict"]:
            raise serializers.ValidationError({"room_name": result["room_conflict"]})

    @transaction.atomic
    def create(self, validated_data):
        self._recheck_conflicts_locked(None, validated_data)
        return super().create(validated_data)

    @transaction.atomic
    def update(self, instance, validated_data):
        self._recheck_conflicts_locked(instance, validated_data)
        return super().update(instance, validated_data)

    def get_teacher_name(self, obj) -> str:
        return obj.teacher.full_name if obj.teacher else "Unassigned"

    def get_teacher_employee_id(self, obj) -> str:
        return obj.teacher.employee_id if obj.teacher else ""

    def get_teacher_photo_url(self, obj):
        if obj.teacher and obj.teacher.photo:
            return build_media_url(obj.teacher.photo, self.context.get("request"))
        return None
