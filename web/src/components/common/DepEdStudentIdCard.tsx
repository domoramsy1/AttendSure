// AttendSure Web - Official DepEd Region X (Northern Mindanao) Student ID Card (Front & Back + Signed QR)
// File: D:\AttendSure\web\src\components\common\DepEdStudentIdCard.tsx

import React, { useEffect, useRef, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { resolveMediaUrl } from '../../api/client';
import { useTheme } from '../../context/ThemeContext';
import {
  DEPED_STUDENT_ID_COLORS,
  QR_COLORS,
  isSafeImageUrl,
} from '../../theme/tokens';
import {
  resolveDmosLogoUrls,
  type SchoolBrandingMeta,
} from '../../utils/reportExporters';
import { QrCodeSvg } from './QrCodeSvg';

export interface DepEdStudentIdCardProps {
  studentName: string;
  lrn: string;
  sectionLabel: string;
  schoolName: string;
  schoolYear?: string | null;
  school?: SchoolBrandingMeta | null;
  photoUrl?: string | null;
  qrValue: string;
  guardianName?: string | null;
  guardianContact?: string | null;
  studentAddress?: string | null;
  showBack?: boolean;
  cardRef?: React.Ref<HTMLDivElement>;
}

const PHOTO_SIZE = 144;

function computeSquareCoverRect(
  natW: number,
  natH: number,
  boxSize: number
): { width: number; height: number; left: number; top: number } {
  if (!natW || !natH) {
    return { width: boxSize, height: boxSize, left: 0, top: 0 };
  }
  const scale = Math.max(boxSize / natW, boxSize / natH);
  const width = Math.round(natW * scale);
  const height = Math.round(natH * scale);
  const left = Math.round((boxSize - width) / 2);
  const top = Math.round(Math.min(0, (boxSize - height) * 0.16));
  return { width, height, left, top };
}

function formatSchoolYearTag(raw?: string | null): string {
  const cleaned = String(raw || '').trim();
  if (cleaned) {
    return /^s\.?\s*y\.?/i.test(cleaned) ? cleaned.toUpperCase() : `S.Y. ${cleaned}`;
  }
  const now = new Date();
  const yr = now.getMonth() >= 5 ? now.getFullYear() : now.getFullYear() - 1;
  return `S.Y. ${yr}-${yr + 1}`;
}

function formatRegionXDivision(division?: string | null): string {
  const cleaned = String(division || '').trim();
  if (!cleaned) return 'Schools Division Office';
  if (/^division\b/i.test(cleaned) || /^schools\s+division\b/i.test(cleaned)) {
    return cleaned;
  }
  return `Division of ${cleaned}`;
}

function getStudentInitials(name: string): string {
  const parts = String(name || 'S')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0].charAt(0)}${parts[parts.length - 1].charAt(0)}`.toUpperCase();
  }
  return (parts[0] || 'S').slice(0, 2).toUpperCase();
}

export const DepEdStudentIdCard: React.FC<DepEdStudentIdCardProps> = ({
  studentName,
  lrn,
  sectionLabel,
  schoolName,
  schoolYear,
  school,
  photoUrl,
  qrValue,
  guardianName,
  guardianContact,
  studentAddress,
  showBack = true,
  cardRef,
}) => {
  const { fonts } = useTheme();
  const c = DEPED_STUDENT_ID_COLORS;
  const logos = resolveDmosLogoUrls(school);
  const topSeal = logos.footer || logos.left;
  const bottomDepEdLogo = logos.right || (logos.left && logos.left !== topSeal ? logos.left : null);

  const resolvedPhoto = resolveMediaUrl(photoUrl);
  const safePhoto = isSafeImageUrl(resolvedPhoto) ? resolvedPhoto : null;

  const [photoDims, setPhotoDims] = useState<{ w: number; h: number } | null>(null);
  const photoImgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    setPhotoDims(null);
    const el = photoImgRef.current;
    if (el && el.complete && el.naturalWidth > 0 && el.naturalHeight > 0) {
      setPhotoDims({ w: el.naturalWidth, h: el.naturalHeight });
    }
  }, [safePhoto]);

  const cleanName = String(studentName || 'Student').trim();
  const cleanLrn = String(lrn || '—').trim();
  const cleanSection = String(sectionLabel || 'Enrolled Learner').trim().toUpperCase();
  const cleanSchool = String(schoolName || school?.school_name || 'Authorized DepEd School').trim();
  const cleanRegion = (
    String(school?.region || '').trim() || 'REGION X — NORTHERN MINDANAO'
  ).toUpperCase();
  const cleanDivision = formatRegionXDivision(school?.division);
  const cleanSchoolAddress = String(school?.address || '').trim();
  const cleanSchoolContact = String(school?.contact_number || '').trim();
  const cleanSchoolId = String(school?.school_id || school?.deped_school_id || '').trim();
  const syLabel = formatSchoolYearTag(schoolYear || school?.academic_year);

  const emergencyName =
    String(guardianName || '').trim() || 'Parent / Legal Guardian';
  const emergencyAddress =
    String(studentAddress || '').trim() || cleanSchoolAddress || 'Registered Home Address';
  const emergencyPhone =
    String(guardianContact || '').trim() || cleanSchoolContact || '09XX-XXX-XXXX';

  const principalName = String(school?.principal_name || '').trim() || 'School Principal';
  const principalTitle = String(school?.principal_title || '').trim() || 'High School Principal';

  const nameFontSize =
    cleanName.length <= 16 ? 21 : cleanName.length <= 23 ? 17.5 : cleanName.length <= 30 ? 15 : 13;
  const sectionFontSize = cleanSection.length <= 22 ? 12.2 : 10.5;
  const initials = getStudentInitials(cleanName);
  const coverRect = photoDims
    ? computeSquareCoverRect(photoDims.w, photoDims.h, PHOTO_SIZE)
    : null;

  return (
    <div
      ref={cardRef}
      data-print-page="true"
      style={{
        display: 'inline-flex',
        flexWrap: 'wrap',
        alignItems: 'flex-start',
        justifyContent: 'center',
        gap: 16,
        padding: 8,
        backgroundColor: c.white,
        fontFamily: fonts.display,
      }}
    >
      {/* ===================== FRONT CARD (DepEd Region X Student ID) ===================== */}
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5 }}>
        {showBack ? (
          <div
            style={{
              fontSize: 10,
              fontWeight: 800,
              letterSpacing: '0.1em',
              color: c.inkNavy,
              textTransform: 'uppercase',
            }}
          >
            FRONT
          </div>
        ) : null}

        <div
          data-id-side="front"
          style={{
            width: 320,
            height: 512,
            position: 'relative',
            background: `linear-gradient(168deg, ${c.navyTop} 0%, ${c.navyMid} 54%, ${c.navyDeep} 100%)`,
            borderWidth: 1.5,
            borderStyle: 'solid',
            borderColor: c.borderOuter,
            borderRadius: 10,
            overflow: 'hidden',
            boxShadow: c.shadow,
            color: c.white,
            userSelect: 'none',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
          }}
        >
          {/* Subtle DepEd Region X Geometric Facets + Campus Silhouette Horizon */}
          <svg
            viewBox="0 0 320 512"
            preserveAspectRatio="none"
            aria-hidden="true"
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              pointerEvents: 'none',
            }}
          >
            {/* Geometric Diagonal Diamonds (Inspired by Reference Texture) */}
            <rect
              x="-38"
              y="148"
              width="126"
              height="126"
              rx="10"
              transform="rotate(45 25 211)"
              fill={c.facetBlue}
              opacity="0.34"
            />
            <rect
              x="212"
              y="262"
              width="136"
              height="136"
              rx="10"
              transform="rotate(45 280 330)"
              fill={c.facetSoft}
              opacity="0.22"
            />
            <rect
              x="36"
              y="296"
              width="86"
              height="86"
              rx="8"
              transform="rotate(45 79 339)"
              fill={c.facetBlue}
              opacity="0.28"
            />
            {/* Bottom Architectural Campus Wave Silhouette */}
            <path
              d="M 0,432 L 156,466 L 320,446 L 320,512 L 0,512 Z"
              fill={c.horizonMid}
              opacity="0.58"
            />
            <path
              d="M 0,456 L 198,482 L 320,466 L 320,512 L 0,512 Z"
              fill={c.horizonLight}
              opacity="0.45"
            />
          </svg>

          {/* Top Philippine / DepEd Region X Tricolor Micro-Accent Bar */}
          <div style={{ display: 'flex', height: 4, width: '100%', position: 'relative', zIndex: 2 }}>
            <div style={{ flex: 2, backgroundColor: c.azure }} />
            <div style={{ flex: 2, backgroundColor: c.gold }} />
            <div style={{ flex: 1, backgroundColor: c.crimson }} />
          </div>

          {/* Top School & DepEd Region X Header */}
          <div
            style={{
              position: 'relative',
              zIndex: 2,
              padding: '13px 14px 4px 14px',
              display: 'flex',
              alignItems: 'center',
              gap: 11,
              textAlign: 'left',
            }}
          >
            {/* Circular School / DepEd Seal Ringed in Region X Gold */}
            <div
              style={{
                width: 66,
                height: 66,
                borderRadius: '50%',
                backgroundColor: c.white,
                borderWidth: 2.5,
                borderStyle: 'solid',
                borderColor: c.gold,
                padding: 4,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              {topSeal ? (
                <img
                  src={topSeal}
                  alt="School Seal"
                  crossOrigin="anonymous"
                  style={{
                    maxWidth: '100%',
                    maxHeight: '100%',
                    width: 'auto',
                    height: 'auto',
                    objectFit: 'contain',
                    borderRadius: '50%',
                  }}
                />
              ) : (
                <ShieldCheck size={34} color={c.inkNavy} />
              )}
            </div>

            <div style={{ flex: 1, minWidth: 0 }}>
              <div
                style={{
                  fontSize: 7.2,
                  fontWeight: 700,
                  letterSpacing: '0.7px',
                  color: c.iceMuted,
                  textTransform: 'uppercase',
                }}
              >
                Republic of the Philippines
              </div>
              <div
                style={{
                  fontSize: 11.4,
                  fontWeight: 800,
                  color: c.white,
                  lineHeight: 1.15,
                  marginTop: 1,
                }}
              >
                Department of Education
              </div>
              <div
                style={{
                  fontSize: 8.2,
                  fontWeight: 800,
                  color: c.goldBright,
                  letterSpacing: '0.25px',
                  lineHeight: 1.15,
                  marginTop: 2,
                }}
              >
                {cleanRegion}
              </div>
              <div
                style={{
                  fontSize: 8.2,
                  fontWeight: 600,
                  color: c.iceText,
                  lineHeight: 1.18,
                  marginTop: 1,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {cleanDivision}
              </div>
              <div
                style={{
                  fontSize: 10.6,
                  fontWeight: 900,
                  color: c.white,
                  lineHeight: 1.18,
                  marginTop: 3,
                  textTransform: 'uppercase',
                  display: '-webkit-box',
                  WebkitLineClamp: 2,
                  WebkitBoxOrient: 'vertical',
                  overflow: 'hidden',
                }}
              >
                {cleanSchool}
              </div>
            </div>
          </div>

          {/* Center Focal Block: Rounded-Square Portrait Photo + Vertical S.Y. */}
          <div
            style={{
              position: 'relative',
              zIndex: 2,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              marginTop: 6,
              paddingLeft: 18,
              paddingRight: 8,
            }}
          >
            {/* Unstretched Rounded-Square Portrait Photo */}
            <div
              style={{
                width: PHOTO_SIZE,
                height: PHOTO_SIZE,
                borderRadius: 16,
                borderWidth: 4,
                borderStyle: 'solid',
                borderColor: c.white,
                overflow: 'hidden',
                position: 'relative',
                backgroundColor: c.avatarBg,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              {safePhoto ? (
                <img
                  ref={photoImgRef}
                  src={safePhoto}
                  alt={cleanName}
                  crossOrigin="anonymous"
                  onLoad={(e) => {
                    const el = e.currentTarget;
                    if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                      setPhotoDims({ w: el.naturalWidth, h: el.naturalHeight });
                    }
                  }}
                  style={
                    coverRect
                      ? {
                          position: 'absolute',
                          width: coverRect.width,
                          height: coverRect.height,
                          left: coverRect.left,
                          top: coverRect.top,
                          maxWidth: 'none',
                          maxHeight: 'none',
                          display: 'block',
                        }
                      : {
                          width: '100%',
                          height: '100%',
                          objectFit: 'cover',
                          objectPosition: 'top center',
                          display: 'block',
                        }
                  }
                />
              ) : (
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 4,
                  }}
                >
                  <div
                    style={{
                      width: 60,
                      height: 60,
                      borderRadius: '50%',
                      backgroundColor: c.white,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontWeight: 900,
                      fontSize: 24,
                      color: c.inkNavy,
                    }}
                  >
                    {initials}
                  </div>
                  <span
                    style={{
                      fontSize: 8.5,
                      fontWeight: 800,
                      color: c.inkNavy,
                      letterSpacing: '0.5px',
                    }}
                  >
                    LEARNER PHOTO
                  </span>
                </div>
              )}
            </div>

            {/* Vertical S.Y. Label (pure CSS rotate(-90deg), 100% html2canvas safe) */}
            <div
              style={{
                width: 30,
                height: PHOTO_SIZE,
                marginLeft: 6,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                overflow: 'visible',
                flexShrink: 0,
              }}
            >
              <span
                style={{
                  display: 'inline-block',
                  width: 152,
                  textAlign: 'center',
                  transform: 'rotate(-90deg)',
                  transformOrigin: 'center center',
                  color: c.white,
                  fontWeight: 900,
                  fontSize: 16.5,
                  letterSpacing: '0.8px',
                  whiteSpace: 'nowrap',
                }}
              >
                {syLabel}
              </span>
            </div>
          </div>

          {/* Student Identity Block: LRN, Full Name & Grade-Section */}
          <div
            style={{
              position: 'relative',
              zIndex: 2,
              padding: '8px 16px 6px',
              textAlign: 'center',
            }}
          >
            <div
              style={{
                fontFamily: fonts.mono,
                fontSize: 12,
                fontWeight: 800,
                letterSpacing: '0.5px',
                color: c.white,
              }}
            >
              <span style={{ color: c.goldBright }}>LRN:</span> {cleanLrn}
            </div>

            <div
              style={{
                fontSize: nameFontSize,
                fontWeight: 900,
                color: c.white,
                lineHeight: 1.15,
                marginTop: 5,
                letterSpacing: '-0.2px',
                wordBreak: 'break-word',
              }}
            >
              {cleanName}
            </div>

            <div
              style={{
                display: 'inline-block',
                marginTop: 7,
                padding: '3px 14px',
                borderRadius: 999,
                borderWidth: 1.2,
                borderStyle: 'solid',
                borderColor: c.gold,
                backgroundColor: c.navyMid,
                color: c.goldBright,
                fontSize: sectionFontSize,
                fontWeight: 900,
                letterSpacing: '0.6px',
              }}
            >
              {cleanSection}
            </div>
          </div>

          {/* Bottom Region X Official Footer Bar */}
          <div
            style={{
              position: 'relative',
              zIndex: 2,
              padding: '8px 14px 10px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <div style={{ textAlign: 'left', minWidth: 0 }}>
              <div
                style={{
                  fontSize: 7.8,
                  fontFamily: fonts.mono,
                  fontWeight: 700,
                  color: c.iceText,
                  letterSpacing: '0.3px',
                }}
              >
                {cleanSchoolId ? `SCHOOL ID: ${cleanSchoolId}` : 'OFFICIAL LEARNER ID'}
              </div>
              {cleanSchoolAddress ? (
                <div
                  style={{
                    fontSize: 7.3,
                    color: c.iceMuted,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    maxWidth: 205,
                    marginTop: 1,
                  }}
                >
                  {cleanSchoolAddress}
                </div>
              ) : null}
            </div>

            {bottomDepEdLogo ? (
              <div
                style={{
                  backgroundColor: c.white,
                  borderRadius: 5,
                  padding: '2px 5px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <img
                  src={bottomDepEdLogo}
                  alt="DepEd Logo"
                  crossOrigin="anonymous"
                  style={{
                    maxWidth: 66,
                    maxHeight: 24,
                    width: 'auto',
                    height: 'auto',
                    objectFit: 'contain',
                    display: 'block',
                  }}
                />
              </div>
            ) : (
              <div
                style={{
                  fontSize: 9,
                  fontWeight: 900,
                  color: c.goldBright,
                  letterSpacing: '0.4px',
                  flexShrink: 0,
                }}
              >
                DEPED REGION X
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Dashed Fold Line + BACK CARD (Emergency Contact, Signed QR, ID Terms of Use & Principal) */}
      {showBack ? (
        <>
          <div
            aria-hidden="true"
            style={{
              width: 0,
              alignSelf: 'stretch',
              marginTop: 20,
              borderLeftWidth: 1,
              borderLeftStyle: 'dashed',
              borderLeftColor: c.foldDash,
            }}
          />

          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5 }}>
            <div
              style={{
                fontSize: 10,
                fontWeight: 800,
                letterSpacing: '0.1em',
                color: c.inkNavy,
                textTransform: 'uppercase',
              }}
            >
              BACK (ATTENDANCE QR)
            </div>

            <div
              data-id-side="back"
              style={{
                width: 320,
                height: 512,
                position: 'relative',
                background: `linear-gradient(168deg, ${c.navyTop} 0%, ${c.navyMid} 58%, ${c.navyDeep} 100%)`,
                borderWidth: 1.5,
                borderStyle: 'solid',
                borderColor: c.borderOuter,
                borderRadius: 10,
                overflow: 'hidden',
                boxShadow: c.shadow,
                color: c.white,
                userSelect: 'none',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                textAlign: 'center',
              }}
            >
              {/* Subtle Geometric Background */}
              <svg
                viewBox="0 0 320 512"
                preserveAspectRatio="none"
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  inset: 0,
                  width: '100%',
                  height: '100%',
                  pointerEvents: 'none',
                }}
              >
                <path
                  d="M 0,0 L 320,0 L 320,96 L 0,124 Z"
                  fill={c.horizonMid}
                  opacity="0.45"
                />
                <rect
                  x="216"
                  y="322"
                  width="126"
                  height="126"
                  rx="10"
                  transform="rotate(45 279 385)"
                  fill={c.facetBlue}
                  opacity="0.28"
                />
              </svg>

              {/* Top Tricolor Accent Bar */}
              <div style={{ display: 'flex', height: 4, width: '100%', position: 'relative', zIndex: 2 }}>
                <div style={{ flex: 2, backgroundColor: c.azure }} />
                <div style={{ flex: 2, backgroundColor: c.gold }} />
                <div style={{ flex: 1, backgroundColor: c.crimson }} />
              </div>

              <div
                style={{
                  position: 'relative',
                  zIndex: 2,
                  flex: 1,
                  padding: '14px 18px 14px',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                }}
              >
                {/* Emergency Contact Section (Direct from Reference Page 2) */}
                <div>
                  <div style={{ fontSize: 9.8, fontWeight: 600, color: c.iceText, lineHeight: 1.25 }}>
                    In case of emergency, please contact:
                  </div>
                  <div
                    style={{
                      fontSize: 15.5,
                      fontWeight: 900,
                      color: c.white,
                      marginTop: 4,
                      lineHeight: 1.15,
                      wordBreak: 'break-word',
                    }}
                  >
                    {emergencyName}
                  </div>
                  <div
                    style={{
                      fontSize: 8.6,
                      color: c.iceMuted,
                      marginTop: 3,
                      lineHeight: 1.25,
                    }}
                  >
                    {emergencyAddress}
                  </div>
                  <div
                    style={{
                      fontSize: 10.8,
                      fontFamily: fonts.mono,
                      fontWeight: 800,
                      color: c.goldBright,
                      marginTop: 3,
                    }}
                  >
                    {emergencyPhone}
                  </div>
                </div>

                {/* High-Contrast Signed Attendance QR Card */}
                <div
                  style={{
                    margin: '8px auto',
                    padding: '8px 14px 7px',
                    backgroundColor: QR_COLORS.background,
                    borderWidth: 2,
                    borderStyle: 'solid',
                    borderColor: c.gold,
                    borderRadius: 12,
                    display: 'inline-flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 4,
                  }}
                >
                  <QrCodeSvg
                    value={qrValue}
                    size={112}
                    label={`Signed AttendSure QR code for ${cleanName}`}
                    style={{ width: 112, height: 112, display: 'block' }}
                  />
                  <div
                    style={{
                      fontFamily: fonts.mono,
                      fontSize: 7.8,
                      fontWeight: 800,
                      color: c.inkNavy,
                      letterSpacing: '0.35px',
                    }}
                  >
                    SIGNED ATTENDANCE QR · {cleanLrn}
                  </div>
                </div>

                {/* ID Terms of Use (Direct from Reference Page 2) */}
                <div style={{ textAlign: 'left', paddingLeft: 4, paddingRight: 4 }}>
                  <div
                    style={{
                      fontSize: 11.5,
                      fontWeight: 900,
                      color: c.goldBright,
                      textAlign: 'center',
                      marginBottom: 6,
                      letterSpacing: '0.2px',
                    }}
                  >
                    ID Terms of Use
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 4,
                      fontSize: 8.8,
                      lineHeight: 1.32,
                      color: c.iceText,
                    }}
                  >
                    <div>&bull; This ID is valid only for the current school year.</div>
                    <div>
                      &bull; This ID is non-transferable and must be used only by the student named on the card.
                    </div>
                    <div>&bull; This ID must be worn at all times while inside the school premises.</div>
                  </div>
                </div>

                {/* Principal Signatory Block (Direct from Reference Page 2) */}
                <div style={{ marginTop: 8 }}>
                  <div
                    style={{
                      width: '66%',
                      height: 16,
                      margin: '0 auto 4px',
                      borderBottomWidth: 1.2,
                      borderBottomStyle: 'solid',
                      borderBottomColor: c.iceMuted,
                    }}
                  />
                  <div style={{ fontSize: 12.2, fontWeight: 900, color: c.white }}>
                    {principalName}
                  </div>
                  <div style={{ fontSize: 9, fontWeight: 600, color: c.iceMuted, marginTop: 1 }}>
                    {principalTitle}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
};
