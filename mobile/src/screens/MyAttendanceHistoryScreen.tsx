// AttendSure Mobile - Personal Attendance History Screen (Start of System Use -> Present)
// File: D:\AttendSure\mobile\src\screens\MyAttendanceHistoryScreen.tsx

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { apiClient } from '../api/client';
import { ENDPOINTS } from '../api/endpoints';
import { useThemeMode } from '../context/ThemeContext';
import { getFriendlyErrorMessage } from '../constants/theme';
import { isCanceledError, showNotice } from '../utils/helpers';
import MobileExportBar from '../components/common/MobileExportBar';
import { DepEdMobileBrandBanner } from '../components/reports/DepEdReportHeaderFooter';
import {
  downloadMobileAuthenticatedExport,
  exportMobileStructuredDocument,
  type CanonicalExportFormat,
} from '../utils/mobileExport';

interface PersonalRecord {
  id: number;
  date: string;
  date_display: string;
  day_of_week: string;
  school_year: string;
  time_in: string;
  time_out: string;
  verification_method: string;
  status: string;
  status_label: string;
  remarks: string;
}

interface PersonalHistoryPayload {
  filters: {
    date_range_label: string;
    status: string;
  };
  summary: {
    first_recorded_display: string;
    total_days_logged: number;
    present_count: number;
    late_count: number;
    absent_count: number;
    on_leave_count: number;
    early_out_count: number;
    attendance_rate: number;
  };
  message?: string;
  count: number;
  total_pages: number;
  current_page: number;
  records: PersonalRecord[];
}

const PRESETS = [
  { id: 'all_time', label: 'All Time' },
  { id: 'current_sy', label: 'Current SY' },
  { id: 'this_month', label: 'This Month' },
];

const STATUSES = [
  { id: 'ALL', label: 'All' },
  { id: 'PRESENT', label: 'Present' },
  { id: 'LATE', label: 'Late' },
  { id: 'ABSENT', label: 'Absent' },
  { id: 'ON_LEAVE', label: 'On Leave' },
  { id: 'EARLY_OUT', label: 'Early Out' },
];

export const MyAttendanceHistoryScreen: React.FC = () => {
  const { palette, ui, fonts } = useThemeMode();

  const [rangePreset, setRangePreset] = useState<string>('all_time');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [page, setPage] = useState<number>(1);
  const [data, setData] = useState<PersonalHistoryPayload | null>(null);
  const [records, setRecords] = useState<PersonalRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const [exportingFormat, setExportingFormat] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const fetchHistory = useCallback(
    async (targetPage: number, append: boolean, isRefresh = false) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      if (isRefresh) setRefreshing(true);
      else if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);

      try {
        const res = await apiClient.get<PersonalHistoryPayload>(ENDPOINTS.MY_ATTENDANCE_HISTORY, {
          params: {
            range_preset: rangePreset,
            status: statusFilter,
            page: targetPage,
            page_size: 25,
          },
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        const payload = res.data;
        setData(payload);
        setPage(payload.current_page || targetPage);
        setRecords((prev) => {
          const incoming = payload.records || [];
          if (!append) return incoming;
          const seen = new Set(prev.map((rec) => rec.id));
          return [...prev, ...incoming.filter((rec) => !seen.has(rec.id))];
        });
      } catch (err: unknown) {
        if (isCanceledError(err) || controller.signal.aborted) return;
        setError(getFriendlyErrorMessage(err, 'Could not load your attendance history.'));
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setRefreshing(false);
          setLoadingMore(false);
        }
      }
    },
    [rangePreset, statusFilter]
  );

  useEffect(() => {
    void fetchHistory(1, false, false);
    return () => abortRef.current?.abort();
  }, [fetchHistory]);

  const getStatusColors = (statusCode: string) => {
    const up = String(statusCode || '').toUpperCase();
    if (up === 'PRESENT') return { bg: palette.successLight, fg: palette.success };
    if (up === 'LATE' || up === 'EARLY_OUT' || up === 'ON_LEAVE') {
      return { bg: palette.warningLight, fg: palette.warning };
    }
    return { bg: palette.dangerLight, fg: palette.danger };
  };

  const summary = data?.summary;
  const hasMore = Boolean(data && page < (data.total_pages || 1));

  const handleExportHistory = async (fmt: CanonicalExportFormat | 'print') => {
    setExportingFormat(fmt);
    try {
      const baseParams = { range_preset: rangePreset, status: statusFilter };
      if (fmt === 'print') {
        const res = await apiClient.get<PersonalHistoryPayload>(ENDPOINTS.MY_ATTENDANCE_HISTORY, {
          params: { ...baseParams, page: 1, page_size: 'ALL' },
        });
        const allRows = res.data?.records || [];
        await exportMobileStructuredDocument({
          format: 'print',
          baseFilename: `My_Attendance_History_${rangePreset}`,
          title: 'Personal Attendance History',
          subtitle: `${res.data?.filters?.date_range_label || rangePreset} • Total Days: ${res.data?.summary?.total_days_logged ?? allRows.length}`,
          headers: ['Date', 'Day', 'School Year', 'Time In', 'Time Out', 'Method', 'Status', 'Remarks'],
          rows: allRows.map((r) => [
            r.date_display,
            r.day_of_week,
            r.school_year,
            r.time_in,
            r.time_out,
            r.verification_method,
            r.status_label,
            r.remarks || '—',
          ]),
          landscape: true,
        });
        return;
      }

      await downloadMobileAuthenticatedExport({
        method: 'GET',
        endpoint: ENDPOINTS.MY_ATTENDANCE_HISTORY,
        format: fmt,
        baseFilename: `My_Attendance_History_${rangePreset}`,
        params: baseParams,
        nativeSummaryBuilder: () =>
          [
            `My Attendance History (${data?.filters?.date_range_label || rangePreset})`,
            `Days Logged: ${summary?.total_days_logged ?? 0} | Present: ${summary?.present_count ?? 0} | Late: ${summary?.late_count ?? 0} | Absent: ${summary?.absent_count ?? 0} | Rate: ${summary?.attendance_rate ?? 0}%`,
            '',
            ...records.map(
              (r) =>
                `${r.date_display} (${r.day_of_week}): In ${r.time_in} / Out ${r.time_out} [${r.status_label}]`
            ),
          ].join('\n'),
      });
    } catch (err: unknown) {
      showNotice(
        'Export Failed',
        getFriendlyErrorMessage(err, 'Could not export your attendance history right now.')
      );
    } finally {
      if (abortRef.current !== null || true) setExportingFormat(null);
    }
  };

  return (
    <ScrollView
      style={ui.screen}
      contentContainerStyle={{ padding: 16, paddingBottom: 120, gap: 12 }}
      showsVerticalScrollIndicator={false}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => void fetchHistory(1, false, true)}
          colors={[palette.primary]}
          tintColor={palette.primary}
        />
      }
    >
      <DepEdMobileBrandBanner
        title="My Personal Attendance History"
        subtitle={data?.filters?.date_range_label || 'Complete Verified Attendance Log'}
        showFooterEmblem
      />

      <View style={[ui.card, { marginBottom: 0, gap: 10 }]}>
        <View style={{ gap: 8 }}>
          <Text style={ui.label}>EXPORT OR PRINT FULL HISTORY</Text>
          <MobileExportBar
            compact
            fullWidth
            onPrint={() => void handleExportHistory('print')}
            onExport={(fmt) => void handleExportHistory(fmt)}
            loadingFormat={exportingFormat}
            disabled={loading}
          />
        </View>
      </View>
      {/* Range & Status Filters */}
      <View style={[ui.card, { marginBottom: 0, gap: 10 }]}>
        <Text style={ui.label}>DATE RANGE</Text>
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          {PRESETS.map((p) => {
            const active = rangePreset === p.id;
            return (
              <TouchableOpacity
                key={p.id}
                onPress={() => setRangePreset(p.id)}
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 7,
                  borderRadius: 999,
                  backgroundColor: active ? palette.buttonBg : palette.surfaceSubtle,
                  borderWidth: 1,
                  borderColor: active ? palette.buttonBg : palette.border,
                }}
              >
                <Text
                  style={{
                    fontSize: fonts.xs,
                    fontWeight: fonts.weight.extrabold,
                    color: active ? palette.onPrimary : palette.textPrimary,
                  }}
                >
                  {p.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <Text style={ui.label}>STATUS FILTER</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {STATUSES.map((st) => {
            const active = statusFilter === st.id;
            return (
              <TouchableOpacity
                key={st.id}
                onPress={() => setStatusFilter(st.id)}
                style={{
                  paddingHorizontal: 11,
                  paddingVertical: 6,
                  borderRadius: 999,
                  backgroundColor: active ? palette.primarySoft : palette.surfaceSubtle,
                  borderWidth: 1,
                  borderColor: active ? palette.primary : palette.border,
                }}
              >
                <Text
                  style={{
                    fontSize: fonts.xs,
                    fontWeight: fonts.weight.bold,
                    color: active ? palette.primary : palette.textSecondary,
                  }}
                >
                  {st.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      {/* Summary Grid */}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {[
          { label: 'FIRST LOG', val: summary?.first_recorded_display || '—', color: palette.primary },
          { label: 'DAYS LOGGED', val: String(summary?.total_days_logged ?? 0), color: palette.textPrimary },
          { label: 'PRESENT', val: String(summary?.present_count ?? 0), color: palette.success },
          { label: 'LATE', val: String(summary?.late_count ?? 0), color: palette.warning },
          { label: 'ABSENT', val: String(summary?.absent_count ?? 0), color: palette.danger },
          { label: 'RATE', val: `${summary?.attendance_rate ?? 0}%`, color: palette.primary },
        ].map((card) => (
          <View
            key={card.label}
            style={[
              ui.card,
              {
                marginBottom: 0,
                width: '48.5%',
                padding: 12,
              },
            ]}
          >
            <Text style={ui.label}>{card.label}</Text>
            <Text style={{ fontSize: 18, fontWeight: fonts.weight.black, color: card.color, marginTop: 2 }}>
              {card.val}
            </Text>
          </View>
        ))}
      </View>

      {error && (
        <View style={[ui.card, { borderColor: palette.danger, backgroundColor: palette.dangerLight, marginBottom: 0 }]}>
          <Text style={{ color: palette.danger, fontWeight: fonts.weight.bold, fontSize: fonts.sm }}>{error}</Text>
        </View>
      )}

      {loading ? (
        <View style={{ paddingVertical: 40, alignItems: 'center', gap: 8 }}>
          <ActivityIndicator size="small" color={palette.primary} />
          <Text style={ui.subtext}>Loading attendance history...</Text>
        </View>
      ) : records.length === 0 ? (
        <View style={[ui.card, { alignItems: 'center', paddingVertical: 28, marginBottom: 0 }]}>
          <Ionicons name="calendar-outline" size={32} color={palette.textMuted} />
          <Text style={[ui.heading, { marginTop: 8 }]}>No Attendance Logs Yet</Text>
          <Text style={[ui.subtext, { textAlign: 'center', marginTop: 4 }]}>
            {data?.message || 'No personal check-in records matched your selected filter.'}
          </Text>
        </View>
      ) : (
        <View style={{ gap: 8 }}>
          {records.map((rec) => {
            const colors = getStatusColors(rec.status);
            return (
              <View key={rec.id} style={[ui.card, { marginBottom: 0, padding: 12, gap: 6 }]}>
                <View style={ui.rowBetween}>
                  <View>
                    <Text style={{ fontSize: fonts.md, fontWeight: fonts.weight.extrabold, color: palette.textPrimary }}>
                      {rec.date_display}
                    </Text>
                    <Text style={ui.subtext}>
                      {rec.day_of_week} • {rec.school_year}
                    </Text>
                  </View>
                  <View
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 4,
                      borderRadius: 999,
                      backgroundColor: colors.bg,
                    }}
                  >
                    <Text style={{ fontSize: fonts.xs, fontWeight: fonts.weight.extrabold, color: colors.fg }}>
                      {rec.status_label}
                    </Text>
                  </View>
                </View>

                <View style={[ui.rowBetween, { paddingTop: 6, borderTopWidth: 1, borderTopColor: palette.border }]}>
                  <Text style={{ fontSize: fonts.xs, color: palette.textSecondary, fontWeight: fonts.weight.bold }}>
                    In: <Text style={{ color: palette.textPrimary }}>{rec.time_in}</Text>  •  Out:{' '}
                    <Text style={{ color: palette.textPrimary }}>{rec.time_out}</Text>
                  </Text>
                  <Text style={{ fontSize: fonts.xxs, color: palette.textMuted }}>{rec.verification_method}</Text>
                </View>

                {rec.remarks && rec.remarks !== '—' && (
                  <Text style={{ fontSize: fonts.xs, color: palette.textSecondary }}>Note: {rec.remarks}</Text>
                )}
              </View>
            );
          })}

          {hasMore && (
            <TouchableOpacity
              style={ui.buttonSecondary}
              disabled={loadingMore}
              onPress={() => void fetchHistory(page + 1, true, false)}
            >
              {loadingMore ? (
                <ActivityIndicator size="small" color={palette.primary} />
              ) : (
                <Text style={ui.buttonSecondaryText}>Load More Records</Text>
              )}
            </TouchableOpacity>
          )}
        </View>
      )}
    </ScrollView>
  );
};

export default MyAttendanceHistoryScreen;
