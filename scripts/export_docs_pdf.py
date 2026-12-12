# AttendSure Scripts - Branded Documentation PDF Exporter
# File: D:\AttendSure\scripts\export_docs_pdf.py

"""
AttendSure: Geofencing System for Attendance and Loafing Monitoring
Exports all Markdown documentation in docs/ into crisp, branded PDF files in docs/pdf/.

Features:
- Official AttendSure brand palette (#0B2D63 Deep Navy, #007BFF Bright Azure, #F4F7FB Surface)
- Embedded transparent AttendSure logo banner on page 1
- Clean A4 pagination with running headers and "Page X of Y" footers
- Full GFM Markdown tables (repeating headers across page breaks), callouts, and wrapped code blocks
- Crisp KaTeX typesetting for display ($$...$$) and inline ($...$) mathematical formulas
- Crisp vector SVG rendering for Mermaid architecture diagrams

Usage:
    .\\backend\\venv\\Scripts\\python.exe .\\scripts\\export_docs_pdf.py
    .\\backend\\venv\\Scripts\\python.exe .\\scripts\\export_docs_pdf.py --output-dir "D:\\AttendSure\\docs\\pdf"
"""

from __future__ import annotations

import argparse
import base64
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

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_DOCS_DIR = PROJECT_ROOT / "docs"
DEFAULT_OUTPUT_DIR = DEFAULT_DOCS_DIR / "pdf"
LOGO_PATH = PROJECT_ROOT / "web" / "src" / "assets" / "AttendSure logo.png"

OFFICIAL_SYSTEM_TITLE = "AttendSure: Geofencing System for Attendance and Loafing Monitoring"


def find_chromium_binary() -> Path:
    """Locate Google Chrome or Microsoft Edge on Windows, macOS, or Linux."""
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
    for path in candidates:
        if path.is_file():
            return path
    for name in ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "chrome", "msedge", "microsoft-edge"):
        found = shutil.which(name)
        if found:
            return Path(found)
    raise FileNotFoundError(
        "Google Chrome or Microsoft Edge is required to export PDFs. "
        "Please install Chrome or Edge and re-run this script."
    )


def load_logo_data_uri() -> str:
    """Return the transparent AttendSure PNG logo as a base64 data URI."""
    if not LOGO_PATH.is_file():
        return ""
    encoded = base64.b64encode(LOGO_PATH.read_bytes()).decode("ascii")
    return f"data:image/png;base64,{encoded}"


def extract_title_and_body(markdown_text: str, fallback_name: str) -> tuple[str, str, str]:
    """
    Split the leading H1 heading into (kicker, document_subtitle, remaining_markdown)
    so the branded page-1 banner shows the official system title and clean document title
    without duplicating the heading.
    """
    lines = markdown_text.splitlines()
    first_non_empty = None
    for idx, line in enumerate(lines):
        if line.strip():
            first_non_empty = idx
            break

    if first_non_empty is not None and lines[first_non_empty].startswith("# "):
        raw_h1 = lines[first_non_empty][2:].strip()
        body = "\n".join(lines[first_non_empty + 1 :]).lstrip("\n")
        if "—" in raw_h1:
            left, right = raw_h1.split("—", 1)
            kicker = left.strip() or OFFICIAL_SYSTEM_TITLE
            subtitle = right.strip() or fallback_name
        else:
            kicker = OFFICIAL_SYSTEM_TITLE
            subtitle = raw_h1
        return kicker, subtitle, body

    return OFFICIAL_SYSTEM_TITLE, fallback_name, markdown_text


def resolve_system_version() -> str:
    """Resolve the active semantic AttendSure release version (VERSION -> web/package.json -> Git tag -> 1.0.0)."""
    version_file = PROJECT_ROOT / "VERSION"
    if version_file.is_file():
        try:
            ver = version_file.read_text(encoding="utf-8").strip().lstrip("vV")
            if re.match(r"^\d+\.\d+\.\d+$", ver):
                return ver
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
    return "1.0.0"


def extract_doc_meta(body_markdown: str, version_override: str | None = None) -> tuple[str, str]:
    """Extract version and date text if present near the top of the document."""
    head = "\n".join(body_markdown.splitlines()[:18])
    ver_match = re.search(r"\*\*Document Version:\*\*\s*([^\n|]+)", head)
    date_match = re.search(r"\*\*(?:Effective Date|Last Updated|Defense Date):\*\*\s*([^\n|]+)", head)
    if version_override and version_override.strip():
        version = version_override.strip().lstrip("vV")
    else:
        version = ver_match.group(1).strip() if ver_match else resolve_system_version()
    date_str = date_match.group(1).strip() if date_match else "December 11, 2026"
    return version, date_str


def build_html_document(
    md_path: Path,
    logo_data_uri: str,
    version_override: str | None = None,
) -> str:
    """Construct a self-contained HTML page styled with AttendSure brand tokens for Chrome PDF print."""
    raw_md = md_path.read_text(encoding="utf-8")
    fallback_title = md_path.stem.replace("_", " ").title()
    kicker, doc_title, body_md = extract_title_and_body(raw_md, fallback_title)
    doc_version, doc_date = extract_doc_meta(body_md, version_override=version_override)

    safe_doc_title = html.escape(doc_title)
    safe_kicker = html.escape(kicker)
    safe_version = html.escape(doc_version)
    safe_date = html.escape(doc_date)
    safe_filename = html.escape(md_path.name)

    # Escape for CSS content string inside @page margin boxes
    css_doc_title = doc_title.replace("\\", "\\\\").replace('"', '\\"')
    css_footer_left = f"Official System Documentation  ·  v{doc_version}  ·  {doc_date}".replace("\\", "\\\\").replace('"', '\\"')

    # Safely embed markdown source as a JSON string literal inside <script>
    body_md_json = json.dumps(body_md).replace("</", "<\\/")

    logo_html = (
        f'<div class="brand-lockup">'
        f'<img class="brand-logo" src="{logo_data_uri}" alt="AttendSure Logo" />'
        f'<span class="brand-wordmark"><span class="wm-attend">Attend</span><span class="wm-sure">Sure</span></span>'
        f'</div>'
        if logo_data_uri
        else '<span class="brand-wordmark"><span class="wm-attend">Attend</span><span class="wm-sure">Sure</span></span>'
    )

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{safe_doc_title} — AttendSure</title>

  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&family=Plus+Jakarta+Sans:wght@600;700;800&display=swap" rel="stylesheet" />
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.21/dist/katex.min.css" />

  <style>
    :root {{
      --navy: #0B2D63;
      --azure: #007BFF;
      --cobalt: #0052B4;
      --surface: #F4F7FB;
      --surface-soft: #F8FAFD;
      --white: #FFFFFF;
      --ink: #1B2A41;
      --muted: #526580;
      --border: #D9E4F2;
      --border-strong: #C2D4EC;
    }}

    @page {{
      size: A4 portrait;
      margin: 19mm 15mm 19mm 15mm;
      @top-left {{
        content: "AttendSure: Geofencing System for Attendance and Loafing Monitoring";
        font-family: "Inter", "Segoe UI", Arial, sans-serif;
        font-size: 7.5pt;
        font-weight: 600;
        color: #526580;
        border-bottom: 0.75pt solid #D9E4F2;
        padding-bottom: 4pt;
        margin-bottom: 8pt;
      }}
      @top-right {{
        content: "{css_doc_title}";
        font-family: "Inter", "Segoe UI", Arial, sans-serif;
        font-size: 7.5pt;
        font-weight: 500;
        color: #0052B4;
        border-bottom: 0.75pt solid #D9E4F2;
        padding-bottom: 4pt;
        margin-bottom: 8pt;
      }}
      @bottom-left {{
        content: "{css_footer_left}";
        font-family: "Inter", "Segoe UI", Arial, sans-serif;
        font-size: 7.5pt;
        color: #526580;
        border-top: 0.75pt solid #D9E4F2;
        padding-top: 4pt;
        margin-top: 6pt;
      }}
      @bottom-right {{
        content: "Page " counter(page) " of " counter(pages);
        font-family: "JetBrains Mono", "Consolas", monospace;
        font-size: 7.5pt;
        font-weight: 600;
        color: #0B2D63;
        border-top: 0.75pt solid #D9E4F2;
        padding-top: 4pt;
        margin-top: 6pt;
      }}
    }}

    @page :first {{
      margin-top: 13mm;
      @top-left {{ content: none; border: none; }}
      @top-right {{ content: none; border: none; }}
    }}

    * {{
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }}

    html, body {{
      margin: 0;
      padding: 0;
      background: var(--white);
      color: var(--ink);
      font-family: "Inter", "Segoe UI", -apple-system, BlinkMacSystemFont, sans-serif;
      font-size: 9.5pt;
      line-height: 1.54;
    }}

    body {{
      max-width: 176mm;
      margin: 0 auto;
    }}

    /* Branded Page-1 Document Banner */
    .doc-banner {{
      background: linear-gradient(135deg, #F4F7FB 0%, #FFFFFF 68%, #EEF5FF 100%);
      border: 1px solid var(--border-strong);
      border-top: 4px solid var(--navy);
      border-radius: 10px;
      padding: 15px 18px 13px 18px;
      margin-bottom: 18px;
      break-inside: avoid;
    }}

    .banner-top {{
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
      margin-bottom: 10px;
    }}

    .brand-lockup {{
      display: inline-flex;
      align-items: center;
      gap: 9px;
    }}

    .brand-logo {{
      height: 32px;
      width: auto;
      max-width: 44px;
      object-fit: contain;
      display: block;
    }}

    .brand-wordmark {{
      font-family: "Plus Jakarta Sans", "Segoe UI", sans-serif;
      font-size: 16pt;
      font-weight: 800;
      letter-spacing: -0.02em;
      line-height: 1;
    }}

    .wm-attend {{
      color: var(--navy);
    }}

    .wm-sure {{
      color: var(--azure);
    }}

    .doc-pill-group {{
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      justify-content: flex-end;
    }}

    .doc-pill {{
      display: inline-block;
      font-family: "JetBrains Mono", "Consolas", monospace;
      font-size: 7.5pt;
      font-weight: 600;
      color: var(--navy);
      background: var(--white);
      border: 1px solid var(--border-strong);
      border-radius: 999px;
      padding: 2px 9px;
    }}

    .doc-pill.accent {{
      color: var(--white);
      background: var(--azure);
      border-color: var(--azure);
    }}

    .doc-kicker {{
      font-family: "Plus Jakarta Sans", "Segoe UI", sans-serif;
      font-size: 8pt;
      font-weight: 700;
      letter-spacing: 0.05em;
      text-transform: uppercase;
      color: var(--cobalt);
      margin: 0 0 3px 0;
    }}

    .doc-title {{
      font-family: "Plus Jakarta Sans", "Segoe UI", sans-serif;
      font-size: 18.5pt;
      font-weight: 800;
      line-height: 1.2;
      color: var(--navy);
      margin: 0;
    }}

    .doc-banner-rule {{
      height: 2px;
      width: 64px;
      background: linear-gradient(90deg, var(--navy), var(--azure));
      border-radius: 2px;
      margin-top: 10px;
    }}

    /* Markdown Content Typography */
    #content h1 {{
      font-family: "Plus Jakarta Sans", "Segoe UI", sans-serif;
      font-size: 15pt;
      font-weight: 800;
      color: var(--navy);
      margin: 18px 0 8px 0;
      padding-bottom: 4px;
      border-bottom: 2px solid var(--border);
      break-after: avoid;
      page-break-after: avoid;
    }}

    #content h2 {{
      font-family: "Plus Jakarta Sans", "Segoe UI", sans-serif;
      font-size: 12.6pt;
      font-weight: 700;
      color: var(--navy);
      margin: 20px 0 8px 0;
      padding-bottom: 4px;
      border-bottom: 1.5px solid var(--border);
      break-after: avoid;
      page-break-after: avoid;
    }}

    #content h3 {{
      font-family: "Plus Jakarta Sans", "Segoe UI", sans-serif;
      font-size: 10.7pt;
      font-weight: 700;
      color: var(--cobalt);
      margin: 14px 0 6px 0;
      break-after: avoid;
      page-break-after: avoid;
    }}

    #content h4 {{
      font-family: "Plus Jakarta Sans", "Segoe UI", sans-serif;
      font-size: 9.8pt;
      font-weight: 700;
      color: var(--navy);
      margin: 11px 0 4px 0;
      break-after: avoid;
      page-break-after: avoid;
    }}

    #content p {{
      margin: 0 0 8px 0;
      orphans: 3;
      widows: 3;
    }}

    #content ul, #content ol {{
      margin: 4px 0 10px 0;
      padding-left: 20px;
    }}

    #content li {{
      margin-bottom: 3.5px;
    }}

    #content li > ul, #content li > ol {{
      margin-top: 3px;
      margin-bottom: 3px;
    }}

    #content strong {{
      color: #0F2342;
      font-weight: 650;
    }}

    #content a {{
      color: var(--cobalt);
      text-decoration: none;
      border-bottom: 0.75pt dotted #88B4EA;
    }}

    #content hr {{
      border: none;
      border-top: 1px solid var(--border);
      margin: 14px 0;
    }}

    /* Blockquotes / Callouts */
    #content blockquote {{
      margin: 10px 0 12px 0;
      padding: 9px 13px;
      background: var(--surface);
      border-left: 3.5px solid var(--azure);
      border-top: 1px solid var(--border);
      border-right: 1px solid var(--border);
      border-bottom: 1px solid var(--border);
      border-radius: 0 7px 7px 0;
      color: #1F3557;
      break-inside: avoid;
    }}

    #content blockquote p:last-child {{
      margin-bottom: 0;
    }}

    /* Inline & Fenced Code */
    #content code {{
      font-family: "JetBrains Mono", "Consolas", monospace;
      font-size: 8.2pt;
      background: #EDF3FA;
      color: #0B2D63;
      padding: 1px 4.5px;
      border-radius: 4px;
      border: 0.5px solid #D5E2F2;
      overflow-wrap: anywhere;
      word-break: break-word;
    }}

    #content pre {{
      margin: 9px 0 12px 0;
      padding: 10px 12px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-left: 3px solid var(--navy);
      border-radius: 7px;
      overflow: hidden;
      white-space: pre-wrap;
      word-break: break-word;
      overflow-wrap: anywhere;
      line-height: 1.44;
    }}

    #content pre.short-code {{
      break-inside: avoid;
    }}

    #content pre code {{
      background: transparent;
      border: none;
      padding: 0;
      font-size: 7.9pt;
      color: #162944;
    }}

    /* Tables */
    #content table {{
      width: 100%;
      max-width: 100%;
      table-layout: auto;
      border-collapse: separate;
      border-spacing: 0;
      margin: 10px 0 14px 0;
      font-size: 8.2pt;
      line-height: 1.4;
      border: 1px solid var(--border-strong);
      border-radius: 7px;
      overflow: hidden;
    }}

    #content thead {{
      display: table-header-group;
    }}

    #content tr {{
      break-inside: avoid;
      page-break-inside: avoid;
    }}

    #content th {{
      background: var(--navy);
      color: var(--white);
      font-family: "Plus Jakarta Sans", "Segoe UI", sans-serif;
      font-weight: 700;
      text-align: left;
      padding: 6.5px 8px;
      border-right: 1px solid rgba(255, 255, 255, 0.16);
      vertical-align: bottom;
      word-break: normal;
      overflow-wrap: break-word;
    }}

    #content th:last-child {{
      border-right: none;
    }}

    #content td {{
      padding: 6px 8px;
      border-top: 1px solid var(--border);
      border-right: 1px solid var(--border);
      vertical-align: top;
      word-break: normal;
      overflow-wrap: break-word;
    }}

    #content td:last-child {{
      border-right: none;
    }}

    #content tbody tr:nth-child(even) td {{
      background: var(--surface-soft);
    }}

    #content td code {{
      font-size: 7.5pt;
      overflow-wrap: anywhere;
      word-break: break-word;
    }}

    #content th code {{
      font-size: 7.4pt;
      background: rgba(255, 255, 255, 0.16);
      color: var(--white);
      border: 0.5px solid rgba(255, 255, 255, 0.3);
      overflow-wrap: break-word;
      word-break: normal;
    }}

    /* KaTeX Math Blocks */
    .math-block {{
      margin: 9px 0 11px 0;
      padding: 9px 12px;
      background: var(--surface-soft);
      border: 1px solid var(--border);
      border-radius: 7px;
      text-align: center;
      break-inside: avoid;
      page-break-inside: avoid;
      overflow: hidden;
    }}

    .math-block .katex-display {{
      margin: 0 !important;
      font-size: 0.96em;
    }}

    .math-inline .katex {{
      font-size: 0.96em;
    }}

    /* Mermaid Diagrams */
    .mermaid-card {{
      margin: 12px 0 16px 0;
      padding: 14px 12px;
      background: var(--white);
      border: 1px solid var(--border-strong);
      border-radius: 8px;
      text-align: center;
      break-inside: avoid;
      page-break-inside: avoid;
    }}

    .mermaid-card svg {{
      max-width: 100% !important;
      max-height: 205mm !important;
      width: auto !important;
      height: auto !important;
      display: block;
      margin: 0 auto;
    }}

    .doc-end-stamp {{
      margin-top: 22px;
      padding-top: 10px;
      border-top: 1px solid var(--border);
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 7.8pt;
      color: var(--muted);
      break-inside: avoid;
    }}
  </style>
</head>
<body>
  <header class="doc-banner">
    <div class="banner-top">
      {logo_html}
      <div class="doc-pill-group">
        <span class="doc-pill accent">v{safe_version}</span>
        <span class="doc-pill">{safe_date}</span>
        <span class="doc-pill">{safe_filename}</span>
      </div>
    </div>
    <p class="doc-kicker">{safe_kicker}</p>
    <h1 class="doc-title">{safe_doc_title}</h1>
    <div class="doc-banner-rule"></div>
  </header>

  <main id="content"></main>

  <footer class="doc-end-stamp">
    <span><strong>{safe_kicker}</strong></span>
    <span>End of Document · {safe_filename}</span>
  </footer>

  <script src="https://cdn.jsdelivr.net/npm/marked@15.0.7/marked.min.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/katex@0.16.21/dist/katex.min.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/mermaid@11.4.1/dist/mermaid.min.js"></script>

  <script>
    (async function renderDocument() {{
      const rawMarkdown = {body_md_json};

      // Step 1: Protect fenced code blocks & inline code spans so math extraction never touches code.
      const codePlaceholders = [];
      const mermaidBlocks = [];
      const mathBlocks = [];

      function stashCode(match) {{
        // Detect ```mermaid fenced blocks and convert them into protected mermaid cards
        const mermaidMatch = match.match(/^```mermaid\\s*\\r?\\n([\\s\\S]*?)\\r?\\n```$/i);
        if (mermaidMatch) {{
          const idx = mermaidBlocks.length;
          mermaidBlocks.push(mermaidMatch[1].trim());
          return `\\n\\n@@ATTENDSURE_MERMAID_${{idx}}@@\\n\\n`;
        }}
        const idx = codePlaceholders.length;
        codePlaceholders.push(match);
        return `@@ATTENDSURE_CODE_${{idx}}@@`;
      }}

      let working = rawMarkdown
        .replace(/```[\\s\\S]*?```/g, stashCode)
        .replace(/`[^`\\r\\n]+`/g, (m) => {{
          const idx = codePlaceholders.length;
          codePlaceholders.push(m);
          return `@@ATTENDSURE_CODE_${{idx}}@@`;
        }});

      // Step 2: Extract display math ($$...$$) and inline math ($...$) before Markdown parsing.
      working = working.replace(/\\$\\$([\\s\\S]+?)\\$\\$/g, (_, expr) => {{
        const idx = mathBlocks.length;
        mathBlocks.push({{ expr: expr.trim(), display: true }});
        return `@@ATTENDSURE_MATH_${{idx}}@@`;
      }});

      working = working.replace(/(?<!\\\\)\\$([^$\\r\\n]+?)(?<!\\\\)\\$/g, (_, expr) => {{
        const idx = mathBlocks.length;
        mathBlocks.push({{ expr: expr.trim(), display: false }});
        return `@@ATTENDSURE_MATH_${{idx}}@@`;
      }});

      // Step 3: Restore code blocks/spans so marked renders them normally.
      working = working.replace(/@@ATTENDSURE_CODE_(\\d+)@@/g, (_, idx) => codePlaceholders[Number(idx)]);

      // Step 4: Parse GFM Markdown.
      marked.setOptions({{
        gfm: true,
        breaks: false,
      }});
      let htmlOut = marked.parse(working);

      // Step 5: Restore Mermaid cards (replace escaped newlines with line breaks and use top-down layout for portrait A4 legibility).
      htmlOut = htmlOut.replace(/(?:<p>)?@@ATTENDSURE_MERMAID_(\\d+)@@(?:<\\/p>)?/g, (_, idx) => {{
        const normalized = mermaidBlocks[Number(idx)]
          .replace(/^\\s*flowchart\\s+LR\\b/i, "flowchart TB")
          .replace(/\\\\n/g, "<br/>");
        const src = normalized
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;");
        return `<div class="mermaid-card"><div class="mermaid">${{src}}</div></div>`;
      }});

      // Step 6: Render KaTeX math expressions directly into placeholders.
      htmlOut = htmlOut.replace(/(?:<p>)?@@ATTENDSURE_MATH_(\\d+)@@(?:<\\/p>)?/g, (fullMatch, idx) => {{
        const item = mathBlocks[Number(idx)];
        const rendered = katex.renderToString(item.expr, {{
          displayMode: item.display,
          throwOnError: false,
          strict: false,
        }});
        if (item.display) {{
          return `<div class="math-block">${{rendered}}</div>`;
        }}
        // Preserve wrapping <p> if inline math happened to be the entire paragraph
        const hadOpenP = fullMatch.startsWith("<p>");
        const hadCloseP = fullMatch.endsWith("</p>");
        const span = `<span class="math-inline">${{rendered}}</span>`;
        return `${{hadOpenP ? "<p>" : ""}}${{span}}${{hadCloseP ? "</p>" : ""}}`;
      }});

      const container = document.getElementById("content");
      container.innerHTML = htmlOut;

      // Mark short code blocks so they stay together on one page; let long ones split cleanly.
      container.querySelectorAll("pre").forEach((pre) => {{
        const lineCount = (pre.textContent || "").split("\\n").length;
        if (lineCount <= 26) {{
          pre.classList.add("short-code");
        }}
      }});

      if (document.fonts && document.fonts.ready) {{
        await document.fonts.ready;
      }}

      // Render Mermaid diagrams AFTER webfonts finish loading so node label widths never clip.
      if (mermaidBlocks.length > 0 && window.mermaid) {{
        mermaid.initialize({{
          startOnLoad: false,
          securityLevel: "loose",
          theme: "base",
          themeVariables: {{
            primaryColor: "#F4F7FB",
            primaryTextColor: "#0B2D63",
            primaryBorderColor: "#0052B4",
            lineColor: "#007BFF",
            secondaryColor: "#EBF3FF",
            tertiaryColor: "#FFFFFF",
            fontFamily: "Inter, Segoe UI, sans-serif",
            fontSize: "13px",
          }},
          flowchart: {{
            useMaxWidth: true,
            htmlLabels: true,
            curve: "basis",
            padding: 16,
          }},
        }});
        await mermaid.run({{ querySelector: ".mermaid" }});
      }}

      // Auto-fit any wide KaTeX display formula AFTER webfonts load so nothing clips horizontally.
      container.querySelectorAll(".math-block").forEach((box) => {{
        const inner = box.querySelector(".katex-display > .katex");
        if (inner) {{
          const maxW = Math.min(box.clientWidth - 30, 608);
          const actualW = inner.scrollWidth;
          if (actualW > maxW && maxW > 0) {{
            const ratio = Math.max(0.54, (maxW / actualW) * 0.96);
            inner.style.fontSize = `${{(ratio * 100).toFixed(1)}}%`;
          }}
        }}
      }});

      document.documentElement.dataset.pdfReady = "true";
    }})();
  </script>
</body>
</html>
"""


class ThreadedHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args) -> None:  # noqa: A002
        return

    def handle_error(self) -> None:
        return


ROOT_EXTRA_DOCS: list[tuple[Path, str]] = [
    (PROJECT_ROOT / "README.md", "README"),
    (PROJECT_ROOT / "TEAMMATE_SETUP_GUIDE.md", "TEAMMATE_SETUP_GUIDE"),
    (PROJECT_ROOT / "web" / "README.md", "WEB_PORTAL_README"),
    (PROJECT_ROOT / "mobile" / "AGENTS.md", "MOBILE_DEVELOPER_GUIDE"),
]


def export_all_docs(
    docs_dir: Path,
    output_dir: Path,
    only_files: list[str] | None = None,
    version_override: str | None = None,
    include_root: bool = False,
    clean_output: bool = False,
) -> list[Path]:
    browser = find_chromium_binary()
    logo_data_uri = load_logo_data_uri()
    output_dir = output_dir.resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    if clean_output:
        for existing in list(output_dir.iterdir()):
            if existing.is_file() or existing.is_symlink():
                existing.unlink()
            elif existing.is_dir():
                shutil.rmtree(existing)

    active_version = (version_override or "").strip().lstrip("vV") or resolve_system_version()

    source_entries: list[tuple[Path, str]] = [(p, p.stem) for p in sorted(docs_dir.glob("*.md"))]
    if include_root:
        for extra_path, out_stem in ROOT_EXTRA_DOCS:
            if extra_path.is_file():
                source_entries.append((extra_path, out_stem))

    if only_files:
        wanted = {name.lower() for name in only_files}
        source_entries = [
            (p, stem)
            for p, stem in source_entries
            if p.name.lower() in wanted or p.stem.lower() in wanted or stem.lower() in wanted
        ]

    if not source_entries:
        raise FileNotFoundError(f"No Markdown files found in {docs_dir}")

    print(f"Browser: {browser}")
    print(f"Version: v{active_version}")
    print(f"Source:  {docs_dir} ({len(source_entries)} document(s))")
    print(f"Output:  {output_dir}")
    print("-" * 72)

    exported: list[Path] = []

    with tempfile.TemporaryDirectory(prefix="attendsure_pdf_build_") as temp_dir_str:
        temp_dir = Path(temp_dir_str)
        site_dir = temp_dir / "site"
        profile_dir = temp_dir / "chrome_profile"
        site_dir.mkdir(parents=True, exist_ok=True)
        profile_dir.mkdir(parents=True, exist_ok=True)

        # Write all HTML source pages first
        jobs: list[tuple[Path, str, Path]] = []
        for md_path, out_stem in source_entries:
            html_name = f"{out_stem}.html"
            html_path = site_dir / html_name
            html_path.write_text(
                build_html_document(md_path, logo_data_uri, version_override=version_override),
                encoding="utf-8",
            )
            pdf_path = output_dir / f"{out_stem}.pdf"
            jobs.append((md_path, html_name, pdf_path))

        # Serve HTML locally on an ephemeral port using a multi-threaded server so Chrome keep-alive sockets never block
        handler = functools.partial(QuietHandler, directory=str(site_dir))
        with ThreadedHTTPServer(("127.0.0.1", 0), handler) as httpd:
            port = httpd.server_address[1]
            server_thread = threading.Thread(target=httpd.serve_forever, daemon=True)
            server_thread.start()

            try:
                for idx, (md_path, html_name, pdf_path) in enumerate(jobs, 1):
                    url = f"http://127.0.0.1:{port}/{html_name}"
                    cmd = [
                        str(browser),
                        "--headless=new",
                        "--disable-gpu",
                        "--no-sandbox",
                        "--disable-extensions",
                        "--disable-background-networking",
                        f"--user-data-dir={profile_dir}",
                        "--run-all-compositor-stages-before-draw",
                        "--virtual-time-budget=15000",
                        "--no-pdf-header-footer",
                        f"--print-to-pdf={pdf_path}",
                        url,
                    ]
                    result = subprocess.run(
                        cmd,
                        capture_output=True,
                        text=True,
                        timeout=60,
                    )
                    if result.returncode != 0 or not pdf_path.is_file() or pdf_path.stat().st_size == 0:
                        stderr_tail = (result.stderr or "").strip()[-400:]
                        raise RuntimeError(
                            f"Failed to export {md_path.name} (exit={result.returncode}): {stderr_tail}"
                        )
                    size_kb = pdf_path.stat().st_size / 1024.0
                    print(f"[{idx:02d}/{len(jobs):02d}] Exported {pdf_path.name:42s} ({size_kb:7.1f} KB)")
                    exported.append(pdf_path)
            finally:
                httpd.shutdown()

    print("-" * 72)
    print(f"Done! Successfully exported {len(exported)} PDF file(s) to: {output_dir}")
    return exported


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Export AttendSure Markdown documentation in docs/ into branded PDF files."
    )
    parser.add_argument(
        "--docs-dir",
        type=Path,
        default=DEFAULT_DOCS_DIR,
        help=f"Source docs directory (default: {DEFAULT_DOCS_DIR})",
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=DEFAULT_OUTPUT_DIR,
        help=f"Destination PDF directory (default: {DEFAULT_OUTPUT_DIR})",
    )
    parser.add_argument(
        "--only",
        nargs="*",
        default=None,
        help="Optional list of specific doc filenames or stems to export.",
    )
    parser.add_argument(
        "--version",
        default=None,
        help="Optional explicit version override (defaults to document header / active Git tag).",
    )
    parser.add_argument(
        "--include-root",
        action="store_true",
        help="Also export README.md, TEAMMATE_SETUP_GUIDE.md, web/README.md, and mobile/AGENTS.md.",
    )
    parser.add_argument(
        "--clean-output",
        action="store_true",
        help="Remove existing files from the output directory before exporting so only fresh PDFs remain.",
    )
    args = parser.parse_args()
    export_all_docs(
        args.docs_dir,
        args.output_dir,
        args.only,
        version_override=args.version,
        include_root=args.include_root,
        clean_output=args.clean_output,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
