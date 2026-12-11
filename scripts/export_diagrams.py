# AttendSure Scripts - High-Resolution Manuscript Diagram Exporter (PNG + SVG)
# File: D:\AttendSure\scripts\export_diagrams.py

"""
AttendSure: Geofencing System for Attendance and Loafing Monitoring
Extracts all Mermaid diagrams from docs/SYSTEM_DIAGRAMS_MANUSCRIPT.md and renders each
figure as a crisp, publication-grade 300-DPI PNG and standalone vector SVG inside
docs/diagrams/ for direct insertion into a Capstone Manuscript (Word, Google Docs, LaTeX).

Usage:
    .\\backend\\venv\\Scripts\\python.exe .\\scripts\\export_diagrams.py
"""

from __future__ import annotations

import argparse
import functools
import html
import http.server
import json
import os
import re
import shutil
import socketserver
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

from PIL import Image, ImageChops

PROJECT_ROOT = Path(__file__).resolve().parent.parent
MANUSCRIPT_MD = PROJECT_ROOT / "docs" / "SYSTEM_DIAGRAMS_MANUSCRIPT.md"
OUT_DIR = PROJECT_ROOT / "docs" / "diagrams"

FIGURE_SLUGS = [
    "fig01_system_architecture",
    "fig02_entity_relationship_erd",
    "fig03_use_case_diagram",
    "fig04_dfd_level0_context",
    "fig05_dfd_level1_detailed",
    "fig06_flowchart_student_qr",
    "fig07_flowchart_teacher_geofence",
    "fig08_sequence_dual_access",
    "fig09_deployment_topology",
    "fig10_id_and_reporting_pipeline",
]


def find_chromium_binary() -> Path:
    candidates = [
        # Windows
        Path(os.environ.get("PROGRAMFILES", r"C:\Program Files")) / "Google" / "Chrome" / "Application" / "chrome.exe",
        Path(os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)")) / "Google" / "Chrome" / "Application" / "chrome.exe",
        Path(os.environ.get("LOCALAPPDATA", "")) / "Google" / "Chrome" / "Application" / "chrome.exe",
        Path(os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)")) / "Microsoft" / "Edge" / "Application" / "msedge.exe",
        Path(os.environ.get("PROGRAMFILES", r"C:\Program Files")) / "Microsoft" / "Edge" / "Application" / "msedge.exe",
        # macOS
        Path("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
        Path("/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"),
        Path("/Applications/Chromium.app/Contents/MacOS/Chromium"),
        Path.home() / "Applications" / "Google Chrome.app" / "Contents" / "MacOS" / "Google Chrome",
    ]
    for p in candidates:
        if p.is_file():
            return p
    for name in ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "chrome", "msedge", "microsoft-edge"):
        found = shutil.which(name)
        if found:
            return Path(found)
    raise FileNotFoundError("Google Chrome or Microsoft Edge is required to render manuscript diagrams.")


def extract_figures(md_text: str) -> list[tuple[str, str, str]]:
    """Return list of (slug, title, mermaid_code) from SYSTEM_DIAGRAMS_MANUSCRIPT.md."""
    pattern = re.compile(
        r"^##\s+(Figure\s+\d+\s+—[^\r\n]+)[\s\S]*?```mermaid\s*\r?\n([\s\S]*?)\r?\n```",
        re.MULTILINE,
    )
    results: list[tuple[str, str, str]] = []
    for idx, m in enumerate(pattern.finditer(md_text)):
        title = m.group(1).strip()
        code = m.group(2).strip()
        slug = FIGURE_SLUGS[idx] if idx < len(FIGURE_SLUGS) else f"fig{idx + 1:02d}_diagram"
        results.append((slug, title, code))
    return results


def resolve_system_version() -> str:
    """Resolve the active semantic AttendSure release version (Git tag -> web/package.json -> 1.0.0)."""
    try:
        proc = subprocess.run(
            ["git", "-C", str(PROJECT_ROOT), "describe", "--tags", "--abbrev=0"],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        tag = (proc.stdout or "").strip().lstrip("vV")
        if re.match(r"^\d+\.\d+\.\d+$", tag):
            return tag
    except Exception:
        pass
    for pkg_path in (PROJECT_ROOT / "web" / "package.json", PROJECT_ROOT / "mobile" / "package.json"):
        if pkg_path.is_file():
            try:
                ver = str(json.loads(pkg_path.read_text(encoding="utf-8")).get("version") or "").strip()
                if re.match(r"^\d+\.\d+\.\d+$", ver):
                    return ver
            except Exception:
                pass
    return "1.0.0"


def build_diagram_html(title: str, mermaid_code: str, version: str = "1.0.0") -> str:
    safe_title = html.escape(title)
    safe_version = html.escape(version)
    normalized = mermaid_code.replace("\\n", "<br/>")
    code_json = json.dumps(normalized).replace("</", "<\\/")
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>{safe_title}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&family=Plus+Jakarta+Sans:wght@700;800&display=swap" rel="stylesheet" />
  <style>
    * {{ box-sizing: border-box; }}
    html, body {{
      margin: 0;
      padding: 0;
      background: #ffffff;
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif;
      color: #0f172a;
    }}
    .figure-frame {{
      display: inline-block;
      min-width: 1180px;
      max-width: 1540px;
      padding: 28px 34px 26px 34px;
      background: #ffffff;
      border: 2px solid #cbd8e8;
      border-top: 6px solid #0B2D63;
      border-radius: 12px;
      margin: 20px;
    }}
    .fig-kicker {{
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #0052B4;
      margin: 0 0 4px 0;
    }}
    .fig-title {{
      font-family: 'Plus Jakarta Sans', 'Inter', Arial, sans-serif;
      font-size: 20px;
      font-weight: 800;
      color: #0B2D63;
      margin: 0 0 16px 0;
      padding-bottom: 10px;
      border-bottom: 1.5px solid #dce6f2;
    }}
    #diagram-host {{
      display: flex;
      justify-content: center;
      align-items: center;
      background: #ffffff;
      padding: 8px 4px;
    }}
    #diagram-host svg {{
      max-width: 100%;
      height: auto;
    }}
    #diagram-host foreignObject {{
      overflow: visible;
    }}
    #diagram-host .nodeLabel, #diagram-host .cluster-label {{
      white-space: nowrap;
      padding: 0 4px;
    }}
    .fig-footer {{
      margin-top: 14px;
      padding-top: 8px;
      border-top: 1px solid #e2e8f0;
      display: flex;
      justify-content: space-between;
      font-size: 10.5px;
      color: #64748b;
      font-weight: 600;
    }}
  </style>
</head>
<body>
  <div class="figure-frame" id="figure-root">
    <p class="fig-kicker">AttendSure: Geofencing System for Attendance and Loafing Monitoring</p>
    <h1 class="fig-title">{safe_title}</h1>
    <div id="diagram-host"></div>
    <div class="fig-footer">
      <span>Official Capstone Manuscript Figure (300-DPI Print Ready)</span>
      <span>AttendSure v{safe_version} · Pure Software · Local LAN &amp; Cloudflare Tunnel</span>
    </div>
  </div>
  <script src="https://cdn.jsdelivr.net/npm/mermaid@11.4.1/dist/mermaid.min.js"></script>
  <script>
    (async function () {{
      const code = {code_json};
      mermaid.initialize({{
        startOnLoad: false,
        securityLevel: 'loose',
        theme: 'base',
        themeVariables: {{
          primaryColor: '#E6F2FF',
          primaryTextColor: '#0B2D63',
          primaryBorderColor: '#0B2D63',
          lineColor: '#0052B4',
          secondaryColor: '#F4F7FB',
          tertiaryColor: '#FFFFFF',
          edgeLabelBackground: '#FFFFFF',
          clusterBkg: '#F8FAFC',
          clusterBorder: '#94A3B8',
          fontFamily: 'Inter, Arial, sans-serif',
          fontSize: '13px',
        }},
        flowchart: {{ htmlLabels: true, curve: 'basis', padding: 18, nodeSpacing: 40, rankSpacing: 52, subGraphTitleMargin: {{ top: 10, bottom: 18 }} }},
        er: {{ useMaxWidth: true, fontSize: 12 }},
        sequence: {{ useMaxWidth: true, diagramMarginX: 24, diagramMarginY: 16, actorMargin: 44 }},
      }});
      try {{
        const {{ svg }} = await mermaid.render('ms_fig_svg', code);
        document.getElementById('diagram-host').innerHTML = svg;
        window.__RENDER_DONE = true;
      }} catch (err) {{
        document.getElementById('diagram-host').textContent = 'Mermaid render error: ' + String(err);
        window.__RENDER_ERROR = String(err);
      }}
    }})();
  </script>
</body>
</html>
"""


def trim_white_canvas(png_path: Path, margin: int = 28) -> tuple[int, int]:
    """Crop excess headless viewport whitespace while keeping a crisp balanced white border."""
    with Image.open(png_path) as raw:
        im = raw.convert("RGB")
        bg = Image.new("RGB", im.size, (255, 255, 255))
        diff = ImageChops.difference(im, bg)
        bbox = diff.getbbox()
        if not bbox:
            return im.size
        left = max(0, bbox[0] - margin)
        top = max(0, bbox[1] - margin)
        right = min(im.width, bbox[2] + margin)
        bottom = min(im.height, bbox[3] + margin)
        cropped = im.crop((left, top, right, bottom))
        cropped.save(png_path, format="PNG", dpi=(300, 300), optimize=True)
        return cropped.size


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Render 300-DPI PNG and vector SVG manuscript diagrams from docs/SYSTEM_DIAGRAMS_MANUSCRIPT.md."
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=OUT_DIR,
        help=f"Destination directory for PNG/SVG figures (default: {OUT_DIR})",
    )
    parser.add_argument(
        "--version",
        default=None,
        help="Optional explicit version override (defaults to active Git tag / package version).",
    )
    args = parser.parse_args()
    out_dir = args.output_dir
    active_version = (args.version or "").strip().lstrip("vV") or resolve_system_version()

    if not MANUSCRIPT_MD.is_file():
        print(f"[ERROR] Missing {MANUSCRIPT_MD}", file=sys.stderr)
        return 1

    chrome = find_chromium_binary()
    md_text = MANUSCRIPT_MD.read_text(encoding="utf-8")
    figures = extract_figures(md_text)
    if not figures:
        print("[ERROR] No Mermaid figures found in SYSTEM_DIAGRAMS_MANUSCRIPT.md", file=sys.stderr)
        return 1

    out_dir.mkdir(parents=True, exist_ok=True)
    print(f"AttendSure v{active_version} | Rendering {len(figures)} figure(s) to {out_dir}")

    with tempfile.TemporaryDirectory(prefix="attendsure_figs_") as tmp_str:
        tmp_dir = Path(tmp_str)
        for slug, title, code in figures:
            (tmp_dir / f"{slug}.html").write_text(
                build_diagram_html(title, code, version=active_version), encoding="utf-8"
            )

        class QuietHandler(http.server.SimpleHTTPRequestHandler):
            def log_message(self, format: str, *args: object) -> None:
                pass

        handler = functools.partial(QuietHandler, directory=str(tmp_dir))
        httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
        port = httpd.server_address[1]
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()

        try:
            for slug, title, _code in figures:
                url = f"http://127.0.0.1:{port}/{slug}.html"
                png_out = out_dir / f"{slug}.png"
                svg_out = out_dir / f"{slug}.svg"

                # 1. Capture high-DPI PNG (2x scale -> ~2400-3100px wide crisp 300-DPI manuscript image)
                cmd_png = [
                    str(chrome),
                    "--headless=new",
                    "--disable-gpu",
                    "--no-sandbox",
                    "--hide-scrollbars",
                    "--force-device-scale-factor=2",
                    "--window-size=1640,3400",
                    "--virtual-time-budget=9000",
                    f"--screenshot={png_out}",
                    url,
                ]
                proc = subprocess.run(cmd_png, capture_output=True, text=True, timeout=45)
                if proc.returncode != 0 or not png_out.is_file():
                    print(f"[FAIL] {slug}.png: {proc.stderr[:300]}", file=sys.stderr)
                    return 1
                w, h = trim_white_canvas(png_out, margin=36)

                # 2. Extract clean standalone SVG from rendered DOM
                cmd_dom = [
                    str(chrome),
                    "--headless=new",
                    "--disable-gpu",
                    "--no-sandbox",
                    "--virtual-time-budget=9000",
                    "--dump-dom",
                    url,
                ]
                dom_proc = subprocess.run(cmd_dom, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=45)
                svg_match = re.search(r"(<svg\b[^>]*id=\"ms_fig_svg\"[\s\S]*?</svg>)", dom_proc.stdout)
                if svg_match:
                    svg_markup = svg_match.group(1)
                    if 'xmlns="http://www.w3.org/2000/svg"' not in svg_markup:
                        svg_markup = svg_markup.replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" ', 1)
                    svg_out.write_text(svg_markup, encoding="utf-8")
                    svg_status = f"SVG {svg_out.stat().st_size // 1024} KB"
                else:
                    svg_status = "SVG skipped"

                print(f"[OK] {slug}.png ({w}x{h} px @ 300 DPI) | {svg_status} — {title}")
        finally:
            httpd.shutdown()
            httpd.server_close()

    print(f"\nExported {len(figures)} manuscript figures into: {OUT_DIR}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
