// AttendSure Web - School Portal Overview Page Component
// File: D:\AttendSure\web\src\components\showcase\StartupShowcasePage.tsx

/**
 * AttendSure - Clean School Portal Overview (Pure Simple English, Zero Redundant UI)
 * File: web/src/components/showcase/StartupShowcasePage.tsx
 */

import React, { useState } from 'react';
import { useTheme } from '../../context/ThemeContext';
import { useSchool } from '../../context/SchoolContext';
import { useCompliance } from '../../context/ComplianceContext';
import type { ThemeMode } from '../../theme/tokens';
import { AttendSureLogo } from '../common/AttendSureLogo';
import { ControlSwitch } from '../ui/ControlSwitch';
import { LegalPoliciesModal } from '../help/LegalPoliciesModal';
import type { LegalDocKey } from '../help/legalContent';
import {
  CheckCircle2,
  Eye,
  FileSpreadsheet,
  LogIn,
  MapPin,
  Moon,
  QrCode,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Sun,
} from 'lucide-react';

interface StartupShowcasePageProps {
  onOpenSignIn: () => void;
}

export const StartupShowcasePage: React.FC<StartupShowcasePageProps> = ({ onOpenSignIn }) => {
  const { mode, setThemeMode, tokens, brand, fonts } = useTheme();
  const { school } = useSchool();
  const { t } = useCompliance();
  const [legalDocOpen, setLegalDocOpen] = useState<LegalDocKey | null>(null);

  const themeChoices: { value: ThemeMode; title: string; icon: React.ReactNode }[] = [
    { value: 'light', title: 'Light Mode', icon: <Sun size={13} /> },
    { value: 'dark', title: 'Dark Mode', icon: <Moon size={13} /> },
    { value: 'high-contrast', title: 'High-Contrast Mode', icon: <Eye size={13} /> },
  ];

  const heroGradient = `radial-gradient(circle at 12% 14%, rgba(56, 189, 248, 0.22) 0%, transparent 42%), radial-gradient(circle at 88% 22%, rgba(16, 185, 129, 0.16) 0%, transparent 40%), linear-gradient(150deg, ${tokens.heroBgStart} 0%, ${tokens.heroBgEnd} 100%)`;

  const schoolFeatures = [
    {
      code: 'CLASSROOM QR',
      icon: <QrCode size={17} color={brand.primary} />,
      title: 'Camera QR Class Attendance',
      desc: 'Scan official student QR IDs with built-in laptop webcams or teacher phone cameras, with automatic offline saving and sync.',
      color: brand.primary,
    },
    {
      code: 'CAMPUS GPS & DTR',
      icon: <Smartphone size={17} color={brand.success} />,
      title: 'Teacher Time In, Time Out & Form 48',
      desc: 'Teachers verify duty inside the school boundary using their own paired phone lock and GPS, generating automatic CSC Form 48 DTR.',
      color: brand.success,
    },
    {
      code: 'LOAFING & CUTTING',
      icon: <MapPin size={17} color={brand.accentPurple} />,
      title: 'Loafing & Cutting-Class Alerts',
      desc: 'Flags teachers outside the school boundary without a pass, students missing later periods, and overdue exit passes.',
      color: brand.accentPurple,
    },
    {
      code: 'SARDO & SAFETY',
      icon: <ShieldAlert size={17} color={brand.danger} />,
      title: 'At-Risk Student Tracking & Roll-Call',
      desc: '30-day attendance scoring spots at-risk students early, paired with a 1-click Emergency Campus Roll-Call headcount.',
      color: brand.danger,
    },
    {
      code: 'DEPED FORMS',
      icon: <FileSpreadsheet size={17} color={brand.warning} />,
      title: 'Ready-to-Print SF1, SF2 & SF4',
      desc: 'Export accurate DepEd School Forms (SF1, SF2, SF4) and monthly summaries directly from live attendance records.',
      color: brand.warning,
    },
  ];

  return (
    <div
      style={{
        minHeight: '100dvh',
        backgroundColor: tokens.bgApp,
        color: tokens.textPrimary,
        fontFamily: fonts.sans,
        overflowY: 'auto',
      }}
    >
      {/* Clean Sticky Header — Single Primary Sign In Button & Color Theme Switch */}
      <header
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 50,
          backdropFilter: 'blur(12px)',
          backgroundColor: mode === 'dark' ? 'rgba(9, 17, 31, 0.92)' : 'rgba(255, 255, 255, 0.95)',
          borderBottom: `1px solid ${tokens.borderSubtle}`,
          padding: '10px clamp(16px, 4vw, 48px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 12,
        }}
      >
        <AttendSureLogo
          size="sm"
          surface="auto"
          showWordmark
          showSubtitle="Geofencing System for Attendance and Loafing Monitoring"
        />

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <ControlSwitch
            options={themeChoices}
            value={mode}
            onChange={setThemeMode}
            compactIconsOnly
            ariaLabel="Color Theme"
          />

          <button
            type="button"
            onClick={onOpenSignIn}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '8px 16px',
              borderRadius: 9,
              border: 'none',
              backgroundColor: brand.buttonBg,
              color: tokens.onPrimary,
              fontSize: '0.80rem',
              fontWeight: 800,
              cursor: 'pointer',
            }}
          >
            <LogIn size={14} /> {t('sign_in', 'Sign In')}
          </button>
        </div>
      </header>

      {/* Clean Focused Hero Section */}
      <section
        style={{
          background: heroGradient,
          color: tokens.onPrimary,
          padding: 'clamp(40px, 6vw, 72px) clamp(16px, 4vw, 48px)',
        }}
      >
        <div
          style={{
            maxWidth: 1040,
            margin: '0 auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 18,
          }}
        >
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 7,
              alignSelf: 'flex-start',
              padding: '5px 12px',
              borderRadius: 9999,
              backgroundColor: 'rgba(255, 255, 255, 0.14)',
              border: '1px solid rgba(255, 255, 255, 0.28)',
              fontSize: '0.70rem',
              fontWeight: 800,
              letterSpacing: '0.07em',
              color: tokens.onPrimary,
            }}
          >
            <Sparkles size={13} /> {t('hero_badge')}
          </div>

          <h1
            style={{
              margin: 0,
              fontSize: 'clamp(2rem, 4vw, 3.1rem)',
              fontWeight: 900,
              lineHeight: 1.08,
              letterSpacing: '-0.03em',
              fontFamily: fonts.display,
              maxWidth: 780,
            }}
          >
            {t('hero_title')}
          </h1>

          <p
            style={{
              margin: 0,
              fontSize: '0.98rem',
              lineHeight: 1.6,
              color: tokens.onPrimary,
              opacity: 0.9,
              maxWidth: 680,
            }}
          >
            {t('hero_subtitle')}
          </p>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
              gap: 12,
              maxWidth: 680,
              marginTop: 6,
            }}
          >
            {[
              { val: '100%', label: 'Pure Software — Built-In Cameras Only' },
              { val: 'DepEd', label: 'SF1, SF2, SF4 & CSC Form 48 DTR' },
              { val: 'Offline', label: 'Auto-Sync Local Queue' },
            ].map((stat) => (
              <div
                key={stat.label}
                style={{
                  padding: '12px 14px',
                  borderRadius: 12,
                  backgroundColor: 'rgba(255, 255, 255, 0.09)',
                  border: '1px solid rgba(255, 255, 255, 0.18)',
                }}
              >
                <div style={{ fontSize: '1.25rem', fontWeight: 900, color: tokens.onPrimary }}>
                  {stat.val}
                </div>
                <div
                  style={{
                    fontSize: '0.72rem',
                    color: tokens.onPrimary,
                    opacity: 0.86,
                    fontWeight: 600,
                    marginTop: 2,
                  }}
                >
                  {stat.label}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <main
        style={{
          maxWidth: 1120,
          margin: '0 auto',
          padding: '32px clamp(16px, 4vw, 48px) 48px',
          display: 'flex',
          flexDirection: 'column',
          gap: 28,
        }}
      >
        {/* Everyday Challenge vs AttendSure Solution */}
        <section
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))',
            gap: 16,
          }}
        >
          <div
            style={{
              backgroundColor: tokens.bgSurface,
              border: `1px solid ${tokens.borderSubtle}`,
              borderRadius: 14,
              padding: 20,
            }}
          >
            <div style={{ fontSize: '0.70rem', fontWeight: 800, color: brand.danger, letterSpacing: '0.06em' }}>
              THE EVERYDAY SCHOOL CHALLENGE
            </div>
            <h2 style={{ margin: '6px 0 10px', fontSize: '1.08rem', fontWeight: 900, color: tokens.textPrimary }}>
              Manual Paper Attendance &amp; Spreadsheets
            </h2>
            <ul style={{ margin: 0, paddingLeft: 18, color: tokens.textSecondary, fontSize: '0.82rem', lineHeight: 1.65 }}>
              <li><strong>Lost class time every period</strong> calling names aloud and retyping paper class lists into spreadsheets</li>
              <li><strong>Unnoticed class cutting &amp; loafing</strong> when schools lack period-by-period checks and campus GPS boundaries</li>
              <li><strong>Delayed at-risk alerts</strong> making it harder for advisers to support struggling students early</li>
              <li><strong>Heavy monthly paperwork</strong> preparing DepEd SF1, SF2, SF4, and CSC Form 48 DTR by hand</li>
            </ul>
          </div>

          <div
            style={{
              backgroundColor: tokens.bgSurface,
              border: `2px solid ${brand.primary}`,
              borderRadius: 14,
              padding: 20,
            }}
          >
            <div style={{ fontSize: '0.70rem', fontWeight: 800, color: brand.success, letterSpacing: '0.06em' }}>
              THE ATTENDSURE ADVANTAGE
            </div>
            <h2 style={{ margin: '6px 0 10px', fontSize: '1.08rem', fontWeight: 900, color: tokens.textPrimary }}>
              Pure-Software Attendance &amp; Campus Monitoring
            </h2>
            <ul style={{ margin: 0, paddingLeft: 18, color: tokens.textSecondary, fontSize: '0.82rem', lineHeight: 1.65 }}>
              <li><strong>Built-in cameras only:</strong> Uses existing teacher laptop webcams and phone cameras with no extra hardware</li>
              <li><strong>Period-by-period accuracy:</strong> Signed 12-digit LRN QR ID cards catch skipped periods and stop forged passes</li>
              <li><strong>Campus GPS geofencing &amp; loafing detection:</strong> Confirms teachers on campus and flags unauthorized departures</li>
              <li><strong>Ready-to-Print DepEd Forms:</strong> Automatic SF1, SF2, SF4, and CSC Form 48 DTR from live records</li>
            </ul>
          </div>
        </section>

        {/* Core School Capabilities (Single Consolidated Section — Zero Repetition) */}
        <section>
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: '0.70rem', fontWeight: 800, color: brand.primary, letterSpacing: '0.08em' }}>
              SCHOOL WORKFLOWS
            </div>
            <h2 style={{ margin: '4px 0 0', fontSize: '1.22rem', fontWeight: 900, color: tokens.textPrimary }}>
              Everything Teachers &amp; School Leaders Need in One Place
            </h2>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))',
              gap: 12,
            }}
          >
            {schoolFeatures.map((item) => (
              <div
                key={item.code}
                style={{
                  backgroundColor: tokens.bgSurface,
                  border: `1px solid ${tokens.borderSubtle}`,
                  borderTop: `3px solid ${item.color}`,
                  borderRadius: 12,
                  padding: 15,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 7,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <span style={{ fontSize: '0.67rem', fontWeight: 900, color: item.color }}>{item.code}</span>
                  {item.icon}
                </div>
                <div style={{ fontSize: '0.88rem', fontWeight: 800, color: tokens.textPrimary }}>{item.title}</div>
                <p style={{ margin: 0, fontSize: '0.76rem', color: tokens.textSecondary, lineHeight: 1.48 }}>
                  {item.desc}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Compact Footer */}
        <footer
          style={{
            backgroundColor: tokens.bgSurface,
            border: `1px solid ${tokens.borderSubtle}`,
            borderRadius: 14,
            padding: '15px 20px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 14,
              flexWrap: 'wrap',
              fontSize: '0.75rem',
              color: tokens.textSecondary,
              fontWeight: 700,
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <ShieldCheck size={15} color={brand.success} /> Data Privacy Act (RA 10173) Protected
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <CheckCircle2 size={15} color={brand.primary} /> Official DepEd SF1, SF2, SF4 &amp; CSC Form 48
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => setLegalDocOpen('terms')}
                style={{
                  border: 'none',
                  background: 'transparent',
                  padding: 0,
                  color: brand.primary,
                  fontSize: '0.73rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                  textDecoration: 'underline',
                }}
              >
                Terms of Service
              </button>
              <button
                type="button"
                onClick={() => setLegalDocOpen('privacy')}
                style={{
                  border: 'none',
                  background: 'transparent',
                  padding: 0,
                  color: brand.primary,
                  fontSize: '0.73rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                  textDecoration: 'underline',
                }}
              >
                Privacy Policy
              </button>
              <button
                type="button"
                onClick={() => setLegalDocOpen('aup')}
                style={{
                  border: 'none',
                  background: 'transparent',
                  padding: 0,
                  color: brand.primary,
                  fontSize: '0.73rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                  textDecoration: 'underline',
                }}
              >
                Acceptable Use
              </button>
            </div>
            <span style={{ fontSize: '0.72rem', fontWeight: 800, color: tokens.textMuted }}>
              ATTENDSURE
            </span>
          </div>
        </footer>
      </main>

      <LegalPoliciesModal
        isOpen={Boolean(legalDocOpen)}
        initialDoc={legalDocOpen || 'terms'}
        onClose={() => setLegalDocOpen(null)}
        schoolName={school?.school_name || 'AttendSure School Campus'}
      />
    </div>
  );
};

export default StartupShowcasePage;
