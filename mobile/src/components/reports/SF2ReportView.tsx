// AttendSure Mobile - SF2 Report View Component
// File: D:\AttendSure\mobile\src\components\reports\SF2ReportView.tsx

/**
 * AttendSure - School Form 2 (SF2) Daily Attendance Report of Learners
 * File: mobile/src/components/reports/SF2ReportView.tsx
 *
 * Sub-modules under `mobile/src/components/reports/sf2/`:
 * - `sf2Shared.ts`: types, table column geometry, and daily/monthly tally helpers
 * - `SF2MatrixTable.tsx`: 25-day grid header, learner rows, and daily tally rows
 * - `SF2BottomSummary.tsx`: guidelines, attendance codes, drop-out reasons, summary table & signatories
 */

import React, { useMemo, useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import axios from 'axios';
import { apiClient } from '../../api/client';
import { ENDPOINTS } from '../../api/endpoints';
import { useAuth } from '../../context/AuthContext';
import { useThemeMode } from '../../context/ThemeContext';
import { cleanText, getFriendlyErrorMessage } from '../../constants/theme';
import { DepEdReportHeader, DepEdReportFooter } from './DepEdReportHeaderFooter';
import SF2MatrixTable from './sf2/SF2MatrixTable';
import SF2BottomSummary from './sf2/SF2BottomSummary';
import {
  SF2_CANVAS_WIDTH,
  SF2_TABLE_WIDTH,
  buildStandardSchoolDays,
  computeSf2DailyTotals,
  computeSf2Totals,
  type SF2Learner,
  type SF2ReportViewProps,
  type SchoolDay,
} from './sf2/sf2Shared';

export type { SchoolDay, SF2Learner, SF2ReportViewProps } from './sf2/sf2Shared';

export const SF2ReportView: React.FC<SF2ReportViewProps> = ({
  data,
  learners,
  sectionId,
  month,
  year,
}) => {
  const { user } = useAuth();
  const { palette } = useThemeMode();
  const [fetchedData, setFetchedData] = useState<any>(null);
  const [loadingSelf, setLoadingSelf] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const isMountedRef = useRef<boolean>(true);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      abortControllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (data || !sectionId) return;

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setLoadingSelf(true);
    setLoadError(null);

    const encodedSection = encodeURIComponent(String(sectionId));
    apiClient
      .get(`${ENDPOINTS.REPORT_SF2}${encodedSection}/`, {
        params: {
          ...(month ? { month } : {}),
          ...(year ? { year } : {}),
        },
        signal: controller.signal,
      })
      .then((res) => {
        if (isMountedRef.current) {
          setFetchedData(res.data || null);
        }
      })
      .catch((err: unknown) => {
        if (axios.isCancel(err) || (err as { code?: string })?.code === 'ERR_CANCELED') {
          return;
        }
        if (isMountedRef.current) {
          setLoadError(getFriendlyErrorMessage(err, 'Could not load School Form 2 records.'));
        }
      })
      .finally(() => {
        if (isMountedRef.current) {
          setLoadingSelf(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [data, sectionId, month, year]);

  const activeData = data || fetchedData;

  const activeUserFullName =
    user?.full_name ||
    `${user?.first_name || ''} ${user?.last_name || ''}`.trim() ||
    user?.teacher_name ||
    user?.username ||
    '';

  const schoolDays: SchoolDay[] = Array.isArray(activeData?.school_days)
    ? activeData.school_days
    : [];

  const { males, females } = useMemo(() => {
    const rawMales: SF2Learner[] = Array.isArray(activeData?.males) ? activeData.males : [];
    const rawFemales: SF2Learner[] = Array.isArray(activeData?.females) ? activeData.females : [];
    if (!Array.isArray(learners)) {
      return { males: rawMales, females: rawFemales };
    }
    const allowedKeys = new Set(
      learners.map((item: any) => String(item.id || item.lrn || item.name))
    );
    return {
      males: rawMales.filter((m) => allowedKeys.has(String(m.id || m.lrn || m.name))),
      females: rawFemales.filter((f) => allowedKeys.has(String(f.id || f.lrn || f.name))),
    };
  }, [activeData, learners]);

  const standardSchoolDays = useMemo(() => buildStandardSchoolDays(schoolDays), [schoolDays]);
  const totalsSummary = useMemo(() => computeSf2Totals(males, females), [males, females]);
  const dailyAttendanceTotals = useMemo(
    () => computeSf2DailyTotals(standardSchoolDays, schoolDays.length, males, females),
    [standardSchoolDays, schoolDays.length, males, females]
  );

  if (loadingSelf && !activeData) {
    return (
      <View
        style={[
          styles.stateBox,
          { backgroundColor: palette.surface, borderColor: palette.border },
        ]}
      >
        <ActivityIndicator size="small" color={palette.primary} />
        <Text style={[styles.stateText, { color: palette.textSecondary }]}>
          Loading School Form 2...
        </Text>
      </View>
    );
  }

  if (loadError && !activeData) {
    return (
      <View
        style={[
          styles.stateBox,
          { backgroundColor: palette.surface, borderColor: palette.danger },
        ]}
      >
        <Ionicons name="alert-circle-outline" size={22} color={palette.danger} />
        <Text style={[styles.stateText, { color: palette.danger }]}>{loadError}</Text>
      </View>
    );
  }

  if (!activeData) return null;

  const resolvedTeacherName =
    (typeof activeData.adviser_name === 'string' && activeData.adviser_name.trim()) ||
    activeUserFullName ||
    'Class Adviser';
  const resolvedSchoolHead = cleanText(activeData.school_head, 160) || 'School Head / Principal';

  const elapsedDaysCount =
    typeof activeData.elapsed_school_days_count === 'number'
      ? activeData.elapsed_school_days_count
      : schoolDays.length;
  const daysOfClassesDisplay =
    elapsedDaysCount < schoolDays.length
      ? `${elapsedDaysCount} of ${schoolDays.length}`
      : String(schoolDays.length);

  const totalLearners = males.length + females.length;
  const totalPages =
    Number(activeData.total_pages) > 0
      ? Number(activeData.total_pages)
      : Math.max(1, Math.ceil(totalLearners / 40));
  const currentPage =
    Number(activeData.page_number) > 0
      ? Math.min(Number(activeData.page_number), totalPages)
      : 1;

  return (
    <View
      style={[
        styles.sheetOuterWrapper,
        { backgroundColor: palette.surface, borderColor: palette.borderStrong },
      ]}
    >
      <View
        style={[
          styles.scrollHintBar,
          { backgroundColor: palette.surfaceSubtle, borderColor: palette.border },
        ]}
      >
        <Ionicons name="swap-horizontal-outline" size={14} color={palette.primary} />
        <Text style={[styles.scrollHintText, { color: palette.textSecondary }]}>
          Swipe sideways to inspect the full 25-day attendance table
        </Text>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator>
        <View style={styles.officialDocumentCanvas}>
          <DepEdReportHeader
            leftLogoUrl={activeData.left_logo || null}
            schoolLogoFallback={activeData.school_logo || null}
            rightLogoUrl={activeData.right_logo || null}
            region={activeData.region}
            division={activeData.division}
            formTitle="School Form 2 (SF2) Daily Attendance Report of Learners"
            formSubtitle="(This replaced Form 1, Form 2 & STS Form 4 - Absenteeism and Dropout Profile)"
          />

          <View style={styles.metaTable}>
            <View style={styles.metaRow}>
              <View style={[styles.metaCol, { flex: 1.2 }]}>
                <Text style={styles.metaText}>
                  <Text style={styles.metaLabel}>School ID </Text>
                  <Text style={styles.metaValue}>{activeData.school_id || '—'}</Text>
                </Text>
              </View>
              <View style={[styles.metaCol, { flex: 1.2 }]}>
                <Text style={styles.metaText}>
                  <Text style={styles.metaLabel}>School Year </Text>
                  <Text style={styles.metaValue}>
                    {activeData.academic_year || activeData.school_year || '—'}
                  </Text>
                </Text>
              </View>
              <View style={[styles.metaCol, styles.lastCell, { flex: 1.6 }]}>
                <Text style={styles.metaText}>
                  <Text style={styles.metaLabel}>Report for the Month of </Text>
                  <Text style={styles.metaValue}>
                    {activeData.month || '—'} {activeData.year || ''}
                  </Text>
                </Text>
              </View>
            </View>

            <View style={[styles.metaRow, { borderTopWidth: 1, borderTopColor: '#000000' }]}>
              <View style={[styles.metaCol, { flex: 1.8 }]}>
                <Text style={styles.metaText}>
                  <Text style={styles.metaLabel}>Name of School </Text>
                  <Text style={styles.metaValue}>{activeData.school_name || '—'}</Text>
                </Text>
              </View>
              <View style={[styles.metaCol, { flex: 1 }]}>
                <Text style={styles.metaText}>
                  <Text style={styles.metaLabel}>Grade Level </Text>
                  <Text style={styles.metaValue}>{activeData.grade_level || '—'}</Text>
                </Text>
              </View>
              <View style={[styles.metaCol, styles.lastCell, { flex: 1.2 }]}>
                <Text style={styles.metaText}>
                  <Text style={styles.metaLabel}>Section </Text>
                  <Text style={styles.metaValue}>{activeData.section_name || '—'}</Text>
                </Text>
              </View>
            </View>
          </View>

          <SF2MatrixTable
            males={males}
            females={females}
            schoolDays={schoolDays}
            standardSchoolDays={standardSchoolDays}
            dailyAttendanceTotals={dailyAttendanceTotals}
            totalsSummary={totalsSummary}
            sectionName={activeData.section_name}
            notice={activeData.notice}
          />

          <SF2BottomSummary
            monthLabel={activeData.month || '—'}
            daysOfClassesDisplay={daysOfClassesDisplay}
            metrics={activeData.metrics}
            malesCount={males.length}
            femalesCount={females.length}
            resolvedTeacherName={resolvedTeacherName}
            resolvedSchoolHead={resolvedSchoolHead}
          />

          <DepEdReportFooter
            schoolLogoUrl={activeData.school_logo || null}
            address={activeData.school_address || activeData.address}
            contactNumber={activeData.school_contact || activeData.contact_number}
            email={activeData.school_email || activeData.email}
          />
          <View style={styles.pageMetaFooter}>
            <Text style={styles.pageMetaText}>
              School Form 2: Page {currentPage} of {totalPages}
            </Text>
          </View>
        </View>
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  stateBox: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 20,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 16,
  },
  stateText: { fontSize: 12, fontWeight: '600', textAlign: 'center' },
  sheetOuterWrapper: { borderWidth: 1.5, borderRadius: 6, padding: 8, marginBottom: 16 },
  scrollHintBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    borderWidth: 1,
    marginBottom: 8,
  },
  scrollHintText: { fontSize: 10.5, fontWeight: '600' },
  officialDocumentCanvas: {
    width: SF2_CANVAS_WIDTH,
    backgroundColor: '#ffffff',
    padding: 6,
  },
  metaTable: {
    borderWidth: 1,
    borderColor: '#000000',
    backgroundColor: '#ffffff',
    marginBottom: 4,
    width: SF2_TABLE_WIDTH,
  },
  metaRow: { flexDirection: 'row', alignItems: 'center' },
  metaCol: {
    paddingVertical: 3,
    paddingHorizontal: 6,
    borderRightWidth: 1,
    borderRightColor: '#000000',
  },
  metaText: { fontSize: 8.5, color: '#000000' },
  metaLabel: { fontWeight: '700' },
  metaValue: { fontWeight: '800' },
  lastCell: { borderRightWidth: 0 },
  pageMetaFooter: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: 4,
    width: SF2_TABLE_WIDTH,
  },
  pageMetaText: { fontSize: 6.5, color: '#64748b', fontStyle: 'italic' },
});

export default SF2ReportView;
