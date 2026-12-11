// AttendSure Mobile - DepEd Manual of Style (DMOS) 3-Logo Header, Footer & Compact Banner
// File: D:\AttendSure\mobile\src\components\reports\DepEdReportHeaderFooter.tsx

import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, Platform } from 'react-native';
import { Image } from 'expo-image';
import { cleanText } from '../../constants/theme';
import { useThemeMode } from '../../context/ThemeContext';
import { getServerBaseUrl } from '../../services/configService';
import { resolveMediaUrl } from '../../utils/helpers';
import {
  fetchMobileSchoolBranding,
  type MobileSchoolBranding,
} from '../../utils/mobileExport';

let cachedBaseUrl = '';

const useServerBaseUrl = (): string => {
  const [base, setBase] = useState<string>(cachedBaseUrl);
  useEffect(() => {
    if (cachedBaseUrl) {
      setBase(cachedBaseUrl);
      return;
    }
    let active = true;
    getServerBaseUrl()
      .then((url) => {
        cachedBaseUrl = url || '';
        if (active) setBase(cachedBaseUrl);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  return base;
};

export const useMobileSchoolBranding = (
  override?: MobileSchoolBranding | null
): { branding: MobileSchoolBranding | null; serverBase: string } => {
  const serverBase = useServerBaseUrl();
  const [fetched, setFetched] = useState<MobileSchoolBranding | null>(override || null);

  useEffect(() => {
    if (
      override &&
      (override.left_logo || override.right_logo || override.school_logo || override.school_name)
    ) {
      setFetched(override);
      return;
    }
    let active = true;
    fetchMobileSchoolBranding()
      .then((b) => {
        if (active && b) setFetched(b);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [
    override?.left_logo,
    override?.right_logo,
    override?.school_logo,
    override?.school_name,
  ]);

  return { branding: override && (override.left_logo || override.right_logo || override.school_logo) ? override : fetched, serverBase };
};

export interface DepEdHeaderProps {
  leftLogoUrl?: string | null;
  schoolLogoFallback?: string | null;
  rightLogoUrl?: string | null;
  region?: string;
  division?: string;
  schoolName?: string;
  formTitle: string;
  formSubtitle?: string;
}

export interface DepEdFooterProps {
  schoolLogoUrl?: string | null;
  address?: string;
  contactNumber?: string;
  email?: string;
}

export const DepEdReportHeader: React.FC<DepEdHeaderProps> = ({
  leftLogoUrl,
  schoolLogoFallback,
  rightLogoUrl,
  region,
  division,
  schoolName,
  formTitle,
  formSubtitle,
}) => {
  const serverBase = useServerBaseUrl();
  const safeKagawaranLogo = resolveMediaUrl(leftLogoUrl || schoolLogoFallback, serverBase);
  const safeDepEdLogo = resolveMediaUrl(rightLogoUrl, serverBase);

  const cleanRegion = cleanText(region, 150);
  const cleanDivision = cleanText(division, 150);
  const cleanSchool = cleanText(schoolName, 180);
  const cleanTitle = cleanText(formTitle, 200);
  const cleanSub = cleanText(formSubtitle, 200);

  return (
    <View style={styles.headerContainer}>
      <View style={styles.sealBox}>
        {safeKagawaranLogo ? (
          <Image
            source={{ uri: safeKagawaranLogo }}
            style={styles.sealImage}
            contentFit="contain"
            cachePolicy="memory-disk"
            transition={100}
          />
        ) : null}
      </View>

      <View style={styles.headerCenter}>
        <Text style={styles.republicText}>Republic of the Philippines</Text>
        <Text style={styles.depedText}>Department of Education</Text>

        {cleanRegion ? (
          <Text style={styles.officeText}>{cleanRegion.toUpperCase()}</Text>
        ) : null}

        {cleanDivision ? (
          <Text style={styles.officeText}>{cleanDivision.toUpperCase()}</Text>
        ) : null}

        {cleanSchool ? (
          <Text style={styles.schoolNameText}>{cleanSchool.toUpperCase()}</Text>
        ) : null}

        <Text style={styles.formTitleText}>{cleanTitle}</Text>
        {cleanSub ? <Text style={styles.formSubText}>{cleanSub}</Text> : null}
      </View>

      <View style={styles.sealBox}>
        {safeDepEdLogo ? (
          <Image
            source={{ uri: safeDepEdLogo }}
            style={styles.sealImage}
            contentFit="contain"
            cachePolicy="memory-disk"
            transition={100}
          />
        ) : null}
      </View>
    </View>
  );
};

export const DepEdReportFooter: React.FC<DepEdFooterProps> = ({
  schoolLogoUrl,
  address,
  contactNumber,
  email,
}) => {
  const serverBase = useServerBaseUrl();
  // Strict DMOS rule: Bottom-Left is ALWAYS the School Emblem ONLY (never right_logo)
  const safeSchoolLogo = resolveMediaUrl(schoolLogoUrl, serverBase);

  const displayAddress = cleanText(address, 240) || '—';
  const displayContact = cleanText(contactNumber, 80) || '—';
  const displayEmail = cleanText(email, 120) || '—';

  return (
    <View style={styles.footerContainer}>
      <View style={styles.sealBox}>
        {safeSchoolLogo ? (
          <Image
            source={{ uri: safeSchoolLogo }}
            style={styles.sealImage}
            contentFit="contain"
            cachePolicy="memory-disk"
            transition={100}
          />
        ) : null}
      </View>

      <View style={styles.footerDetailsCol}>
        <Text style={styles.footerDetailsText}>
          <Text style={styles.footerLabel}>Address: </Text>
          {displayAddress}
          {'\n'}
          <Text style={styles.footerLabel}>Contact No.: </Text>
          {displayContact} &bull; <Text style={styles.footerLabel}>Email: </Text>
          {displayEmail}
        </Text>
      </View>
    </View>
  );
};

export interface DepEdMobileBrandBannerProps {
  school?: MobileSchoolBranding | null;
  title: string;
  subtitle?: string;
  showFooterEmblem?: boolean;
}

/**
 * Compact, theme-aware DMOS 3-logo banner for Mobile cards, previews, ID passes, and Exit Pass slips.
 * Header Left = Kagawaran Seal (left_logo, fallback school_logo), Header Right = DepEd Logo (right_logo),
 * Footer / Bottom Emblem = Official School Emblem (school_logo ONLY).
 */
export const DepEdMobileBrandBanner: React.FC<DepEdMobileBrandBannerProps> = ({
  school,
  title,
  subtitle,
  showFooterEmblem = false,
}) => {
  const { palette, fonts } = useThemeMode();
  const { branding, serverBase } = useMobileSchoolBranding(school);

  const leftUrl = resolveMediaUrl(branding?.left_logo || branding?.school_logo, serverBase);
  const rightUrl = resolveMediaUrl(branding?.right_logo, serverBase);
  const schoolUrl = resolveMediaUrl(branding?.school_logo, serverBase);
  const schoolName = cleanText(branding?.school_name, 140) || 'Authorized DepEd School';
  const officeLine = [branding?.region, branding?.division]
    .map((v) => cleanText(v, 80))
    .filter(Boolean)
    .join(' • ');

  return (
    <View
      style={{
        backgroundColor: palette.surfaceSubtle,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: palette.border,
        padding: 10,
        gap: 6,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <View style={styles.compactLogoBox}>
          {leftUrl ? (
            <Image
              source={{ uri: leftUrl }}
              style={styles.compactLogoImg}
              contentFit="contain"
              cachePolicy="memory-disk"
            />
          ) : null}
        </View>

        <View style={{ flex: 1, alignItems: 'center' }}>
          <Text
            style={{
              fontSize: 9,
              fontWeight: fonts.weight.bold,
              color: palette.textSecondary,
              textAlign: 'center',
            }}
            numberOfLines={1}
          >
            Republic of the Philippines • Department of Education
          </Text>
          {officeLine ? (
            <Text
              style={{
                fontSize: 9,
                fontWeight: fonts.weight.bold,
                color: palette.textMuted,
                textAlign: 'center',
              }}
              numberOfLines={1}
            >
              {officeLine.toUpperCase()}
            </Text>
          ) : null}
          <Text
            style={{
              fontSize: fonts.xs,
              fontWeight: fonts.weight.extrabold,
              color: palette.textPrimary,
              textAlign: 'center',
              marginTop: 1,
            }}
            numberOfLines={1}
          >
            {schoolName}
          </Text>
          <Text
            style={{
              fontSize: fonts.xs,
              fontWeight: fonts.weight.extrabold,
              color: palette.primary,
              textAlign: 'center',
              marginTop: 1,
            }}
            numberOfLines={2}
          >
            {cleanText(title, 120)}
          </Text>
          {subtitle ? (
            <Text
              style={{
                fontSize: fonts.xxs,
                color: palette.textSecondary,
                textAlign: 'center',
                marginTop: 1,
              }}
              numberOfLines={2}
            >
              {cleanText(subtitle, 160)}
            </Text>
          ) : null}
        </View>

        <View style={styles.compactLogoBox}>
          {rightUrl ? (
            <Image
              source={{ uri: rightUrl }}
              style={styles.compactLogoImg}
              contentFit="contain"
              cachePolicy="memory-disk"
            />
          ) : null}
        </View>
      </View>

      {showFooterEmblem && (schoolUrl || branding?.address || branding?.contact_number) ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            paddingTop: 6,
            borderTopWidth: 1,
            borderTopColor: palette.border,
          }}
        >
          {schoolUrl ? (
            <Image
              source={{ uri: schoolUrl }}
              style={{ width: 24, height: 24 }}
              contentFit="contain"
              cachePolicy="memory-disk"
            />
          ) : null}
          <Text
            style={{ flex: 1, fontSize: 10, color: palette.textSecondary }}
            numberOfLines={2}
          >
            {[
              branding?.address,
              branding?.contact_number ? `Tel: ${branding.contact_number}` : '',
              branding?.email,
            ]
              .filter(Boolean)
              .join(' • ') || schoolName}
          </Text>
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  headerContainer: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    width: '100%',
    marginBottom: 8,
  },
  sealBox: {
    width: 96,
    height: 68,
    minWidth: 96,
    minHeight: 68,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sealImage: {
    width: '100%',
    height: '100%',
  },
  compactLogoBox: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  compactLogoImg: {
    width: 34,
    height: 34,
  },
  headerCenter: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: 8,
  },
  republicText: {
    fontSize: 12,
    fontWeight: 'bold',
    color: '#000000',
    textAlign: 'center',
    fontFamily: Platform.select({
      ios: 'American Typewriter',
      android: 'serif',
      web: '"Old English Text MT", "Cloister Black", serif',
    }),
  },
  depedText: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#000000',
    textAlign: 'center',
    marginTop: 1,
    fontFamily: Platform.select({
      ios: 'American Typewriter',
      android: 'serif',
      web: '"Old English Text MT", "Cloister Black", serif',
    }),
  },
  officeText: {
    fontSize: 10,
    fontWeight: 'bold',
    color: '#000000',
    textAlign: 'center',
    marginTop: 1,
    fontFamily: Platform.select({
      ios: 'Tahoma',
      android: 'sans-serif',
      web: 'Tahoma, Arial, sans-serif',
    }),
  },
  schoolNameText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#000000',
    textAlign: 'center',
    marginTop: 2,
  },
  formTitleText: {
    fontSize: 12.5,
    fontWeight: '900',
    color: '#000000',
    textAlign: 'center',
    marginTop: 4,
    textTransform: 'uppercase',
  },
  formSubText: {
    fontSize: 8,
    fontStyle: 'italic',
    color: '#475569',
    textAlign: 'center',
    marginTop: 1,
  },
  footerContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 12,
    width: '100%',
    marginTop: 10,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#000000',
  },
  footerDetailsCol: {
    flex: 1,
  },
  footerDetailsText: {
    fontSize: 10,
    color: '#000000',
    lineHeight: 14,
    textAlign: 'left',
    fontFamily: Platform.select({
      ios: 'Calibri',
      android: 'sans-serif',
      web: 'Calibri, "Segoe UI", sans-serif',
    }),
  },
  footerLabel: {
    fontWeight: '700',
  },
});

export default { DepEdReportHeader, DepEdReportFooter, DepEdMobileBrandBanner };
