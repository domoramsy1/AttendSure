// AttendSure Web - Official DepEd Order No. 31, s. 2019 Employee ID Card (Front & Back + QR)
// File: D:\AttendSure\web\src\components\common\DepEdTeacherIdCard.tsx

import React, { useEffect, useRef, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { resolveMediaUrl } from '../../api/client';
import { useTheme } from '../../context/ThemeContext';
import {
  DEPED_ID_CARD_COLORS,
  QR_COLORS,
  isSafeImageUrl,
} from '../../theme/tokens';
import {
  resolveDmosLogoUrls,
  type SchoolBrandingMeta,
} from '../../utils/reportExporters';
import { QrCodeSvg } from './QrCodeSvg';

export type DepEdIdCardVariant = 'red' | 'blue' | 'yellow';

export const DEPED_ID_VARIANT_OPTIONS: ReadonlyArray<{
  value: DepEdIdCardVariant;
  label: string;
  hint: string;
  swatch: string;
}> = [
  {
    value: 'red',
    label: 'Red (Plantilla)',
    hint: 'Chiefs & regular plantilla items (Teachers, Principals, Staff)',
    swatch: DEPED_ID_CARD_COLORS.redTop,
  },
  {
    value: 'blue',
    label: 'Blue (3rd Level)',
    hint: 'Third-level presidentially appointed positions',
    swatch: DEPED_ID_CARD_COLORS.blueTop,
  },
  {
    value: 'yellow',
    label: 'Yellow (COS / Consultant)',
    hint: 'Contract-of-service & consultants',
    swatch: DEPED_ID_CARD_COLORS.yellowTop,
  },
];

export function detectDepEdIdVariant(position?: string | null): DepEdIdCardVariant {
  const pos = String(position || '').toLowerCase();
  if (
    /\b(undersecretary|assistant secretary|regional director|schools division superintendent|\bsds\b|\basesc\b|\busec\b|deped secretary)\b/i.test(
      pos
    )
  ) {
    return 'blue';
  }
  if (/\b(contract|cos|job order|\bjo\b|consultant|volunteer|\blsb\b)\b/i.test(pos)) {
    return 'yellow';
  }
  return 'red';
}

export interface DepEdTeacherIdCardProps {
  firstName?: string | null;
  middleName?: string | null;
  lastName?: string | null;
  suffix?: string | null;
  fullName: string;
  employeeId: string;
  position: string;
  department?: string | null;
  contactNumber?: string | null;
  schoolName: string;
  school?: SchoolBrandingMeta | null;
  photoUrl?: string | null;
  qrValue: string;
  variant?: DepEdIdCardVariant;
  showBack?: boolean;
  cardRef?: React.Ref<HTMLDivElement>;
}

const NAME_SUFFIX_PATTERN = /^(JR\.?|SR\.?|II|III|IV|V)$/i;
const PHOTO_BOX_W = 112;
const PHOTO_BOX_H = 144;

export function splitEmployeeIdName(params: {
  firstName?: string | null;
  middleName?: string | null;
  lastName?: string | null;
  suffix?: string | null;
  fullName?: string | null;
}): { lastNameLine: string; firstNameLine: string; initials: string } {
  const clean = (v?: string | null) => String(v || '').trim();
  const fn = clean(params.firstName);
  const mn = clean(params.middleName);
  const ln = clean(params.lastName);
  const sx = clean(params.suffix);
  const full = clean(params.fullName);

  if (ln && fn) {
    const midInitial = mn ? `${mn.charAt(0).toUpperCase()}.` : '';
    const lastPart = sx ? `${ln} ${sx}` : ln;
    return {
      lastNameLine: `${lastPart.toUpperCase()},`,
      firstNameLine: `${fn.toUpperCase()}${midInitial ? ` ${midInitial}` : ''}`,
      initials: `${fn.charAt(0)}${ln.charAt(0)}`.toUpperCase(),
    };
  }

  if (full.includes(',')) {
    const [leftRaw, rightRaw] = full.split(',', 2);
    const left = leftRaw.trim();
    const right = (rightRaw || '').trim();
    return {
      lastNameLine: `${left.toUpperCase()},`,
      firstNameLine: right.toUpperCase(),
      initials: `${(right || left).charAt(0)}${left.charAt(0)}`.toUpperCase(),
    };
  }

  const tokens = full.split(/\s+/).filter(Boolean);
  if (tokens.length >= 2) {
    let suffixToken = '';
    if (tokens.length >= 3 && NAME_SUFFIX_PATTERN.test(tokens[tokens.length - 1])) {
      suffixToken = tokens.pop() || '';
    }
    const lastToken = tokens.pop() || '';
    const givenTokens = tokens;
    const lastPart = suffixToken ? `${lastToken} ${suffixToken}` : lastToken;
    return {
      lastNameLine: `${lastPart.toUpperCase()},`,
      firstNameLine: givenTokens.join(' ').toUpperCase(),
      initials: `${(givenTokens[0] || lastToken).charAt(0)}${lastToken.charAt(0)}`.toUpperCase(),
    };
  }

  const fallback = (full || 'EMPLOYEE').toUpperCase();
  return {
    lastNameLine: fallback,
    firstNameLine: '',
    initials: fallback.slice(0, 2),
  };
}

export function formatDepEdDivisionLabel(division?: string | null): string {
  const cleaned = String(division || '').trim();
  if (!cleaned) return 'Schools Division Office';
  if (/^division\b/i.test(cleaned) || /^schools\s+division\b/i.test(cleaned)) {
    return cleaned;
  }
  return `Division of ${cleaned}`;
}

export function formatDepEdRegionLabel(region?: string | null): string {
  const cleaned = String(region || '').trim();
  if (!cleaned) return 'DEPED REGION';
  return cleaned.toUpperCase();
}

function getVariantTheme(variant: DepEdIdCardVariant) {
  if (variant === 'blue') {
    return {
      top: DEPED_ID_CARD_COLORS.blueTop,
      bottom: DEPED_ID_CARD_COLORS.blueBottom,
      flameOuter: DEPED_ID_CARD_COLORS.blueFlameOuter,
      flameInner: DEPED_ID_CARD_COLORS.blueFlameInner,
      text: DEPED_ID_CARD_COLORS.white,
      positionText: DEPED_ID_CARD_COLORS.white,
      idPrefix: 'EMPLOYEE NO.',
    };
  }
  if (variant === 'yellow') {
    return {
      top: DEPED_ID_CARD_COLORS.yellowTop,
      bottom: DEPED_ID_CARD_COLORS.yellowBottom,
      flameOuter: DEPED_ID_CARD_COLORS.yellowFlameOuter,
      flameInner: DEPED_ID_CARD_COLORS.yellowFlameInner,
      text: DEPED_ID_CARD_COLORS.inkBlack,
      positionText: DEPED_ID_CARD_COLORS.yellowPositionInk,
      idPrefix: 'ID NO.',
    };
  }
  return {
    top: DEPED_ID_CARD_COLORS.redTop,
    bottom: DEPED_ID_CARD_COLORS.redBottom,
    flameOuter: DEPED_ID_CARD_COLORS.flameOuter,
    flameInner: DEPED_ID_CARD_COLORS.flameInner,
    text: DEPED_ID_CARD_COLORS.white,
    positionText: DEPED_ID_CARD_COLORS.white,
    idPrefix: 'EMPLOYEE NO.',
  };
}

function computeCoverRect(
  natW: number,
  natH: number,
  boxW: number,
  boxH: number
): { width: number; height: number; left: number; top: number } {
  if (!natW || !natH) {
    return { width: boxW, height: boxH, left: 0, top: 0 };
  }
  const scale = Math.max(boxW / natW, boxH / natH);
  const width = Math.round(natW * scale);
  const height = Math.round(natH * scale);
  const left = Math.round((boxW - width) / 2);
  const top = Math.round(Math.min(0, (boxH - height) * 0.15));
  return { width, height, left, top };
}

export const DepEdTeacherIdCard: React.FC<DepEdTeacherIdCardProps> = ({
  firstName,
  middleName,
  lastName,
  suffix,
  fullName,
  employeeId,
  position,
  department,
  contactNumber,
  schoolName,
  school,
  photoUrl,
  qrValue,
  variant,
  showBack = true,
  cardRef,
}) => {
  const { fonts } = useTheme();
  const activeVariant = variant || detectDepEdIdVariant(position);
  const palette = getVariantTheme(activeVariant);

  const logos = resolveDmosLogoUrls(school);
  const sealLogo = logos.left || logos.footer;
  const bottomDepEdLogo =
    logos.right || (logos.footer && logos.footer !== sealLogo ? logos.footer : null);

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

  const { lastNameLine, firstNameLine, initials } = splitEmployeeIdName({
    firstName,
    middleName,
    lastName,
    suffix,
    fullName,
  });

  const cleanPosition = (position || 'Teacher').trim();
  const cleanSchool = (schoolName || school?.school_name || 'Authorized School Campus')
    .trim()
    .toUpperCase();
  const cleanEmployeeId = (employeeId || '—').trim().toUpperCase();
  const empLineText = `${palette.idPrefix} ${cleanEmployeeId}`;
  const regionLabel = formatDepEdRegionLabel(school?.region);
  const divisionLabel = formatDepEdDivisionLabel(school?.division);

  const addressLine =
    String(school?.address || '').trim() || 'DepEd Complex, Meralco Avenue, Pasig City';
  const contactOrWebLine =
    String(school?.email || '').trim() ||
    String(school?.contact_number || '').trim() ||
    'www.deped.gov.ph';
  const signatoryName = (
    String(school?.principal_name || '').trim() || 'SCHOOL HEAD / PRINCIPAL'
  ).toUpperCase();
  const signatoryTitle =
    String(school?.principal_title || '').trim() || 'Principal / Authorized Signatory';
  const emergencyContact =
    String(contactNumber || '').trim() ||
    String(school?.contact_number || '').trim() ||
    '09XX-XXX-XXXX';
  const cleanDepartment = String(department || '').trim();
  const cleanSchoolId = String(school?.school_id || school?.deped_school_id || '').trim();

  const positionFontSize =
    cleanPosition.length <= 14
      ? 21
      : cleanPosition.length <= 20
        ? 17.5
        : cleanPosition.length <= 26
          ? 14.5
          : 12;
  const lastNameFontSize =
    lastNameLine.length <= 12 ? 22 : lastNameLine.length <= 17 ? 18.5 : 15.5;
  const firstNameFontSize =
    firstNameLine.length <= 16 ? 16.5 : firstNameLine.length <= 22 ? 14 : 12;
  const empNoFontSize =
    empLineText.length <= 24 ? 12.2 : empLineText.length <= 30 ? 10.6 : 9.4;

  const coverRect = photoDims
    ? computeCoverRect(photoDims.w, photoDims.h, PHOTO_BOX_W, PHOTO_BOX_H)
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
        backgroundColor: DEPED_ID_CARD_COLORS.white,
        fontFamily: fonts.display,
      }}
    >
      {/* ===================== FRONT CARD (DepEd Order No. 31, s. 2019) ===================== */}
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5 }}>
        {showBack ? (
          <div
            style={{
              fontSize: 10,
              fontWeight: 800,
              letterSpacing: '0.1em',
              color: DEPED_ID_CARD_COLORS.inkSubtle,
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
            backgroundColor: DEPED_ID_CARD_COLORS.white,
            borderWidth: 1.5,
            borderStyle: 'solid',
            borderColor: DEPED_ID_CARD_COLORS.borderDark,
            borderRadius: 6,
            overflow: 'hidden',
            boxShadow: DEPED_ID_CARD_COLORS.shadow,
            textAlign: 'left',
            userSelect: 'none',
          }}
        >
          {/* Top Colored DepEd Flame Section (65% height) */}
          <div
            style={{
              position: 'relative',
              height: 334,
              background: `linear-gradient(165deg, ${palette.top} 0%, ${palette.bottom} 100%)`,
              overflow: 'hidden',
            }}
          >
            <svg
              viewBox="0 0 320 334"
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
                d="M 88,0 C 122,48 258,100 286,204 C 304,268 254,316 196,334 L 22,334 C 76,268 186,220 198,142 C 206,86 154,36 112,0 Z"
                fill={palette.flameOuter}
                opacity="0.72"
              />
              <path
                d="M 0,184 C 74,118 176,126 196,76 C 208,46 192,20 172,0 L 224,0 C 266,54 320,104 320,184 L 320,334 L 116,334 C 156,286 210,234 198,176 C 186,118 82,164 0,248 Z"
                fill={palette.flameInner}
                opacity="0.58"
              />
              <path
                d="M 18,46 C 72,72 138,118 128,186 C 118,244 46,282 0,320 L 0,256 C 48,224 92,190 88,146 C 84,104 42,74 18,46 Z"
                fill={palette.flameOuter}
                opacity="0.46"
              />
            </svg>

            {/* Right Vertical Position Strip — pure CSS rotate(-90deg) for crisp UI + html2canvas PDF */}
            <div
              style={{
                position: 'absolute',
                top: 14,
                right: 8,
                bottom: 34,
                width: 34,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                zIndex: 2,
                overflow: 'visible',
                pointerEvents: 'none',
              }}
            >
              <span
                style={{
                  display: 'inline-block',
                  width: 280,
                  textAlign: 'center',
                  transform: 'rotate(-90deg)',
                  transformOrigin: 'center center',
                  color: palette.positionText,
                  fontFamily: fonts.display,
                  fontWeight: 900,
                  fontSize: positionFontSize,
                  lineHeight: 1.05,
                  letterSpacing: '0.3px',
                  whiteSpace: 'nowrap',
                }}
              >
                {cleanPosition}
              </span>
            </div>

            {/* Left Content Stack: Circular DepEd Seal, Surname/Given Name, School/Office */}
            <div
              style={{
                position: 'relative',
                zIndex: 2,
                padding: '18px 50px 10px 16px',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'flex-start',
              }}
            >
              <div
                style={{
                  width: 96,
                  height: 96,
                  borderRadius: '50%',
                  backgroundColor: DEPED_ID_CARD_COLORS.white,
                  padding: 4,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  boxShadow: DEPED_ID_CARD_COLORS.photoShadow,
                  marginLeft: 6,
                }}
              >
                {sealLogo ? (
                  <img
                    src={sealLogo}
                    alt="Department of Education Seal"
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
                  <ShieldCheck size={46} color={DEPED_ID_CARD_COLORS.depedBlue} />
                )}
              </div>

              <div style={{ marginTop: 14, width: '100%' }}>
                <div
                  style={{
                    color: palette.text,
                    fontWeight: 900,
                    fontSize: lastNameFontSize,
                    lineHeight: 1.05,
                    letterSpacing: '-0.2px',
                    wordBreak: 'break-word',
                  }}
                >
                  {lastNameLine}
                </div>
                {firstNameLine ? (
                  <div
                    style={{
                      color: palette.text,
                      fontWeight: 800,
                      fontSize: firstNameFontSize,
                      lineHeight: 1.12,
                      marginTop: 2,
                      wordBreak: 'break-word',
                    }}
                  >
                    {firstNameLine}
                  </div>
                ) : null}
              </div>

              <div
                style={{
                  marginTop: 10,
                  color: palette.text,
                  fontWeight: 800,
                  fontSize: 12.2,
                  lineHeight: 1.24,
                  letterSpacing: '0.15px',
                  maxWidth: 234,
                  display: '-webkit-box',
                  WebkitLineClamp: 3,
                  WebkitBoxOrient: 'vertical',
                  overflow: 'hidden',
                }}
              >
                {cleanSchool}
              </div>
            </div>

            {/* Full-Width Employee / ID Number Line */}
            <div
              style={{
                position: 'absolute',
                left: 16,
                right: 16,
                bottom: 8,
                zIndex: 2,
                color: palette.text,
                fontFamily: fonts.mono,
                fontWeight: 700,
                fontSize: empNoFontSize,
                letterSpacing: '0.4px',
                whiteSpace: 'nowrap',
              }}
            >
              {empLineText}
            </div>
          </div>

          {/* Bottom White Zone: Region, Division & Pure DepEd Logo (Uncluttered Front per DO 31) */}
          <div
            style={{
              position: 'relative',
              height: 178,
              backgroundColor: DEPED_ID_CARD_COLORS.white,
              padding: '10px 132px 14px 14px',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
            }}
          >
            <div>
              <div
                style={{
                  color: DEPED_ID_CARD_COLORS.inkBlack,
                  fontWeight: 900,
                  fontSize: 13.5,
                  lineHeight: 1.1,
                  letterSpacing: '-0.2px',
                  textTransform: 'uppercase',
                }}
              >
                {regionLabel}
              </div>
              <div
                style={{
                  color: DEPED_ID_CARD_COLORS.inkBlack,
                  fontWeight: 800,
                  fontSize: 10.8,
                  lineHeight: 1.2,
                  marginTop: 2,
                  display: '-webkit-box',
                  WebkitLineClamp: 2,
                  WebkitBoxOrient: 'vertical',
                  overflow: 'hidden',
                }}
              >
                {divisionLabel}
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-start' }}>
              {bottomDepEdLogo ? (
                <img
                  src={bottomDepEdLogo}
                  alt="Department of Education Logo"
                  crossOrigin="anonymous"
                  style={{
                    maxWidth: 148,
                    maxHeight: 62,
                    width: 'auto',
                    height: 'auto',
                    objectFit: 'contain',
                    display: 'block',
                  }}
                />
              ) : (
                <div style={{ lineHeight: 1 }}>
                  <div style={{ fontWeight: 900, fontSize: 28, letterSpacing: '-0.8px' }}>
                    <span style={{ color: DEPED_ID_CARD_COLORS.depedBlue }}>Dep</span>
                    <span style={{ color: DEPED_ID_CARD_COLORS.depedRed }}>ED</span>
                  </div>
                  <div
                    style={{
                      fontSize: 7.4,
                      fontWeight: 800,
                      color: DEPED_ID_CARD_COLORS.depedBlue,
                      letterSpacing: '0.35px',
                      marginTop: 2,
                    }}
                  >
                    DEPARTMENT OF EDUCATION
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Unstretched Employee Portrait Photo (Exact Cover Rect Geometry) */}
          <div
            style={{
              position: 'absolute',
              right: 10,
              bottom: 12,
              width: PHOTO_BOX_W,
              height: PHOTO_BOX_H,
              zIndex: 3,
              borderRadius: 8,
              overflow: 'hidden',
              borderWidth: 1.5,
              borderStyle: 'solid',
              borderColor: DEPED_ID_CARD_COLORS.qrBorder,
              backgroundColor: DEPED_ID_CARD_COLORS.avatarBg,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {safePhoto ? (
              <img
                ref={photoImgRef}
                src={safePhoto}
                alt={fullName}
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
                  gap: 6,
                  color: DEPED_ID_CARD_COLORS.avatarText,
                }}
              >
                <div
                  style={{
                    width: 52,
                    height: 52,
                    borderRadius: '50%',
                    backgroundColor: DEPED_ID_CARD_COLORS.white,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontWeight: 900,
                    fontSize: 20,
                    color: DEPED_ID_CARD_COLORS.avatarText,
                  }}
                >
                  {initials}
                </div>
                <span
                  style={{
                    fontSize: 8.2,
                    fontWeight: 700,
                    color: DEPED_ID_CARD_COLORS.inkSubtle,
                    textTransform: 'uppercase',
                    letterSpacing: '0.4px',
                  }}
                >
                  ID PHOTO
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Dashed Fold / Cut Guide + BACK CARD (DepEd Order No. 31, s. 2019) */}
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
              borderLeftColor: DEPED_ID_CARD_COLORS.foldDash,
            }}
          />

          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5 }}>
            <div
              style={{
                fontSize: 10,
                fontWeight: 800,
                letterSpacing: '0.1em',
                color: DEPED_ID_CARD_COLORS.inkSubtle,
                textTransform: 'uppercase',
              }}
            >
              BACK
            </div>

            <div
              data-id-side="back"
              style={{
                width: 320,
                height: 512,
                backgroundColor: DEPED_ID_CARD_COLORS.white,
                borderWidth: 1.5,
                borderStyle: 'solid',
                borderColor: DEPED_ID_CARD_COLORS.borderDark,
                borderRadius: 6,
                overflow: 'hidden',
                boxShadow: DEPED_ID_CARD_COLORS.shadow,
                padding: '18px 18px 14px 18px',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                textAlign: 'center',
                color: DEPED_ID_CARD_COLORS.inkBlack,
                userSelect: 'none',
              }}
            >
              {/* Top: Department Header & School Address / Contact */}
              <div>
                <div
                  style={{
                    fontWeight: 900,
                    fontSize: 12.2,
                    letterSpacing: '0.35px',
                    color: DEPED_ID_CARD_COLORS.inkBlack,
                  }}
                >
                  DEPARTMENT OF EDUCATION
                </div>
                <div
                  style={{
                    fontSize: 9.2,
                    fontWeight: 600,
                    color: DEPED_ID_CARD_COLORS.inkSubtle,
                    lineHeight: 1.32,
                    marginTop: 3,
                  }}
                >
                  {addressLine}
                </div>
                <div
                  style={{
                    fontSize: 8.8,
                    fontWeight: 600,
                    color: DEPED_ID_CARD_COLORS.inkSubtle,
                    marginTop: 1,
                  }}
                >
                  {contactOrWebLine}
                </div>
              </div>

              {/* Issuing Authority Signatory Block */}
              <div style={{ marginTop: 14 }}>
                <div
                  style={{
                    width: '76%',
                    height: 18,
                    margin: '0 auto 3px',
                    borderBottomWidth: 1,
                    borderBottomStyle: 'solid',
                    borderBottomColor: DEPED_ID_CARD_COLORS.boxBorder,
                  }}
                />
                <div
                  style={{
                    fontWeight: 900,
                    fontSize: 11.5,
                    color: DEPED_ID_CARD_COLORS.inkBlack,
                    letterSpacing: '0.2px',
                  }}
                >
                  {signatoryName}
                </div>
                <div
                  style={{
                    fontSize: 8.8,
                    fontWeight: 600,
                    color: DEPED_ID_CARD_COLORS.inkSubtle,
                    marginTop: 1,
                  }}
                >
                  ({signatoryTitle})
                </div>
              </div>

              {/* Emergency Contact Box */}
              <div
                style={{
                  marginTop: 10,
                  borderWidth: 1.2,
                  borderStyle: 'solid',
                  borderColor: DEPED_ID_CARD_COLORS.boxBorder,
                  borderRadius: 3,
                  padding: '7px 10px',
                }}
              >
                <div
                  style={{
                    fontSize: 9.2,
                    fontWeight: 700,
                    color: DEPED_ID_CARD_COLORS.inkBlack,
                  }}
                >
                  In case of emergency, please contact:
                </div>
                <div
                  style={{
                    fontSize: 11.2,
                    fontFamily: fonts.mono,
                    fontWeight: 800,
                    color: DEPED_ID_CARD_COLORS.inkBlack,
                    marginTop: 3,
                  }}
                >
                  {emergencyContact}
                </div>
              </div>

              {/* Other Information Box — Holds Official AttendSure Verification QR Code & Staff Details */}
              <div
                style={{
                  marginTop: 10,
                  flex: 1,
                  borderWidth: 1.2,
                  borderStyle: 'solid',
                  borderColor: DEPED_ID_CARD_COLORS.boxBorder,
                  borderRadius: 3,
                  padding: '8px 10px 9px',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <div
                  style={{
                    fontSize: 9.4,
                    fontWeight: 800,
                    color: DEPED_ID_CARD_COLORS.inkBlack,
                  }}
                >
                  Other Information
                </div>

                <div
                  style={{
                    width: 112,
                    height: 112,
                    padding: 4,
                    backgroundColor: QR_COLORS.background,
                    borderWidth: 1,
                    borderStyle: 'solid',
                    borderColor: DEPED_ID_CARD_COLORS.qrBorder,
                    borderRadius: 5,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <QrCodeSvg
                    value={qrValue}
                    size={102}
                    label={`Official Employee QR code for ${fullName}`}
                    style={{ width: '100%', height: '100%' }}
                  />
                </div>

                <div
                  style={{
                    width: '100%',
                    fontSize: 8.1,
                    lineHeight: 1.35,
                    color: DEPED_ID_CARD_COLORS.inkSubtle,
                    fontWeight: 600,
                  }}
                >
                  <div style={{ fontFamily: fonts.mono, fontWeight: 700, color: DEPED_ID_CARD_COLORS.inkBlack }}>
                    {empLineText}
                    {cleanSchoolId ? ` · SCHOOL ID: ${cleanSchoolId}` : ''}
                  </div>
                  {cleanDepartment ? <div>Dept: {cleanDepartment}</div> : null}
                </div>
              </div>

              {/* Bottom Employee Name & Signature Line */}
              <div style={{ marginTop: 12 }}>
                <div
                  style={{
                    fontSize: 9.5,
                    fontWeight: 800,
                    color: DEPED_ID_CARD_COLORS.inkBlack,
                    textTransform: 'uppercase',
                    minHeight: 13,
                  }}
                >
                  {fullName}
                </div>
                <div
                  style={{
                    width: '86%',
                    margin: '2px auto 3px',
                    borderBottomWidth: 1.2,
                    borderBottomStyle: 'solid',
                    borderBottomColor: DEPED_ID_CARD_COLORS.inkBlack,
                  }}
                />
                <div
                  style={{
                    fontSize: 8.6,
                    fontWeight: 700,
                    color: DEPED_ID_CARD_COLORS.inkBlack,
                  }}
                >
                  Name and Signature of Employee
                </div>
              </div>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
};
