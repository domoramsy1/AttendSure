// AttendSure Web - School Calendar & Schedule Overrides Tab (100% Mobile Parity)
// File: D:\AttendSure\web\src\components\tabs\CalendarTab.tsx

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import apiClient, { peekApiCache } from '../../api/client';
import { API_ROUTES, extractApiError } from '../../api/routes';
import { useTheme } from '../../context/ThemeContext';
import { useSchool } from '../../context/SchoolContext';
import { useAlert } from '../../context/AlertContext';
import {
  canManageSchoolSetup,
  getCurrentUserFromStorage,
} from '../../utils/permissions';
import { getManilaDateString, getServerNow } from '../../utils/timeFormat';
import { exportStructuredDocument } from '../../utils/reportExporters';
import type { CanonicalExportFormat } from '../../utils/downloadExport';
import { StatsCard } from '../common/StatsCard';
import { ExportFormatMenu } from '../ui/ExportFormatMenu';
import { Button } from '../ui/Button';
import {
  Calendar,
  CalendarOff,
  CheckCircle2,
  Edit3,
  Loader2,
  PlusCircle,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';

export type CalendarOverrideType = 'SUSPENSION' | 'HOLIDAY' | 'EVENT';

export interface CalendarOverrideItem {
  id: number;
  date: string;
  type: CalendarOverrideType;
  reason: string;
  affects_all_grades?: boolean;
}

interface CalendarApiResponse {
  weekend_rest_enabled?: boolean;
  results?: CalendarOverrideItem[];
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const sanitizePlainText = (raw: string, maxLen = 255): string =>
  String(raw || '')
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .slice(0, maxLen);

const isValidIsoDate = (raw: string): boolean => {
  if (!ISO_DATE_RE.test(raw)) return false;
  const [y, m, d] = raw.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
};

export const CalendarTab: React.FC = () => {
  const { tokens, brand, fonts, ui } = useTheme();
  const { school } = useSchool();
  const { showAlert, showConfirm } = useAlert();

  const currentUser = useMemo(() => getCurrentUserFromStorage(), []);
  const isAdmin = canManageSchoolSetup(currentUser);

  const [exceptions, setExceptions] = useState<CalendarOverrideItem[]>([]);
  const [weekendRestEnabled, setWeekendRestEnabled] = useState<boolean>(true);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [savingWeekend, setSavingWeekend] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [exportingFormat, setExportingFormat] = useState<string | null>(null);

  const [typeFilter, setTypeFilter] = useState<'ALL' | CalendarOverrideType>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Admin form state
  const [editingId, setEditingId] = useState<number | null>(null);
  const [selectedType, setSelectedType] = useState<CalendarOverrideType>('SUSPENSION');
  const [exceptionDate, setExceptionDate] = useState<string>(() =>
    getManilaDateString(getServerNow())
  );
  const [exceptionReason, setExceptionReason] = useState<string>('');

  const abortRef = useRef<AbortController | null>(null);

  const fetchCalendar = useCallback(async (silent = false, bypassCache = false) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const cached = !bypassCache
      ? peekApiCache<CalendarApiResponse | CalendarOverrideItem[]>(API_ROUTES.school.holidays)
      : undefined;
    if (cached) {
      if (Array.isArray(cached)) {
        setExceptions(cached);
      } else {
        if (typeof cached.weekend_rest_enabled === 'boolean') {
          setWeekendRestEnabled(cached.weekend_rest_enabled);
        }
        setExceptions(Array.isArray(cached.results) ? cached.results : []);
      }
      setLoading(false);
    } else if (!silent) {
      setLoading(true);
    } else {
      setRefreshing(true);
    }

    try {
      const res = await apiClient.get<CalendarApiResponse | CalendarOverrideItem[]>(
        API_ROUTES.school.holidays,
        {
          params: bypassCache ? { nocache: 1 } : undefined,
          signal: controller.signal,
        }
      );
      if (controller.signal.aborted) return;

      const payload = res.data;
      if (Array.isArray(payload)) {
        setExceptions(payload);
      } else if (payload && typeof payload === 'object') {
        if (typeof payload.weekend_rest_enabled === 'boolean') {
          setWeekendRestEnabled(payload.weekend_rest_enabled);
        }
        setExceptions(Array.isArray(payload.results) ? payload.results : []);
      }
    } catch (err: unknown) {
      const anyErr = err as { name?: string; code?: string };
      if (
        controller.signal.aborted ||
        anyErr?.name === 'CanceledError' ||
        anyErr?.code === 'ERR_CANCELED'
      ) {
        return;
      }
      if (!silent) {
        showAlert({
          title: 'Calendar Unavailable',
          message: extractApiError(err, 'Could not load school calendar right now.'),
          type: 'error',
        });
      }
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [showAlert]);

  useEffect(() => {
    void fetchCalendar(false, false);
    return () => abortRef.current?.abort();
  }, [fetchCalendar]);

  const handleToggleWeekendRest = async () => {
    if (!isAdmin || savingWeekend) return;
    const prev = weekendRestEnabled;
    const next = !prev;
    setWeekendRestEnabled(next);
    setSavingWeekend(true);
    try {
      const res = await apiClient.patch<CalendarApiResponse>(API_ROUTES.school.holidays, {
        weekend_rest_enabled: next,
      });
      if (typeof res.data?.weekend_rest_enabled === 'boolean') {
        setWeekendRestEnabled(res.data.weekend_rest_enabled);
      }
      showAlert({
        title: 'Weekend Rest Updated',
        message: next
          ? 'Saturdays and Sundays are now excluded from required attendance logging.'
          : 'Weekend rest exclusion has been turned off.',
        type: 'success',
      });
    } catch (err: unknown) {
      setWeekendRestEnabled(prev);
      showAlert({
        title: 'Update Failed',
        message: extractApiError(err, 'Could not update weekend rest setting.'),
        type: 'error',
      });
    } finally {
      setSavingWeekend(false);
    }
  };

  const resetForm = () => {
    setEditingId(null);
    setSelectedType('SUSPENSION');
    setExceptionDate(getManilaDateString(getServerNow()));
    setExceptionReason('');
  };

  const handleSaveOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || submitting) return;

    const cleanedDate = sanitizePlainText(exceptionDate, 10).trim();
    const cleanedReason = sanitizePlainText(exceptionReason, 255).trim();

    if (!isValidIsoDate(cleanedDate)) {
      showAlert({
        title: 'Invalid Date',
        message: 'Please enter a valid date in YYYY-MM-DD format.',
        type: 'warning',
      });
      return;
    }
    if (!cleanedReason) {
      showAlert({
        title: 'Reason Required',
        message: 'Please enter an official reason or school notice.',
        type: 'warning',
      });
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        type: selectedType,
        date: cleanedDate,
        reason: cleanedReason,
        affects_all_grades: true,
      };
      if (editingId) {
        const res = await apiClient.patch<CalendarOverrideItem>(
          `${API_ROUTES.school.holidays}${encodeURIComponent(String(editingId))}/`,
          payload
        );
        if (res.data?.id) {
          setExceptions((prev) => prev.map((it) => (it.id === res.data.id ? res.data : it)));
        } else {
          await fetchCalendar(true, true);
        }
        resetForm();
        showAlert({
          title: 'Override Updated',
          message: 'School calendar override has been updated.',
          type: 'success',
        });
      } else {
        const res = await apiClient.post<CalendarOverrideItem>(
          API_ROUTES.school.holidays,
          payload
        );
        if (res.data?.id) {
          setExceptions((prev) => [res.data, ...prev.filter((it) => it.id !== res.data.id)]);
        } else {
          await fetchCalendar(true, true);
        }
        resetForm();
        showAlert({
          title: 'Override Saved',
          message: 'School calendar override has been added.',
          type: 'success',
        });
      }
    } catch (err: unknown) {
      showAlert({
        title: 'Save Failed',
        message: extractApiError(err, 'Could not save this calendar override right now.'),
        type: 'error',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteOverride = (item: CalendarOverrideItem) => {
    if (!isAdmin) return;
    showConfirm({
      title: 'Delete Calendar Override',
      message: `Remove "${item.reason}" scheduled on ${item.date}?`,
      confirmLabel: 'Delete',
      isDestructive: true,
      onConfirm: async () => {
        try {
          await apiClient.delete(
            `${API_ROUTES.school.holidays}${encodeURIComponent(String(item.id))}/`
          );
          setExceptions((prev) => prev.filter((x) => x.id !== item.id));
          if (editingId === item.id) resetForm();
          showAlert({
            title: 'Deleted',
            message: 'Calendar override removed.',
            type: 'success',
          });
        } catch (err: unknown) {
          showAlert({
            title: 'Delete Failed',
            message: extractApiError(err, 'Could not remove this calendar override.'),
            type: 'error',
          });
        }
      },
    });
  };

  const filteredExceptions = useMemo(() => {
    const q = sanitizePlainText(searchQuery, 80).trim().toLowerCase();
    return [...exceptions]
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
      .filter((item) => {
        if (typeFilter !== 'ALL' && item.type !== typeFilter) return false;
        if (!q) return true;
        return `${item.date} ${item.type} ${item.reason}`.toLowerCase().includes(q);
      });
  }, [exceptions, typeFilter, searchQuery]);

  const stats = useMemo(() => {
    const suspensions = exceptions.filter((e) => e.type === 'SUSPENSION').length;
    const holidays = exceptions.filter((e) => e.type === 'HOLIDAY').length;
    const events = exceptions.filter((e) => e.type === 'EVENT').length;
    return {
      total: exceptions.length,
      suspensions,
      holidays,
      events,
    };
  }, [exceptions]);

  const handleExport = async (fmt: CanonicalExportFormat | 'print') => {
    if (filteredExceptions.length === 0) return;
    setExportingFormat(fmt);
    try {
      await exportStructuredDocument({
        format: fmt,
        baseFilename: `AttendSure_School_Calendar_${getManilaDateString(getServerNow())}`,
        formCode: 'CALOVR',
        title: 'Official School Calendar & Schedule Overrides',
        subtitle: `Weekend Rest: ${weekendRestEnabled ? 'Active' : 'Off'} | Total Listed Entries: ${filteredExceptions.length}`,
        headers: ['Effective Date', 'Category', 'Reason / Official Notice', 'Scope'],
        rows: filteredExceptions.map((it) => [
          it.date,
          it.type,
          it.reason,
          it.affects_all_grades === false ? 'Selected Grades' : 'All Grades',
        ]),
        school,
        jsonPayload: {
          weekend_rest_enabled: weekendRestEnabled,
          overrides: filteredExceptions,
        },
        landscape: false,
      });
    } catch (err: unknown) {
      showAlert({
        title: 'Export Failed',
        message: extractApiError(err, 'Could not export school calendar right now.'),
        type: 'error',
      });
    } finally {
      setExportingFormat(null);
    }
  };

  const renderCategoryBadge = (type: CalendarOverrideType) => {
    const bg =
      type === 'SUSPENSION'
        ? tokens.dangerLight
        : type === 'HOLIDAY'
          ? tokens.warningLight
          : tokens.infoLight;
    const color =
      type === 'SUSPENSION'
        ? brand.danger
        : type === 'HOLIDAY'
          ? brand.warning
          : brand.secondary;
    return (
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          padding: '3px 9px',
          borderRadius: 999,
          backgroundColor: bg,
          color,
          fontSize: '0.70rem',
          fontWeight: 800,
          letterSpacing: '0.3px',
        }}
      >
        {type}
      </span>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, padding: 'clamp(12px, 2vw, 20px)' }}>
      {/* Summary KPI Row */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
        <StatsCard
          label="TOTAL OVERRIDES"
          value={stats.total}
          helpText="Recorded holidays, suspensions, and events"
          badge={<Calendar size={18} color={brand.primary} />}
        />
        <StatsCard
          label="CLASS SUSPENSIONS"
          value={stats.suspensions}
          valueColor={brand.danger}
          helpText="Weather or emergency non-class dates"
          badge={<CalendarOff size={18} color={brand.danger} />}
        />
        <StatsCard
          label="OFFICIAL HOLIDAYS"
          value={stats.holidays}
          valueColor={brand.warning}
          helpText="National and local school holidays"
          badge={<Sparkles size={18} color={brand.warning} />}
        />
        <StatsCard
          label="WEEKEND REST"
          value={weekendRestEnabled ? 'ACTIVE' : 'OFF'}
          valueColor={weekendRestEnabled ? brand.success : tokens.textMuted}
          helpText="Excludes weekends from attendance logging"
          badge={
            <CheckCircle2
              size={18}
              color={weekendRestEnabled ? brand.success : tokens.textMuted}
            />
          }
        />
      </div>

      {/* Weekend Rest Policy Card */}
      <div
        style={{
          ...ui.card,
          padding: '14px 18px',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div
            style={{
              width: 40,
              height: 40,
              borderRadius: 10,
              backgroundColor: tokens.primaryLight,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <Calendar size={20} color={brand.primary} />
          </div>
          <div>
            <div style={{ fontWeight: 800, fontSize: fonts.size.base, color: tokens.textPrimary }}>
              Weekend Rest Policy
            </div>
            <div style={{ fontSize: fonts.size.xs, color: tokens.textSecondary, marginTop: 2 }}>
              Saturdays and Sundays are automatically excluded from required attendance logging and
              cutting alerts.
            </div>
          </div>
        </div>

        {isAdmin ? (
          <Button
            variant={weekendRestEnabled ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => void handleToggleWeekendRest()}
            disabled={savingWeekend}
          >
            {savingWeekend ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <CheckCircle2 size={14} />
            )}
            <span>{weekendRestEnabled ? 'Weekend Rest: ON' : 'Weekend Rest: OFF'}</span>
          </Button>
        ) : (
          <span
            style={{
              padding: '5px 12px',
              borderRadius: 999,
              fontSize: fonts.size.xs,
              fontWeight: 800,
              backgroundColor: weekendRestEnabled ? tokens.successLight : tokens.bgSurfaceSubtle,
              color: weekendRestEnabled ? brand.success : tokens.textMuted,
            }}
          >
            {weekendRestEnabled ? 'ACTIVE (READ-ONLY)' : 'OFF (READ-ONLY)'}
          </span>
        )}
      </div>

      {/* Admin Create / Edit Override Form */}
      {isAdmin && (
        <form
          onSubmit={handleSaveOverride}
          style={{
            ...ui.card,
            padding: '16px 18px',
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <div style={{ fontWeight: 800, fontSize: fonts.size.base, color: tokens.textPrimary }}>
              {editingId ? 'Edit Schedule Override' : 'Add Schedule Override'}
            </div>
            {editingId && (
              <Button type="button" variant="ghost" size="sm" onClick={resetForm}>
                <X size={14} />
                <span>Cancel Edit</span>
              </Button>
            )}
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
              gap: 12,
            }}
          >
            <div>
              <label style={ui.label}>Effective Date *</label>
              <input
                type="date"
                required
                value={exceptionDate}
                onChange={(e) => setExceptionDate(e.target.value)}
                style={ui.input}
              />
            </div>

            <div>
              <label style={ui.label}>Category *</label>
              <select
                aria-label="Override category"
                value={selectedType}
                onChange={(e) => setSelectedType(e.target.value as CalendarOverrideType)}
                style={ui.input}
              >
                <option value="SUSPENSION">Suspension (No Classes)</option>
                <option value="HOLIDAY">Official Holiday</option>
                <option value="EVENT">School Event</option>
              </select>
            </div>

            <div style={{ gridColumn: 'span 2' }}>
              <label style={ui.label}>Reason / Official School Notice *</label>
              <input
                type="text"
                required
                maxLength={255}
                placeholder="e.g., Typhoon Warning Signal #2 or National Heroes Day"
                value={exceptionReason}
                onChange={(e) => setExceptionReason(sanitizePlainText(e.target.value, 255))}
                style={ui.input}
              />
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button type="submit" variant="primary" size="md" disabled={submitting}>
              {submitting ? <Loader2 size={15} className="animate-spin" /> : <PlusCircle size={15} />}
              <span>{editingId ? 'Save Changes' : 'Save Override'}</span>
            </Button>
          </div>
        </form>
      )}

      {/* Filter, Search & Export Toolbar */}
      <div
        style={{
          ...ui.card,
          padding: '12px 16px',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {(['ALL', 'SUSPENSION', 'HOLIDAY', 'EVENT'] as const).map((cat) => {
            const active = typeFilter === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setTypeFilter(cat)}
                style={{
                  ...ui.btnSecondary,
                  padding: '6px 12px',
                  fontSize: fonts.size.xs,
                  backgroundColor: active ? brand.buttonBg : tokens.bgSurfaceSubtle,
                  color: active ? tokens.onPrimary : tokens.textSecondary,
                  borderColor: active ? brand.buttonBg : tokens.borderSubtle,
                }}
              >
                {cat === 'ALL' ? `All (${exceptions.length})` : cat}
              </button>
            );
          })}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', flex: '1 1 260px', justifyContent: 'flex-end' }}>
          <div style={{ position: 'relative', flex: '1 1 200px', maxWidth: 280 }}>
            <Search
              size={14}
              color={tokens.textMuted}
              style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)' }}
            />
            <input
              type="text"
              placeholder="Search date or notice..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{ ...ui.input, paddingLeft: 32, height: 34, fontSize: fonts.size.sm }}
            />
          </div>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void fetchCalendar(true, true)}
            disabled={refreshing}
          >
            <RefreshCw size={14} className={refreshing ? 'animate-spin' : undefined} />
            <span>Refresh</span>
          </Button>

          <ExportFormatMenu
            onExport={(fmt) => void handleExport(fmt)}
            onPrint={() => void handleExport('print')}
            loadingFormat={exportingFormat}
            disabled={filteredExceptions.length === 0}
            label="Export"
          />
        </div>
      </div>

      {/* Overrides Table */}
      <div style={{ ...ui.card, padding: 0, overflow: 'hidden' }}>
        {loading ? (
          <div style={{ padding: 40, textAlign: 'center', color: tokens.textMuted }}>
            <Loader2 size={22} className="animate-spin" style={{ margin: '0 auto 8px', display: 'block', color: brand.primary }} />
            <span>Loading school calendar...</span>
          </div>
        ) : filteredExceptions.length === 0 ? (
          <div style={{ padding: 36, textAlign: 'center', color: tokens.textMuted }}>
            No holidays, suspensions, or school events matched your filter.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
              <thead>
                <tr>
                  <th style={ui.th}>Effective Date</th>
                  <th style={ui.th}>Category</th>
                  <th style={ui.th}>Reason / Official School Notice</th>
                  <th style={ui.th}>Scope</th>
                  {isAdmin && <th style={{ ...ui.th, textAlign: 'right' }}>Actions</th>}
                </tr>
              </thead>
              <tbody>
                {filteredExceptions.map((item) => (
                  <tr key={item.id}>
                    <td style={{ ...ui.td, fontFamily: fonts.mono, fontWeight: 800, color: brand.primary, whiteSpace: 'nowrap' }}>
                      {item.date}
                    </td>
                    <td style={ui.td}>{renderCategoryBadge(item.type)}</td>
                    <td style={{ ...ui.td, fontWeight: 600, color: tokens.textPrimary }}>
                      {item.reason}
                    </td>
                    <td style={{ ...ui.td, color: tokens.textSecondary, fontSize: fonts.size.sm }}>
                      {item.affects_all_grades === false ? 'Selected Grades' : 'All Grades'}
                    </td>
                    {isAdmin && (
                      <td style={{ ...ui.td, textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', gap: 6 }}>
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              setEditingId(item.id);
                              setSelectedType(item.type);
                              setExceptionDate(item.date);
                              setExceptionReason(item.reason);
                            }}
                          >
                            <Edit3 size={13} />
                            <span>Edit</span>
                          </Button>
                          <Button
                            type="button"
                            variant="danger"
                            size="sm"
                            onClick={() => handleDeleteOverride(item)}
                          >
                            <Trash2 size={13} />
                            <span>Delete</span>
                          </Button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export default CalendarTab;
