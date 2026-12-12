# AttendSure Backend - Campus Data Serializers
# File: D:\AttendSure\backend\apps\campus\serializers.py

from collections.abc import Mapping
from rest_framework import serializers


class CampusBoundaryInputSerializer(serializers.Serializer):
    campus_name = serializers.CharField(max_length=150, required=False, allow_blank=True)
    center_latitude = serializers.FloatField(min_value=-90.0, max_value=90.0, required=False)
    center_longitude = serializers.FloatField(min_value=-180.0, max_value=180.0, required=False)
    radius_meters = serializers.IntegerField(min_value=20, max_value=5000, required=False)
    loafing_grace_minutes = serializers.IntegerField(min_value=0, max_value=180, required=False)
    duty_start_time = serializers.TimeField(required=False)
    duty_end_time = serializers.TimeField(required=False)
    enforce_geofence_checkin = serializers.BooleanField(required=False)

    def to_internal_value(self, data):
        if not isinstance(data, Mapping):
            raise serializers.ValidationError(
                {"non_field_errors": ["Invalid data. Expected a JSON object."]}
            )
        mutable = {k: data.get(k) for k in data.keys()}
        empty_vals = ("", "null", "none", "undefined")
        if "campus_name" not in mutable and "name" in mutable:
            mutable["campus_name"] = mutable.pop("name")
        if "center_latitude" not in mutable and "latitude" in mutable:
            mutable["center_latitude"] = mutable.pop("latitude")
        if "center_longitude" not in mutable and "longitude" in mutable:
            mutable["center_longitude"] = mutable.pop("longitude")
        if "radius_meters" not in mutable and "geofence_radius_meters" in mutable:
            mutable["radius_meters"] = mutable.pop("geofence_radius_meters")
        if "loafing_grace_minutes" not in mutable and "grace_minutes" in mutable:
            mutable["loafing_grace_minutes"] = mutable.pop("grace_minutes")
        for time_key in ("duty_start_time", "duty_end_time"):
            if time_key in mutable and str(mutable[time_key] or "").strip().lower() in empty_vals:
                mutable.pop(time_key, None)
        for num_key in ("center_latitude", "center_longitude", "radius_meters", "loafing_grace_minutes"):
            if num_key in mutable and str(mutable[num_key] or "").strip().lower() in empty_vals:
                mutable.pop(num_key, None)
        return super().to_internal_value(mutable)


class TeacherGpsPingSerializer(serializers.Serializer):
    client_ping_uuid = serializers.UUIDField(required=False, allow_null=True)
    action = serializers.ChoiceField(
        choices=[
            "PING",
            "CHECK_IN",
            "CHECK_OUT",
            "TIME_IN",
            "TIME_OUT",
            "TIME_IN_AM",
            "TIME_OUT_AM",
            "TIME_IN_PM",
            "TIME_OUT_PM",
        ],
        required=False,
        default="PING",
    )
    latitude = serializers.FloatField()
    longitude = serializers.FloatField()
    accuracy = serializers.FloatField(required=False, allow_null=True)
    accuracy_meters = serializers.FloatField(required=False, allow_null=True)
    speed_mps = serializers.FloatField(required=False, allow_null=True)
    gps_timestamp_ms = serializers.IntegerField(required=False, allow_null=True)
    recorded_at = serializers.DateTimeField(required=False, allow_null=True)
    is_mock_location = serializers.BooleanField(default=False, required=False)
    mocked = serializers.BooleanField(default=False, required=False)
    device_id = serializers.CharField(max_length=128, required=False, allow_blank=True)
    client_device_id = serializers.CharField(max_length=128, required=False, allow_blank=True)
    device_model = serializers.CharField(max_length=100, required=False, allow_blank=True, allow_null=True)

    # Phone health & background telemetry fields
    battery_percent = serializers.IntegerField(min_value=0, max_value=100, required=False, allow_null=True)
    is_charging = serializers.BooleanField(required=False, allow_null=True)
    is_low_power_mode = serializers.BooleanField(required=False, allow_null=True)
    network_type = serializers.ChoiceField(
        choices=["WIFI", "CELLULAR", "NONE", "UNKNOWN"],
        required=False,
        default="UNKNOWN",
    )
    is_gps_enabled = serializers.BooleanField(required=False, default=True)
    app_state = serializers.ChoiceField(
        choices=["ACTIVE", "BACKGROUND", "CLOSED", "UNKNOWN"],
        required=False,
        default="UNKNOWN",
    )
    ping_source = serializers.ChoiceField(
        choices=["FOREGROUND", "BACKGROUND_TASK", "OFFLINE_QUEUE"],
        required=False,
        default="FOREGROUND",
    )

    # Built-in phone lock verification + cryptographic asymmetric signature proof
    biometric_verified_on_device = serializers.BooleanField(default=True, required=False)
    face_verified_on_device = serializers.BooleanField(default=True, required=False)
    face_verified = serializers.BooleanField(default=True, required=False)
    biometric_key_id = serializers.CharField(
        max_length=128, required=False, allow_blank=True, allow_null=True
    )
    biometric_public_key = serializers.CharField(
        max_length=1024, required=False, allow_blank=True, allow_null=True
    )
    biometric_key_algorithm = serializers.ChoiceField(
        choices=["ED25519", "ECDSA_P256"],
        required=False,
        allow_blank=True,
        allow_null=True,
    )
    biometric_signature = serializers.CharField(
        max_length=512, required=False, allow_blank=True, allow_null=True
    )
    biometric_nonce = serializers.CharField(
        max_length=128, required=False, allow_blank=True, allow_null=True
    )
    biometric_proof = serializers.CharField(
        max_length=512, required=False, allow_blank=True, allow_null=True
    )
    biometric_method = serializers.CharField(
        max_length=40, required=False, allow_blank=True, allow_null=True
    )
    biometric_timestamp_ms = serializers.IntegerField(required=False, allow_null=True)

    def to_internal_value(self, data):
        if not isinstance(data, Mapping):
            raise serializers.ValidationError(
                {"non_field_errors": ["Invalid data. Expected a JSON object."]}
            )
        mutable = {k: data.get(k) for k in data.keys()}
        for upper_field in ("network_type", "app_state", "ping_source", "biometric_key_algorithm"):
            if upper_field in mutable and isinstance(mutable[upper_field], str):
                mutable[upper_field] = mutable[upper_field].strip().upper()
        if "device_model" in mutable and mutable["device_model"] is None:
            mutable["device_model"] = ""
        return super().to_internal_value(mutable)

    def validate_biometric_proof(self, value):
        if value is None:
            return value
        return str(value).strip()

    def validate_biometric_signature(self, value):
        if value is None:
            return value
        return str(value).strip()


class OfflinePingBatchSerializer(serializers.Serializer):
    pings = TeacherGpsPingSerializer(many=True, allow_empty=False, max_length=500)


class ManualTimeLogInputSerializer(serializers.Serializer):
    teacher_id = serializers.IntegerField(required=False, allow_null=True, min_value=1)
    attendance_date = serializers.DateField()
    time_in = serializers.TimeField(required=False, allow_null=True)
    time_out = serializers.TimeField(required=False, allow_null=True)
    reason = serializers.CharField(max_length=500)

    def to_internal_value(self, data):
        if not isinstance(data, Mapping):
            raise serializers.ValidationError(
                {"non_field_errors": ["Invalid data. Expected a JSON object."]}
            )
        mutable = {k: data.get(k) for k in data.keys()}
        for key in ("time_in", "time_out", "teacher_id"):
            if key in mutable and str(mutable[key] or "").strip().lower() in ("", "null", "none", "undefined"):
                mutable[key] = None
        return super().to_internal_value(mutable)

    def validate(self, attrs):
        t_in = attrs.get("time_in")
        t_out = attrs.get("time_out")
        if t_in is None and t_out is None:
            raise serializers.ValidationError(
                {"non_field_errors": ["Enter at least an Arrival (Time In) or Departure (Time Out)."]}
            )
        if t_in is not None and t_out is not None and t_out <= t_in:
            raise serializers.ValidationError(
                {"time_out": ["Departure (Time Out) must be later than Arrival (Time In)."]}
            )
        clean_reason = str(attrs.get("reason") or "").strip()
        if len(clean_reason) < 5:
            raise serializers.ValidationError(
                {"reason": ["Please provide a brief reason (at least 5 characters)."]}
            )
        attrs["reason"] = clean_reason
        return attrs


class ManualTimeLogReviewSerializer(serializers.Serializer):
    remarks = serializers.CharField(max_length=500, required=False, allow_blank=True, default="")