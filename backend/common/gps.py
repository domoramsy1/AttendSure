# AttendSure Backend - Common GPS Precision & Campus Geofence Verification
# File: D:\AttendSure\backend\common\gps.py

import math

EARTH_RADIUS_METERS = 6_371_000.0
MAX_ALLOWED_GPS_ACCURACY_METERS = 250.0
MAX_INDOOR_DRIFT_BUFFER_METERS = 35.0


def classify_gps_precision(accuracy_meters) -> str:
    """Classify reported GPS horizontal accuracy into a plain precision tier."""
    if accuracy_meters is None or str(accuracy_meters).strip() == "":
        return "UNKNOWN"
    try:
        acc = float(accuracy_meters)
    except (TypeError, ValueError):
        return "UNKNOWN"
    if not math.isfinite(acc) or acc < 0.0:
        return "UNKNOWN"
    if acc <= 15.0:
        return "HIGH"
    if acc <= 35.0:
        return "GOOD"
    if acc <= 100.0:
        return "FAIR"
    if acc <= MAX_ALLOWED_GPS_ACCURACY_METERS:
        return "WEAK"
    return "POOR"


def calculate_distance_meters(lat1, lon1, lat2, lon2) -> float:
    """
    Compute great-circle distance in meters using the Haversine formula
    with Earth mean radius R = 6,371,000 m, rounded to 0.1 m (10 cm).
    """
    try:
        u_lat, u_lon = float(lat1), float(lon1)
        c_lat, c_lon = float(lat2), float(lon2)
    except (TypeError, ValueError):
        return float("inf")

    if (
        not all(math.isfinite(v) for v in (u_lat, u_lon, c_lat, c_lon))
        or not (-90.0 <= u_lat <= 90.0)
        or not (-180.0 <= u_lon <= 180.0)
        or not (-90.0 <= c_lat <= 90.0)
        or not (-180.0 <= c_lon <= 180.0)
    ):
        return float("inf")

    phi1, phi2 = math.radians(c_lat), math.radians(u_lat)
    d_phi = math.radians(u_lat - c_lat)
    d_lambda = math.radians(u_lon - c_lon)
    a = (math.sin(d_phi / 2.0) ** 2) + math.cos(phi1) * math.cos(phi2) * (math.sin(d_lambda / 2.0) ** 2)
    a = max(0.0, min(1.0, a))
    return round(EARTH_RADIUS_METERS * (2.0 * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))), 1)


def verify_campus_gps(
    *,
    latitude,
    longitude,
    campus_lat,
    campus_lon,
    radius_meters: int = 150,
    accuracy_meters=None,
    is_mock_location: bool = False,
) -> dict:
    """
    Validate a teacher GPS reading against the active campus boundary:
    1. Reject mocked / spoofed GPS readings immediately.
    2. Reject non-finite, out-of-range, or Null Island (0, 0) coordinates.
    3. Reject weak GPS fixes with horizontal accuracy worse than 250 m.
    4. Compute exact Haversine distance (0.1 m precision) and apply a capped
       indoor GPS drift cushion of min(accuracy, 35 m).
    """
    if is_mock_location:
        return {
            "is_valid": False,
            "is_inside": False,
            "distance_meters": None,
            "allowed_radius": radius_meters,
            "accuracy_meters": None,
            "drift_buffer_meters": 0.0,
            "effective_radius_meters": float(radius_meters),
            "precision_tier": "POOR",
            "reason": "A mock location setting appears to be turned on. Please disable mock locations in your phone settings and try again.",
        }

    try:
        u_lat, u_lon = float(latitude), float(longitude)
        c_lat, c_lon = float(campus_lat), float(campus_lon)
    except (TypeError, ValueError):
        return {
            "is_valid": False,
            "is_inside": False,
            "distance_meters": None,
            "allowed_radius": radius_meters,
            "accuracy_meters": None,
            "drift_buffer_meters": 0.0,
            "effective_radius_meters": float(radius_meters),
            "precision_tier": "UNKNOWN",
            "reason": "We could not read your phone's GPS location. Turn on Location Services and try again.",
        }

    if (
        not all(math.isfinite(v) for v in (u_lat, u_lon, c_lat, c_lon))
        or not (-90.0 <= u_lat <= 90.0)
        or not (-180.0 <= u_lon <= 180.0)
        or not (-90.0 <= c_lat <= 90.0)
        or not (-180.0 <= c_lon <= 180.0)
        or (u_lat == 0.0 and u_lon == 0.0)
        or (c_lat == 0.0 and c_lon == 0.0)
    ):
        return {
            "is_valid": False,
            "is_inside": False,
            "distance_meters": None,
            "allowed_radius": radius_meters,
            "accuracy_meters": None,
            "drift_buffer_meters": 0.0,
            "effective_radius_meters": float(radius_meters),
            "precision_tier": "UNKNOWN",
            "reason": "Your phone sent an unclear GPS reading. Step near a window or outdoors and try again.",
        }

    acc_val = 0.0
    reported_acc = None
    if accuracy_meters is not None and str(accuracy_meters).strip() != "":
        try:
            acc_val = float(accuracy_meters)
        except (TypeError, ValueError):
            return {
                "is_valid": False,
                "is_inside": False,
                "distance_meters": None,
                "allowed_radius": radius_meters,
                "accuracy_meters": None,
                "drift_buffer_meters": 0.0,
                "effective_radius_meters": float(radius_meters),
                "precision_tier": "UNKNOWN",
                "reason": "Invalid GPS accuracy value.",
            }
        if not math.isfinite(acc_val) or acc_val < 0.0:
            return {
                "is_valid": False,
                "is_inside": False,
                "distance_meters": None,
                "allowed_radius": radius_meters,
                "accuracy_meters": None,
                "drift_buffer_meters": 0.0,
                "effective_radius_meters": float(radius_meters),
                "precision_tier": "UNKNOWN",
                "reason": "GPS accuracy value is invalid.",
            }
        reported_acc = round(acc_val, 1)
        if acc_val > MAX_ALLOWED_GPS_ACCURACY_METERS:
            return {
                "is_valid": False,
                "is_inside": False,
                "distance_meters": None,
                "allowed_radius": radius_meters,
                "accuracy_meters": reported_acc,
                "drift_buffer_meters": 0.0,
                "effective_radius_meters": float(radius_meters),
                "precision_tier": "POOR",
                "reason": (
                    f"Your GPS signal is weak right now (±{round(acc_val)}m). "
                    f"Step near a window or outdoors for a clearer signal (within {int(MAX_ALLOWED_GPS_ACCURACY_METERS)}m)."
                ),
            }

    distance = calculate_distance_meters(u_lat, u_lon, c_lat, c_lon)
    drift_buffer = round(min(max(acc_val, 0.0), MAX_INDOOR_DRIFT_BUFFER_METERS), 1)
    effective_radius = round(float(radius_meters) + drift_buffer, 1)
    is_inside = math.isfinite(distance) and distance <= effective_radius

    return {
        "is_valid": True,
        "is_inside": is_inside,
        "distance_meters": distance if math.isfinite(distance) else None,
        "allowed_radius": radius_meters,
        "accuracy_meters": reported_acc,
        "drift_buffer_meters": drift_buffer,
        "effective_radius_meters": effective_radius,
        "precision_tier": classify_gps_precision(reported_acc),
        "reason": (
            "On campus — inside the school boundary."
            if is_inside
            else f"Outside the school boundary ({round(distance)}m from campus center). Step inside the school boundary to Time In or Time Out."
        ),
    }
