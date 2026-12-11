// AttendSure Mobile - Official DepEd Region X (Northern Mindanao) Student ID Card (Front & Back + Signed QR)
// File: D:\AttendSure\mobile\src\components\common\DepEdStudentIdCard.tsx

import React, { useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import QRCode from 'react-native-qrcode-svg';
import Svg, { Defs, LinearGradient, Stop, Rect, Path, Text as SvgText } from 'react-native-svg';
import { DEPED_STUDENT_ID_COLORS, QR_COLORS, FONTS } from '../../theme/tokens';
import { useThemeMode } from '../../context/ThemeContext';
import { resolveMediaUrl } from '../../utils/helpers';
import { type MobileSchoolBranding } from '../../utils/mobileExport';
import { useMobileSchoolBranding } from '../reports/DepEdReportHeaderFooter';

export interface DepEdStudentIdCardProps {
  studentName: string;
  lrn: string;
  sectionLabel: string;
  schoolName?: string | null;
  schoolYear?: string | null;
  school?: MobileSchoolBranding | null;
  photoUrl?: string | null;
  qrValue: string;
  guardianName?: string | null;
  guardianContact?: string | null;
  studentAddress?: string | null;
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

function formatDivision(division?: string | null): string {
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
}) => {
  const { palette: appPalette } = useThemeMode();
  const { branding, serverBase } = useMobileSchoolBranding(school);
  const activeSchool = branding || school || null;
  const c = DEPED_STUDENT_ID_COLORS;

  const [side, setSide] = useState<'front' | 'back'>('front');

  const topSealUri =
    resolveMediaUrl(activeSchool?.school_logo, serverBase) ||
    resolveMediaUrl(activeSchool?.left_logo, serverBase);
  const rightLogoRaw = resolveMediaUrl(activeSchool?.right_logo, serverBase);
  const leftLogoRaw = resolveMediaUrl(activeSchool?.left_logo, serverBase);
  const bottomLogoUri =
    rightLogoRaw || (leftLogoRaw && leftLogoRaw !== topSealUri ? leftLogoRaw : null);
  const safePhotoUri = resolveMediaUrl(photoUrl, serverBase);

  const cleanName = String(studentName || 'Student').trim();
  const cleanLrn = String(lrn || '—').trim();
  const cleanSection = String(sectionLabel || 'Enrolled Learner').trim().toUpperCase();
  const cleanSchool = String(schoolName || activeSchool?.school_name || 'Authorized DepEd School').trim();
  const cleanRegion = (
    String(activeSchool?.region || '').trim() || 'REGION X — NORTHERN MINDANAO'
  ).toUpperCase();
  const cleanDivision = formatDivision(activeSchool?.division);
  const cleanSchoolAddress = String(activeSchool?.address || '').trim();
  const cleanSchoolId = String(activeSchool?.school_id || '').trim();
  const syLabel = formatSchoolYearTag(schoolYear || activeSchool?.academic_year);

  const emergencyName = String(guardianName || '').trim() || 'Parent / Legal Guardian';
  const emergencyAddress =
    String(studentAddress || '').trim() || cleanSchoolAddress || 'Registered Home Address';
  const emergencyPhone =
    String(guardianContact || '').trim() ||
    String(activeSchool?.contact_number || '').trim() ||
    '09XX-XXX-XXXX';
  const principalName = String(activeSchool?.principal_name || '').trim() || 'School Principal';
  const principalTitle = String(activeSchool?.principal_title || '').trim() || 'High School Principal';

  const nameFontSize =
    cleanName.length <= 16 ? 19.5 : cleanName.length <= 23 ? 16.5 : cleanName.length <= 30 ? 14 : 12.5;
  const initials = getStudentInitials(cleanName);

  return (
    <View style={styles.wrapper}>
      {/* Front / Back (Signed QR) Switch */}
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
            Front (ID)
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
            Back (Signed QR)
          </Text>
        </TouchableOpacity>
      </View>

      {side === 'front' ? (
        /* ===================== FRONT CARD (DepEd Region X Student ID) ===================== */
        <View style={styles.card}>
          <Svg
            viewBox="0 0 296 474"
            width="100%"
            height="100%"
            preserveAspectRatio="none"
            style={StyleSheet.absoluteFill}
          >
            <Defs>
              <LinearGradient id="r10StuGradFront" x1="0" y1="0" x2="0.15" y2="1">
                <Stop offset="0" stopColor={c.navyTop} />
                <Stop offset="0.54" stopColor={c.navyMid} />
                <Stop offset="1" stopColor={c.navyDeep} />
              </LinearGradient>
            </Defs>
            <Rect x="0" y="0" width="296" height="474" fill="url(#r10StuGradFront)" />
            <Rect
              x="-34"
              y="138"
              width="116"
              height="116"
              rx="10"
              transform="rotate(45 24 196)"
              fill={c.facetBlue}
              opacity={0.34}
            />
            <Rect
              x="196"
              y="242"
              width="126"
              height="126"
              rx="10"
              transform="rotate(45 259 305)"
              fill={c.facetSoft}
              opacity={0.22}
            />
            <Path
              d="M 0,400 L 146,432 L 296,412 L 296,474 L 0,474 Z"
              fill={c.horizonMid}
              opacity={0.58}
            />
            <Path
              d="M 0,422 L 184,446 L 296,430 L 296,474 L 0,474 Z"
              fill={c.horizonLight}
              opacity={0.45}
            />
            {/* Vertical Rotated S.Y. Label Beside Photo */}
            <SvgText
              x={248}
              y={192}
              fill={c.white}
              fontSize={15.5}
              fontWeight="900"
              textAnchor="middle"
              transform="rotate(-90, 248, 192)"
            >
              {syLabel}
            </SvgText>
          </Svg>

          {/* Top Philippine / Region X Tricolor Accent Strip */}
          <View style={styles.tricolor}>
            <View style={{ flex: 2, backgroundColor: c.azure }} />
            <View style={{ flex: 2, backgroundColor: c.gold }} />
            <View style={{ flex: 1, backgroundColor: c.crimson }} />
          </View>

          {/* Top School & Region X Header */}
          <View style={styles.headRow}>
            <View style={styles.sealCircle}>
              {topSealUri ? (
                <Image source={{ uri: topSealUri }} style={styles.sealImg} contentFit="contain" />
              ) : (
                <Ionicons name="shield-checkmark" size={30} color={c.inkNavy} />
              )}
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.repText} numberOfLines={1}>
                REPUBLIC OF THE PHILIPPINES
              </Text>
              <Text style={styles.depedText} numberOfLines={1}>
                Department of Education
              </Text>
              <Text style={styles.regionText} numberOfLines={1}>
                {cleanRegion}
              </Text>
              <Text style={styles.divisionText} numberOfLines={1}>
                {cleanDivision}
              </Text>
              <Text style={styles.schoolText} numberOfLines={2}>
                {cleanSchool.toUpperCase()}
              </Text>
            </View>
          </View>

          {/* Rounded-Square Student Photo Centered (With Room for Right S.Y. Text) */}
          <View style={styles.photoRow}>
            <View style={styles.photoFrame}>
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
                  <Text style={styles.photoCaption}>LEARNER PHOTO</Text>
                </View>
              )}
            </View>
          </View>

          {/* Student Identity Stack */}
          <View style={styles.identBlock}>
            <Text style={styles.lrnText} numberOfLines={1}>
              <Text style={{ color: c.goldBright }}>LRN:</Text> {cleanLrn}
            </Text>
            <Text style={[styles.nameText, { fontSize: nameFontSize }]} numberOfLines={2}>
              {cleanName}
            </Text>
            <View style={styles.sectionPill}>
              <Text style={styles.sectionText} numberOfLines={1}>
                {cleanSection}
              </Text>
            </View>
          </View>

          {/* Bottom Region X Footer */}
          <View style={styles.footRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.schIdText} numberOfLines={1}>
                {cleanSchoolId ? `SCHOOL ID: ${cleanSchoolId}` : 'OFFICIAL LEARNER ID'}
              </Text>
              {cleanSchoolAddress ? (
                <Text style={styles.addrText} numberOfLines={1}>
                  {cleanSchoolAddress}
                </Text>
              ) : null}
            </View>
            {bottomLogoUri ? (
              <View style={styles.depedPill}>
                <Image source={{ uri: bottomLogoUri }} style={styles.depedImg} contentFit="contain" />
              </View>
            ) : (
              <Text style={styles.r10Tag}>DEPED REGION X</Text>
            )}
          </View>
        </View>
      ) : (
        /* ===================== BACK CARD (Emergency Contact, Signed QR, Terms & Principal) ===================== */
        <View style={styles.card}>
          <Svg
            viewBox="0 0 296 474"
            width="100%"
            height="100%"
            preserveAspectRatio="none"
            style={StyleSheet.absoluteFill}
          >
            <Defs>
              <LinearGradient id="r10StuGradBack" x1="0" y1="0" x2="0.15" y2="1">
                <Stop offset="0" stopColor={c.navyTop} />
                <Stop offset="0.58" stopColor={c.navyMid} />
                <Stop offset="1" stopColor={c.navyDeep} />
              </LinearGradient>
            </Defs>
            <Rect x="0" y="0" width="296" height="474" fill="url(#r10StuGradBack)" />
            <Path d="M 0,0 L 296,0 L 296,88 L 0,114 Z" fill={c.horizonMid} opacity={0.45} />
            <Rect
              x="200"
              y="298"
              width="116"
              height="116"
              rx="10"
              transform="rotate(45 258 356)"
              fill={c.facetBlue}
              opacity={0.28}
            />
          </Svg>

          <View style={styles.tricolor}>
            <View style={{ flex: 2, backgroundColor: c.azure }} />
            <View style={{ flex: 2, backgroundColor: c.gold }} />
            <View style={{ flex: 1, backgroundColor: c.crimson }} />
          </View>

          <View style={styles.backBody}>
            <View style={{ alignItems: 'center' }}>
              <Text style={styles.emLabel}>In case of emergency, please contact:</Text>
              <Text style={styles.emName} numberOfLines={2}>
                {emergencyName}
              </Text>
              <Text style={styles.emAddr} numberOfLines={2}>
                {emergencyAddress}
              </Text>
              <Text style={styles.emPhone} numberOfLines={1}>
                {emergencyPhone}
              </Text>
            </View>

            <View style={styles.qrCard}>
              <QRCode
                value={qrValue || cleanLrn}
                size={104}
                color={QR_COLORS.foreground}
                backgroundColor={QR_COLORS.background}
              />
              <Text style={styles.qrCaption}>SIGNED ATTENDANCE QR · {cleanLrn}</Text>
            </View>

            <View style={styles.termsBlock}>
              <Text style={styles.termsTitle}>ID Terms of Use</Text>
              <Text style={styles.termsBullet}>• This ID is valid only for the current school year.</Text>
              <Text style={styles.termsBullet}>
                • This ID is non-transferable and must be used only by the student named on the card.
              </Text>
              <Text style={styles.termsBullet}>
                • This ID must be worn at all times while inside the school premises.
              </Text>
            </View>

            <View style={styles.sigBlock}>
              <View style={styles.sigLine} />
              <Text style={styles.sigName} numberOfLines={1}>
                {principalName}
              </Text>
              <Text style={styles.sigTitle} numberOfLines={1}>
                {principalTitle}
              </Text>
            </View>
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
  toggleGroup: {
    flexDirection: 'row',
    borderWidth: 1,
    borderRadius: 8,
    overflow: 'hidden',
    width: 296,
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
  card: {
    width: 296,
    height: 474,
    borderWidth: 1.5,
    borderColor: DEPED_STUDENT_ID_COLORS.borderOuter,
    borderRadius: 10,
    overflow: 'hidden',
    position: 'relative',
    justifyContent: 'space-between',
    backgroundColor: DEPED_STUDENT_ID_COLORS.navyTop,
  },
  tricolor: {
    flexDirection: 'row',
    height: 4,
    width: '100%',
  },
  headRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingTop: 10,
  },
  sealCircle: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: DEPED_STUDENT_ID_COLORS.white,
    borderWidth: 2.5,
    borderColor: DEPED_STUDENT_ID_COLORS.gold,
    padding: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sealImg: {
    width: '100%',
    height: '100%',
    borderRadius: 26,
  },
  repText: {
    fontSize: 6.8,
    fontWeight: '700',
    letterSpacing: 0.6,
    color: DEPED_STUDENT_ID_COLORS.iceMuted,
  },
  depedText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: DEPED_STUDENT_ID_COLORS.white,
    marginTop: 1,
  },
  regionText: {
    fontSize: 7.6,
    fontWeight: '800',
    color: DEPED_STUDENT_ID_COLORS.goldBright,
    marginTop: 1,
  },
  divisionText: {
    fontSize: 7.6,
    fontWeight: '600',
    color: DEPED_STUDENT_ID_COLORS.iceText,
  },
  schoolText: {
    fontSize: 9.8,
    fontWeight: '900',
    color: DEPED_STUDENT_ID_COLORS.white,
    lineHeight: 12,
    marginTop: 2,
  },
  photoRow: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingRight: 22,
    marginTop: 4,
  },
  photoFrame: {
    width: 132,
    height: 132,
    borderRadius: 15,
    borderWidth: 3.5,
    borderColor: DEPED_STUDENT_ID_COLORS.white,
    overflow: 'hidden',
    backgroundColor: DEPED_STUDENT_ID_COLORS.avatarBg,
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
    gap: 4,
  },
  photoCircle: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: DEPED_STUDENT_ID_COLORS.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoInitials: {
    fontSize: 21,
    fontWeight: '900',
    color: DEPED_STUDENT_ID_COLORS.inkNavy,
  },
  photoCaption: {
    fontSize: 7.5,
    fontWeight: '800',
    color: DEPED_STUDENT_ID_COLORS.inkNavy,
    letterSpacing: 0.4,
  },
  identBlock: {
    alignItems: 'center',
    paddingHorizontal: 14,
  },
  lrnText: {
    fontFamily: FONTS.mono,
    fontSize: 11.2,
    fontWeight: '800',
    color: DEPED_STUDENT_ID_COLORS.white,
    letterSpacing: 0.4,
  },
  nameText: {
    fontWeight: '900',
    color: DEPED_STUDENT_ID_COLORS.white,
    textAlign: 'center',
    marginTop: 4,
  },
  sectionPill: {
    marginTop: 6,
    paddingHorizontal: 12,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1.2,
    borderColor: DEPED_STUDENT_ID_COLORS.gold,
    backgroundColor: DEPED_STUDENT_ID_COLORS.navyMid,
  },
  sectionText: {
    fontSize: 11,
    fontWeight: '900',
    color: DEPED_STUDENT_ID_COLORS.goldBright,
    letterSpacing: 0.5,
  },
  footRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 12,
    paddingBottom: 9,
  },
  schIdText: {
    fontFamily: FONTS.mono,
    fontSize: 7.4,
    fontWeight: '700',
    color: DEPED_STUDENT_ID_COLORS.iceText,
  },
  addrText: {
    fontSize: 6.8,
    color: DEPED_STUDENT_ID_COLORS.iceMuted,
    marginTop: 1,
  },
  depedPill: {
    backgroundColor: DEPED_STUDENT_ID_COLORS.white,
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  depedImg: {
    width: 58,
    height: 22,
  },
  r10Tag: {
    fontSize: 8.5,
    fontWeight: '900',
    color: DEPED_STUDENT_ID_COLORS.goldBright,
    letterSpacing: 0.4,
  },
  backBody: {
    flex: 1,
    paddingHorizontal: 16,
    paddingVertical: 12,
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  emLabel: {
    fontSize: 9.2,
    fontWeight: '600',
    color: DEPED_STUDENT_ID_COLORS.iceText,
  },
  emName: {
    fontSize: 14.5,
    fontWeight: '900',
    color: DEPED_STUDENT_ID_COLORS.white,
    marginTop: 3,
    textAlign: 'center',
  },
  emAddr: {
    fontSize: 8.2,
    color: DEPED_STUDENT_ID_COLORS.iceMuted,
    marginTop: 2,
    textAlign: 'center',
  },
  emPhone: {
    fontFamily: FONTS.mono,
    fontSize: 10.2,
    fontWeight: '800',
    color: DEPED_STUDENT_ID_COLORS.goldBright,
    marginTop: 2,
  },
  qrCard: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    backgroundColor: QR_COLORS.background,
    borderWidth: 2,
    borderColor: DEPED_STUDENT_ID_COLORS.gold,
    borderRadius: 12,
    alignItems: 'center',
    gap: 3,
  },
  qrCaption: {
    fontFamily: FONTS.mono,
    fontSize: 7.2,
    fontWeight: '800',
    color: DEPED_STUDENT_ID_COLORS.inkNavy,
    letterSpacing: 0.3,
  },
  termsBlock: {
    width: '100%',
    gap: 3,
  },
  termsTitle: {
    fontSize: 11,
    fontWeight: '900',
    color: DEPED_STUDENT_ID_COLORS.goldBright,
    textAlign: 'center',
    marginBottom: 2,
  },
  termsBullet: {
    fontSize: 8.2,
    lineHeight: 11.5,
    color: DEPED_STUDENT_ID_COLORS.iceText,
  },
  sigBlock: {
    width: '100%',
    alignItems: 'center',
  },
  sigLine: {
    width: '66%',
    height: 12,
    borderBottomWidth: 1.2,
    borderBottomColor: DEPED_STUDENT_ID_COLORS.iceMuted,
    marginBottom: 3,
  },
  sigName: {
    fontSize: 11.5,
    fontWeight: '900',
    color: DEPED_STUDENT_ID_COLORS.white,
  },
  sigTitle: {
    fontSize: 8.5,
    fontWeight: '600',
    color: DEPED_STUDENT_ID_COLORS.iceMuted,
  },
});

export default DepEdStudentIdCard;
