// AttendSure Mobile - Main Tab Navigator
// File: D:\AttendSure\mobile\src\navigation\MainTabNavigator.tsx

/**
 * AttendSure Mobile - Main 5-Tab Navigator (Teachers & School Leaders Only)
 * File: mobile/src/navigation/MainTabNavigator.tsx
 */

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import {
  View,
  StyleSheet,
  TouchableOpacity,
  Text,
  Platform,
  ScrollView,
  RefreshControl,
  ActivityIndicator,
  TextInput,
  DeviceEventEmitter,
  AppState,
  type AppStateStatus,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiClient, isDeviceConnected } from '../api/client';
import { ENDPOINTS } from '../api/endpoints';
import { useAuth } from '../context/AuthContext';
import { useThemeMode } from '../context/ThemeContext';
import { getFriendlyErrorMessage, type ThemePalette } from '../constants/theme';
import { canScanStudentQr, canViewTab, canViewTeacherDirectory } from '../utils/permissions';
import { isCanceledError, showNotice } from '../utils/helpers';
import { getManilaParts, getServerNow } from '../utils/formatters';
import {
  playSoundFeedback,
  preloadSoundEffects,
  startScheduleAlarmLoop,
  stopScheduleAlarmLoop,
  type AlarmToneKind,
} from '../services/soundService';
import {
  buildTestMobileAlarm,
  evaluateDueMobileAlarm,
  fireOptionalLocalAlert,
  getLocalDateStamp,
  getMobileAlarmsEnabled,
  markMobileAlarmDismissed,
  type MobileAlarmEvent,
  type MobileAlarmPeriod,
  type MobileAlarmSnapshot,
} from '../services/scheduleAlarmService';
import ScheduleAlarmModal from '../components/common/ScheduleAlarmModal';
import NotificationsSheetModal from '../components/common/NotificationsSheetModal';
import {
  formatMobileBadgeCount,
  MOBILE_TAB_TO_SERVER_CATEGORY,
  SERVER_CATEGORY_TO_MOBILE_TAB,
  type MobileNotificationItem,
  type MobileNotificationsResponse,
} from '../types/notifications';

import DashboardScreen from '../screens/DashboardScreen';
import ScannerScreen from '../screens/ScannerScreen';
import GeofenceStatusScreen from '../screens/GeofenceStatusScreen';
import GatePassScreen from '../screens/GatePassScreen';
import MenuScreen from '../screens/MenuScreen';
import CalendarScreen from '../screens/CalendarScreen';
import ReportsScreen from '../screens/ReportsScreen';
import SettingsScreen from '../screens/SettingsScreen';
import AdvisoryMatrixScreen from '../screens/AdvisoryMatrixScreen';
import MyAssignedClassesScreen from '../screens/MyAssignedClassesScreen';
import StudentsScreen from '../screens/StudentsScreen';
import StudentAcademicRecordScreen from '../screens/StudentAcademicRecordScreen';
import TeachersScreen from '../screens/TeachersScreen';
import SchedulesScreen from '../screens/SchedulesScreen';
import UsersScreen from '../screens/UsersScreen';
import SardoSafetyScreen from '../screens/SardoSafetyScreen';
import UserManualScreen from '../screens/UserManualScreen';
import MyAttendanceHistoryScreen from '../screens/MyAttendanceHistoryScreen';
import StudentAttendanceHistoryScreen from '../screens/StudentAttendanceHistoryScreen';
import DTRReportView, { DTRReportData } from '../components/reports/DTRReportView';
import CompleteProfileModal from '../components/common/CompleteProfileModal';
import OnboardingGuideModal from '../components/help/OnboardingGuideModal';
import { resolveUserProfileKey } from '../components/help/manualContent';

export type TabType =
  | 'home'
  | 'scanner'
  | 'geofence'
  | 'gate_pass'
  | 'menu'
  | 'my_classes'
  | 'class_list'
  | 'students'
  | 'academic_records'
  | 'teachers'
  | 'schedules'
  | 'users'
  | 'reports'
  | 'calendar'
  | 'settings'
  | 'sardo_safety'
  | 'help'
  | 'my_attendance_history'
  | 'student_attendance_history'
  | 'dtr';

export const MainTabNavigator: React.FC = () => {
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const { palette, fonts } = useThemeMode();
  const styles = useMemo(() => createStyles(palette, fonts), [palette, fonts]);
  const [activeTab, setActiveTab] = useState<TabType>('home');
  const [isCompleteProfileOpen, setIsCompleteProfileOpen] = useState<boolean>(false);
  const [isTourOpen, setIsTourOpen] = useState<boolean>(false);
  const autoTourPromptedRef = useRef<string | null>(null);
  const pendingTourAfterProfileRef = useRef<boolean>(false);

  const userProfileKey = useMemo(
    () =>
      resolveUserProfileKey(
        user?.role || user?.system_role,
        user?.can_handle_classes ?? user?.can_teach ?? true
      ),
    [user?.role, user?.system_role, user?.can_handle_classes, user?.can_teach]
  );

  useEffect(() => {
    if (!user) {
      autoTourPromptedRef.current = null;
      pendingTourAfterProfileRef.current = false;
      setIsCompleteProfileOpen(false);
      setIsTourOpen(false);
      return;
    }
    const tourKey = `${user.id}:${user.current_onboarding_version ?? 1}`;
    if (user.is_profile_completed === false) {
      void isDeviceConnected()
        .then((connected) => {
          if (connected && isMounted.current) {
            setIsCompleteProfileOpen(true);
            if (user.needs_onboarding === true && autoTourPromptedRef.current !== tourKey) {
              pendingTourAfterProfileRef.current = true;
            }
          }
        })
        .catch(() => {});
      return;
    }
    setIsCompleteProfileOpen(false);
    if (user.needs_onboarding === true && autoTourPromptedRef.current !== tourKey) {
      autoTourPromptedRef.current = tourKey;
      setIsTourOpen(true);
    }
  }, [user]);

  useEffect(() => {
    const openTourSub = DeviceEventEmitter.addListener('attendsure:open-onboarding-tour', () => {
      setIsTourOpen(true);
    });
    const openManualSub = DeviceEventEmitter.addListener('attendsure:open-user-manual', () => {
      setActiveTab('help');
    });
    return () => {
      openTourSub.remove();
      openManualSub.remove();
    };
  }, []);

  useEffect(() => {
    if (!canViewTab(user, activeTab)) {
      setActiveTab('home');
    }
  }, [user, activeTab]);

  // Foreground + background campus GPS tracking is managed centrally by TeacherDutyLocationProvider

  const [dtrMonth, setDtrMonth] = useState<number>(() => getManilaParts(getServerNow()).month);
  const [dtrYear, setDtrYear] = useState<number>(() => getManilaParts(getServerNow()).year);
  const [dtrTeachers, setDtrTeachers] = useState<Array<{ id: number; full_name: string; employee_id?: string }>>([]);
  const dtrTeachersLoadedRef = useRef<boolean>(false);
  const [selectedDtrTeacherId, setSelectedDtrTeacherId] = useState<number | null>(null);
  const [dtrRegularHours, setDtrRegularHours] = useState<string>('7:30 AM - 12:00 PM / 1:00 PM - 5:00 PM');
  const [dtrSaturdayHours, setDtrSaturdayHours] = useState<string>('As Required');
  const [dtrData, setDtrData] = useState<DTRReportData | null>(null);
  const [dtrLoading, setDtrLoading] = useState<boolean>(false);
  const [dtrError, setDtrError] = useState<string | null>(null);
  const [dtrSubmitting, setDtrSubmitting] = useState<boolean>(false);
  const allowDtrSwitcher = canViewTeacherDirectory(user);

  const [notifications, setNotifications] = useState<MobileNotificationItem[]>([]);
  const [totalUnreadNotifications, setTotalUnreadNotifications] = useState<number>(0);
  const [mobileBadges, setMobileBadges] = useState<Partial<Record<TabType, number>>>({});
  const [notificationCategoryLabels, setNotificationCategoryLabels] = useState<Record<string, string>>({});
  const [isNotifSheetOpen, setIsNotifSheetOpen] = useState<boolean>(false);

  const isMounted = useRef<boolean>(true);
  const dtrAbortRef = useRef<AbortController | null>(null);
  const userRef = useRef(user);
  userRef.current = user;
  const userId = user?.id ?? null;
  const notifInFlightRef = useRef<Promise<void> | null>(null);
  const lastNotifFetchAtRef = useRef<number>(0);
  const prevUnreadNotifCountRef = useRef<number | null>(null);
  const alarmSyncInFlightRef = useRef<Promise<void> | null>(null);

  useEffect(() => {
    void preloadSoundEffects();
  }, []);
  const lastAlarmSyncAtRef = useRef<number>(0);

  const [alarmsEnabled, setAlarmsEnabled] = useState<boolean>(true);
  const alarmsEnabledRef = useRef<boolean>(true);
  useEffect(() => {
    alarmsEnabledRef.current = alarmsEnabled;
  }, [alarmsEnabled]);

  const [activeAlarm, setActiveAlarm] = useState<MobileAlarmEvent | null>(null);
  const activeAlarmRef = useRef<MobileAlarmEvent | null>(null);
  useEffect(() => {
    activeAlarmRef.current = activeAlarm;
  }, [activeAlarm]);

  const alarmSnapshotRef = useRef<MobileAlarmSnapshot>({
    dutyStartTime: '',
    dutyEndTime: '',
    isTimedInToday: false,
    hasTimedOutToday: false,
    periods: [],
  });
  const alarmSnoozeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const snoozedUntilRef = useRef<Record<string, number>>({});

  const applyNotificationsPayload = useCallback(
    (data: MobileNotificationsResponse | null | undefined) => {
      const activeUser = userRef.current;
      if (!data || !isMounted.current || !activeUser) return;
      const rawItems = Array.isArray(data.items) ? data.items : [];
      const items = rawItems.filter((it) => {
        const category = String(it?.category || '').trim();
        const mappedTab = (SERVER_CATEGORY_TO_MOBILE_TAB[category] || category) as TabType;
        return !mappedTab || canViewTab(activeUser, mappedTab);
      });
      const rawBadges = data.badges && typeof data.badges === 'object' ? data.badges : {};
      const nextBadges: Partial<Record<TabType, number>> = {};
      let allowedBadgeSum = 0;
      Object.entries(rawBadges).forEach(([serverCategory, rawCount]) => {
        const count = Number(rawCount || 0);
        const mappedTab = (SERVER_CATEGORY_TO_MOBILE_TAB[serverCategory] || serverCategory) as TabType;
        if (count > 0 && canViewTab(activeUser, mappedTab)) {
          nextBadges[mappedTab] = (nextBadges[mappedTab] || 0) + count;
          allowedBadgeSum += count;
        }
      });
      const nextUnreadCount =
        allowedBadgeSum > 0
          ? allowedBadgeSum
          : items.filter((it) => !it.is_seen).length;
      if (
        prevUnreadNotifCountRef.current !== null &&
        nextUnreadCount > prevUnreadNotifCountRef.current
      ) {
        void playSoundFeedback('alert');
      }
      prevUnreadNotifCountRef.current = nextUnreadCount;
      setNotifications(items);
      setMobileBadges(nextBadges);
      setTotalUnreadNotifications(nextUnreadCount);
      if (data.category_labels && typeof data.category_labels === 'object') {
        setNotificationCategoryLabels(data.category_labels);
      }
    },
    []
  );

  const loadNotifications = useCallback(
    async (force = false) => {
      if (!userRef.current) return;
      if (!(await isDeviceConnected())) return;
      const now = Date.now();
      if (notifInFlightRef.current) {
        return notifInFlightRef.current;
      }
      if (!force && now - lastNotifFetchAtRef.current < 5_000) {
        return;
      }
      lastNotifFetchAtRef.current = now;

      let task: Promise<void> | null = null;
      task = (async () => {
        try {
          const res = await apiClient.get<MobileNotificationsResponse>(ENDPOINTS.NOTIFICATIONS, {
            params: { nocache: 1 },
          });
          applyNotificationsPayload(res.data);
        } catch {
          // Non-critical background notification poll
        } finally {
          if (notifInFlightRef.current === task) {
            notifInFlightRef.current = null;
          }
        }
      })();

      notifInFlightRef.current = task;
      return task;
    },
    [applyNotificationsPayload]
  );

  const markNotificationCategorySeen = useCallback(
    (categoryOrAll: string) => {
      if (!userRef.current) return;
      const target = String(categoryOrAll || '').trim();
      if (!target) return;
      apiClient
        .post<MobileNotificationsResponse>(ENDPOINTS.NOTIFICATIONS_MARK_SEEN, {
          category: target,
        })
        .then((res) => {
          applyNotificationsPayload(res.data);
        })
        .catch(() => {});
    },
    [applyNotificationsPayload]
  );

  useEffect(() => {
    if (!userId) {
      lastNotifFetchAtRef.current = 0;
      prevUnreadNotifCountRef.current = null;
      setNotifications([]);
      setMobileBadges({});
      setTotalUnreadNotifications(0);
      setIsNotifSheetOpen(false);
      return;
    }

    let active = true;
    let appIsActive = (AppState.currentState || 'active') === 'active';
    let pollHandle: ReturnType<typeof setInterval> | null = null;

    const startPolling = () => {
      if (pollHandle) clearInterval(pollHandle);
      pollHandle = setInterval(() => {
        if (active && appIsActive) void loadNotifications(false);
      }, 45_000);
    };

    if (appIsActive) {
      void loadNotifications(true);
      startPolling();
    }

    const appSub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      const nextActive = nextState === 'active';
      const becameActive = !appIsActive && nextActive;
      appIsActive = nextActive;
      if (nextActive) {
        startPolling();
        if (becameActive && active) void loadNotifications(false);
      } else if (pollHandle) {
        clearInterval(pollHandle);
        pollHandle = null;
      }
    });

    const notifEventSub = DeviceEventEmitter.addListener('attendsure:notifications-updated', () => {
      if (active) void loadNotifications(true);
    });

    return () => {
      active = false;
      if (pollHandle) clearInterval(pollHandle);
      appSub.remove();
      notifEventSub.remove();
    };
  }, [userId, loadNotifications]);

  const navigateToTab = useCallback(
    (nextTab: TabType) => {
      if (!canViewTab(user, nextTab)) return;
      if ((mobileBadges[nextTab] || 0) > 0) {
        const serverCategory = MOBILE_TAB_TO_SERVER_CATEGORY[nextTab];
        if (serverCategory) {
          markNotificationCategorySeen(serverCategory);
        }
      }
      setActiveTab(nextTab);
    },
    [user, mobileBadges, markNotificationCategorySeen]
  );

  const triggerMobileAlarm = useCallback((ev: MobileAlarmEvent) => {
    if (!isMounted.current) return;
    setActiveAlarm(ev);
    startScheduleAlarmLoop(ev.kind);
    fireOptionalLocalAlert(ev.title, `${ev.timeLabel} — ${ev.detail}`);
  }, []);

  const handleDismissAlarm = useCallback(() => {
    stopScheduleAlarmLoop();
    if (alarmSnoozeTimerRef.current) {
      clearTimeout(alarmSnoozeTimerRef.current);
      alarmSnoozeTimerRef.current = null;
    }
    const current = activeAlarmRef.current;
    if (current) {
      delete snoozedUntilRef.current[current.id];
      if (!current.id.startsWith('TEST_')) {
        void markMobileAlarmDismissed(getLocalDateStamp(), current.id);
      }
    }
    setActiveAlarm(null);
  }, []);

  const handleSnoozeAlarm = useCallback(() => {
    stopScheduleAlarmLoop();
    const current = activeAlarmRef.current;
    setActiveAlarm(null);
    if (!current) return;
    const snoozeDurationMs = 5 * 60 * 1000;
    snoozedUntilRef.current[current.id] = Date.now() + snoozeDurationMs;
    const baseSubtitle = current.subtitle.replace(/\s*\(Snoozed\)$/, '');
    if (alarmSnoozeTimerRef.current) {
      clearTimeout(alarmSnoozeTimerRef.current);
    }
    alarmSnoozeTimerRef.current = setTimeout(() => {
      alarmSnoozeTimerRef.current = null;
      delete snoozedUntilRef.current[current.id];
      if (isMounted.current && alarmsEnabledRef.current) {
        triggerMobileAlarm({ ...current, subtitle: `${baseSubtitle} (Snoozed)` });
      }
    }, snoozeDurationMs);
  }, [triggerMobileAlarm]);

  useEffect(() => {
    void getMobileAlarmsEnabled().then((enabled) => {
      if (isMounted.current) setAlarmsEnabled(enabled);
    });

    const toggleSub = DeviceEventEmitter.addListener(
      'attendsure:alarms-enabled-changed',
      (payload?: { enabled?: boolean }) => {
        const next = payload?.enabled !== false;
        setAlarmsEnabled(next);
        if (!next) {
          stopScheduleAlarmLoop();
          if (alarmSnoozeTimerRef.current) {
            clearTimeout(alarmSnoozeTimerRef.current);
            alarmSnoozeTimerRef.current = null;
          }
          setActiveAlarm(null);
        }
      }
    );

    const testSub = DeviceEventEmitter.addListener(
      'attendsure:test-alarm',
      (payload?: { kind?: AlarmToneKind }) => {
        const kind: AlarmToneKind = payload?.kind || 'TIME_IN';
        triggerMobileAlarm(buildTestMobileAlarm(kind));
      }
    );

    return () => {
      toggleSub.remove();
      testSub.remove();
      stopScheduleAlarmLoop();
      if (alarmSnoozeTimerRef.current) {
        clearTimeout(alarmSnoozeTimerRef.current);
        alarmSnoozeTimerRef.current = null;
      }
    };
  }, [triggerMobileAlarm]);

  useEffect(() => {
    if (!userId || !alarmsEnabled) {
      lastAlarmSyncAtRef.current = 0;
      stopScheduleAlarmLoop();
      return;
    }
    let active = true;
    const controller = new AbortController();

    const syncAlarmData = async (force = false) => {
      const activeUser = userRef.current;
      if (!activeUser) return;
      if (!(await isDeviceConnected())) return;
      const now = Date.now();
      if (alarmSyncInFlightRef.current) {
        return alarmSyncInFlightRef.current;
      }
      if (!force && now - lastAlarmSyncAtRef.current < 10_000) {
        return;
      }
      lastAlarmSyncAtRef.current = now;

      let task: Promise<void> | null = null;
      task = (async () => {
        try {
          const [campusRes, classesRes] = await Promise.allSettled([
            apiClient.get<{
              duty_start_time?: string;
              duty_end_time?: string;
              teacher_list?: Array<{
                teacher_id?: number;
                user_id?: number;
                is_clocked_in?: boolean;
                has_timed_out?: boolean;
                time_in?: string | null;
                time_out?: string | null;
              }>;
            }>(ENDPOINTS.CAMPUS_OVERVIEW, { signal: controller.signal }),
            canScanStudentQr(activeUser)
              ? apiClient.get<
                  | Array<{
                      id: number;
                      subject_code?: string;
                      subject_title?: string;
                      subject_name?: string;
                      section_name?: string;
                      room_number?: string;
                      room?: string;
                      start_time?: string;
                      end_time?: string;
                      day_of_week?: string;
                    }>
                  | { results?: Array<Record<string, unknown>> }
                >(ENDPOINTS.ATTENDANCE_CLASSES, {
                  params: { summary: 1, mine_only: 1 },
                  signal: controller.signal,
                })
              : Promise.resolve({ data: [] }),
          ]);

          if (!active || controller.signal.aborted) return;

          const prev = alarmSnapshotRef.current;
          let dutyStartTime = prev.dutyStartTime;
          let dutyEndTime = prev.dutyEndTime;
          let isTimedInToday = prev.isTimedInToday;
          let hasTimedOutToday = Boolean(prev.hasTimedOutToday);

          if (campusRes.status === 'fulfilled' && campusRes.value?.data) {
            const campus = campusRes.value.data;
            const ownTeacher = Array.isArray(campus.teacher_list)
              ? campus.teacher_list.find(
                  (t) =>
                    (activeUser.teacher_id && Number(t.teacher_id) === Number(activeUser.teacher_id)) ||
                    (activeUser.id && Number(t.user_id) === Number(activeUser.id))
                )
              : undefined;

            if (ownTeacher || String(activeUser.role || '').toUpperCase() === 'TEACHER') {
              dutyStartTime = String(campus.duty_start_time || '');
              dutyEndTime = String(campus.duty_end_time || '');
              hasTimedOutToday = Boolean(ownTeacher?.has_timed_out || ownTeacher?.time_out);
              isTimedInToday = Boolean(
                !hasTimedOutToday && (ownTeacher?.is_clocked_in || ownTeacher?.time_in)
              );
            }
          }

          let periods: MobileAlarmPeriod[] = prev.periods;
          if (classesRes.status === 'fulfilled' && classesRes.value?.data) {
            const rawData = classesRes.value.data;
            const rawList = Array.isArray(rawData)
              ? rawData
              : Array.isArray((rawData as { results?: unknown[] }).results)
                ? (rawData as { results: Array<Record<string, unknown>> }).results
                : [];
            periods = rawList
              .filter((item) => Boolean(item && item.start_time))
              .map((item) => ({
                id: Number(item.id || 0),
                subject_code: String(item.subject_code || ''),
                subject_name: String(item.subject_title || item.subject_name || item.subject_code || 'Class Period'),
                section_name: String(item.section_name || ''),
                room: String(item.room_number || item.room || ''),
                start_time: String(item.start_time || ''),
                end_time: String(item.end_time || ''),
                day_of_week: String(item.day_of_week || 'ALL_WEEKDAYS'),
              }));
          }

          alarmSnapshotRef.current = {
            dutyStartTime,
            dutyEndTime,
            isTimedInToday,
            hasTimedOutToday,
            periods,
          };
        } catch {
          // Ignore transient network errors while syncing alarm schedule
        } finally {
          if (alarmSyncInFlightRef.current === task) {
            alarmSyncInFlightRef.current = null;
          }
        }
      })();

      alarmSyncInFlightRef.current = task;
      return task;
    };

    const tickEvaluate = async () => {
      if (!active || activeAlarmRef.current || !alarmsEnabledRef.current) return;
      try {
        const due = await evaluateDueMobileAlarm(
          alarmSnapshotRef.current,
          getServerNow(),
          snoozedUntilRef.current
        );
        if (due && active && !activeAlarmRef.current) {
          triggerMobileAlarm(due);
        }
      } catch {
        // Keep alarm scheduler non-fatal even if local storage is busy
      }
    };

    let syncInterval: ReturnType<typeof setInterval> | null = null;
    let tickInterval: ReturnType<typeof setInterval> | null = null;
    let appIsActive = (AppState.currentState || 'active') === 'active';

    const stopIntervals = () => {
      if (syncInterval) {
        clearInterval(syncInterval);
        syncInterval = null;
      }
      if (tickInterval) {
        clearInterval(tickInterval);
        tickInterval = null;
      }
    };

    const startIntervals = () => {
      stopIntervals();
      syncInterval = setInterval(() => {
        if (active && appIsActive) void syncAlarmData(false);
      }, 5 * 60 * 1000);
      tickInterval = setInterval(() => {
        if (active && appIsActive) void tickEvaluate();
      }, 15 * 1000);
    };

    if (appIsActive) {
      void syncAlarmData(true).then(() => void tickEvaluate());
      startIntervals();
    }

    const appStateSub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      const nextActive = nextState === 'active';
      const becameActive = !appIsActive && nextActive;
      appIsActive = nextActive;
      if (nextActive) {
        startIntervals();
        if (becameActive && active) {
          void syncAlarmData(false).then(() => void tickEvaluate());
        }
      } else {
        stopIntervals();
      }
    });

    const attUpdateSub = DeviceEventEmitter.addListener(
      'attendsure:attendance-updated',
      (payload?: { teacherCheckIn?: unknown }) => {
        if (payload?.teacherCheckIn && active) {
          void syncAlarmData(true);
        }
      }
    );

    return () => {
      active = false;
      controller.abort();
      stopIntervals();
      appStateSub.remove();
      attUpdateSub.remove();
    };
  }, [userId, alarmsEnabled, triggerMobileAlarm]);

  const fetchDTR = useCallback(
    async (silent = false) => {
      dtrAbortRef.current?.abort();
      const controller = new AbortController();
      dtrAbortRef.current = controller;

      if (!silent && isMounted.current) {
        setDtrLoading(true);
        setDtrError(null);
      }
      const cacheKey = `attendsure_dtr_menu_${selectedDtrTeacherId || 'self'}_${dtrMonth}_${dtrYear}`;

      try {
        const cached = await AsyncStorage.getItem(cacheKey);
        if (isMounted.current && !controller.signal.aborted) {
          if (cached) {
            const cachedPayload = JSON.parse(cached) as DTRReportData;
            setDtrData(cachedPayload);
            setDtrRegularHours(
              cachedPayload?.regular_days_hours || '7:30 AM - 12:00 PM / 1:00 PM - 5:00 PM'
            );
            setDtrSaturdayHours(cachedPayload?.saturdays_hours || 'As Required');
          } else if (!silent) {
            // Clear stale previous teacher/month DTR so leaders never approve the wrong record
            setDtrData(null);
            setDtrRegularHours('7:30 AM - 12:00 PM / 1:00 PM - 5:00 PM');
            setDtrSaturdayHours('As Required');
          }
        }
      } catch {
        if (isMounted.current && !controller.signal.aborted && !silent) {
          setDtrData(null);
        }
      }

      try {
        const params: Record<string, number> = { month: dtrMonth, year: dtrYear };
        if (allowDtrSwitcher && selectedDtrTeacherId) {
          params.teacher_id = selectedDtrTeacherId;
        }
        const [res, teachersRes] = await Promise.allSettled([
          apiClient.get<DTRReportData>(ENDPOINTS.EMPLOYEE_DTR, {
            params,
            signal: controller.signal,
          }),
          allowDtrSwitcher && !dtrTeachersLoadedRef.current
            ? apiClient.get(ENDPOINTS.TEACHERS_DROPDOWN, { signal: controller.signal })
            : Promise.resolve(null),
        ]);
        if (isMounted.current && !controller.signal.aborted) {
          if (teachersRes.status === 'fulfilled' && teachersRes.value?.data) {
            const rawT = teachersRes.value.data;
            const list = Array.isArray(rawT) ? rawT : Array.isArray(rawT?.results) ? rawT.results : [];
            setDtrTeachers(list);
            dtrTeachersLoadedRef.current = list.length > 0;
          }
          if (res.status === 'fulfilled' && res.value?.data) {
            const payload = res.value.data;
            setDtrData(payload);
            setDtrError(null);
            setDtrRegularHours(
              payload.regular_days_hours || '7:30 AM - 12:00 PM / 1:00 PM - 5:00 PM'
            );
            setDtrSaturdayHours(payload.saturdays_hours || 'As Required');
            await AsyncStorage.setItem(cacheKey, JSON.stringify(payload)).catch(() => {});
          } else if (res.status === 'rejected' && !isCanceledError(res.reason)) {
            setDtrError(
              getFriendlyErrorMessage(res.reason, 'Could not load Daily Time Record right now.')
            );
          }
        }
      } catch (err: unknown) {
        if (isCanceledError(err)) return;
        if (isMounted.current && !controller.signal.aborted) {
          setDtrError(getFriendlyErrorMessage(err, 'Could not load Daily Time Record right now.'));
        }
      } finally {
        if (isMounted.current && !silent) {
          setDtrLoading(false);
        }
      }
    },
    [dtrMonth, dtrYear, allowDtrSwitcher, selectedDtrTeacherId]
  );

  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
      dtrAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (activeTab === 'dtr') {
      void fetchDTR(false);
    }
    return () => {
      dtrAbortRef.current?.abort();
    };
  }, [activeTab, fetchDTR]);

  const handleSubmitDtr = async (action: 'SUBMIT_DTR' | 'APPROVE_DEPT_HEAD' = 'SUBMIT_DTR') => {
    if (!dtrData || dtrSubmitting) return;
    setDtrSubmitting(true);
    try {
      const encodedTeacherId = encodeURIComponent(String(dtrData.teacher_id));
      await apiClient.post(`${ENDPOINTS.EMPLOYEE_DTR}${encodedTeacherId}/`, {
        action,
        teacher_id: dtrData.teacher_id,
        month: dtrData.month_number,
        year: dtrData.year,
        regular_days_hours: dtrRegularHours.trim() || dtrData.regular_days_hours,
        saturdays_hours: dtrSaturdayHours.trim() || dtrData.saturdays_hours,
      });
      showNotice(
        action === 'APPROVE_DEPT_HEAD' ? 'Approved' : 'Submitted',
        action === 'APPROVE_DEPT_HEAD'
          ? 'Daily Time Record approved and verified.'
          : 'Your Daily Time Record has been sent to your Department Head.'
      );
      void fetchDTR(true);
    } catch (err: unknown) {
      showNotice(
        'Unable to Update DTR',
        getFriendlyErrorMessage(err, 'Could not submit Daily Time Record right now.')
      );
    } finally {
      if (isMounted.current) setDtrSubmitting(false);
    }
  };

  const renderSubHeader = (title: string, subtitle: string, backTarget: TabType = 'menu') => (
    <View style={[styles.subHeader, { paddingTop: Math.max(insets.top, 14) }]}>
      <View style={styles.subHeaderTop}>
        <TouchableOpacity
          style={styles.backCircle}
          onPress={() => setActiveTab(backTarget)}
          activeOpacity={0.75}
          accessibilityLabel="Go back"
        >
          <Ionicons name="arrow-back" size={20} color={palette.onPrimary} />
        </TouchableOpacity>
        <View style={styles.subHeaderTextWrap}>
          <Text style={styles.subHeaderEyebrow}>ACCOUNT &amp; TOOLS</Text>
          <Text style={styles.subHeaderTitle} numberOfLines={1}>
            {title}
          </Text>
          <Text style={styles.subHeaderSubtitle} numberOfLines={1}>
            {subtitle}
          </Text>
        </View>
      </View>
    </View>
  );

  const allowStudentQr = canScanStudentQr(user);

  // Strict 5-Tab Bottom Dock: Overview, Scanner/Time In/Out, Geofence, Passes, Account
  const navItems: Array<{
    key: TabType;
    label: string;
    icon: keyof typeof Ionicons.glyphMap;
    activeIcon: keyof typeof Ionicons.glyphMap;
  }> = useMemo(
    () => [
      { key: 'home', label: 'Overview', icon: 'home-outline', activeIcon: 'home' },
      {
        key: 'scanner',
        label: allowStudentQr ? 'Scanner' : 'Time In/Out',
        icon: allowStudentQr ? 'scan-outline' : 'finger-print-outline',
        activeIcon: allowStudentQr ? 'scan' : 'finger-print',
      },
      { key: 'geofence', label: 'Geofence', icon: 'navigate-outline', activeIcon: 'navigate' },
      { key: 'gate_pass', label: 'Passes', icon: 'clipboard-outline', activeIcon: 'clipboard' },
      { key: 'menu', label: 'Account', icon: 'person-outline', activeIcon: 'person' },
    ],
    [allowStudentQr]
  );

  const accountSubTabs: TabType[] = [
    'menu',
    'my_classes',
    'class_list',
    'students',
    'academic_records',
    'teachers',
    'schedules',
    'users',
    'settings',
    'sardo_safety',
    'calendar',
    'dtr',
    'my_attendance_history',
    'student_attendance_history',
    'reports',
    'help',
  ];
  const resolvedNavKey: TabType = accountSubTabs.includes(activeTab) ? 'menu' : activeTab;

  const accountBadgeTotal = useMemo(
    () =>
      accountSubTabs.reduce((sum, subTab) => sum + Number(mobileBadges[subTab] || 0), 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mobileBadges]
  );

  const openNotificationsSheet = useCallback(() => {
    void loadNotifications(true);
    setIsNotifSheetOpen(true);
  }, [loadNotifications]);

  return (
    <View style={styles.container}>
      <View style={styles.screenContainer}>
        {activeTab === 'home' && (
          <DashboardScreen
            onNavigate={navigateToTab}
            totalUnreadNotifications={totalUnreadNotifications}
            onOpenNotifications={openNotificationsSheet}
          />
        )}
        {activeTab === 'scanner' && <ScannerScreen />}
        {activeTab === 'geofence' && <GeofenceStatusScreen onNavigate={navigateToTab} />}
        {activeTab === 'gate_pass' && <GatePassScreen />}
        {activeTab === 'menu' && (
          <MenuScreen
            onSelectScreen={navigateToTab}
            badgeCounts={mobileBadges}
            totalUnread={totalUnreadNotifications}
            onOpenNotifications={openNotificationsSheet}
          />
        )}

        {activeTab === 'my_classes' && canViewTab(user, 'my_classes') && (
          <View style={styles.subScreenFill}>
            {renderSubHeader('My Assigned Classes', 'Assigned periods, live status & QR passes', 'menu')}
            <MyAssignedClassesScreen onOpenScanner={() => navigateToTab('scanner')} />
          </View>
        )}
        {activeTab === 'class_list' && canViewTab(user, 'class_list') && (
          <View style={styles.subScreenFill}>
            {renderSubHeader('Class List & Matrix', 'Adviser & subject attendance tracking', 'menu')}
            <AdvisoryMatrixScreen />
          </View>
        )}
        {activeTab === 'students' && canViewTab(user, 'students') && (
          <View style={styles.subScreenFill}>
            {renderSubHeader('Students Directory', 'Add, edit, enroll and view QR ID passes', 'menu')}
            <StudentsScreen />
          </View>
        )}
        {activeTab === 'academic_records' && canViewTab(user, 'academic_records') && (
          <View style={styles.subScreenFill}>
            {renderSubHeader('Student Academic Records', 'Class load slip & multi-year SF10 history', 'menu')}
            <StudentAcademicRecordScreen />
          </View>
        )}
        {activeTab === 'teachers' && canViewTab(user, 'teachers') && (
          <View style={styles.subScreenFill}>
            {renderSubHeader('Teachers', 'Manage teacher profiles and bound phones', 'menu')}
            <TeachersScreen />
          </View>
        )}
        {activeTab === 'schedules' && canViewTab(user, 'schedules') && (
          <View style={styles.subScreenFill}>
            {renderSubHeader('Academic Setup & Schedules', 'Sections, subjects and class periods', 'menu')}
            <SchedulesScreen />
          </View>
        )}
        {activeTab === 'users' && canViewTab(user, 'users') && (
          <View style={styles.subScreenFill}>
            {renderSubHeader('User Accounts & Roles', 'Create, update and manage login accounts', 'menu')}
            <UsersScreen />
          </View>
        )}
        {activeTab === 'reports' && canViewTab(user, 'reports') && (
          <View style={styles.subScreenFill}>
            {renderSubHeader('DepEd School Forms', 'SF1, SF2, SF4 and Form 48 records', 'menu')}
            <ReportsScreen embedded />
          </View>
        )}
        {activeTab === 'calendar' && (
          <View style={styles.subScreenFill}>
            {renderSubHeader('School Calendar', 'Suspensions, holidays and schedules', 'menu')}
            <CalendarScreen />
          </View>
        )}
        {activeTab === 'settings' && (
          <View style={styles.subScreenFill}>
            {renderSubHeader('Settings & School Setup', 'Profile, logos, alarms, maintenance & logs', 'menu')}
            <SettingsScreen />
          </View>
        )}
        {activeTab === 'sardo_safety' && canViewTab(user, 'sardo_safety') && (
          <View style={styles.subScreenFill}>
            {renderSubHeader('SARDO & Campus Safety', 'Early-warning, roll-call & division export', 'menu')}
            <SardoSafetyScreen />
          </View>
        )}
        {activeTab === 'help' && (
          <View style={styles.subScreenFill}>
            {renderSubHeader('User Manual & Help', 'Everyday step-by-step guides & quick fixes', 'menu')}
            <UserManualScreen onStartTour={() => setIsTourOpen(true)} />
          </View>
        )}
        {activeTab === 'my_attendance_history' && (
          <View style={styles.subScreenFill}>
            {renderSubHeader('My Attendance History', 'Complete personal attendance from start to today', 'menu')}
            <MyAttendanceHistoryScreen />
          </View>
        )}
        {activeTab === 'student_attendance_history' && canViewTab(user, 'student_attendance_history') && (
          <View style={styles.subScreenFill}>
            {renderSubHeader('Student Attendance History', 'Class-list & individual student attendance logs', 'menu')}
            <StudentAttendanceHistoryScreen />
          </View>
        )}
        {activeTab === 'dtr' && (
          <View style={styles.subScreenFill}>
            {renderSubHeader('Daily Time Record', 'Civil Service Form No. 48', 'menu')}
            <ScrollView
              contentContainerStyle={styles.subScreenScroll}
              showsVerticalScrollIndicator={false}
              refreshControl={
                <RefreshControl
                  refreshing={dtrLoading}
                  onRefresh={() => void fetchDTR(false)}
                  colors={[palette.primary]}
                  tintColor={palette.primary}
                />
              }
            >
              {/* Leader Teacher Switcher (Parity with Web DTRTab) */}
              {allowDtrSwitcher && dtrTeachers.length > 0 && (
                <View style={styles.dtrControlsCard}>
                  <Text style={styles.dtrControlsLabel}>INSPECT TEACHER DTR</Text>
                  <ScrollView
                    horizontal
                    nestedScrollEnabled
                    showsHorizontalScrollIndicator={false}
                    style={{ flexGrow: 0, flexShrink: 0 }}
                    contentContainerStyle={{ gap: 8, paddingVertical: 4, alignItems: 'center' }}
                  >
                    <TouchableOpacity
                      style={[
                        styles.dtrChip,
                        selectedDtrTeacherId === null && styles.dtrChipActive,
                      ]}
                      onPress={() => setSelectedDtrTeacherId(null)}
                    >
                      <Text
                        style={[
                          styles.dtrChipText,
                          selectedDtrTeacherId === null && styles.dtrChipTextActive,
                        ]}
                      >
                        My DTR
                      </Text>
                    </TouchableOpacity>
                    {dtrTeachers.map((t) => {
                      const active = selectedDtrTeacherId === t.id;
                      return (
                        <TouchableOpacity
                          key={t.id}
                          style={[styles.dtrChip, active && styles.dtrChipActive]}
                          onPress={() => setSelectedDtrTeacherId(t.id)}
                        >
                          <Text style={[styles.dtrChipText, active && styles.dtrChipTextActive]}>
                            {t.full_name}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                </View>
              )}

              {/* Prescribed Working Hours Inputs (Parity with Web DTRTab) */}
              {dtrData && (
                <View style={styles.dtrControlsCard}>
                  <Text style={styles.dtrControlsLabel}>PRESCRIBED WORKING HOURS</Text>
                  <TextInput
                    style={styles.dtrHoursInput}
                    value={dtrRegularHours}
                    onChangeText={setDtrRegularHours}
                    placeholder="Regular Days (e.g. 8:00 AM - 12:00 PM / 1:00 PM - 5:00 PM)"
                    placeholderTextColor={palette.textMuted}
                  />
                  <TextInput
                    style={styles.dtrHoursInput}
                    value={dtrSaturdayHours}
                    onChangeText={setDtrSaturdayHours}
                    placeholder="Saturdays (e.g. As Required)"
                    placeholderTextColor={palette.textMuted}
                  />
                  {dtrData.can_approve_dept &&
                    !dtrData.dept_head_approved &&
                    (Boolean(user?.is_superuser) ||
                      user?.teacher_id == null ||
                      Number(dtrData.teacher_id) !== Number(user.teacher_id)) && (
                    <TouchableOpacity
                      style={[styles.dtrApproveBtn, dtrSubmitting && { opacity: 0.65 }]}
                      disabled={dtrSubmitting}
                      onPress={() => void handleSubmitDtr('APPROVE_DEPT_HEAD')}
                    >
                      <Ionicons name="shield-checkmark-outline" size={16} color={palette.onPrimary} />
                      <Text style={styles.dtrApproveBtnText}>Approve DTR (Dept Head / Principal)</Text>
                    </TouchableOpacity>
                  )}
                </View>
              )}

              {dtrLoading && !dtrData ? (
                <View style={styles.loadingBox}>
                  <ActivityIndicator size="small" color={palette.primary} />
                  <Text style={styles.loadingText}>Loading attendance records...</Text>
                </View>
              ) : !dtrData && dtrError ? (
                <View style={styles.dtrControlsCard}>
                  <Text style={styles.dtrErrorText}>{dtrError}</Text>
                  <TouchableOpacity
                    style={styles.dtrRetryBtn}
                    onPress={() => void fetchDTR(false)}
                    activeOpacity={0.8}
                  >
                    <Ionicons name="refresh-outline" size={15} color={palette.onPrimary} />
                    <Text style={styles.dtrApproveBtnText}>Try Again</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <DTRReportView
                  data={
                    dtrData
                      ? {
                          ...dtrData,
                          regular_days_hours: dtrRegularHours,
                          saturdays_hours: dtrSaturdayHours,
                        }
                      : null
                  }
                  selectedMonth={dtrMonth}
                  selectedYear={dtrYear}
                  onMonthChange={(m, y) => {
                    setDtrMonth(m);
                    setDtrYear(y);
                  }}
                  submitting={dtrSubmitting}
                  onSubmit={() => void handleSubmitDtr('SUBMIT_DTR')}
                  onRefreshNeeded={() => void fetchDTR(true)}
                />
              )}
            </ScrollView>
          </View>
        )}
      </View>

      {/* Floating 5-Tab Bottom Navigation Dock */}
      <View
        style={[
          styles.floatingDockWrapper,
          { paddingBottom: Math.max(insets.bottom, 10) },
        ]}
        pointerEvents="box-none"
      >
        <View style={styles.floatingDock} pointerEvents="auto">
          {navItems.map((item) => {
            const isFocused = resolvedNavKey === item.key;
            const dockBadge =
              item.key === 'menu'
                ? accountBadgeTotal
                : Number(mobileBadges[item.key] || 0);
            return (
              <TouchableOpacity
                key={item.key}
                onPress={() => navigateToTab(item.key)}
                activeOpacity={0.8}
                style={[styles.navPillBtn, isFocused && styles.navPillBtnActive]}
                accessibilityRole="tab"
                accessibilityState={{ selected: isFocused }}
                accessibilityLabel={
                  dockBadge > 0 ? `${item.label} (${dockBadge} unread)` : item.label
                }
              >
                <View style={styles.navIconWrap}>
                  <Ionicons
                    name={isFocused ? item.activeIcon : item.icon}
                    size={20}
                    color={isFocused ? palette.primary : palette.textMuted}
                  />
                  {dockBadge > 0 && (
                    <View style={styles.dockBadgePill}>
                      <Text style={styles.dockBadgeText}>
                        {formatMobileBadgeCount(dockBadge)}
                      </Text>
                    </View>
                  )}
                </View>
                {isFocused && (
                  <Text style={styles.navPillText} numberOfLines={1}>
                    {item.label}
                  </Text>
                )}
              </TouchableOpacity>
            );
          })}
        </View>
      </View>
      <ScheduleAlarmModal
        alarm={activeAlarm}
        onDismiss={handleDismissAlarm}
        onSnooze={handleSnoozeAlarm}
        onAction={(targetTab) => {
          handleDismissAlarm();
          navigateToTab(targetTab);
        }}
      />
      <NotificationsSheetModal
        visible={isNotifSheetOpen}
        items={notifications}
        totalUnread={totalUnreadNotifications}
        badgeCounts={mobileBadges as Record<string, number>}
        categoryLabels={notificationCategoryLabels}
        onClose={() => setIsNotifSheetOpen(false)}
        onSelectNotification={(mobileTabKey, serverCategory) => {
          setIsNotifSheetOpen(false);
          markNotificationCategorySeen(serverCategory);
          const candidateTab = (mobileTabKey || SERVER_CATEGORY_TO_MOBILE_TAB[serverCategory] || 'home') as TabType;
          if (canViewTab(user, candidateTab)) {
            setActiveTab(candidateTab);
          }
        }}
        onMarkAllSeen={() => {
          markNotificationCategorySeen('all');
        }}
      />
      <CompleteProfileModal
        visible={isCompleteProfileOpen}
        onCompleted={() => {
          setIsCompleteProfileOpen(false);
          if (pendingTourAfterProfileRef.current && user) {
            pendingTourAfterProfileRef.current = false;
            autoTourPromptedRef.current = `${user.id}:${user.current_onboarding_version ?? 1}`;
            setIsTourOpen(true);
          }
        }}
      />
      <OnboardingGuideModal
        visible={isTourOpen}
        userProfile={userProfileKey}
        onboardingVersion={Number(user?.current_onboarding_version ?? 1)}
        onClose={() => setIsTourOpen(false)}
        onOpenManual={() => setActiveTab('help')}
      />
    </View>
  );
};

const createStyles = (palette: ThemePalette, fonts: ReturnType<typeof useThemeMode>['fonts']) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: palette.background },
    screenContainer: { flex: 1 },
    subScreenFill: { flex: 1, backgroundColor: palette.background },
    subHeader: {
      flexShrink: 0,
      backgroundColor: palette.headerBg,
      paddingHorizontal: 18,
      paddingBottom: 20,
      borderBottomLeftRadius: 28,
      borderBottomRightRadius: 28,
    },
    subHeaderTop: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    subHeaderTextWrap: {
      flex: 1,
      marginLeft: 12,
    },
    backCircle: {
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: palette.headerSurface,
      alignItems: 'center',
      justifyContent: 'center',
    },
    subHeaderEyebrow: {
      fontSize: fonts.xxs,
      fontWeight: fonts.weight.bold,
      color: palette.onPrimary,
      opacity: 0.8,
      letterSpacing: 0.8,
    },
    subHeaderTitle: {
      fontSize: fonts.xl,
      fontWeight: fonts.weight.extrabold,
      color: palette.onPrimary,
      marginTop: 2,
    },
    subHeaderSubtitle: {
      fontSize: fonts.sm,
      color: palette.onPrimary,
      opacity: 0.88,
      marginTop: 2,
    },
    subScreenScroll: {
      padding: 14,
      paddingBottom: 120,
      gap: 10,
    },
    dtrControlsCard: {
      backgroundColor: palette.surface,
      borderRadius: 14,
      padding: 12,
      borderWidth: 1,
      borderColor: palette.border,
      gap: 6,
    },
    dtrControlsLabel: {
      fontSize: fonts.xxs,
      fontWeight: fonts.weight.extrabold,
      color: palette.textMuted,
      letterSpacing: 0.4,
    },
    dtrChip: {
      minHeight: 34,
      justifyContent: 'center',
      alignItems: 'center',
      paddingVertical: 7,
      paddingHorizontal: 12,
      borderRadius: 9,
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.border,
    },
    dtrChipActive: { backgroundColor: palette.buttonBg, borderColor: palette.buttonBg },
    dtrChipText: {
      fontSize: fonts.xs,
      lineHeight: 16,
      fontWeight: fonts.weight.bold,
      color: palette.textSecondary,
      includeFontPadding: false,
      textAlignVertical: 'center',
    },
    dtrChipTextActive: { color: palette.onPrimary },
    dtrHoursInput: {
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      borderRadius: 9,
      paddingHorizontal: 10,
      height: 38,
      fontSize: fonts.xs,
      color: palette.textPrimary,
    },
    dtrApproveBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      height: 40,
      borderRadius: 10,
      backgroundColor: palette.success,
      marginTop: 4,
    },
    dtrApproveBtnText: {
      color: palette.onPrimary,
      fontSize: fonts.xs,
      fontWeight: fonts.weight.extrabold,
    },
    dtrErrorText: {
      fontSize: fonts.xs,
      fontWeight: fonts.weight.bold,
      color: palette.danger,
      textAlign: 'center',
      paddingVertical: 4,
    },
    dtrRetryBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      height: 38,
      borderRadius: 10,
      backgroundColor: palette.buttonBg,
      marginTop: 4,
    },
    navIconWrap: {
      position: 'relative',
      alignItems: 'center',
      justifyContent: 'center',
    },
    dockBadgePill: {
      position: 'absolute',
      top: -6,
      right: -10,
      minWidth: 16,
      height: 16,
      borderRadius: 8,
      paddingHorizontal: 4,
      backgroundColor: palette.danger,
      alignItems: 'center',
      justifyContent: 'center',
    },
    dockBadgeText: {
      fontSize: 9,
      fontWeight: fonts.weight.extrabold,
      color: palette.onPrimary,
    },
    loadingBox: {
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 40,
    },
    loadingText: {
      fontSize: fonts.sm,
      color: palette.textMuted,
      marginTop: 8,
    },
    floatingDockWrapper: {
      position: 'absolute',
      left: 16,
      right: 16,
      bottom: 0,
      alignItems: 'center',
    },
    floatingDock: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      width: '100%',
      backgroundColor: palette.surface,
      borderRadius: 32,
      paddingVertical: 8,
      paddingHorizontal: 10,
      borderWidth: 1,
      borderColor: palette.border,
      ...Platform.select({
        ios: {
          shadowColor: palette.shadowColor,
          shadowOffset: { width: 0, height: 8 },
          shadowOpacity: palette.isDark ? 0.35 : 0.12,
          shadowRadius: 16,
        },
        android: { elevation: 12 },
      }),
    },
    navPillBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 10,
      paddingHorizontal: 12,
      borderRadius: 22,
      gap: 6,
    },
    navPillBtnActive: {
      paddingHorizontal: 14,
      backgroundColor: palette.primarySoft,
    },
    navPillText: {
      fontSize: fonts.xs,
      fontWeight: fonts.weight.extrabold,
      color: palette.primary,
    },
  });

export default MainTabNavigator;
