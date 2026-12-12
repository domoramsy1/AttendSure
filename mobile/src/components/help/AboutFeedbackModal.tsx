// AttendSure Mobile - About AttendSure & Send Feedback Modal
// File: D:\AttendSure\mobile\src\components\help\AboutFeedbackModal.tsx

import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import Constants from 'expo-constants';
import { Ionicons } from '@expo/vector-icons';
import { apiClient } from '../../api/client';
import { ENDPOINTS } from '../../api/endpoints';
import { useAuth } from '../../context/AuthContext';
import { useThemeMode } from '../../context/ThemeContext';
import { useOfflineSync } from '../../context/OfflineSyncContext';
import { getFriendlyErrorMessage } from '../../constants/theme';
import { isAdminOrPrincipal } from '../../utils/permissions';
import { confirmAction, showNotice } from '../../utils/helpers';
import { AttendSureLogo } from '../common/AttendSureLogo';

export type MobileAboutFeedbackTab = 'about' | 'feedback' | 'inbox';
type FeedbackCategory = 'BUG' | 'SUGGESTION' | 'PERFORMANCE' | 'OTHER';
type FeedbackStatus = 'NEW' | 'REVIEWING' | 'RESOLVED' | 'CLOSED';

interface FeedbackRecord {
  id: number;
  category: FeedbackCategory;
  category_label: string;
  subject: string;
  message: string;
  rating: number | null;
  platform: string;
  platform_label: string;
  app_version: string;
  screen_name: string;
  status: FeedbackStatus;
  status_label: string;
  admin_reply: string;
  submitted_by_name: string;
  submitted_by_role: string;
  reviewed_by_name: string;
  reviewed_at_display: string;
  created_at_display: string;
  can_review: boolean;
  can_delete: boolean;
}

interface FeedbackListResponse {
  can_review_all: boolean;
  summary: {
    total: number;
    new_count: number;
    reviewing_count: number;
    resolved_count: number;
    closed_count: number;
  };
  results: FeedbackRecord[];
}

export interface MobileAboutFeedbackModalProps {
  visible: boolean;
  initialTab?: MobileAboutFeedbackTab;
  onClose: () => void;
  onOpenManual?: () => void;
  onStartTour?: () => void;
}

const CATEGORY_OPTIONS: Array<{
  value: FeedbackCategory;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
  { value: 'SUGGESTION', label: 'Suggestion', icon: 'bulb-outline' },
  { value: 'BUG', label: 'Bug / Error', icon: 'bug-outline' },
  { value: 'PERFORMANCE', label: 'Speed / Battery', icon: 'flash-outline' },
  { value: 'OTHER', label: 'General', icon: 'chatbubble-outline' },
];

const STATUS_OPTIONS: Array<{ value: FeedbackStatus; label: string }> = [
  { value: 'NEW', label: 'New' },
  { value: 'REVIEWING', label: 'Reviewing' },
  { value: 'RESOLVED', label: 'Resolved' },
  { value: 'CLOSED', label: 'Closed' },
];

const CORE_CAPABILITIES = [
  {
    title: 'Classroom QR Attendance',
    detail:
      'Scan signed student QR IDs with your built-in phone camera, even offline, with instant sound confirmation and automatic sync.',
  },
  {
    title: 'Teacher Phone Lock & Campus GPS',
    detail:
      'Verify daily duty check-in using your phone lock and school campus boundary—no raw face photos are ever stored on the server.',
  },
  {
    title: 'Official DepEd & CSC Forms',
    detail:
      'Access real-time DepEd SF1, SF2, SF4, SARDO early warnings, and CSC Form 48 DTR saved directly to your phone Downloads folder.',
  },
  {
    title: 'Data Privacy & Role Security',
    detail:
      'Aligned with Republic Act No. 10173 with strict 5-role school staff scoping, offline cache isolation, and complete audit trails.',
  },
];

const WHATS_NEW_ITEMS = [
  'Added About AttendSure and Send Feedback with direct Admin & Principal replies.',
  'Added offline crash-safe stability so AttendSure stays open reliably without internet.',
  'Updated campus GPS & telemetry interval to a battery-saving 2.5 minutes.',
  'Added instant offline sound & vibration cues and local caching for logos, photos, and class lists.',
];

export function getMobileAppVersion(): string {
  const version = Constants.expoConfig?.version;
  return typeof version === 'string' && version.trim() ? version.trim() : '1.0.0';
}

export const MobileAboutFeedbackModal: React.FC<MobileAboutFeedbackModalProps> = ({
  visible,
  initialTab = 'about',
  onClose,
  onOpenManual,
  onStartTour,
}) => {
  const { user } = useAuth();
  const { palette, fonts, ui } = useThemeMode();
  const { isOnline } = useOfflineSync();

  const canReview = isAdminOrPrincipal(user);
  const appVersion = getMobileAppVersion();
  const platformCode =
    Platform.OS === 'android'
      ? 'MOBILE_ANDROID'
      : Platform.OS === 'ios'
        ? 'MOBILE_IOS'
        : 'WEB';
  const platformLabel =
    Platform.OS === 'android'
      ? 'Android App'
      : Platform.OS === 'ios'
        ? 'iOS App'
        : 'Mobile Web';

  const [activeTab, setActiveTab] = useState<MobileAboutFeedbackTab>(initialTab);
  const [category, setCategory] = useState<FeedbackCategory>('SUGGESTION');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [rating, setRating] = useState<number>(0);
  const [submitting, setSubmitting] = useState(false);

  const [loadingList, setLoadingList] = useState(false);
  const [feedbackList, setFeedbackList] = useState<FeedbackRecord[]>([]);
  const [summary, setSummary] = useState<FeedbackListResponse['summary']>({
    total: 0,
    new_count: 0,
    reviewing_count: 0,
    resolved_count: 0,
    closed_count: 0,
  });
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [replyDrafts, setReplyDrafts] = useState<Record<number, string>>({});
  const [statusDrafts, setStatusDrafts] = useState<Record<number, FeedbackStatus>>({});
  const [savingId, setSavingId] = useState<number | null>(null);

  useEffect(() => {
    if (visible) {
      setActiveTab(initialTab === 'inbox' && !canReview ? 'feedback' : initialTab);
    }
  }, [visible, initialTab, canReview]);

  const loadFeedback = useCallback(
    async (tabToLoad: MobileAboutFeedbackTab, filterStatus = statusFilter) => {
      if (tabToLoad === 'about' || !isOnline) return;
      setLoadingList(true);
      try {
        const params: Record<string, string> = {};
        if (tabToLoad === 'feedback') {
          params.scope = 'mine';
        }
        if (tabToLoad === 'inbox' && filterStatus && filterStatus !== 'ALL') {
          params.status = filterStatus;
        }
        const res = await apiClient.get<FeedbackListResponse>(ENDPOINTS.FEEDBACK, { params });
        const rows = Array.isArray(res.data?.results) ? res.data.results : [];
        setFeedbackList(rows);
        if (res.data?.summary) {
          setSummary(res.data.summary);
        }
        const nextReplies: Record<number, string> = {};
        const nextStatuses: Record<number, FeedbackStatus> = {};
        rows.forEach((item) => {
          nextReplies[item.id] = item.admin_reply || '';
          nextStatuses[item.id] = item.status;
        });
        setReplyDrafts(nextReplies);
        setStatusDrafts(nextStatuses);
      } catch {
        // Keep modal non-disruptive if network drops transiently
      } finally {
        setLoadingList(false);
      }
    },
    [statusFilter, isOnline]
  );

  useEffect(() => {
    if (!visible || activeTab === 'about') return;
    void loadFeedback(activeTab, statusFilter);
  }, [visible, activeTab, statusFilter, loadFeedback]);

  const handleSubmit = async () => {
    if (!isOnline) {
      showNotice(
        'Offline Mode',
        'Please reconnect to Wi-Fi or mobile data to send feedback to your school administrators.'
      );
      return;
    }
    const cleanSubject = subject.trim();
    const cleanMessage = message.trim();
    if (cleanSubject.length < 3) {
      showNotice('Check Subject', 'Please enter a short subject (at least 3 characters).');
      return;
    }
    if (cleanMessage.length < 5) {
      showNotice('Check Details', 'Please describe your feedback or issue (at least 5 characters).');
      return;
    }

    setSubmitting(true);
    try {
      await apiClient.post(ENDPOINTS.FEEDBACK, {
        category,
        subject: cleanSubject,
        message: cleanMessage,
        rating: rating > 0 ? rating : null,
        platform: platformCode,
        app_version: appVersion,
        screen_name: 'Mobile Account Menu',
      });
      setSubject('');
      setMessage('');
      setRating(0);
      showNotice('Feedback Sent', 'Thank you! Your feedback has been sent to the school administrators.');
      void loadFeedback('feedback');
    } catch (err: unknown) {
      showNotice('Could Not Send', getFriendlyErrorMessage(err, 'Could not send your feedback right now.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveReview = async (item: FeedbackRecord) => {
    if (!isOnline) {
      showNotice('Offline Mode', 'Connect to the internet to save feedback replies.');
      return;
    }
    setSavingId(item.id);
    try {
      await apiClient.patch(`${ENDPOINTS.FEEDBACK}${item.id}/`, {
        status: statusDrafts[item.id] || item.status,
        admin_reply: (replyDrafts[item.id] ?? '').trim(),
      });
      showNotice('Saved', 'Feedback status and reply updated.');
      void loadFeedback('inbox', statusFilter);
    } catch (err: unknown) {
      showNotice('Save Failed', getFriendlyErrorMessage(err, 'Could not save feedback review.'));
    } finally {
      setSavingId(null);
    }
  };

  const handleDelete = (item: FeedbackRecord) => {
    confirmAction('Delete Feedback', `Remove "${item.subject}" permanently?`, 'Delete', () => {
      void apiClient
        .delete(`${ENDPOINTS.FEEDBACK}${item.id}/`)
        .then(() => {
          showNotice('Removed', 'Feedback entry deleted.');
          void loadFeedback(activeTab, statusFilter);
        })
        .catch((err: unknown) => {
          showNotice('Error', getFriendlyErrorMessage(err, 'Could not remove this feedback entry.'));
        });
    });
  };

  const getStatusColors = (st: FeedbackStatus) => {
    if (st === 'RESOLVED') {
      return { bg: palette.successLight, fg: palette.success };
    }
    if (st === 'REVIEWING') {
      return { bg: palette.warningLight, fg: palette.warning };
    }
    if (st === 'CLOSED') {
      return { bg: palette.surfaceSubtle, fg: palette.textMuted };
    }
    return { bg: palette.primarySoft, fg: palette.primary };
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={[styles.backdrop, { backgroundColor: palette.modalBackdrop }]}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[styles.sheet, { backgroundColor: palette.background, borderColor: palette.border }]}
        >
          {/* Header */}
          <View
            style={[
              styles.header,
              { backgroundColor: palette.surface, borderBottomColor: palette.border },
            ]}
          >
            <View style={{ flex: 1 }}>
              <Text style={[styles.headerTitle, { color: palette.textPrimary }]}>
                About &amp; Send Feedback
              </Text>
              <Text style={{ fontSize: fonts.xs, color: palette.textSecondary }}>
                AttendSure v{appVersion} &bull; {platformLabel}
              </Text>
            </View>
            <TouchableOpacity
              onPress={onClose}
              style={[
                styles.closeBtn,
                { backgroundColor: palette.surfaceSubtle, borderColor: palette.border },
              ]}
            >
              <Ionicons name="close" size={20} color={palette.textPrimary} />
            </TouchableOpacity>
          </View>

          {/* Segmented Tabs */}
          <View
            style={[
              styles.tabRow,
              { backgroundColor: palette.surfaceSubtle, borderColor: palette.border },
            ]}
          >
            <TouchableOpacity
              style={[
                styles.tabBtn,
                activeTab === 'about' && { backgroundColor: palette.buttonBg },
              ]}
              onPress={() => setActiveTab('about')}
            >
              <Ionicons
                name="information-circle-outline"
                size={15}
                color={activeTab === 'about' ? palette.onPrimary : palette.textSecondary}
              />
              <Text
                style={{
                  fontSize: fonts.xs,
                  fontWeight: fonts.weight.bold,
                  color: activeTab === 'about' ? palette.onPrimary : palette.textSecondary,
                }}
              >
                About
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.tabBtn,
                activeTab === 'feedback' && { backgroundColor: palette.buttonBg },
              ]}
              onPress={() => setActiveTab('feedback')}
            >
              <Ionicons
                name="chatbox-ellipses-outline"
                size={15}
                color={activeTab === 'feedback' ? palette.onPrimary : palette.textSecondary}
              />
              <Text
                style={{
                  fontSize: fonts.xs,
                  fontWeight: fonts.weight.bold,
                  color: activeTab === 'feedback' ? palette.onPrimary : palette.textSecondary,
                }}
              >
                Send Feedback
              </Text>
            </TouchableOpacity>

            {canReview && (
              <TouchableOpacity
                style={[
                  styles.tabBtn,
                  activeTab === 'inbox' && { backgroundColor: palette.buttonBg },
                ]}
                onPress={() => setActiveTab('inbox')}
              >
                <Ionicons
                  name="mail-unread-outline"
                  size={15}
                  color={activeTab === 'inbox' ? palette.onPrimary : palette.textSecondary}
                />
                <Text
                  style={{
                    fontSize: fonts.xs,
                    fontWeight: fonts.weight.bold,
                    color: activeTab === 'inbox' ? palette.onPrimary : palette.textSecondary,
                  }}
                >
                  Inbox{summary.new_count > 0 ? ` (${summary.new_count})` : ''}
                </Text>
              </TouchableOpacity>
            )}
          </View>

          <ScrollView
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
          >
            {/* ABOUT TAB */}
            {activeTab === 'about' && (
              <View style={{ gap: 12 }}>
                <View style={[ui.card, { marginBottom: 0, alignItems: 'center', gap: 10 }]}>
                  <AttendSureLogo
                    size="sm"
                    surface="auto"
                    showWordmark
                    showSubtitle="Geofencing System for Attendance and Loafing Monitoring"
                  />
                  <View style={styles.pillRow}>
                    <View style={[styles.badge, { backgroundColor: palette.primarySoft }]}>
                      <Text
                        style={{
                          fontSize: fonts.xs,
                          fontWeight: fonts.weight.extrabold,
                          color: palette.primary,
                        }}
                      >
                        Version {appVersion}
                      </Text>
                    </View>
                    <View
                      style={[
                        styles.badge,
                        { backgroundColor: palette.surfaceSubtle, borderColor: palette.border, borderWidth: 1 },
                      ]}
                    >
                      <Text
                        style={{
                          fontSize: fonts.xs,
                          fontWeight: fonts.weight.bold,
                          color: palette.textSecondary,
                        }}
                      >
                        {platformLabel}
                      </Text>
                    </View>
                  </View>
                  <Text
                    style={{
                      fontSize: fonts.xs,
                      color: palette.textSecondary,
                      textAlign: 'center',
                      lineHeight: 18,
                    }}
                  >
                    AttendSure: Geofencing System for Attendance and Loafing Monitoring is a
                    pure-software DepEd school attendance, campus GPS monitoring, and school
                    reporting platform for internal school staff.
                  </Text>
                  <Text
                    style={{
                      fontSize: fonts.xxs,
                      color: palette.textMuted,
                      fontWeight: fonts.weight.bold,
                    }}
                  >
                    Developed by TechBlazer &bull; AttendSure Team
                  </Text>
                </View>

                <View style={[ui.card, { marginBottom: 0, gap: 10 }]}>
                  <Text style={ui.heading}>Core Platform Features</Text>
                  {CORE_CAPABILITIES.map((cap) => (
                    <View
                      key={cap.title}
                      style={[
                        styles.featureBox,
                        { backgroundColor: palette.surfaceSubtle, borderColor: palette.border },
                      ]}
                    >
                      <Text
                        style={{
                          fontSize: fonts.sm,
                          fontWeight: fonts.weight.extrabold,
                          color: palette.textPrimary,
                          marginBottom: 2,
                        }}
                      >
                        {cap.title}
                      </Text>
                      <Text style={{ fontSize: fonts.xs, color: palette.textSecondary, lineHeight: 17 }}>
                        {cap.detail}
                      </Text>
                    </View>
                  ))}
                </View>

                <View style={[ui.card, { marginBottom: 0, gap: 6 }]}>
                  <Text style={ui.heading}>What&apos;s New in v{appVersion}</Text>
                  {WHATS_NEW_ITEMS.map((item) => (
                    <View key={item} style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
                      <Ionicons
                        name="checkmark-circle"
                        size={15}
                        color={palette.success}
                        style={{ marginTop: 2 }}
                      />
                      <Text
                        style={{
                          flex: 1,
                          fontSize: fonts.xs,
                          color: palette.textSecondary,
                          lineHeight: 18,
                        }}
                      >
                        {item}
                      </Text>
                    </View>
                  ))}
                </View>

                <View style={{ gap: 8 }}>
                  {onOpenManual && (
                    <TouchableOpacity
                      style={ui.buttonSecondary}
                      onPress={() => {
                        onClose();
                        onOpenManual();
                      }}
                    >
                      <Ionicons name="book-outline" size={16} color={palette.primary} />
                      <Text style={ui.buttonSecondaryText}>User Manual &amp; Legal Policies</Text>
                    </TouchableOpacity>
                  )}
                  {onStartTour && (
                    <TouchableOpacity
                      style={ui.buttonSecondary}
                      onPress={() => {
                        onClose();
                        onStartTour();
                      }}
                    >
                      <Ionicons name="play-circle-outline" size={16} color={palette.success} />
                      <Text style={ui.buttonSecondaryText}>Replay Animated Guide</Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    style={ui.buttonPrimary}
                    onPress={() => setActiveTab('feedback')}
                  >
                    <Ionicons name="chatbox-ellipses-outline" size={16} color={palette.onPrimary} />
                    <Text style={[ui.buttonPrimaryText, { color: palette.onPrimary }]}>
                      Send Feedback or Report an Issue
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            {/* SEND FEEDBACK TAB */}
            {activeTab === 'feedback' && (
              <View style={{ gap: 12 }}>
                {!isOnline && (
                  <View
                    style={[
                      styles.offlineBanner,
                      { backgroundColor: palette.warningLight, borderColor: palette.warning },
                    ]}
                  >
                    <Ionicons name="cloud-offline-outline" size={16} color={palette.warning} />
                    <Text style={{ flex: 1, fontSize: fonts.xs, color: palette.warning, fontWeight: fonts.weight.bold }}>
                      Offline Mode — Turn on Wi-Fi or mobile data when you are ready to send feedback.
                    </Text>
                  </View>
                )}

                <View style={[ui.card, { marginBottom: 0, gap: 10 }]}>
                  <Text style={ui.heading}>Share Feedback or Report a Problem</Text>

                  <Text style={ui.label}>Category</Text>
                  <View style={styles.chipWrap}>
                    {CATEGORY_OPTIONS.map((opt) => {
                      const active = category === opt.value;
                      return (
                        <TouchableOpacity
                          key={opt.value}
                          onPress={() => setCategory(opt.value)}
                          style={[
                            styles.chip,
                            {
                              backgroundColor: active ? palette.primarySoft : palette.surfaceSubtle,
                              borderColor: active ? palette.primary : palette.borderStrong,
                            },
                          ]}
                        >
                          <Ionicons
                            name={opt.icon}
                            size={14}
                            color={active ? palette.primary : palette.textSecondary}
                          />
                          <Text
                            style={{
                              fontSize: fonts.xs,
                              fontWeight: fonts.weight.bold,
                              color: active ? palette.primary : palette.textSecondary,
                            }}
                          >
                            {opt.label}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>

                  <View>
                    <Text style={ui.label}>Short Subject</Text>
                    <TextInput
                      style={ui.input}
                      value={subject}
                      onChangeText={setSubject}
                      maxLength={160}
                      placeholder="Example: QR scan suggestion or screen layout"
                      placeholderTextColor={palette.textMuted}
                    />
                  </View>

                  <View>
                    <Text style={ui.label}>Details ({message.length}/2500)</Text>
                    <TextInput
                      style={[ui.input, styles.textArea]}
                      value={message}
                      onChangeText={setMessage}
                      maxLength={2500}
                      multiline
                      textAlignVertical="top"
                      placeholder="Describe what happened or what improvement would help your daily work..."
                      placeholderTextColor={palette.textMuted}
                    />
                  </View>

                  <View>
                    <Text style={ui.label}>Experience Rating (Optional)</Text>
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      {[1, 2, 3, 4, 5].map((starNum) => {
                        const active = starNum <= rating;
                        return (
                          <TouchableOpacity
                            key={starNum}
                            onPress={() => setRating(rating === starNum ? 0 : starNum)}
                            style={[
                              styles.starBtn,
                              {
                                backgroundColor: active ? palette.warningLight : palette.surfaceSubtle,
                                borderColor: active ? palette.warning : palette.border,
                              },
                            ]}
                          >
                            <Ionicons
                              name={active ? 'star' : 'star-outline'}
                              size={18}
                              color={active ? palette.warning : palette.textMuted}
                            />
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>

                  <TouchableOpacity
                    style={[ui.buttonPrimary, (submitting || !isOnline) && { opacity: 0.6 }]}
                    disabled={submitting || !isOnline}
                    onPress={() => void handleSubmit()}
                  >
                    {submitting ? (
                      <ActivityIndicator size="small" color={palette.onPrimary} />
                    ) : (
                      <Ionicons name="send-outline" size={16} color={palette.onPrimary} />
                    )}
                    <Text style={[ui.buttonPrimaryText, { color: palette.onPrimary }]}>
                      {submitting ? 'Sending...' : 'Send Feedback'}
                    </Text>
                  </TouchableOpacity>
                </View>

                {/* My Submitted Feedback */}
                <View style={[ui.card, { marginBottom: 0, gap: 10 }]}>
                  <View style={ui.rowBetween}>
                    <Text style={[ui.heading, { marginBottom: 0 }]}>
                      My Submitted Feedback ({feedbackList.length})
                    </Text>
                    <TouchableOpacity onPress={() => void loadFeedback('feedback')} disabled={!isOnline}>
                      <Ionicons name="refresh-outline" size={18} color={palette.primary} />
                    </TouchableOpacity>
                  </View>

                  {loadingList ? (
                    <ActivityIndicator size="small" color={palette.primary} />
                  ) : feedbackList.length === 0 ? (
                    <Text style={{ fontSize: fonts.xs, color: palette.textMuted }}>
                      {isOnline
                        ? 'You have not submitted any feedback yet.'
                        : 'Reconnect to load your previous feedback submissions.'}
                    </Text>
                  ) : (
                    feedbackList.map((item) => {
                      const stCol = getStatusColors(item.status);
                      return (
                        <View
                          key={item.id}
                          style={[
                            styles.featureBox,
                            { backgroundColor: palette.surfaceSubtle, borderColor: palette.border, gap: 6 },
                          ]}
                        >
                          <View style={ui.rowBetween}>
                            <Text
                              style={{
                                flex: 1,
                                fontSize: fonts.sm,
                                fontWeight: fonts.weight.extrabold,
                                color: palette.textPrimary,
                                marginRight: 8,
                              }}
                            >
                              {item.subject}
                            </Text>
                            <View style={[styles.badge, { backgroundColor: stCol.bg }]}>
                              <Text
                                style={{
                                  fontSize: fonts.xxs,
                                  fontWeight: fonts.weight.extrabold,
                                  color: stCol.fg,
                                }}
                              >
                                {item.status_label}
                              </Text>
                            </View>
                          </View>
                          <Text style={{ fontSize: fonts.xs, color: palette.textSecondary, lineHeight: 17 }}>
                            {item.message}
                          </Text>
                          <View style={ui.rowBetween}>
                            <Text style={{ fontSize: fonts.xxs, color: palette.textMuted }}>
                              {item.category_label} &bull; {item.created_at_display}
                            </Text>
                            {item.can_delete && (
                              <TouchableOpacity onPress={() => handleDelete(item)}>
                                <Text
                                  style={{
                                    fontSize: fonts.xs,
                                    fontWeight: fonts.weight.bold,
                                    color: palette.danger,
                                  }}
                                >
                                  Delete
                                </Text>
                              </TouchableOpacity>
                            )}
                          </View>
                          {item.admin_reply ? (
                            <View
                              style={[
                                styles.replyBox,
                                { backgroundColor: palette.successLight, borderColor: palette.success },
                              ]}
                            >
                              <Text
                                style={{
                                  fontSize: fonts.xxs,
                                  fontWeight: fonts.weight.extrabold,
                                  color: palette.success,
                                }}
                              >
                                Admin Reply{item.reviewed_by_name ? ` (${item.reviewed_by_name})` : ''}
                              </Text>
                              <Text style={{ fontSize: fonts.xs, color: palette.textPrimary, marginTop: 2 }}>
                                {item.admin_reply}
                              </Text>
                            </View>
                          ) : null}
                        </View>
                      );
                    })
                  )}
                </View>
              </View>
            )}

            {/* ADMIN / PRINCIPAL STAFF INBOX TAB */}
            {activeTab === 'inbox' && canReview && (
              <View style={{ gap: 12 }}>
                <View style={styles.chipWrap}>
                  {[
                    { key: 'ALL', label: `All (${summary.total})` },
                    { key: 'NEW', label: `New (${summary.new_count})` },
                    { key: 'REVIEWING', label: `Reviewing (${summary.reviewing_count})` },
                    { key: 'RESOLVED', label: `Resolved (${summary.resolved_count})` },
                  ].map((chip) => {
                    const active = statusFilter === chip.key;
                    return (
                      <TouchableOpacity
                        key={chip.key}
                        onPress={() => setStatusFilter(chip.key)}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: active ? palette.primarySoft : palette.surface,
                            borderColor: active ? palette.primary : palette.borderStrong,
                          },
                        ]}
                      >
                        <Text
                          style={{
                            fontSize: fonts.xs,
                            fontWeight: fonts.weight.bold,
                            color: active ? palette.primary : palette.textSecondary,
                          }}
                        >
                          {chip.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                {loadingList ? (
                  <ActivityIndicator size="small" color={palette.primary} />
                ) : feedbackList.length === 0 ? (
                  <View style={[ui.card, { marginBottom: 0 }]}>
                    <Text style={{ fontSize: fonts.xs, color: palette.textMuted, textAlign: 'center' }}>
                      No staff feedback matches this filter yet.
                    </Text>
                  </View>
                ) : (
                  feedbackList.map((item) => {
                    const stCol = getStatusColors(item.status);
                    const draftStatus = statusDrafts[item.id] || item.status;
                    return (
                      <View key={item.id} style={[ui.card, { marginBottom: 0, gap: 8 }]}>
                        <View style={ui.rowBetween}>
                          <Text
                            style={{
                              flex: 1,
                              fontSize: fonts.sm,
                              fontWeight: fonts.weight.extrabold,
                              color: palette.textPrimary,
                              marginRight: 8,
                            }}
                          >
                            {item.subject}
                          </Text>
                          <View style={[styles.badge, { backgroundColor: stCol.bg }]}>
                            <Text
                              style={{
                                fontSize: fonts.xxs,
                                fontWeight: fonts.weight.extrabold,
                                color: stCol.fg,
                              }}
                            >
                              {item.status_label}
                            </Text>
                          </View>
                        </View>
                        <Text style={{ fontSize: fonts.xxs, color: palette.textMuted }}>
                          {item.submitted_by_name} ({item.submitted_by_role}) &bull;{' '}
                          {item.created_at_display} &bull; {item.platform_label}
                          {item.app_version ? ` v${item.app_version}` : ''}
                        </Text>
                        <Text style={{ fontSize: fonts.xs, color: palette.textSecondary, lineHeight: 18 }}>
                          {item.message}
                        </Text>

                        <View style={styles.chipWrap}>
                          {STATUS_OPTIONS.map((opt) => {
                            const active = draftStatus === opt.value;
                            return (
                              <TouchableOpacity
                                key={opt.value}
                                onPress={() =>
                                  setStatusDrafts((prev) => ({ ...prev, [item.id]: opt.value }))
                                }
                                style={[
                                  styles.chip,
                                  {
                                    backgroundColor: active
                                      ? palette.primarySoft
                                      : palette.surfaceSubtle,
                                    borderColor: active ? palette.primary : palette.border,
                                  },
                                ]}
                              >
                                <Text
                                  style={{
                                    fontSize: fonts.xxs,
                                    fontWeight: fonts.weight.bold,
                                    color: active ? palette.primary : palette.textSecondary,
                                  }}
                                >
                                  {opt.label}
                                </Text>
                              </TouchableOpacity>
                            );
                          })}
                        </View>

                        <TextInput
                          style={ui.input}
                          value={replyDrafts[item.id] ?? ''}
                          onChangeText={(txt) =>
                            setReplyDrafts((prev) => ({ ...prev, [item.id]: txt }))
                          }
                          maxLength={1500}
                          placeholder="Write an optional reply..."
                          placeholderTextColor={palette.textMuted}
                        />

                        <View style={{ flexDirection: 'row', gap: 8 }}>
                          <TouchableOpacity
                            style={[ui.buttonPrimary, { flex: 1 }, savingId === item.id && { opacity: 0.6 }]}
                            disabled={savingId === item.id}
                            onPress={() => void handleSaveReview(item)}
                          >
                            <Text style={[ui.buttonPrimaryText, { color: palette.onPrimary }]}>
                              {savingId === item.id ? 'Saving...' : 'Save Reply'}
                            </Text>
                          </TouchableOpacity>
                          {item.can_delete && (
                            <TouchableOpacity
                              style={[
                                ui.buttonSecondary,
                                { borderColor: palette.danger, paddingHorizontal: 14 },
                              ]}
                              onPress={() => handleDelete(item)}
                            >
                              <Ionicons name="trash-outline" size={16} color={palette.danger} />
                            </TouchableOpacity>
                          )}
                        </View>
                      </View>
                    );
                  })
                )}
              </View>
            )}
          </ScrollView>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheet: {
    maxHeight: '90%',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderTopWidth: 1,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '800',
  },
  closeBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabRow: {
    flexDirection: 'row',
    marginHorizontal: 14,
    marginTop: 10,
    padding: 4,
    borderRadius: 12,
    borderWidth: 1,
    gap: 4,
  },
  tabBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 9,
    borderRadius: 9,
  },
  scrollContent: {
    padding: 14,
    paddingBottom: 28,
  },
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    justifyContent: 'center',
  },
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  featureBox: {
    padding: 11,
    borderRadius: 10,
    borderWidth: 1,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  textArea: {
    height: 98,
    paddingTop: 10,
  },
  starBtn: {
    width: 40,
    height: 40,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  offlineBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  replyBox: {
    padding: 9,
    borderRadius: 8,
    borderWidth: 1,
  },
});

export default MobileAboutFeedbackModal;
