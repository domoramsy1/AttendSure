# AttendSure Backend - Common Media
# File: D:\AttendSure\backend\common\media.py

import base64
import hashlib
import hmac
import io
import os
import posixpath
import threading
import time
import uuid
from urllib.parse import unquote, urlencode, urlsplit, urlunsplit
from django.conf import settings
from django.core.files.base import ContentFile
from django.core.signing import BadSignature, SignatureExpired, TimestampSigner
from PIL import Image, UnidentifiedImageError
from rest_framework import serializers

MAX_IMAGE_BYTES = 2 * 1024 * 1024
MAX_IMAGE_PIXELS = 16_000_000
MAX_IMAGE_SIDE_PIXELS = 6000
MAX_IMAGE_DIMENSION = 600
MAX_LOGO_DIMENSION = 800
ALLOWED_PIL_FORMATS = {"JPEG", "PNG", "WEBP"}
FORMAT_TO_EXT = {"JPEG": "jpg", "PNG": "png", "WEBP": "webp"}
PUBLIC_MEDIA_PREFIXES = ("school_logos/",)
MEDIA_SIGNING_SALT = "attendsure.private.media.v1"
DEFAULT_MEDIA_SIGNED_URL_TTL_SECONDS = 43200
MAX_MEDIA_SIG_CACHE_ENTRIES = 10000
_MEDIA_SIG_LOCK = threading.Lock()
_MEDIA_SIG_CACHE: dict[tuple[str, str, int], tuple[str, float]] = {}


def _has_alpha_channel(img: Image.Image) -> bool:
    if img.mode in ("RGBA", "LA"):
        return True
    if img.mode == "P" and "transparency" in img.info:
        return True
    return False


def _trim_transparent_padding(img: Image.Image, pad_ratio: float = 0.03) -> Image.Image:
    """Auto-trims empty transparent borders around logos while keeping a clean breathing margin."""
    rgba = img if img.mode == "RGBA" else img.convert("RGBA")
    alpha = rgba.getchannel("A")
    # Treat nearly invisible pixels (alpha <= 8) as empty background
    mask = alpha.point(lambda a: 255 if a > 8 else 0)
    bbox = mask.getbbox()
    if not bbox:
        return rgba
    left, top, right, bottom = bbox
    orig_w, orig_h = rgba.size
    crop_w = right - left
    crop_h = bottom - top
    if crop_w <= 0 or crop_h <= 0:
        return rgba
    if left == 0 and top == 0 and right == orig_w and bottom == orig_h:
        return rgba

    cropped = rgba.crop(bbox)
    pad = max(2, int(round(max(crop_w, crop_h) * pad_ratio)))
    padded = Image.new("RGBA", (crop_w + pad * 2, crop_h + pad * 2), (0, 0, 0, 0))
    padded.paste(cropped, (pad, pad), cropped)
    return padded


def _flatten_rgba_on_white(img: Image.Image) -> Image.Image:
    """Composites transparent images onto crisp white before JPEG encoding (never turns black)."""
    if not _has_alpha_channel(img):
        return img.convert("RGB")
    rgba = img.convert("RGBA")
    white_bg = Image.new("RGB", rgba.size, (255, 255, 255))
    white_bg.paste(rgba, mask=rgba.getchannel("A"))
    return white_bg


def save_base64_logo_to_disk(raw_value: str) -> str | None:
    """Converts validated Base64 logo strings into transparent-safe static files under /media/school_logos/."""
    clean = str(raw_value or "").strip()
    if not clean or clean.lower() in ("none", "null", "undefined"):
        return None

    if clean.startswith(("http://", "https://", "/media/")):
        return clean
    if clean.startswith("school_logos/"):
        return f"/media/{clean}"

    if clean.startswith("data:image") or clean.startswith(("/9j/", "iVBORw0KGgo")):
        try:
            b64_part = clean.split(";base64,", 1)[1] if ";base64," in clean else clean
            raw_bytes = base64.b64decode(b64_part, validate=True)
            if len(raw_bytes) > MAX_IMAGE_BYTES:
                return None

            optimized = validate_and_optimize_image(
                raw_bytes,
                prefix="logo",
                max_dimension=MAX_LOGO_DIMENSION,
                is_logo=True,
            )
            out_bytes = optimized.read()
            ext = getattr(optimized, "name", "logo.png").rsplit(".", 1)[-1].lower()
            digest = hashlib.sha256(out_bytes).hexdigest()[:16]
            target_dir = os.path.join(settings.MEDIA_ROOT, "school_logos")
            os.makedirs(target_dir, exist_ok=True)
            filename = f"logo_{digest}.{ext}"
            full_path = os.path.join(target_dir, filename)
            if not os.path.exists(full_path):
                with open(full_path, "wb") as fh:
                    fh.write(out_bytes)
            return f"/media/school_logos/{filename}"
        except Exception:
            return None
    return None


def _ensure_https_for_tunnel_host(url: str | None) -> str | None:
    if not url:
        return None
    if url.startswith("http://"):
        lower = url.lower()
        if (
            ".trycloudflare.com/" in lower
            or lower.startswith("http://attendsure.app/")
            or lower.startswith("http://www.attendsure.app/")
            or ".attendsure.app/" in lower
        ):
            return "https://" + url[len("http://") :]
    return url


def normalize_media_request_path(raw_path: str | None) -> str | None:
    """Normalizes a relative path under MEDIA_ROOT and rejects path traversal or null bytes."""
    if not raw_path or not isinstance(raw_path, str):
        return None
    if "\x00" in raw_path or "\\" in raw_path:
        return None
    cleaned = raw_path.strip().lstrip("/")
    if not cleaned:
        return None
    normalized = posixpath.normpath(cleaned)
    if normalized in ("", ".", "..") or normalized.startswith("../") or "/../" in f"/{normalized}/":
        return None
    return normalized


def is_public_media_path(rel_path: str | None) -> bool:
    """Only school branding logos are publicly readable before sign-in."""
    normalized = normalize_media_request_path(rel_path)
    if not normalized:
        return False
    return normalized.startswith(PUBLIC_MEDIA_PREFIXES)


def sign_media_path(rel_path: str) -> str:
    """
    Generates a time-limited HMAC signature bound strictly to one relative media path.
    Reuses each signed token for up to half its TTL (capped at 4 hours) so repeated
    API calls return stable URLs and browsers can cache student/teacher photos cleanly.
    """
    normalized = normalize_media_request_path(rel_path)
    if not normalized:
        raise ValueError("Cannot sign an invalid media path.")

    ttl = int(getattr(settings, "MEDIA_SIGNED_URL_TTL_SECONDS", DEFAULT_MEDIA_SIGNED_URL_TTL_SECONDS))
    reuse_window = min(ttl // 2, 14400) if ttl > 5 else 0
    if reuse_window > 0:
        cache_key = (normalized, str(getattr(settings, "SECRET_KEY", "")), ttl)
        now_mono = time.monotonic()
        with _MEDIA_SIG_LOCK:
            cached = _MEDIA_SIG_CACHE.get(cache_key)
            if cached is not None and cached[1] > now_mono:
                return cached[0]
        token = TimestampSigner(salt=MEDIA_SIGNING_SALT).sign(normalized)
        with _MEDIA_SIG_LOCK:
            if len(_MEDIA_SIG_CACHE) >= MAX_MEDIA_SIG_CACHE_ENTRIES:
                _MEDIA_SIG_CACHE.clear()
            _MEDIA_SIG_CACHE[cache_key] = (token, now_mono + reuse_window)
        return token

    signer = TimestampSigner(salt=MEDIA_SIGNING_SALT)
    return signer.sign(normalized)


def verify_media_signature(
    rel_path: str | None,
    signed_token: str | None,
    *,
    max_age: int | None = None,
) -> bool:
    """Verifies that a signed media token is valid, unexpired, and matches `rel_path`."""
    normalized = normalize_media_request_path(rel_path)
    token = str(signed_token or "").strip()
    if not normalized or not token:
        return False
    ttl = (
        int(max_age)
        if max_age is not None
        else int(getattr(settings, "MEDIA_SIGNED_URL_TTL_SECONDS", DEFAULT_MEDIA_SIGNED_URL_TTL_SECONDS))
    )
    signer = TimestampSigner(salt=MEDIA_SIGNING_SALT)
    try:
        unsigned = signer.unsign(token, max_age=ttl)
    except (BadSignature, SignatureExpired):
        return False
    return hmac.compare_digest(unsigned, normalized)


def _extract_media_rel_path_from_url(url_path: str) -> str | None:
    decoded_path = unquote(url_path or "")
    media_url = "/" + str(getattr(settings, "MEDIA_URL", "/media/") or "/media/").strip("/") + "/"
    if decoded_path.startswith(media_url):
        return normalize_media_request_path(decoded_path[len(media_url) :])
    if decoded_path.startswith("/media/"):
        return normalize_media_request_path(decoded_path[len("/media/") :])
    return None


def _is_own_media_url(parts, request=None) -> bool:
    if not parts.netloc:
        return True
    if request is not None:
        try:
            req_host = str(request.get_host() or "").strip().lower()
            if req_host and parts.netloc.lower() == req_host:
                return True
        except Exception:
            pass
    hostname = (parts.hostname or "").strip().lower()
    if not hostname:
        return False
    allowed_hosts = getattr(settings, "ALLOWED_HOSTS", []) or []
    for allowed in allowed_hosts:
        entry = str(allowed or "").strip().lower()
        if not entry:
            continue
        if entry == hostname:
            return True
        if entry.startswith(".") and (hostname == entry[1:] or hostname.endswith(entry)):
            return True
    return False


def _attach_signature_if_private_media(url: str | None, request=None) -> str | None:
    if not url:
        return None
    parts = urlsplit(url)
    if not _is_own_media_url(parts, request=request):
        return url
    rel_path = _extract_media_rel_path_from_url(parts.path)
    if not rel_path or is_public_media_path(rel_path):
        return url
    signed_query = urlencode({"sig": sign_media_path(rel_path)})
    return urlunsplit((parts.scheme, parts.netloc, parts.path, signed_query, ""))


def build_media_url(photo_field, request=None) -> str | None:
    if not photo_field:
        return None
    if isinstance(photo_field, str):
        clean = photo_field.strip()
        if not clean or clean.lower() in ("none", "null", "undefined"):
            return None
        if clean.startswith("data:image") or clean.startswith(("/9j/", "iVBORw0KGgo")):
            disk_rel = save_base64_logo_to_disk(clean)
            if not disk_rel:
                return None
            built = request.build_absolute_uri(disk_rel) if request else disk_rel
            return _attach_signature_if_private_media(_ensure_https_for_tunnel_host(built), request=request)
        if clean.startswith(("http://", "https://")):
            return _attach_signature_if_private_media(_ensure_https_for_tunnel_host(clean), request=request)
        rel = clean if clean.startswith("/") else f"/{clean}"
        built = request.build_absolute_uri(rel) if request else rel
        return _attach_signature_if_private_media(_ensure_https_for_tunnel_host(built), request=request)

    if hasattr(photo_field, "url"):
        try:
            field_name = str(getattr(photo_field, "name", "") or "").strip()
            storage = getattr(photo_field, "storage", None)
            if field_name and storage is not None and not storage.exists(field_name):
                return None
            built = request.build_absolute_uri(photo_field.url) if request else photo_field.url
            return _attach_signature_if_private_media(_ensure_https_for_tunnel_host(built), request=request)
        except (ValueError, OSError):
            return None
    return None


def validate_and_optimize_image(
    raw_bytes: bytes,
    prefix: str = "photo",
    max_dimension: int = MAX_IMAGE_DIMENSION,
    is_logo: bool = False,
) -> ContentFile:
    """
    Verifies real image magic bytes via Pillow, restricts uploads to JPEG/PNG/WEBP <= 2 MB,
    auto-trims transparent padding and preserves RGBA transparency for logos, and generates
    safe random UUID filenames.
    """
    if len(raw_bytes) > MAX_IMAGE_BYTES:
        raise serializers.ValidationError("Image exceeds the 2 MB maximum size.")

    try:
        with Image.open(io.BytesIO(raw_bytes)) as probe:
            detected_format = (probe.format or "").upper()
            if detected_format not in ALLOWED_PIL_FORMATS:
                raise serializers.ValidationError("Only JPEG, PNG, and WEBP image files are allowed.")
            probe_w, probe_h = probe.size
            if (
                probe_w <= 0
                or probe_h <= 0
                or probe_w > MAX_IMAGE_SIDE_PIXELS
                or probe_h > MAX_IMAGE_SIDE_PIXELS
                or (probe_w * probe_h) > MAX_IMAGE_PIXELS
            ):
                raise serializers.ValidationError(
                    "Image dimensions are too large. Please upload a smaller image (max 6000x6000 / 16 MP)."
                )
            probe.verify()

        with Image.open(io.BytesIO(raw_bytes)) as img:
            has_alpha = _has_alpha_channel(img)
            if has_alpha:
                img = img.convert("RGBA")
                if is_logo:
                    img = _trim_transparent_padding(img)
            elif is_logo and detected_format in ("PNG", "WEBP"):
                img = img.convert("RGBA")

            if max(img.size) > max_dimension:
                img.thumbnail((max_dimension, max_dimension), Image.Resampling.LANCZOS)

            buffer = io.BytesIO()
            if is_logo:
                if has_alpha or detected_format in ("PNG", "WEBP"):
                    if img.mode not in ("RGB", "RGBA"):
                        img = img.convert("RGBA" if has_alpha else "RGB")
                    img.save(buffer, format="PNG", optimize=True)
                    ext = "png"
                else:
                    rgb = _flatten_rgba_on_white(img)
                    rgb.save(buffer, format="JPEG", quality=90, optimize=True)
                    ext = "jpg"
            elif detected_format == "WEBP":
                img.save(buffer, format="WEBP", quality=82)
                ext = "webp"
            elif has_alpha or detected_format == "PNG":
                if img.mode not in ("RGB", "RGBA"):
                    img = img.convert("RGBA" if has_alpha else "RGB")
                img.save(buffer, format="PNG", optimize=True)
                ext = "png"
            else:
                rgb = _flatten_rgba_on_white(img)
                rgb.save(buffer, format="JPEG", quality=82, optimize=True)
                ext = "jpg"

            safe_prefix = "".join(ch for ch in prefix if ch.isalnum() or ch == "_")[:20] or "img"
            return ContentFile(buffer.getvalue(), name=f"{safe_prefix}_{uuid.uuid4().hex}.{ext}")
    except serializers.ValidationError:
        raise
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError, SyntaxError, ValueError) as exc:
        raise serializers.ValidationError("Invalid or corrupted image file.") from exc


def decode_uploaded_image(
    data,
    prefix: str = "upload",
    max_dimension: int = MAX_IMAGE_DIMENSION,
    is_logo: bool = False,
):
    if data in (None, "", "null", "undefined"):
        return None
    if hasattr(data, "read"):
        raw_bytes = data.read(MAX_IMAGE_BYTES + 1)
        try:
            data.seek(0)
        except Exception:
            pass
        return validate_and_optimize_image(
            raw_bytes, prefix=prefix, max_dimension=max_dimension, is_logo=is_logo
        )
    if isinstance(data, str):
        clean = data.strip()
        if clean.startswith("data:image") and ";base64," in clean:
            _, b64_part = clean.split(";base64,", 1)
            try:
                raw_bytes = base64.b64decode(b64_part, validate=True)
            except Exception as exc:
                raise serializers.ValidationError("Invalid Base64 image data.") from exc
            return validate_and_optimize_image(
                raw_bytes, prefix=prefix, max_dimension=max_dimension, is_logo=is_logo
            )
    return serializers.SkipField()


class FlexibleImageField(serializers.Field):
    def to_representation(self, value):
        return build_media_url(value, self.context.get("request"))

    def to_internal_value(self, data):
        result = decode_uploaded_image(data, prefix="photo", max_dimension=MAX_IMAGE_DIMENSION)
        if isinstance(result, serializers.SkipField):
            raise result
        return result


def persist_school_logo_file(file_obj) -> tuple[str, str]:
    """
    Writes a validated school logo ContentFile to MEDIA_ROOT/school_logos/ and returns
    (public_media_url, absolute_disk_path). Called only during serializer create/update
    so failed validations never leave orphaned files on disk.
    """
    if hasattr(file_obj, "seek"):
        try:
            file_obj.seek(0)
        except Exception:
            pass
    raw_bytes = file_obj.read()
    ext = getattr(file_obj, "name", "logo.png").rsplit(".", 1)[-1].lower()
    if ext not in {"png", "jpg", "jpeg", "webp"}:
        ext = "png"
    target_dir = os.path.join(settings.MEDIA_ROOT, "school_logos")
    os.makedirs(target_dir, exist_ok=True)
    filename = f"logo_{uuid.uuid4().hex}.{ext}"
    full_path = os.path.join(target_dir, filename)
    with open(full_path, "wb") as fh:
        fh.write(raw_bytes)
    return f"/media/school_logos/{filename}", full_path


class SchoolLogoField(serializers.Field):
    def to_representation(self, value):
        return build_media_url(value, self.context.get("request"))

    def to_internal_value(self, data):
        file_obj = decode_uploaded_image(
            data, prefix="logo", max_dimension=MAX_LOGO_DIMENSION, is_logo=True
        )
        if isinstance(file_obj, serializers.SkipField):
            raise file_obj
        return file_obj
