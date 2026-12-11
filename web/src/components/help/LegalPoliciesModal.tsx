// AttendSure Web - Printable Legal & Governance Policies Modal (Terms, Privacy Policy, Acceptable Use)
// File: D:\AttendSure\web\src\components\help\LegalPoliciesModal.tsx

import React, { useEffect, useState } from 'react';
import { FileCheck2, Scale, ShieldCheck, X } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import { useSchool } from '../../context/SchoolContext';
import { SEAL_COLORS } from '../../theme/tokens';
import { escapeHtml } from '../../api/routes';
import type { CanonicalExportFormat } from '../../utils/downloadExport';
import { exportStructuredDocument, printHtmlWithPageSetup } from '../../utils/reportExporters';
import { DEFAULT_PAGE_SETUP } from '../../types/pageSetup';
import { Button } from '../ui/Button';
import { ExportFormatMenu } from '../ui/ExportFormatMenu';
import { LEGAL_DOCUMENTS, LEGAL_DOC_ORDER, type LegalDocKey } from './legalContent';

interface LegalPoliciesModalProps {
  isOpen: boolean;
  initialDoc?: LegalDocKey;
  onClose: () => void;
  schoolName?: string;
}

export const LegalPoliciesModal: React.FC<LegalPoliciesModalProps> = ({
  isOpen,
  initialDoc = 'terms',
  onClose,
  schoolName = 'AttendSure School Campus',
}) => {
  const { tokens, brand, fonts, radius } = useTheme();
  const { school } = useSchool();
  const [activeDocKey, setActiveDocKey] = useState<LegalDocKey>(initialDoc);
  const [exportingFmt, setExportingFmt] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setActiveDocKey(initialDoc);
    }
  }, [isOpen, initialDoc]);

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKey);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const doc = LEGAL_DOCUMENTS[activeDocKey];
  const safeSchoolName = String(schoolName || 'AttendSure School Campus').trim().slice(0, 140);

  const renderDocIcon = (key: LegalDocKey) => {
    if (key === 'privacy') return <ShieldCheck size={14} />;
    if (key === 'aup') return <FileCheck2 size={14} />;
    return <Scale size={14} />;
  };

  const handlePrintPolicy = () => {
    const clausesHtml = doc.clauses
      .map((clause) => {
        const bulletsHtml =
          clause.bullets && clause.bullets.length > 0
            ? `<ul style="margin:6px 0 0;padding-left:18px;">${clause.bullets
                .map((b) => `<li style="margin-bottom:4px;">${escapeHtml(b)}</li>`)
                .join('')}</ul>`
            : '';
        return `
          <section style="margin-bottom:14px;page-break-inside:avoid;">
            <h2 style="margin:0 0 4px;font-size:13.5px;color:${SEAL_COLORS.navy};">${escapeHtml(clause.heading)}</h2>
            <p style="margin:0;font-size:11.5px;line-height:1.55;color:${SEAL_COLORS.ink};">${escapeHtml(clause.body)}</p>
            ${bulletsHtml}
          </section>
        `;
      })
      .join('');

    const fullHtml = `
      <div style="font-family:Arial,sans-serif;font-size:11.5px;line-height:1.55;color:${SEAL_COLORS.ink};">
        <div style="border-bottom:2px solid ${SEAL_COLORS.navy};padding-bottom:10px;margin-bottom:16px;">
          <h1 style="margin:0;font-size:19px;color:${SEAL_COLORS.navy};">AttendSure — ${escapeHtml(doc.title)}</h1>
          <div style="margin-top:4px;font-size:11px;color:${SEAL_COLORS.ink};">
            ${escapeHtml(safeSchoolName)} &bull; ${escapeHtml(doc.version)} &bull; Effective ${escapeHtml(doc.effectiveDate)}
          </div>
          <p style="margin:6px 0 0;font-size:11px;color:${SEAL_COLORS.ink};">${escapeHtml(doc.subtitle)}</p>
        </div>
        ${clausesHtml}
      </div>
    `;

    printHtmlWithPageSetup({
      title: `AttendSure — ${doc.title}`,
      bodyHtml: fullHtml,
      pageConfig: {
        ...DEFAULT_PAGE_SETUP,
        orientation: 'portrait',
        paperSize: 'letter',
      },
    });
  };

  const handleExportPolicy = async (fmt: CanonicalExportFormat) => {
    setExportingFmt(fmt);
    try {
      const safeKey = activeDocKey.toUpperCase();
      const rows = doc.clauses.map((clause) => [
        clause.heading,
        [clause.body, ...(clause.bullets || []).map((b) => `• ${b}`)].join('\n'),
      ]);
      await exportStructuredDocument({
        format: fmt,
        baseFilename: `AttendSure_${doc.title.replace(/[^A-Za-z0-9]+/g, '_')}`,
        formCode: `LEG_${safeKey}`,
        title: `AttendSure — ${doc.title}`,
        subtitle: `${safeSchoolName} • ${doc.version} • Effective ${doc.effectiveDate}`,
        headers: ['Section', 'Policy Provision'],
        rows,
        school,
        jsonPayload: { school: safeSchoolName, ...doc },
        landscape: false,
      });
    } finally {
      setExportingFmt(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="attendsure-legal-heading"
      className="no-print"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1200,
        backgroundColor: 'rgba(15, 23, 42, 0.65)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 'clamp(10px, 2vw, 24px)',
        fontFamily: fonts.sans,
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        style={{
          width: 'min(96vw, 880px)',
          height: 'min(88vh, 800px)',
          maxHeight: '88vh',
          backgroundColor: tokens.bgSurface,
          color: tokens.textPrimary,
          borderRadius: radius.xl,
          border: `1px solid ${tokens.borderStrong}`,
          boxShadow: tokens.cardShadow,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div
          style={{
            flexShrink: 0,
            padding: '16px 20px',
            borderBottom: `1px solid ${tokens.borderSubtle}`,
            backgroundColor: tokens.bgSurfaceSubtle,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flex: '1 1 260px' }}>
            <div
              style={{
                width: 40,
                height: 40,
                borderRadius: radius.lg,
                backgroundColor: tokens.primaryLight,
                color: brand.primary,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              {activeDocKey === 'privacy' ? (
                <ShieldCheck size={20} />
              ) : activeDocKey === 'aup' ? (
                <FileCheck2 size={20} />
              ) : (
                <Scale size={20} />
              )}
            </div>
            <div style={{ minWidth: 0 }}>
              <h2
                id="attendsure-legal-heading"
                style={{
                  margin: 0,
                  fontSize: fonts.size.lg,
                  lineHeight: 1.3,
                  fontWeight: fonts.weight.extrabold,
                  color: tokens.textPrimary,
                  fontFamily: fonts.display,
                }}
              >
                {doc.title}
              </h2>
              <div style={{ fontSize: fonts.size.xs, color: tokens.textSecondary, marginTop: 2 }}>
                {safeSchoolName} &bull; {doc.version} &bull; Effective {doc.effectiveDate}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
            <ExportFormatMenu
              onExport={(fmt) => void handleExportPolicy(fmt)}
              onPrint={handlePrintPolicy}
              loadingFormat={exportingFmt}
              label="Download / Print"
              variant="secondary"
            />
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Legal & Policies"
              style={{
                width: 34,
                height: 34,
                borderRadius: radius.md,
                border: `1px solid ${tokens.borderStrong}`,
                backgroundColor: tokens.bgSurface,
                color: tokens.textSecondary,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
              }}
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Policy Tabs */}
        <div
          style={{
            flexShrink: 0,
            padding: '10px 20px',
            borderBottom: `1px solid ${tokens.borderSubtle}`,
            backgroundColor: tokens.bgSurface,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          {LEGAL_DOC_ORDER.map((key) => {
            const item = LEGAL_DOCUMENTS[key];
            const active = activeDocKey === key;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={active}
                onClick={() => setActiveDocKey(key)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '7px 13px',
                  borderRadius: radius.md,
                  border: `1px solid ${active ? brand.buttonBg : tokens.borderStrong}`,
                  backgroundColor: active ? brand.buttonBg : tokens.bgSurfaceSubtle,
                  color: active ? tokens.onPrimary : tokens.textSecondary,
                  fontSize: fonts.size.xs,
                  fontWeight: fonts.weight.bold,
                  cursor: 'pointer',
                }}
              >
                {renderDocIcon(key)}
                <span>{item.shortLabel}</span>
              </button>
            );
          })}
        </div>

        {/* Scrollable Clauses */}
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '18px 22px',
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}
        >
          <div
            style={{
              padding: '12px 14px',
              borderRadius: radius.md,
              backgroundColor: tokens.bgSurfaceSubtle,
              border: `1px solid ${tokens.borderSubtle}`,
              fontSize: fonts.size.sm,
              lineHeight: 1.55,
              color: tokens.textSecondary,
            }}
          >
            {doc.subtitle}
          </div>

          {doc.clauses.map((clause) => (
            <section
              key={clause.heading}
              style={{
                padding: '14px 16px',
                borderRadius: radius.lg,
                border: `1px solid ${tokens.borderSubtle}`,
                backgroundColor: tokens.bgSurface,
              }}
            >
              <h3
                style={{
                  margin: '0 0 6px',
                  fontSize: fonts.size.md,
                  fontWeight: fonts.weight.extrabold,
                  color: tokens.textPrimary,
                }}
              >
                {clause.heading}
              </h3>
              <p
                style={{
                  margin: 0,
                  fontSize: fonts.size.sm,
                  lineHeight: 1.6,
                  color: tokens.textSecondary,
                }}
              >
                {clause.body}
              </p>
              {clause.bullets && clause.bullets.length > 0 && (
                <ul
                  style={{
                    margin: '8px 0 0',
                    paddingLeft: 18,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 5,
                    fontSize: fonts.size.sm,
                    lineHeight: 1.55,
                    color: tokens.textPrimary,
                  }}
                >
                  {clause.bullets.map((b, i) => (
                    <li key={i}>{b}</li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>

        {/* Footer */}
        <div
          style={{
            flexShrink: 0,
            padding: '10px 20px',
            borderTop: `1px solid ${tokens.borderSubtle}`,
            backgroundColor: tokens.bgSurface,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 8,
            fontSize: fonts.size.xs,
            color: tokens.textSecondary,
          }}
        >
          <span>
            Republic Act No. 10173 (Philippine Data Privacy Act) &bull; DepEd &amp; CSC Compliant
          </span>
          <Button variant="secondary" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </div>
  );
};

export default LegalPoliciesModal;
