// AttendSure Web - Dep Ed Report Header Footer Component
// File: D:\AttendSure\web\src\components\reports\DepEdReportHeaderFooter.tsx

/**
 * AttendSure - DepEd Manual of Style (DMOS) Header & Footer
 * File: web/src/components/reports/DepEdReportHeaderFooter.tsx
 *
 * EXACT LOGO PLACEMENT RULES:
 * - Header Top Left: Kagawaran ng Edukasyon Seal (left_logo)
 * - Header Top Right: Department of Education Logo (right_logo)
 * - Footer Bottom Left: Official School Logo / Emblem (school_logo)
 */

import React from 'react';
import { resolveMediaUrl } from '../../api/client';
import { useSchool } from '../../context/SchoolContext';
import { isSafeImageUrl } from '../../theme/tokens';

const pickSafeLogo = (...candidates: Array<string | null | undefined>): string | null => {
  for (const raw of candidates) {
    const resolved = resolveMediaUrl(raw);
    if (resolved && isSafeImageUrl(resolved)) {
      return resolved;
    }
  }
  return null;
};

export interface DepEdReportHeaderProps {
  formTitle: string;
  formSubtitle?: string;
  formType?: 'SF1' | 'SF2' | 'SF4';
  reportData?: {
    school_id?: string;
    school_name?: string;
    region?: string;
    division?: string;
    district?: string;
    academic_year?: string;
    school_year?: string;
    grade_level?: string;
    section_name?: string;
    month?: string;
    year?: number | string;
    left_logo?: string | null;
    right_logo?: string | null;
    school_logo?: string | null;
  } | null;
}

export const DepEdReportHeader: React.FC<DepEdReportHeaderProps> = ({
  formTitle,
  formSubtitle,
  formType = 'SF1',
  reportData,
}) => {
  const { school } = useSchool();

  // 1. Top Left Seal: Kagawaran ng Edukasyon Seal (left_logo; fallback school_logo only if left_logo unset)
  const effectiveTopLeftLogo = pickSafeLogo(
    reportData?.left_logo,
    school.left_logo,
    reportData?.school_logo,
    school.school_logo
  );

  // 2. Top Right Seal: Department of Education Seal (right_logo)
  const effectiveTopRightLogo = pickSafeLogo(reportData?.right_logo, school.right_logo);

  const effectiveSchoolName = reportData?.school_name || school.school_name || '';
  const effectiveSchoolId = reportData?.school_id || school.school_id || '';
  const effectiveDivision = reportData?.division || school.division || '';
  const effectiveRegion = reportData?.region || school.region || '';
  const effectiveDistrict = reportData?.district || school.district || '';
  const effectiveYear = reportData?.academic_year || reportData?.school_year || '';

  return (
    <div style={headerContainerStyle}>
      {/* Top Left: Kagawaran ng Edukasyon Seal (0.76 Inch height, auto aspect ratio) */}
      <div style={headerLeftSealBoxStyle}>
        {effectiveTopLeftLogo ? (
          <img
            src={effectiveTopLeftLogo}
            alt="Kagawaran ng Edukasyon Seal"
            style={sealImgStyle}
            crossOrigin="anonymous"
            loading="eager"
          />
        ) : null}
      </div>

      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ textAlign: 'center', marginBottom: 4 }}>
          {/* Republic of the Philippines – Old English Text MT (12pt, bold) */}
          <div style={republicStyle}>Republic of the Philippines</div>

          {/* Department of Education – Old English Text MT (18pt, bold) */}
          <div style={depedTitleStyle}>Department of Education</div>

          {/* Name of Regional Office – Tahoma (10pt, bold) */}
          {effectiveRegion ? (
            <div style={regionalOfficeStyle}>{effectiveRegion.toUpperCase()}</div>
          ) : null}

          {/* Name of Office / Division – Tahoma (10pt, bold) */}
          {effectiveDivision ? (
            <div style={officeStyle}>{effectiveDivision.toUpperCase()}</div>
          ) : null}

          <div style={formTitleStyle}>{formTitle}</div>
          {formSubtitle ? <div style={formSubStyle}>{formSubtitle}</div> : null}
        </div>

        {/* Dynamic Metadata Grids per Form Type */}
        {formType === 'SF2' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3, width: '100%' }}>
            <div style={{ display: 'flex', alignItems: 'center', width: '100%' }}>
              <div style={{ display: 'flex', alignItems: 'center', width: '28%' }}>
                <span style={metaLabelStyle}>School ID</span>
                <div style={{ ...fieldBoxStyle, width: 95 }}>{effectiveSchoolId || '—'}</div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', width: '32%' }}>
                <span style={metaLabelStyle}>School Year</span>
                <div style={{ ...fieldBoxStyle, width: 105 }}>{effectiveYear || '—'}</div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', width: '40%' }}>
                <span style={{ ...metaLabelStyle, width: 125 }}>Report for Month of</span>
                <div style={{ ...fieldBoxStyle, flex: 1, textAlign: 'left', paddingLeft: 6 }}>
                  {reportData?.month} {reportData?.year}
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', width: '100%' }}>
              <div style={{ display: 'flex', alignItems: 'center', width: '50%' }}>
                <span style={{ ...metaLabelStyle, width: 95 }}>Name of School</span>
                <div style={{ ...fieldBoxStyle, flex: 1, textAlign: 'left', paddingLeft: 6, marginRight: 12 }}>
                  {effectiveSchoolName || '—'}
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', width: '25%' }}>
                <span style={metaLabelStyle}>Grade Level</span>
                <div style={{ ...fieldBoxStyle, width: 65, marginRight: 10 }}>{reportData?.grade_level || '—'}</div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', width: '25%' }}>
                <span style={metaLabelStyle}>Section</span>
                <div style={{ ...fieldBoxStyle, flex: 1, textAlign: 'left', paddingLeft: 6 }}>
                  {reportData?.section_name || '—'}
                </div>
              </div>
            </div>
          </div>
        ) : formType === 'SF4' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3, width: '100%' }}>
            <div style={{ display: 'flex', alignItems: 'center', width: '100%' }}>
              <div style={{ display: 'flex', alignItems: 'center', width: '25%' }}>
                <span style={metaLabelStyle}>School ID</span>
                <div style={{ ...fieldBoxStyle, width: 90 }}>{effectiveSchoolId || '—'}</div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', width: '25%' }}>
                <span style={metaLabelStyle}>Region</span>
                <div style={{ ...fieldBoxStyle, flex: 1, textAlign: 'left', paddingLeft: 4 }}>{effectiveRegion || '—'}</div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', width: '25%', paddingLeft: 6 }}>
                <span style={metaLabelStyle}>Division</span>
                <div style={{ ...fieldBoxStyle, flex: 1, textAlign: 'left', paddingLeft: 4 }}>{effectiveDivision || '—'}</div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', width: '25%', paddingLeft: 6 }}>
                <span style={metaLabelStyle}>District</span>
                <div style={{ ...fieldBoxStyle, flex: 1, textAlign: 'left', paddingLeft: 4 }}>{effectiveDistrict || '—'}</div>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', width: '100%' }}>
              <div style={{ display: 'flex', alignItems: 'center', width: '48%' }}>
                <span style={metaLabelStyle}>School Name</span>
                <div style={{ ...fieldBoxStyle, flex: 1, textAlign: 'left', paddingLeft: 4, marginRight: 6 }}>
                  {effectiveSchoolName || '—'}
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', width: '24%' }}>
                <span style={metaLabelStyle}>School Year</span>
                <div style={{ ...fieldBoxStyle, flex: 1, marginRight: 6 }}>{effectiveYear || '—'}</div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', width: '28%' }}>
                <span style={{ ...metaLabelStyle, width: 120 }}>Report for Month of</span>
                <div style={{ ...fieldBoxStyle, flex: 1, textAlign: 'left', paddingLeft: 4 }}>
                  {reportData?.month} {reportData?.year}
                </div>
              </div>
            </div>
          </div>
        ) : (
          /* SF1 Layout */
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, width: '100%' }}>
            <div style={{ display: 'flex', alignItems: 'center', width: '100%' }}>
              <div style={{ display: 'flex', alignItems: 'center', width: '22%' }}>
                <span style={{ ...metaLabelStyle, width: 62 }}>School ID</span>
                <div style={{ ...fieldBoxStyle, width: 88 }}>{effectiveSchoolId}</div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', width: '26%', paddingRight: 8 }}>
                <span style={{ ...metaLabelStyle, width: 48 }}>Region</span>
                <div style={{ ...fieldBoxStyle, flex: 1, textAlign: 'left', paddingLeft: 6 }}>{effectiveRegion}</div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', width: '28%', paddingRight: 8 }}>
                <span style={{ ...metaLabelStyle, width: 52 }}>Division</span>
                <div style={{ ...fieldBoxStyle, flex: 1, textAlign: 'left', paddingLeft: 6 }}>{effectiveDivision}</div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', width: '24%' }}>
                <span style={{ ...metaLabelStyle, width: 48 }}>District</span>
                <div style={{ ...fieldBoxStyle, flex: 1, textAlign: 'left', paddingLeft: 6 }}>{effectiveDistrict}</div>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', width: '100%' }}>
              <div style={{ display: 'flex', alignItems: 'center', width: '42%' }}>
                <span style={{ ...metaLabelStyle, width: 78 }}>School Name</span>
                <div style={{ ...fieldBoxStyle, flex: 1, textAlign: 'left', paddingLeft: 6, marginRight: 8 }}>
                  {effectiveSchoolName}
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', width: '25%', paddingRight: 8 }}>
                <span style={{ ...metaLabelStyle, width: 68 }}>School Year</span>
                <div style={{ ...fieldBoxStyle, flex: 1 }}>{effectiveYear}</div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', width: '33%' }}>
                <span style={{ ...metaLabelStyle, width: 62 }}>Grade Level</span>
                <div style={{ ...fieldBoxStyle, width: 48, marginRight: 8 }}>{reportData?.grade_level}</div>
                <span style={{ ...metaLabelStyle, width: 42 }}>Section</span>
                <div style={{ ...fieldBoxStyle, flex: 1, textAlign: 'left', paddingLeft: 6 }}>
                  {reportData?.section_name}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Top Right: Department of Education Logo (auto-fits circular or wide logos without stretching) */}
      <div style={headerRightSealBoxStyle}>
        {effectiveTopRightLogo ? (
          <img
            src={effectiveTopRightLogo}
            alt="DepEd Logo"
            style={sealImgStyle}
            crossOrigin="anonymous"
            loading="eager"
          />
        ) : null}
      </div>
    </div>
  );
};

export interface DepEdReportFooterProps {
  sealUrl?: string | null;
  address?: string;
  contactNumber?: string;
  email?: string;
  reportData?: {
    school_logo?: string | null;
    right_logo?: string | null;
  } | null;
}

export const DepEdReportFooter: React.FC<DepEdReportFooterProps> = ({
  sealUrl,
  address,
  contactNumber,
  email,
  reportData,
}) => {
  const { school } = useSchool();

  // 3. Footer Bottom Left: Official School Logo / Emblem (fresh reportData.school_logo takes priority)
  const effectiveSchoolLogo = pickSafeLogo(
    reportData?.school_logo,
    sealUrl,
    school.school_logo
  );

  const effectiveAddress = address || school.address || '';
  const effectiveContact = contactNumber || school.contact_number || '';
  const effectiveEmail = email || school.email || '';

  return (
    <div style={dmosFooterStyle}>
      {/* Footer Bottom Left: School Logo (auto aspect ratio) */}
      <div style={footerSealBoxStyle}>
        {effectiveSchoolLogo ? (
          <img
            src={effectiveSchoolLogo}
            alt="School Logo"
            style={sealImgStyle}
            crossOrigin="anonymous"
            loading="eager"
          />
        ) : null}
      </div>

      {/* Office Details – Calibri (Body), 10 point size */}
      <div style={dmosFooterDetailsStyle}>
        <div><strong>Address: </strong>{effectiveAddress || '—'}</div>
        <div>
          <strong>Contact No.: </strong>{effectiveContact || '—'} &bull;{' '}
          <strong>Email: </strong>{effectiveEmail || '—'}
        </div>
      </div>
    </div>
  );
};

// ==============================================================================
// EXACT DMOS STYLES (0.76 INCH, 12PT/18PT OLD ENGLISH, 10PT TAHOMA, 10PT CALIBRI)
// ==============================================================================

const headerContainerStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'flex-start',
  justifyContent: 'space-between',
  gap: '12px',
  marginBottom: '8px',
  width: '100%',
  boxSizing: 'border-box',
};

// Balanced Left & Right Seal Boxes (keeps center text dead-center while letting wide logos keep true aspect ratio in html2canvas)
const headerLeftSealBoxStyle: React.CSSProperties = {
  width: '1.25in',
  minWidth: '1.25in',
  height: '0.78in',
  minHeight: '0.78in',
  flexShrink: 0,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'flex-start',
};

const headerRightSealBoxStyle: React.CSSProperties = {
  width: '1.25in',
  minWidth: '1.25in',
  height: '0.78in',
  minHeight: '0.78in',
  flexShrink: 0,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'flex-end',
};

const footerSealBoxStyle: React.CSSProperties = {
  minWidth: '0.76in',
  maxWidth: '1.35in',
  height: '0.76in',
  flexShrink: 0,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
};

// Using width: auto + height: auto with max bounds avoids html2canvas aspect-ratio distortion
const sealImgStyle: React.CSSProperties = {
  maxWidth: '100%',
  maxHeight: '0.76in',
  width: 'auto',
  height: 'auto',
  display: 'block',
  objectFit: 'contain',
};

// Republic of the Philippines – Old English Text MT (12 point size, bold)
const republicStyle: React.CSSProperties = {
  fontFamily: "'Old English Text MT', 'UnifrakturMaguntia', 'Cloister Black', serif",
  fontSize: '12pt',
  fontWeight: 'bold',
  color: '#000000',
  lineHeight: 1.15,
};

// Department of Education – Old English Text MT (18 point size, bold)
const depedTitleStyle: React.CSSProperties = {
  fontFamily: "'Old English Text MT', 'UnifrakturMaguntia', 'Cloister Black', serif",
  fontSize: '18pt',
  fontWeight: 'bold',
  color: '#000000',
  lineHeight: 1.15,
  marginTop: '1px',
};

// Name of Regional Office – Tahoma (10 point size, bold)
const regionalOfficeStyle: React.CSSProperties = {
  fontFamily: 'Tahoma, Arial, sans-serif',
  fontSize: '10pt',
  fontWeight: 'bold',
  color: '#000000',
  lineHeight: 1.2,
  marginTop: '2px',
};

// Name of Office – Tahoma (10 point size, bold)
const officeStyle: React.CSSProperties = {
  fontFamily: 'Tahoma, Arial, sans-serif',
  fontSize: '10pt',
  fontWeight: 'bold',
  color: '#000000',
  lineHeight: 1.2,
  marginTop: '1px',
};

const formTitleStyle: React.CSSProperties = {
  fontFamily: 'Tahoma, Arial, sans-serif',
  fontSize: '10.5pt',
  fontWeight: 900,
  textTransform: 'uppercase',
  letterSpacing: '0.5px',
  marginTop: '4px',
  color: '#000000',
};

const formSubStyle: React.CSSProperties = {
  fontSize: '6.2pt',
  fontStyle: 'italic',
  color: '#000000',
  marginTop: '1px',
};

const metaLabelStyle: React.CSSProperties = {
  fontFamily: 'Tahoma, sans-serif',
  fontWeight: 700,
  fontSize: '7.2pt',
  color: '#000000',
  flexShrink: 0,
};

const fieldBoxStyle: React.CSSProperties = {
  minHeight: 18,
  lineHeight: '18px',
  border: '1.2px solid #000000',
  backgroundColor: '#ffffff',
  textAlign: 'center',
  fontWeight: 700,
  fontSize: '7.4pt',
  color: '#000000',
  padding: '0 4px',
  boxSizing: 'border-box',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
};

// Footer Container
const dmosFooterStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'flex-start',
  gap: '12px',
  width: '100%',
  marginTop: '10px',
  paddingTop: '6px',
  borderTop: '1px solid #000000',
  boxSizing: 'border-box',
};

// Office Details – Calibri (Body), 10 point size
const dmosFooterDetailsStyle: React.CSSProperties = {
  fontFamily: 'Calibri, "Segoe UI", Arial, sans-serif',
  fontSize: '10pt',
  color: '#000000',
  lineHeight: 1.3,
  textAlign: 'left',
};

export interface DepEdStandardLetterheadProps {
  title: string;
  subtitle?: string;
  schoolOverride?: {
    school_id?: string;
    school_name?: string;
    region?: string;
    division?: string;
    district?: string;
    school_year?: string;
    academic_year?: string;
    left_logo?: string | null;
    right_logo?: string | null;
    school_logo?: string | null;
  } | null;
  compact?: boolean;
}

/**
 * Reusable light-paper DMOS 3-logo letterhead (Top-Left: left_logo, Top-Right: right_logo)
 * for Academic Records, Attendance History, Printable Packs, and Directory Exports.
 * (Never applied to statutory CSC Form No. 48 DTR.)
 */
export const DepEdStandardLetterhead: React.FC<DepEdStandardLetterheadProps> = ({
  title,
  subtitle,
  schoolOverride,
  compact = false,
}) => {
  const { school } = useSchool();
  const leftLogo = pickSafeLogo(
    schoolOverride?.left_logo,
    school.left_logo,
    schoolOverride?.school_logo,
    school.school_logo
  );
  const rightLogo = pickSafeLogo(schoolOverride?.right_logo, school.right_logo);
  const schoolName = schoolOverride?.school_name || school.school_name || 'AttendSure School';
  const schoolId = schoolOverride?.school_id || school.school_id || '';
  const region = schoolOverride?.region || school.region || '';
  const division = schoolOverride?.division || school.division || '';
  const district = schoolOverride?.district || school.district || '';
  const schoolYear = schoolOverride?.school_year || schoolOverride?.academic_year || school.academic_year || '';
  const orgLine = [region, division, district].filter(Boolean).join(' • ');
  const logoH = compact ? 44 : 58;

  return (
    <div
      style={{
        backgroundColor: '#ffffff',
        color: '#000000',
        borderBottom: '2px solid #004B87',
        paddingBottom: compact ? 6 : 10,
        marginBottom: compact ? 8 : 12,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
        }}
      >
        <div
          style={{
            width: compact ? 70 : 96,
            height: logoH,
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-start',
          }}
        >
          {leftLogo ? (
            <img
              src={leftLogo}
              alt="Kagawaran ng Edukasyon Seal"
              crossOrigin="anonymous"
              loading="eager"
              style={{ maxWidth: '100%', maxHeight: logoH, width: 'auto', height: 'auto', objectFit: 'contain' }}
            />
          ) : null}
        </div>

        <div style={{ flex: 1, textAlign: 'center', minWidth: 0 }}>
          <div style={{ fontSize: compact ? '0.68rem' : '0.74rem', fontWeight: 700, textTransform: 'uppercase', color: '#1e293b' }}>
            Republic of the Philippines
          </div>
          <div style={{ fontSize: compact ? '0.92rem' : '1.08rem', fontWeight: 900, textTransform: 'uppercase', color: '#004B87', lineHeight: 1.15 }}>
            Department of Education
          </div>
          {orgLine ? (
            <div style={{ fontSize: '0.70rem', color: '#334155', marginTop: 1 }}>{orgLine}</div>
          ) : null}
          <div style={{ fontSize: compact ? '0.88rem' : '0.98rem', fontWeight: 900, color: '#0f172a', marginTop: 2 }}>
            {schoolName}
          </div>
          <div style={{ fontSize: '0.68rem', color: '#475569', marginTop: 1 }}>
            {schoolId ? `School ID: ${schoolId}` : ''}
            {schoolId && schoolYear ? ' • ' : ''}
            {schoolYear ? `School Year: ${schoolYear}` : ''}
          </div>
        </div>

        <div
          style={{
            width: compact ? 78 : 104,
            height: logoH,
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
          }}
        >
          {rightLogo ? (
            <img
              src={rightLogo}
              alt="DepEd Logo"
              crossOrigin="anonymous"
              loading="eager"
              style={{ maxWidth: '100%', maxHeight: logoH, width: 'auto', height: 'auto', objectFit: 'contain' }}
            />
          ) : null}
        </div>
      </div>

      {title ? (
        <div
          style={{
            marginTop: compact ? 5 : 8,
            backgroundColor: '#004B87',
            color: '#ffffff',
            textAlign: 'center',
            padding: compact ? '4px 8px' : '5px 10px',
            fontSize: compact ? '0.76rem' : '0.86rem',
            fontWeight: 800,
            textTransform: 'uppercase',
            letterSpacing: '0.04em',
          }}
        >
          {title}
        </div>
      ) : null}
      {subtitle ? (
        <div style={{ textAlign: 'center', fontSize: '0.72rem', fontWeight: 600, color: '#334155', marginTop: 4 }}>
          {subtitle}
        </div>
      ) : null}
    </div>
  );
};

export interface DepEdStandardFooterProps {
  schoolOverride?: {
    school_name?: string;
    school_logo?: string | null;
    school_address?: string;
    address?: string;
    school_contact?: string;
    contact_number?: string;
    school_email?: string;
    email?: string;
  } | null;
  generatedAt?: string;
  referenceCode?: string;
}

/**
 * Reusable light-paper DMOS footer with bottom-left Official School Emblem (school_logo) + contact info.
 */
export const DepEdStandardFooter: React.FC<DepEdStandardFooterProps> = ({
  schoolOverride,
  generatedAt,
  referenceCode,
}) => {
  const { school } = useSchool();
  const schoolLogo = pickSafeLogo(schoolOverride?.school_logo, school.school_logo);
  const address = schoolOverride?.school_address || schoolOverride?.address || school.address || '';
  const contact = schoolOverride?.school_contact || schoolOverride?.contact_number || school.contact_number || '';
  const email = schoolOverride?.school_email || schoolOverride?.email || school.email || '';

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
        marginTop: 14,
        paddingTop: 6,
        borderTop: '1.5px solid #004B87',
        backgroundColor: '#ffffff',
        color: '#334155',
        fontSize: '0.72rem',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
        {schoolLogo ? (
          <img
            src={schoolLogo}
            alt="School Emblem"
            crossOrigin="anonymous"
            loading="eager"
            style={{ width: 34, height: 34, objectFit: 'contain', flexShrink: 0 }}
          />
        ) : null}
        <div style={{ lineHeight: 1.3 }}>
          {address ? (
            <div>
              <strong>Address:</strong> {address}
            </div>
          ) : null}
          <div>
            {contact ? (
              <>
                <strong>Contact No.:</strong> {contact}
              </>
            ) : null}
            {contact && email ? ' • ' : ''}
            {email ? (
              <>
                <strong>Email:</strong> {email}
              </>
            ) : null}
          </div>
        </div>
      </div>
      <div style={{ textAlign: 'right', fontSize: '0.68rem', color: '#475569', flexShrink: 0 }}>
        {generatedAt ? <div>Printed: {generatedAt}</div> : null}
        {referenceCode ? <div>Ref: {referenceCode}</div> : null}
      </div>
    </div>
  );
};
