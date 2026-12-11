# AttendSure Backend - Shared ReportLab PDF Layout, Header & Signatory Helpers
# File: D:\AttendSure_V3\backend\apps\reports\exports\pdf_base.py

from __future__ import annotations

import base64
import io
import re
import threading
from collections import OrderedDict
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlparse
from xml.sax.saxutils import escape as xml_escape

from django.conf import settings
from django.http import HttpResponse
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_LEFT, TA_RIGHT
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.lib.utils import ImageReader, simpleSplit
from reportlab.pdfgen import canvas as rl_canvas
from reportlab.platypus import (
    Image as RLImage,
    KeepTogether,
    Paragraph,
    Spacer,
    Table,
    TableStyle,
)

try:
    from PIL import Image as PILImage
except Exception:  # pragma: no cover - Pillow is standard in Django installs
    PILImage = None

SAFE_FILENAME_RE = re.compile(r"[^A-Za-z0-9._-]+")
NAVY_HEX = "#004B87"
SLATE_BG_HEX = "#F1F5F9"
BORDER_HEX = "#CBD5E1"

_XML_CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_STRIPE_BG_HEX = "#F8FAFC"
_DANGER_HEX = "#B91C1C"
_DANGER_BG_HEX = "#FEF2F2"
_WARNING_HEX = "#B45309"
_WARNING_BG_HEX = "#FFFBEB"
_SUCCESS_HEX = "#047857"
_SUCCESS_BG_HEX = "#ECFDF5"
_INFO_HEX = "#0369A1"


def safe_download_filename(raw_name: str, ext: str) -> str:
    clean = SAFE_FILENAME_RE.sub("_", str(raw_name or "AttendSure_Report")).strip("._-")
    clean = clean[:96] or "AttendSure_Report"
    ext_clean = re.sub(r"[^a-z0-9]+", "", str(ext or "").lower())
    return f"{clean}.{ext_clean}" if ext_clean else clean


def build_file_response(data: bytes | str, content_type: str, filename: str) -> HttpResponse:
    resp = HttpResponse(data, content_type=content_type)
    resp["Content-Disposition"] = f'attachment; filename="{filename}"'
    resp["X-Content-Type-Options"] = "nosniff"
    resp["Cache-Control"] = "no-store"
    return resp


_DATA_IMAGE_URI_RE = re.compile(
    r"^data:image/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$",
    re.IGNORECASE,
)
_EXT_TO_MIME = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
}


def _resolve_local_logo_path(logo_url_or_path: str | None) -> Path | None:
    """Safely resolve a school logo inside MEDIA_ROOT (blocks path traversal / external URLs)."""
    if not logo_url_or_path or not isinstance(logo_url_or_path, str):
        return None
    raw = logo_url_or_path.strip()
    if not raw or raw.startswith("data:"):
        return None

    media_root = Path(settings.MEDIA_ROOT).resolve()
    media_url = str(getattr(settings, "MEDIA_URL", "/media/") or "/media/").strip()

    rel_part = unquote(urlparse(raw).path or "")

    if rel_part.startswith(media_url):
        rel_part = rel_part[len(media_url) :]
    elif rel_part.startswith("/media/"):
        rel_part = rel_part[len("/media/") :]
    rel_part = rel_part.lstrip("/\\")
    if not rel_part or ".." in rel_part:
        return None

    candidate = (media_root / rel_part).resolve()
    try:
        candidate.relative_to(media_root)
    except ValueError:
        return None
    if candidate.is_file() and candidate.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp"}:
        return candidate
    return None


def _resolve_dmos_logos(school: dict[str, Any] | None) -> tuple[Path | None, Path | None, Path | None]:
    """Canonical DepEd DMOS 3-logo resolution: (header_left, header_right, footer_school_emblem)."""
    meta = school or {}
    left_path = (
        _resolve_local_logo_path(meta.get("left_logo"))
        or _resolve_local_logo_path(meta.get("school_logo"))
    )
    right_path = _resolve_local_logo_path(meta.get("right_logo"))
    footer_path = _resolve_local_logo_path(meta.get("school_logo"))
    return left_path, right_path, footer_path


_ASSET_CACHE_LOCK = threading.RLock()
_DATA_URI_LRU_MAX = 1024
_PDF_IMAGE_LRU_MAX = 512
_DATA_URI_CACHE: OrderedDict[tuple[str, int, int, int], str] = OrderedDict()
_PDF_IMAGE_CACHE: OrderedDict[tuple[str, int, int, int], tuple[bytes, int, int, ImageReader]] = OrderedDict()
_CACHED_PDF_STYLES: dict[str, ParagraphStyle] | None = None
_PDF_STYLES_LOCK = threading.Lock()


def clear_export_asset_caches() -> None:
    """Clears in-memory logo data-URI, ReportLab image, and QR SVG LRU caches."""
    with _ASSET_CACHE_LOCK:
        _DATA_URI_CACHE.clear()
        _PDF_IMAGE_CACHE.clear()
    try:
        from ..printables import clear_qr_svg_cache

        clear_qr_svg_cache()
    except Exception:
        pass


def _lru_get(store: OrderedDict, key):
    with _ASSET_CACHE_LOCK:
        val = store.get(key)
        if val is not None:
            store.move_to_end(key)
        return val


def _lru_put(store: OrderedDict, key, val, max_size: int) -> None:
    with _ASSET_CACHE_LOCK:
        store[key] = val
        store.move_to_end(key)
        while len(store) > max_size:
            store.popitem(last=False)


def _load_optimized_image_bytes(
    local_path: Path,
    *,
    max_dim: int = 240,
) -> tuple[bytes, str, int, int] | None:
    """
    Read a local image and downscale ONLY if wider/taller than max_dim.
    Preserves RGBA transparency as PNG and keeps already-small images byte-identical.
    Returns (bytes, mime_type, width, height).
    """
    raw_bytes = local_path.read_bytes()
    if not raw_bytes or len(raw_bytes) > 5 * 1024 * 1024:
        return None

    suffix = local_path.suffix.lower()
    orig_mime = _EXT_TO_MIME.get(suffix, "image/png")

    if PILImage is None:
        return raw_bytes, orig_mime, 0, 0

    try:
        with PILImage.open(io.BytesIO(raw_bytes)) as img:
            orig_w, orig_h = img.size
            if orig_w <= max_dim and orig_h <= max_dim:
                return raw_bytes, orig_mime, orig_w, orig_h

            # Let libjpeg decode directly at a reduced scale in C before thumbnailing
            if suffix in (".jpg", ".jpeg"):
                try:
                    img.draft("RGB", (max_dim * 2, max_dim * 2))
                except Exception:
                    pass

            resampling = getattr(PILImage, "Resampling", PILImage).BILINEAR
            img.thumbnail((max_dim, max_dim), resampling)
            out_w, out_h = img.size
            out_buf = io.BytesIO()
            has_alpha = (
                img.mode in ("RGBA", "LA")
                or (img.mode == "P" and "transparency" in img.info)
            )
            if suffix in (".jpg", ".jpeg") and not has_alpha:
                out_img = img if img.mode == "RGB" else img.convert("RGB")
                out_img.save(out_buf, format="JPEG", quality=84)
                return out_buf.getvalue(), "image/jpeg", out_w, out_h

            out_img = (
                img
                if img.mode in ("RGBA", "RGB")
                else img.convert("RGBA" if has_alpha else "RGB")
            )
            out_img.save(out_buf, format="PNG", compress_level=3)
            return out_buf.getvalue(), "image/png", out_w, out_h
    except Exception:
        return raw_bytes, orig_mime, 0, 0


def get_cached_pdf_image_payload(
    local_path: Path | None,
    *,
    max_dim: int = 260,
) -> tuple[bytes, int, int, ImageReader] | None:
    """Return cached (image_bytes, width, height, ImageReader) keyed by path + mtime_ns + size."""
    if not local_path:
        return None
    try:
        st = local_path.stat()
    except OSError:
        return None

    cache_key = (str(local_path), st.st_mtime_ns, st.st_size, max_dim)
    cached = _lru_get(_PDF_IMAGE_CACHE, cache_key)
    if cached is not None:
        return cached

    loaded = _load_optimized_image_bytes(local_path, max_dim=max_dim)
    if not loaded:
        return None
    img_bytes, _mime, img_w, img_h = loaded
    try:
        reader = ImageReader(io.BytesIO(img_bytes))
        if img_w <= 0 or img_h <= 0:
            img_w, img_h = reader.getSize()
    except Exception:
        return None

    payload = (img_bytes, int(img_w), int(img_h), reader)
    _lru_put(_PDF_IMAGE_CACHE, cache_key, payload, _PDF_IMAGE_LRU_MAX)
    return payload


def make_cached_rl_image(
    path: Path | None,
    max_w: float,
    max_h: float,
    *,
    max_dim: int = 260,
):
    """Build a ReportLab Image flowable from the in-memory resized image cache (zero repeat disk I/O)."""
    payload = get_cached_pdf_image_payload(path, max_dim=max_dim)
    if not payload:
        return ""
    img_bytes, img_w, img_h, _reader = payload
    try:
        if img_w > 0 and img_h > 0:
            scale = min(max_w / float(img_w), max_h / float(img_h))
            return RLImage(
                io.BytesIO(img_bytes),
                width=max(1.0, img_w * scale),
                height=max(1.0, img_h * scale),
            )
        img = RLImage(io.BytesIO(img_bytes))
        img._restrictSize(max_w, max_h)
        return img
    except Exception:
        return ""


def logo_to_data_uri(logo_url_or_path: str | None, *, max_dim: int = 240) -> str:
    """Convert a local MEDIA_ROOT image to an offline-safe base64 data URI with mtime-keyed LRU caching."""
    if not logo_url_or_path or not isinstance(logo_url_or_path, str):
        return ""
    raw = logo_url_or_path.strip()
    if _DATA_IMAGE_URI_RE.match(raw):
        return raw
    local_path = _resolve_local_logo_path(raw)
    if not local_path:
        return ""
    try:
        st = local_path.stat()
    except OSError:
        return ""

    cache_key = (str(local_path), st.st_mtime_ns, st.st_size, max_dim)
    cached = _lru_get(_DATA_URI_CACHE, cache_key)
    if cached is not None:
        return cached

    try:
        loaded = _load_optimized_image_bytes(local_path, max_dim=max_dim)
        if not loaded:
            return ""
        img_bytes, mime, _w, _h = loaded
        b64 = base64.b64encode(img_bytes).decode("ascii")
        uri = f"data:{mime};base64,{b64}"
        _lru_put(_DATA_URI_CACHE, cache_key, uri, _DATA_URI_LRU_MAX)
        return uri
    except Exception:
        return ""


def resolve_dmos_logo_data_uris(school: Any | None, *, max_dim: int = 160) -> dict[str, str]:
    """Return canonical DMOS 3-logo offline-safe base64 data URIs: left, right, footer."""
    if school is None:
        return {"left": "", "right": "", "footer": ""}
    if isinstance(school, dict):
        raw_left = school.get("left_logo")
        raw_right = school.get("right_logo")
        raw_school = school.get("school_logo")
    else:
        raw_left = getattr(school, "left_logo", None)
        raw_right = getattr(school, "right_logo", None)
        raw_school = getattr(school, "school_logo", None)

    left_uri = logo_to_data_uri(str(raw_left) if raw_left else None, max_dim=max_dim) or logo_to_data_uri(
        str(raw_school) if raw_school else None, max_dim=max_dim
    )
    right_uri = logo_to_data_uri(str(raw_right) if raw_right else None, max_dim=max_dim)
    footer_uri = logo_to_data_uri(str(raw_school) if raw_school else None, max_dim=max_dim)
    return {
        "left": left_uri,
        "right": right_uri,
        "footer": footer_uri,
    }


def _make_pdf_styles() -> dict[str, ParagraphStyle]:
    global _CACHED_PDF_STYLES
    if _CACHED_PDF_STYLES is not None:
        return _CACHED_PDF_STYLES
    with _PDF_STYLES_LOCK:
        if _CACHED_PDF_STYLES is not None:
            return _CACHED_PDF_STYLES
        base = getSampleStyleSheet()
        _CACHED_PDF_STYLES = {
            "republic": ParagraphStyle(
                "Republic",
                parent=base["Normal"],
                fontName="Helvetica-Bold",
                fontSize=8.5,
                leading=10.5,
                alignment=TA_CENTER,
                textColor=colors.HexColor("#1E293B"),
            ),
            "deped": ParagraphStyle(
                "DepEd",
                parent=base["Normal"],
                fontName="Helvetica-Bold",
                fontSize=12,
                leading=14,
                alignment=TA_CENTER,
                textColor=colors.HexColor("#004B87"),
            ),
            "meta_center": ParagraphStyle(
                "MetaCenter",
                parent=base["Normal"],
                fontName="Helvetica",
                fontSize=8,
                leading=10,
                alignment=TA_CENTER,
                textColor=colors.HexColor("#334155"),
            ),
            "school_name": ParagraphStyle(
                "SchoolName",
                parent=base["Normal"],
                fontName="Helvetica-Bold",
                fontSize=10,
                leading=12.5,
                alignment=TA_CENTER,
                textColor=colors.HexColor("#0F172A"),
            ),
            "doc_title": ParagraphStyle(
                "DocTitle",
                parent=base["Normal"],
                fontName="Helvetica-Bold",
                fontSize=10.5,
                leading=13,
                alignment=TA_CENTER,
                textColor=colors.HexColor("#FFFFFF"),
            ),
            "section_heading": ParagraphStyle(
                "SectionHeading",
                parent=base["Normal"],
                fontName="Helvetica-Bold",
                fontSize=9,
                leading=11.5,
                alignment=TA_LEFT,
                textColor=colors.HexColor("#004B87"),
            ),
            "cell": ParagraphStyle(
                "Cell",
                parent=base["Normal"],
                fontName="Helvetica",
                fontSize=7.6,
                leading=9.5,
                alignment=TA_LEFT,
                textColor=colors.HexColor("#0F172A"),
            ),
            "cell_bold": ParagraphStyle(
                "CellBold",
                parent=base["Normal"],
                fontName="Helvetica-Bold",
                fontSize=7.6,
                leading=9.5,
                alignment=TA_LEFT,
                textColor=colors.HexColor("#0F172A"),
            ),
            "cell_center": ParagraphStyle(
                "CellCenter",
                parent=base["Normal"],
                fontName="Helvetica",
                fontSize=7.6,
                leading=9.5,
                alignment=TA_CENTER,
                textColor=colors.HexColor("#0F172A"),
            ),
            "th": ParagraphStyle(
                "TH",
                parent=base["Normal"],
                fontName="Helvetica-Bold",
                fontSize=7.5,
                leading=9.2,
                alignment=TA_LEFT,
                textColor=colors.white,
            ),
            "th_center": ParagraphStyle(
                "THCenter",
                parent=base["Normal"],
                fontName="Helvetica-Bold",
                fontSize=7.5,
                leading=9.2,
                alignment=TA_CENTER,
                textColor=colors.white,
            ),
            "foot": ParagraphStyle(
                "Foot",
                parent=base["Normal"],
                fontName="Helvetica",
                fontSize=7.2,
                leading=9,
                alignment=TA_RIGHT,
                textColor=colors.HexColor("#475569"),
            ),
        }
        return _CACHED_PDF_STYLES


def _p(text: Any, style: ParagraphStyle) -> Paragraph:
    return Paragraph(_safe_pdf_text(text), style)


def _append_deped_header(
    story: list[Any],
    styles: dict[str, ParagraphStyle],
    school: dict[str, Any],
    doc_title: str,
    subtitle: str,
    content_width: float,
) -> None:
    left_logo_path, right_logo_path, _ = _resolve_dmos_logos(school)

    def _make_logo(path: Path | None, max_w: float, max_h: float):
        return make_cached_rl_image(path, max_w, max_h, max_dim=260)

    center_lines = [
        _p("Republic of the Philippines", styles["republic"]),
        _p("Department of Education", styles["deped"]),
    ]
    region_div = " • ".join(
        p
        for p in (
            str(school.get("region") or "").strip(),
            str(school.get("division") or "").strip(),
        )
        if p
    )
    if region_div:
        center_lines.append(_p(region_div, styles["meta_center"]))
    school_name = str(school.get("school_name") or "DepEd Public High School").strip()
    center_lines.append(_p(school_name, styles["school_name"]))

    id_sy = " | ".join(
        p
        for p in (
            f"School ID: {school.get('school_id')}" if school.get("school_id") else "",
            subtitle,
        )
        if p
    )
    if id_sy:
        center_lines.append(_p(id_sy, styles["meta_center"]))

    left_col_w = 0.85 * inch
    right_col_w = 1.05 * inch
    header_table = Table(
        [
            [
                _make_logo(left_logo_path, 0.72 * inch, 0.68 * inch),
                center_lines,
                _make_logo(right_logo_path, 0.96 * inch, 0.62 * inch),
            ]
        ],
        colWidths=[left_col_w, content_width - left_col_w - right_col_w, right_col_w],
    )
    header_table.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("ALIGN", (0, 0), (0, 0), "LEFT"),
                ("ALIGN", (2, 0), (2, 0), "RIGHT"),
                ("LEFTPADDING", (0, 0), (-1, -1), 2),
                ("RIGHTPADDING", (0, 0), (-1, -1), 2),
                ("TOPPADDING", (0, 0), (-1, -1), 0),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
            ]
        )
    )
    story.append(header_table)

    banner = Table([[_p(doc_title, styles["doc_title"])]], colWidths=[content_width])
    banner.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor(NAVY_HEX)),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                ("LEFTPADDING", (0, 0), (-1, -1), 8),
                ("RIGHTPADDING", (0, 0), (-1, -1), 8),
            ]
        )
    )
    story.append(banner)
    story.append(Spacer(1, 8))


def _append_signatory_block(
    story: list[Any],
    styles: dict[str, ParagraphStyle],
    signatories: dict[str, Any],
    generated_at: str,
    reference_code: str,
    content_width: float,
) -> None:
    prep_name = str(signatories.get("prepared_by_name") or "").strip() or "______________________________"
    prep_title = str(signatories.get("prepared_by_title") or "Homeroom Adviser").strip()
    app_name = str(signatories.get("approved_by_name") or "").strip() or "______________________________"
    app_title = str(signatories.get("approved_by_title") or "School Principal").strip()

    sig_table = Table(
        [
            [_p("Prepared / Verified by:", styles["cell"]), _p("Noted / Approved by:", styles["cell"])],
            [Spacer(1, 18), Spacer(1, 18)],
            [
                _p(prep_name.upper() if "_" not in prep_name else prep_name, styles["cell_bold"]),
                _p(app_name.upper() if "_" not in app_name else app_name, styles["cell_bold"]),
            ],
            [_p(prep_title, styles["cell"]), _p(app_title, styles["cell"])],
        ],
        colWidths=[content_width * 0.5, content_width * 0.5],
    )
    sig_table.setStyle(
        TableStyle(
            [
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                ("TOPPADDING", (0, 0), (-1, -1), 2),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
            ]
        )
    )
    story.append(Spacer(1, 12))
    story.append(sig_table)
    story.append(Spacer(1, 8))
    foot_txt = f"Date Printed: {generated_at}"
    if reference_code:
        foot_txt += f"  |  Ref: {reference_code}"
    story.append(_p(foot_txt, styles["foot"]))


def _safe_pdf_text(text: Any) -> str:
    """Strip unsafe XML control bytes and escape XML/HTML characters for ReportLab Paragraph."""
    cleaned = _XML_CTRL_RE.sub("", str(text if text is not None else ""))
    return xml_escape(cleaned)


_FAST_PLAIN_CELL_RE = re.compile(r"^[A-Za-z0-9._:/%+\-\s,()']+$")


def _p_safe(text: Any, style: ParagraphStyle) -> Paragraph:
    return Paragraph(_safe_pdf_text(text), style)


def _fast_pdf_cell(
    value: Any,
    style: ParagraphStyle,
    *,
    max_plain_len: int = 18,
    col_width: float | None = None,
) -> str | Paragraph:
    """
    Fast-path ReportLab table cell builder: keeps ASCII values as plain strings (wrapping long
    multi-word cells via simpleSplit into native multi-line strings when col_width is supplied,
    ~8-10x faster than constructing XML Paragraph trees) while falling back to Paragraph for
    non-ASCII text or unbroken wide tokens.
    """
    if value is None or value == "":
        return ""
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return str(value)
    cleaned = _XML_CTRL_RE.sub("", str(value))
    if not cleaned:
        return ""
    if _FAST_PLAIN_CELL_RE.match(cleaned):
        has_nl = "\n" in cleaned or "\r" in cleaned
        if not has_nl and len(cleaned) <= max_plain_len:
            return cleaned
        if col_width is not None and col_width > 10.0:
            lines: list[str] = []
            for raw_line in cleaned.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
                if not raw_line:
                    lines.append("")
                else:
                    lines.extend(simpleSplit(raw_line, style.fontName, style.fontSize, col_width))
            # Fall back to Paragraph only if an unbroken token exceeds column width
            unbroken_cap = max(max_plain_len + 8, 28)
            if lines and all(len(ln) <= unbroken_cap for ln in lines):
                return "\n".join(lines)
    return Paragraph(xml_escape(cleaned), style)


def _p_safe_colored_bold(text: Any, style: ParagraphStyle, hex_color: str) -> Paragraph:
    return Paragraph(f'<font color="{hex_color}"><b>{_safe_pdf_text(text)}</b></font>', style)


def _p_safe_two_lines(primary: Any, secondary: Any, style: ParagraphStyle) -> Paragraph:
    p1 = _safe_pdf_text(primary)
    p2 = _safe_pdf_text(secondary)
    if p2:
        return Paragraph(f'<b>{p1}</b><br/><font size="6.7" color="#475569">{p2}</font>', style)
    return Paragraph(f"<b>{p1}</b>", style)


_FOOTER_BORDER_COLOR = colors.HexColor(BORDER_HEX)
_FOOTER_TEXT_COLOR = colors.HexColor("#475569")


class _NumberedCanvas(rl_canvas.Canvas):
    """ReportLab canvas subclass that stamps DMOS bottom-left school logo, contact info, footer text, and 'Page X of Y'."""

    def __init__(
        self,
        *args,
        footer_left: str = "",
        school: dict[str, Any] | None = None,
        **kwargs,
    ):
        super().__init__(*args, **kwargs)
        self._saved_page_states: list[dict[str, Any]] = []
        self._footer_left = _XML_CTRL_RE.sub("", str(footer_left or "")).strip()
        self._school = school or {}
        _, _, self._footer_logo_path = _resolve_dmos_logos(self._school)
        self._footer_logo_payload = (
            get_cached_pdf_image_payload(self._footer_logo_path, max_dim=160)
            if self._footer_logo_path
            else None
        )
        contact_parts = [
            str(self._school.get("school_address") or "").strip(),
            f"Contact: {self._school.get('school_contact')}"
            if str(self._school.get("school_contact") or "").strip()
            else "",
            f"Email: {self._school.get('school_email')}"
            if str(self._school.get("school_email") or "").strip()
            else "",
        ]
        self._contact_line = _XML_CTRL_RE.sub(
            "", "  |  ".join(p for p in contact_parts if p)
        ).strip()

    def showPage(self):
        self._saved_page_states.append(dict(self.__dict__))
        self._startPage()

    def save(self):
        total_pages = max(1, len(self._saved_page_states))
        for state in self._saved_page_states:
            self.__dict__.update(state)
            self._draw_page_footer(total_pages)
            super().showPage()
        super().save()

    def _draw_page_footer(self, total_pages: int) -> None:
        page_width, _ = self._pagesize
        margin_x = 0.4 * inch
        self.saveState()
        self.setStrokeColor(_FOOTER_BORDER_COLOR)
        self.setLineWidth(0.5)
        self.line(margin_x, 0.48 * inch, page_width - margin_x, 0.48 * inch)

        text_x = margin_x
        if self._footer_logo_payload:
            try:
                logo_size = 0.28 * inch
                self.drawImage(
                    self._footer_logo_payload[3],
                    margin_x,
                    0.15 * inch,
                    width=logo_size,
                    height=logo_size,
                    preserveAspectRatio=True,
                    mask="auto",
                )
                text_x = margin_x + logo_size + 6
            except Exception:
                text_x = margin_x

        contact_line = self._contact_line
        self.setFillColor(_FOOTER_TEXT_COLOR)
        if contact_line and self._footer_left:
            self.setFont("Helvetica-Bold", 6.8)
            self.drawString(text_x, 0.31 * inch, contact_line[:115])
            self.setFont("Helvetica", 6.8)
            self.drawString(text_x, 0.19 * inch, self._footer_left[:115])
        elif self._footer_left or contact_line:
            self.setFont("Helvetica", 7.2)
            self.drawString(text_x, 0.26 * inch, (self._footer_left or contact_line)[:120])

        self.setFont("Helvetica", 7.2)
        self.drawRightString(
            page_width - margin_x,
            0.26 * inch,
            f"Page {self._pageNumber} of {total_pages}",
        )
        self.restoreState()


def build_dmos_canvas_maker(school: dict[str, Any] | None, footer_left: str = ""):
    """Factory returning a ReportLab canvasmaker with canonical DMOS footer & page numbers."""
    return lambda *a, **kw: _NumberedCanvas(
        *a, footer_left=footer_left, school=school, **kw
    )


def _school_header_subtitle(school: dict[str, Any]) -> str:
    parts = [
        str(school.get("district") or "").strip(),
        str(school.get("school_address") or "").strip(),
    ]
    return " • ".join(p for p in parts if p)


def _append_report_signatory_block(
    story: list[Any],
    styles: dict[str, ParagraphStyle],
    signatories: dict[str, Any],
    content_width: float,
) -> None:
    prep_name = str(signatories.get("prepared_by_name") or "").strip()
    prep_title = str(signatories.get("prepared_by_title") or "Teacher / Adviser").strip()
    app_name = str(signatories.get("approved_by_name") or "").strip()
    app_title = str(signatories.get("approved_by_title") or "School Principal").strip()

    prep_display = prep_name.upper() if prep_name else "______________________________"
    app_display = app_name.upper() if app_name else "______________________________"

    sig_table = Table(
        [
            [_p_safe("Prepared by:", styles["cell"]), _p_safe("Noted by:", styles["cell"])],
            [Spacer(1, 20), Spacer(1, 20)],
            [
                _p_safe(prep_display, styles["cell_bold"]),
                _p_safe(app_display, styles["cell_bold"]),
            ],
            [_p_safe(prep_title, styles["cell"]), _p_safe(app_title, styles["cell"])],
        ],
        colWidths=[content_width * 0.5, content_width * 0.5],
    )
    sig_table.setStyle(
        TableStyle(
            [
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                ("TOPPADDING", (0, 0), (-1, -1), 2),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
                ("LINEABOVE", (0, 2), (0, 2), 0.5, colors.HexColor("#94A3B8")),
                ("LINEABOVE", (1, 2), (1, 2), 0.5, colors.HexColor("#94A3B8")),
            ]
        )
    )
    story.append(KeepTogether([Spacer(1, 14), sig_table]))
