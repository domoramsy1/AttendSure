// AttendSure Mobile - Official DepEd Order No. 31, s. 2019 Employee ID Card (Front & Back + QR)
// File: D:\AttendSure\mobile\src\components\common\DepEdTeacherIdCard.tsx

import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import QRCode from 'react-native-qrcode-svg';
import Svg, { Defs, LinearGradient, Stop, Rect, Path, Text as SvgText } from 'react-native-svg';
import { DEPED_ID_CARD_COLORS, QR_COLORS, FONTS } from '../../theme/tokens';
import { useThemeMode } from '../../context/ThemeContext';
import { resolveMediaUrl } from '../../utils/helpers';
import { type MobileSchoolBranding } from '../../utils/mobileExport';
import { useMobileSchoolBranding } from '../reports/DepEdReportHeaderFooter';

export type DepEdIdCardVariant = 'red' | 'blue' | 'yellow';

const VARIANT_OPTIONS: ReadonlyArray<{
  value: DepEdIdCardVariant;
  label: string;
  swatch: string;
}> = [
  { value: 'red', label: 'Red', swatch: DEPED_ID_CARD_COLORS.redTop },
  { value: 'blue', label: 'Blue', swatch: DEPED_ID_CARD_COLORS.blueTop },
  { value: 'yellow', label: 'Yellow', swatch: DEPED_ID_CARD_COLORS.yellowTop },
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
  schoolName?: string | null;
  school?: MobileSchoolBranding | null;
  photoUrl?: string | null;
  qrValue?: string;
}

const NAME_SUFFIX_PATTERN = /^(JR\.?|SR\.?|II|III|IV|V)$/i;

function splitEmployeeIdName(params: {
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
    const lastPart = suffixToken ? `${lastToken} ${suffixToken}` : lastToken;
    return {
      lastNameLine: `${lastPart.toUpperCase()},`,
      firstNameLine: tokens.join(' ').toUpperCase(),
      initials: `${(tokens[0] || lastToken).charAt(0)}${lastToken.charAt(0)}`.toUpperCase(),
    };
  }

  const fallback = (full || 'EMPLOYEE').toUpperCase();
  return {
    lastNameLine: fallback,
    firstNameLine: '',
    initials: fallback.slice(0, 2),
  };
}

function formatDivision(division?: string | null): string {
  const cleaned = String(division || '').trim();
  if (!cleaned) return 'Schools Division Office';
  if (/^division\b/i.test(cleaned) || /^schools\s+division\b/i.test(cleaned)) {
    return cleaned;
  }
  return `Division of ${cleaned}`;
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
}) => {
  const { palette: appPalette } = useThemeMode();
  const { branding, serverBase } = useMobileSchoolBranding(school);
  const activeSchool = branding || school || null;

  const [side, setSide] = useState<'front' | 'back'>('front');
  const [variant, setVariant] = useState<DepEdIdCardVariant>(() =>
    detectDepEdIdVariant(position)
  );

  useEffect(() => {
    setVariant(detectDepEdIdVariant(position));
  }, [position]);

  const vp =
    variant === 'blue'
      ? {
          top: DEPED_ID_CARD_COLORS.blueTop,
          bottom: DEPED_ID_CARD_COLORS.blueBottom,
          flameOuter: DEPED_ID_CARD_COLORS.blueFlameOuter,
          flameInner: DEPED_ID_CARD_COLORS.blueFlameInner,
          text: DEPED_ID_CARD_COLORS.white,
          posText: DEPED_ID_CARD_COLORS.white,
          idPrefix: 'EMPLOYEE NO.',
        }
      : variant === 'yellow'
        ? {
            top: DEPED_ID_CARD_COLORS.yellowTop,
            bottom: DEPED_ID_CARD_COLORS.yellowBottom,
            flameOuter: DEPED_ID_CARD_COLORS.yellowFlameOuter,
            flameInner: DEPED_ID_CARD_COLORS.yellowFlameInner,
            text: DEPED_ID_CARD_COLORS.inkBlack,
            posText: DEPED_ID_CARD_COLORS.yellowPositionInk,
            idPrefix: 'ID NO.',
          }
        : {
            top: DEPED_ID_CARD_COLORS.redTop,
            bottom: DEPED_ID_CARD_COLORS.redBottom,
            flameOuter: DEPED_ID_CARD_COLORS.flameOuter,
            flameInner: DEPED_ID_CARD_COLORS.flameInner,
            text: DEPED_ID_CARD_COLORS.white,
            posText: DEPED_ID_CARD_COLORS.white,
            idPrefix: 'EMPLOYEE NO.',
          };

  const sealUri =
    resolveMediaUrl(activeSchool?.left_logo, serverBase) ||
    resolveMediaUrl(activeSchool?.school_logo, serverBase);
  const rightLogoRaw = resolveMediaUrl(activeSchool?.right_logo, serverBase);
  const schoolLogoRaw = resolveMediaUrl(activeSchool?.school_logo, serverBase);
  const bottomLogoUri =
    rightLogoRaw || (schoolLogoRaw && schoolLogoRaw !== sealUri ? schoolLogoRaw : null);
  const safePhotoUri = resolveMediaUrl(photoUrl, serverBase);

  const { lastNameLine, firstNameLine, initials } = splitEmployeeIdName({
    firstName,
    middleName,
    lastName,
    suffix,
    fullName,
  });

  const cleanPosition = (position || 'Teacher').trim();
  const cleanSchool = (schoolName || activeSchool?.school_name || 'Authorized School Campus')
    .trim()
    .toUpperCase();
  const cleanEmployeeId = (employeeId || '—').trim().toUpperCase();
  const empLineText = `${vp.idPrefix} ${cleanEmployeeId}`;
  const regionLabel = (activeSchool?.region || 'DEPED REGION').trim().toUpperCase();
  const divisionLabel = formatDivision(activeSchool?.division);
  const resolvedQrValue = qrValue || `ATTENDSURE:TEACHER:${cleanEmployeeId}`;

  const addressLine =
    String(activeSchool?.address || '').trim() || 'DepEd Complex, Meralco Avenue, Pasig City';
  const contactOrWeb =
    String(activeSchool?.email || '').trim() ||
    String(activeSchool?.contact_number || '').trim() ||
    'www.deped.gov.ph';
  const signatoryName = (
    String(activeSchool?.principal_name || '').trim() || 'SCHOOL HEAD / PRINCIPAL'
  ).toUpperCase();
  const signatoryTitle =
    String(activeSchool?.principal_title || '').trim() || 'Principal / Authorized Signatory';
  const emergencyContact =
    String(contactNumber || '').trim() ||
    String(activeSchool?.contact_number || '').trim() ||
    '09XX-XXX-XXXX';
  const cleanDept = String(department || '').trim();
  const cleanSchoolId = String(activeSchool?.school_id || '').trim();

  const posFontSize =
    cleanPosition.length <= 14
      ? 19.5
      : cleanPosition.length <= 20
        ? 16
        : cleanPosition.length <= 26
          ? 13.5
          : 11.5;
  const lastFontSize = lastNameLine.length <= 12 ? 20 : lastNameLine.length <= 17 ? 17 : 14.5;
  const firstFontSize = firstNameLine.length <= 16 ? 15 : firstNameLine.length <= 22 ? 13 : 11.5;
  const empFontSize = empLineText.length <= 24 ? 11.2 : empLineText.length <= 30 ? 9.8 : 8.6;

  return (
    <View style={styles.wrapper}>
      {/* Controls Row: Front / Back Switch + DepEd Order No. 31 Color Tiers */}
      <View style={styles.controlsRow}>
        <View style={[styles.toggleGroup, { borderColor: appPalette.border }]}>
          <TouchableOpacity
            onPress={() => setSide('front')}
            style={[
              styles.toggleBtn,
              side === 'front' && { backgroundColor: appPalette.primary },
            ]}
          >
            <Text
              style={[
                styles.toggleText,
                { color: side === 'front' ? appPalette.onPrimary : appPalette.textSecondary },
              ]}
            >
              Front
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setSide('back')}
            style={[
              styles.toggleBtn,
              side === 'back' && { backgroundColor: appPalette.primary },
            ]}
          >
            <Text
              style={[
                styles.toggleText,
                { color: side === 'back' ? appPalette.onPrimary : appPalette.textSecondary },
              ]}
            >
              Back (QR)
            </Text>
          </TouchableOpacity>
        </View>

        <View style={styles.tierRow}>
          {VARIANT_OPTIONS.map((opt) => {
            const active = variant === opt.value;
            return (
              <TouchableOpacity
                key={opt.value}
                onPress={() => setVariant(opt.value)}
                style={[
                  styles.tierChip,
                  {
                    borderColor: active ? appPalette.primary : appPalette.border,
                    backgroundColor: active ? appPalette.primarySoft : appPalette.surfaceSubtle,
                  },
                ]}
              >
                <View style={[styles.tierDot, { backgroundColor: opt.swatch }]} />
                <Text
                  style={[
                    styles.tierLabel,
                    { color: active ? appPalette.primary : appPalette.textSecondary },
                  ]}
                >
                  {opt.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      {side === 'front' ? (
        /* ===================== FRONT CARD (DepEd Order No. 31, s. 2019) ===================== */
        <View style={styles.card}>
          <View style={styles.topSection}>
            <Svg
              viewBox="0 0 296 308"
              width="100%"
              height="100%"
              preserveAspectRatio="none"
              style={StyleSheet.absoluteFill}
            >
              <Defs>
                <LinearGradient id="depedCardGrad" x1="0" y1="0" x2="0.2" y2="1">
                  <Stop offset="0" stopColor={vp.top} />
                  <Stop offset="1" stopColor={vp.bottom} />
                </LinearGradient>
              </Defs>
              <Rect x="0" y="0" width="296" height="308" fill="url(#depedCardGrad)" />
              <Path
                d="M 82,0 C 114,44 240,92 266,188 C 282,248 236,292 182,308 L 20,308 C 70,248 172,202 184,132 C 192,80 144,34 104,0 Z"
                fill={vp.flameOuter}
                opacity={0.72}
              />
              <Path
                d="M 0,170 C 68,110 162,116 182,70 C 194,42 178,18 160,0 L 208,0 C 246,50 296,96 296,170 L 296,308 L 108,308 C 145,264 195,216 184,162 C 172,110 76,152 0,230 Z"
                fill={vp.flameInner}
                opacity={0.58}
              />
              <Path
                d="M 16,42 C 66,66 128,108 118,172 C 110,226 42,260 0,296 L 0,236 C 44,206 86,176 82,134 C 78,96 38,68 16,42 Z"
                fill={vp.flameOuter}
                opacity={0.46}
              />
              <SvgText
                x={276}
                y={144}
                fill={vp.posText}
                fontSize={posFontSize}
                fontWeight="900"
                textAnchor="middle"
                transform="rotate(-90, 276, 144)"
              >
                {cleanPosition}
              </SvgText>
            </Svg>

            <View style={styles.topContent}>
              <View style={styles.sealWrap}>
                {sealUri ? (
                  <Image source={{ uri: sealUri }} style={styles.sealImg} contentFit="contain" />
                ) : (
                  <Ionicons name="shield-checkmark" size={40} color={DEPED_ID_CARD_COLORS.depedBlue} />
                )}
              </View>

              <View style={styles.nameBlock}>
                <Text
                  style={[styles.lastNameText, { fontSize: lastFontSize, color: vp.text }]}
                  numberOfLines={2}
                >
                  {lastNameLine}
                </Text>
                {firstNameLine ? (
                  <Text
                    style={[styles.firstNameText, { fontSize: firstFontSize, color: vp.text }]}
                    numberOfLines={2}
                  >
                    {firstNameLine}
                  </Text>
                ) : null}
              </View>

              <Text style={[styles.schoolNameText, { color: vp.text }]} numberOfLines={3}>
                {cleanSchool}
              </Text>
            </View>

            <View style={styles.empNoWrap}>
              <Text
                style={[styles.empNoText, { fontSize: empFontSize, color: vp.text }]}
                numberOfLines={1}
                adjustsFontSizeToFit
              >
                {empLineText}
              </Text>
            </View>
          </View>

          <View style={styles.bottomSection}>
            <View>
              <Text style={styles.regionText} numberOfLines={2}>
                {regionLabel}
              </Text>
              <Text style={styles.divisionText} numberOfLines={2}>
                {divisionLabel}
              </Text>
            </View>

            <View style={styles.frontLogoWrap}>
              {bottomLogoUri ? (
                <Image source={{ uri: bottomLogoUri }} style={styles.bottomLogo} contentFit="contain" />
              ) : (
                <View>
                  <Text style={styles.depedWordmark}>
                    <Text style={{ color: DEPED_ID_CARD_COLORS.depedBlue }}>Dep</Text>
                    <Text style={{ color: DEPED_ID_CARD_COLORS.depedRed }}>ED</Text>
                  </Text>
                  <Text style={styles.depedSub}>DEPARTMENT OF EDUCATION</Text>
                </View>
              )}
            </View>
          </View>

          <View style={styles.photoBox}>
            {safePhotoUri ? (
              <Image
                source={{ uri: safePhotoUri }}
                style={styles.photoImg}
                contentFit="cover"
                contentPosition="top"
              />
            ) : (
              <View style={styles.photoFallback}>
                <View style={styles.photoCircle}>
                  <Text style={styles.photoInitials}>{initials}</Text>
                </View>
                <Text style={styles.photoCaption}>ID PHOTO</Text>
              </View>
            )}
          </View>
        </View>
      ) : (
        /* ===================== BACK CARD (DepEd Order No. 31, s. 2019 + QR) ===================== */
        <View style={[styles.card, styles.backCard]}>
          <View style={styles.backHeader}>
            <Text style={styles.backDept}>DEPARTMENT OF EDUCATION</Text>
            <Text style={styles.backAddr} numberOfLines={2}>
              {addressLine}
            </Text>
            <Text style={styles.backWeb} numberOfLines={1}>
              {contactOrWeb}
            </Text>
          </View>

          <View style={styles.backSigBlock}>
            <View style={styles.backSigLine} />
            <Text style={styles.backSigName} numberOfLines={1}>
              {signatoryName}
            </Text>
            <Text style={styles.backSigTitle} numberOfLines={1}>
              ({signatoryTitle})
            </Text>
          </View>

          <View style={styles.backBox}>
            <Text style={styles.backBoxTitle}>In case of emergency, please contact:</Text>
            <Text style={styles.backEmergencyNum}>{emergencyContact}</Text>
          </View>

          <View style={[styles.backBox, styles.backOtherBox]}>
            <Text style={styles.backBoxTitle}>Other Information</Text>
            <View style={styles.backQrFrame}>
              <QRCode
                value={resolvedQrValue}
                size={96}
                color={QR_COLORS.foreground}
                backgroundColor={QR_COLORS.background}
              />
            </View>
            <View style={{ alignItems: 'center' }}>
              <Text style={styles.backMetaId} numberOfLines={1}>
                {empLineText}
                {cleanSchoolId ? ` · SCHOOL ID: ${cleanSchoolId}` : ''}
              </Text>
              {cleanDept ? (
                <Text style={styles.backMetaSub} numberOfLines={1}>
                  Dept: {cleanDept}
                </Text>
              ) : null}
            </View>
          </View>

          <View style={styles.backEmpSig}>
            <Text style={styles.backEmpName} numberOfLines={1}>
              {fullName.toUpperCase()}
            </Text>
            <View style={styles.backEmpRule} />
            <Text style={styles.backEmpCaption}>Name and Signature of Employee</Text>
          </View>
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    alignItems: 'center',
    gap: 10,
  },
  controlsRow: {
    width: 296,
    gap: 8,
    alignItems: 'center',
  },
  toggleGroup: {
    flexDirection: 'row',
    borderWidth: 1,
    borderRadius: 8,
    overflow: 'hidden',
    width: '100%',
  },
  toggleBtn: {
    flex: 1,
    paddingVertical: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toggleText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  tierRow: {
    flexDirection: 'row',
    gap: 6,
    justifyContent: 'center',
  },
  tierChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  tierDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    borderWidth: 0.75,
    borderColor: DEPED_ID_CARD_COLORS.boxBorder,
  },
  tierLabel: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  card: {
    width: 296,
    height: 474,
    backgroundColor: DEPED_ID_CARD_COLORS.white,
    borderWidth: 1.5,
    borderColor: DEPED_ID_CARD_COLORS.borderDark,
    borderRadius: 6,
    overflow: 'hidden',
    position: 'relative',
    alignSelf: 'center',
  },
  topSection: {
    height: 308,
    position: 'relative',
    overflow: 'hidden',
  },
  topContent: {
    paddingTop: 16,
    paddingLeft: 14,
    paddingRight: 44,
    alignItems: 'flex-start',
  },
  sealWrap: {
    width: 86,
    height: 86,
    borderRadius: 43,
    backgroundColor: DEPED_ID_CARD_COLORS.white,
    padding: 4,
    marginLeft: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sealImg: {
    width: '100%',
    height: '100%',
    borderRadius: 40,
  },
  nameBlock: {
    marginTop: 12,
    width: '100%',
  },
  lastNameText: {
    fontWeight: '900',
    lineHeight: 22,
    letterSpacing: -0.2,
  },
  firstNameText: {
    fontWeight: '800',
    lineHeight: 18,
    marginTop: 2,
  },
  schoolNameText: {
    marginTop: 9,
    fontWeight: '800',
    fontSize: 11.2,
    lineHeight: 14.5,
    maxWidth: 214,
  },
  empNoWrap: {
    position: 'absolute',
    left: 14,
    right: 14,
    bottom: 7,
  },
  empNoText: {
    fontFamily: FONTS.mono,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  bottomSection: {
    height: 166,
    backgroundColor: DEPED_ID_CARD_COLORS.white,
    paddingTop: 9,
    paddingBottom: 12,
    paddingLeft: 12,
    paddingRight: 122,
    justifyContent: 'space-between',
  },
  regionText: {
    color: DEPED_ID_CARD_COLORS.inkBlack,
    fontWeight: '900',
    fontSize: 12.8,
    lineHeight: 14.5,
  },
  divisionText: {
    color: DEPED_ID_CARD_COLORS.inkBlack,
    fontWeight: '800',
    fontSize: 10,
    lineHeight: 12.5,
    marginTop: 2,
  },
  frontLogoWrap: {
    alignItems: 'flex-start',
    justifyContent: 'center',
  },
  bottomLogo: {
    width: 132,
    height: 54,
  },
  depedWordmark: {
    fontWeight: '900',
    fontSize: 24,
    lineHeight: 25,
    letterSpacing: -0.6,
  },
  depedSub: {
    fontSize: 6.5,
    fontWeight: '800',
    color: DEPED_ID_CARD_COLORS.depedBlue,
    marginTop: 1,
  },
  photoBox: {
    position: 'absolute',
    right: 10,
    bottom: 11,
    width: 104,
    height: 134,
    borderRadius: 8,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: DEPED_ID_CARD_COLORS.qrBorder,
    backgroundColor: DEPED_ID_CARD_COLORS.avatarBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoImg: {
    width: '100%',
    height: '100%',
  },
  photoFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  photoCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: DEPED_ID_CARD_COLORS.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoInitials: {
    fontSize: 19,
    fontWeight: '900',
    color: DEPED_ID_CARD_COLORS.avatarText,
  },
  photoCaption: {
    fontSize: 8,
    fontWeight: '700',
    color: DEPED_ID_CARD_COLORS.inkSubtle,
    letterSpacing: 0.4,
  },
  backCard: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 12,
    justifyContent: 'space-between',
    alignItems: 'stretch',
  },
  backHeader: {
    alignItems: 'center',
  },
  backDept: {
    fontSize: 11.5,
    fontWeight: '900',
    color: DEPED_ID_CARD_COLORS.inkBlack,
    letterSpacing: 0.3,
  },
  backAddr: {
    fontSize: 8.6,
    fontWeight: '600',
    color: DEPED_ID_CARD_COLORS.inkSubtle,
    textAlign: 'center',
    marginTop: 2,
  },
  backWeb: {
    fontSize: 8.4,
    fontWeight: '600',
    color: DEPED_ID_CARD_COLORS.inkSubtle,
    marginTop: 1,
  },
  backSigBlock: {
    alignItems: 'center',
    marginTop: 8,
  },
  backSigLine: {
    width: '76%',
    height: 16,
    borderBottomWidth: 1,
    borderBottomColor: DEPED_ID_CARD_COLORS.boxBorder,
    marginBottom: 2,
  },
  backSigName: {
    fontSize: 10.8,
    fontWeight: '900',
    color: DEPED_ID_CARD_COLORS.inkBlack,
  },
  backSigTitle: {
    fontSize: 8.2,
    fontWeight: '600',
    color: DEPED_ID_CARD_COLORS.inkSubtle,
  },
  backBox: {
    borderWidth: 1.2,
    borderColor: DEPED_ID_CARD_COLORS.boxBorder,
    borderRadius: 3,
    paddingHorizontal: 8,
    paddingVertical: 6,
    alignItems: 'center',
    marginTop: 8,
  },
  backBoxTitle: {
    fontSize: 8.8,
    fontWeight: '800',
    color: DEPED_ID_CARD_COLORS.inkBlack,
  },
  backEmergencyNum: {
    fontSize: 10.5,
    fontFamily: FONTS.mono,
    fontWeight: '800',
    color: DEPED_ID_CARD_COLORS.inkBlack,
    marginTop: 2,
  },
  backOtherBox: {
    flex: 1,
    justifyContent: 'space-between',
    paddingVertical: 7,
  },
  backQrFrame: {
    padding: 4,
    backgroundColor: QR_COLORS.background,
    borderWidth: 1,
    borderColor: DEPED_ID_CARD_COLORS.qrBorder,
    borderRadius: 5,
  },
  backMetaId: {
    fontSize: 7.8,
    fontFamily: FONTS.mono,
    fontWeight: '700',
    color: DEPED_ID_CARD_COLORS.inkBlack,
  },
  backMetaSub: {
    fontSize: 7.6,
    fontWeight: '600',
    color: DEPED_ID_CARD_COLORS.inkSubtle,
    marginTop: 1,
  },
  backEmpSig: {
    alignItems: 'center',
    marginTop: 10,
  },
  backEmpName: {
    fontSize: 8.8,
    fontWeight: '800',
    color: DEPED_ID_CARD_COLORS.inkBlack,
  },
  backEmpRule: {
    width: '86%',
    borderBottomWidth: 1.2,
    borderBottomColor: DEPED_ID_CARD_COLORS.inkBlack,
    marginVertical: 2,
  },
  backEmpCaption: {
    fontSize: 8,
    fontWeight: '700',
    color: DEPED_ID_CARD_COLORS.inkBlack,
  },
});

export default DepEdTeacherIdCard;
