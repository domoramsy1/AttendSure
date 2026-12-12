// AttendSure Web & Desktop - About AttendSure & Send Feedback Modal
// File: D:\AttendSure\web\src\components\help\AboutFeedbackModal.tsx

import React, { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  Bug,
  CheckCircle2,
  Clock,
  Info,
  Lightbulb,
  MessageSquare,
  MessageSquarePlus,
  Play,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  Zap,
} from 'lucide-react';
import apiClient from '../../api/client';
import { API_ROUTES, extractApiError } from '../../api/routes';
import { useTheme } from '../../context/ThemeContext';
import { useSchool } from '../../context/SchoolContext';
import { useAlert } from '../../context/AlertContext';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { AttendSureLogo } from '../common/AttendSureLogo';
import { LegalPoliciesModal } from './LegalPoliciesModal';
import type { LegalDocKey } from './legalContent';
import {
  ABOUT_CORE_CAPABILITIES,
  getWebAppVersion,
  getWebPlatformCode,
  getWebPlatformLabel,
  OFFICIAL_SYSTEM_SUBTITLE,
  OFFICIAL_SYSTEM_TITLE,
  WHATS_NEW_ITEMS,
} from './aboutContent';

export type AboutFeedbackTab = 'about' | 'feedback' | 'inbox';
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
  submitted_by_id: number;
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

export interface AboutFeedbackModalProps {
  isOpen: boolean;
  initialTab?: AboutFeedbackTab;
  activeScreenName?: string;
  canReviewFeedback?: boolean;
  onClose: () => void;
  onOpenManual?: () => void;
  onStartTour?: () => void;
}

const CATEGORY_OPTIONS: Array<{
  value: FeedbackCategory;
  label: string;
  icon: React.ReactNode;
}> = [
  { value: 'SUGGESTION', label: 'Suggestion', icon: <Lightbulb size={14} /> },
  { value: 'BUG', label: 'Bug or Error', icon: <Bug size={14} /> },
  { value: 'PERFORMANCE', label: 'Speed / Battery', icon: <Zap size={14} /> },
  { value: 'OTHER', label: 'General', icon: <MessageSquare size={14} /> },
];

const STATUS_OPTIONS: Array<{ value: FeedbackStatus; label: string }> = [
  { value: 'NEW', label: 'New' },
  { value: 'REVIEWING', label: 'Reviewing' },
  { value: 'RESOLVED', label: 'Resolved' },
  { value: 'CLOSED', label: 'Closed' },
];

export const AboutFeedbackModal: React.FC<AboutFeedbackModalProps> = ({
  isOpen,
  initialTab = 'about',
  activeScreenName = '',
  canReviewFeedback = false,
  onClose,
  onOpenManual,
  onStartTour,
}) => {
  const { tokens, brand, fonts } = useTheme();
  const { school } = useSchool();
  const { showAlert, showConfirm } = useAlert();

  const showSuccess = useCallback(
    (msg: string) => showAlert({ title: 'Success', message: msg, type: 'success' }),
    [showAlert]
  );
  const showError = useCallback(
    (msg: string) => showAlert({ title: 'Notice', message: msg, type: 'error' }),
    [showAlert]
  );

  const [activeTab, setActiveTab] = useState<AboutFeedbackTab>(initialTab);
  const [legalDoc, setLegalDoc] = useState<LegalDocKey | null>(null);

  // Submit Feedback Form State
  const [category, setCategory] = useState<FeedbackCategory>('SUGGESTION');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [rating, setRating] = useState<number>(0);
  const [submitting, setSubmitting] = useState(false);

  // History / Review Inbox State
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

  const appVersion = getWebAppVersion();
  const platformLabel = getWebPlatformLabel();
  const platformCode = getWebPlatformCode();

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab === 'inbox' && !canReviewFeedback ? 'feedback' : initialTab);
    }
  }, [isOpen, initialTab, canReviewFeedback]);

  const loadFeedback = useCallback(
    async (tabToLoad: AboutFeedbackTab, filterStatus = statusFilter) => {
      if (tabToLoad === 'about') return;
      setLoadingList(true);
      try {
        const params: Record<string, string> = {};
        if (tabToLoad === 'feedback') {
          params.scope = 'mine';
        }
        if (tabToLoad === 'inbox' && filterStatus && filterStatus !== 'ALL') {
          params.status = filterStatus;
        }
        const res = await apiClient.get<FeedbackListResponse>(API_ROUTES.accounts.feedback, {
          params,
        });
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
      } catch (err: unknown) {
        showError(extractApiError(err, 'Could not load feedback records right now.'));
      } finally {
        setLoadingList(false);
      }
    },
    [statusFilter, showError]
  );

  useEffect(() => {
    if (!isOpen || activeTab === 'about') return;
    void loadFeedback(activeTab, statusFilter);
  }, [isOpen, activeTab, statusFilter, loadFeedback]);

  const handleSubmitFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanSubject = subject.trim();
    const cleanMessage = message.trim();
    if (cleanSubject.length < 3) {
      showError('Please enter a short subject (at least 3 characters).');
      return;
    }
    if (cleanMessage.length < 5) {
      showError('Please describe your feedback or issue (at least 5 characters).');
      return;
    }

    setSubmitting(true);
    try {
      await apiClient.post(API_ROUTES.accounts.feedback, {
        category,
        subject: cleanSubject,
        message: cleanMessage,
        rating: rating > 0 ? rating : null,
        platform: platformCode,
        app_version: appVersion,
        screen_name: activeScreenName.slice(0, 80),
      });
      setSubject('');
      setMessage('');
      setRating(0);
      showSuccess('Thank you! Your feedback has been sent to the school administrators.');
      void loadFeedback('feedback');
    } catch (err: unknown) {
      showError(extractApiError(err, 'Could not send your feedback right now.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveReview = async (item: FeedbackRecord) => {
    const nextStatus = statusDrafts[item.id] || item.status;
    const nextReply = (replyDrafts[item.id] ?? '').trim();
    setSavingId(item.id);
    try {
      await apiClient.patch(`${API_ROUTES.accounts.feedback}${item.id}/`, {
        status: nextStatus,
        admin_reply: nextReply,
      });
      showSuccess('Feedback status and reply saved.');
      void loadFeedback('inbox', statusFilter);
    } catch (err: unknown) {
      showError(extractApiError(err, 'Could not save feedback review.'));
    } finally {
      setSavingId(null);
    }
  };

  const handleDeleteEntry = (item: FeedbackRecord) => {
    showConfirm({
      title: 'Delete Feedback',
      message: `Remove "${item.subject}" permanently?`,
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      isDestructive: true,
      onConfirm: async () => {
        try {
          await apiClient.delete(`${API_ROUTES.accounts.feedback}${item.id}/`);
          showSuccess('Feedback entry removed.');
          void loadFeedback(activeTab, statusFilter);
        } catch (err: unknown) {
          showError(extractApiError(err, 'Could not remove this feedback entry.'));
        }
      },
    });
  };

  const getStatusStyle = (st: FeedbackStatus) => {
    if (st === 'RESOLVED') {
      return { bg: tokens.successLight, fg: brand.success, border: brand.success };
    }
    if (st === 'REVIEWING') {
      return { bg: tokens.warningLight, fg: brand.warning, border: brand.warning };
    }
    if (st === 'CLOSED') {
      return { bg: tokens.bgSurfaceSubtle, fg: tokens.textMuted, border: tokens.borderStrong };
    }
    return { bg: tokens.primaryLight, fg: brand.primary, border: brand.primary };
  };

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        title="About AttendSure & Send Feedback"
        maxWidth="760px"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Top Tabs */}
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 6,
              padding: 4,
              borderRadius: 12,
              backgroundColor: tokens.bgSurfaceSubtle,
              border: `1px solid ${tokens.borderSubtle}`,
            }}
          >
            <button
              type="button"
              onClick={() => setActiveTab('about')}
              style={{
                flex: 1,
                minWidth: 140,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 7,
                padding: '9px 12px',
                borderRadius: 9,
                border: 'none',
                backgroundColor: activeTab === 'about' ? brand.buttonBg : 'transparent',
                color: activeTab === 'about' ? tokens.onPrimary : tokens.textSecondary,
                fontSize: fonts.size.sm,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              <Info size={15} />
              <span>About AttendSure</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('feedback')}
              style={{
                flex: 1,
                minWidth: 140,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 7,
                padding: '9px 12px',
                borderRadius: 9,
                border: 'none',
                backgroundColor: activeTab === 'feedback' ? brand.buttonBg : 'transparent',
                color: activeTab === 'feedback' ? tokens.onPrimary : tokens.textSecondary,
                fontSize: fonts.size.sm,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              <MessageSquarePlus size={15} />
              <span>Send Feedback</span>
            </button>

            {canReviewFeedback && (
              <button
                type="button"
                onClick={() => setActiveTab('inbox')}
                style={{
                  flex: 1,
                  minWidth: 150,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 7,
                  padding: '9px 12px',
                  borderRadius: 9,
                  border: 'none',
                  backgroundColor: activeTab === 'inbox' ? brand.buttonBg : 'transparent',
                  color: activeTab === 'inbox' ? tokens.onPrimary : tokens.textSecondary,
                  fontSize: fonts.size.sm,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                <CheckCircle2 size={15} />
                <span>Staff Feedback</span>
                {summary.new_count > 0 && (
                  <span
                    style={{
                      padding: '1px 7px',
                      borderRadius: 999,
                      backgroundColor:
                        activeTab === 'inbox' ? tokens.onPrimary : brand.danger,
                      color: activeTab === 'inbox' ? brand.primary : tokens.onPrimary,
                      fontSize: '0.68rem',
                      fontWeight: 800,
                    }}
                  >
                    {summary.new_count}
                  </span>
                )}
              </button>
            )}
          </div>

          {/* TAB 1: ABOUT ATTENDSURE */}
          {activeTab === 'about' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div
                style={{
                  padding: 18,
                  borderRadius: 14,
                  backgroundColor: tokens.bgSurfaceSubtle,
                  border: `1px solid ${tokens.borderSubtle}`,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 10,
                  }}
                >
                  <AttendSureLogo
                    size="sm"
                    surface="auto"
                    showWordmark
                    showSubtitle={OFFICIAL_SYSTEM_SUBTITLE}
                  />
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span
                      style={{
                        padding: '4px 10px',
                        borderRadius: 999,
                        backgroundColor: tokens.primaryLight,
                        color: brand.primary,
                        fontSize: fonts.size.xs,
                        fontWeight: 800,
                        fontFamily: fonts.mono,
                      }}
                    >
                      Version {appVersion}
                    </span>
                    <span
                      style={{
                        padding: '4px 10px',
                        borderRadius: 999,
                        backgroundColor: tokens.bgSurface,
                        border: `1px solid ${tokens.borderSubtle}`,
                        color: tokens.textSecondary,
                        fontSize: fonts.size.xs,
                        fontWeight: 700,
                      }}
                    >
                      {platformLabel}
                    </span>
                  </div>
                </div>

                <div style={{ fontSize: fonts.size.sm, color: tokens.textSecondary, lineHeight: 1.55 }}>
                  <strong style={{ color: tokens.textPrimary }}>{OFFICIAL_SYSTEM_TITLE}</strong> is a
                  pure-software DepEd school attendance, campus GPS boundary monitoring, and official
                  school reporting platform built strictly for internal school staff.
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                    gap: 8,
                    paddingTop: 6,
                    borderTop: `1px solid ${tokens.borderSubtle}`,
                    fontSize: fonts.size.xs,
                  }}
                >
                  <div>
                    <div style={{ color: tokens.textMuted, fontWeight: 700 }}>Active School</div>
                    <div style={{ color: tokens.textPrimary, fontWeight: 800, marginTop: 2 }}>
                      {school.school_name || 'AttendSure School Portal'}
                    </div>
                  </div>
                  <div>
                    <div style={{ color: tokens.textMuted, fontWeight: 700 }}>DepEd School ID</div>
                    <div
                      style={{
                        color: tokens.textPrimary,
                        fontWeight: 800,
                        marginTop: 2,
                        fontFamily: fonts.mono,
                      }}
                    >
                      {school.school_id || '—'}
                    </div>
                  </div>
                  <div>
                    <div style={{ color: tokens.textMuted, fontWeight: 700 }}>Developed By</div>
                    <div style={{ color: tokens.textPrimary, fontWeight: 800, marginTop: 2 }}>
                      TechBlazer &bull; AttendSure Team
                    </div>
                  </div>
                </div>
              </div>

              {/* Core Features */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                  gap: 10,
                }}
              >
                {ABOUT_CORE_CAPABILITIES.map((cap) => (
                  <div
                    key={cap.title}
                    style={{
                      padding: 12,
                      borderRadius: 12,
                      backgroundColor: tokens.bgSurface,
                      border: `1px solid ${tokens.borderSubtle}`,
                    }}
                  >
                    <div
                      style={{
                        fontSize: fonts.size.sm,
                        fontWeight: 800,
                        color: tokens.textPrimary,
                        marginBottom: 4,
                      }}
                    >
                      {cap.title}
                    </div>
                    <div style={{ fontSize: fonts.size.xs, color: tokens.textSecondary, lineHeight: 1.5 }}>
                      {cap.detail}
                    </div>
                  </div>
                ))}
              </div>

              {/* What's New */}
              <div
                style={{
                  padding: 14,
                  borderRadius: 12,
                  backgroundColor: tokens.bgSurfaceSubtle,
                  border: `1px solid ${tokens.borderSubtle}`,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    fontSize: fonts.size.sm,
                    fontWeight: 800,
                    color: tokens.textPrimary,
                    marginBottom: 8,
                  }}
                >
                  <Sparkles size={15} color={brand.primary} />
                  <span>What&apos;s New in Version {appVersion}</span>
                </div>
                <ul
                  style={{
                    margin: 0,
                    paddingLeft: 18,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 5,
                    fontSize: fonts.size.xs,
                    color: tokens.textSecondary,
                    lineHeight: 1.5,
                  }}
                >
                  {WHATS_NEW_ITEMS.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>

              {/* Quick Links */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {onOpenManual && (
                    <Button
                      variant="secondary"
                      size="sm"
                      type="button"
                      icon={<BookOpen size={14} />}
                      onClick={() => {
                        onClose();
                        onOpenManual();
                      }}
                    >
                      User Manual
                    </Button>
                  )}
                  {onStartTour && (
                    <Button
                      variant="secondary"
                      size="sm"
                      type="button"
                      icon={<Play size={14} />}
                      onClick={() => {
                        onClose();
                        onStartTour();
                      }}
                    >
                      Replay Guide
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    size="sm"
                    type="button"
                    icon={<ShieldCheck size={14} />}
                    onClick={() => setLegalDoc('privacy')}
                  >
                    Privacy Policy
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    type="button"
                    onClick={() => setLegalDoc('terms')}
                  >
                    Terms of Service
                  </Button>
                </div>

                <Button
                  variant="primary"
                  size="sm"
                  type="button"
                  icon={<MessageSquarePlus size={14} />}
                  onClick={() => setActiveTab('feedback')}
                >
                  Send Feedback
                </Button>
              </div>
            </div>
          )}

          {/* TAB 2: SEND FEEDBACK & MY SUBMISSIONS */}
          {activeTab === 'feedback' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <form
                onSubmit={handleSubmitFeedback}
                style={{
                  padding: 16,
                  borderRadius: 14,
                  backgroundColor: tokens.bgSurfaceSubtle,
                  border: `1px solid ${tokens.borderSubtle}`,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12,
                }}
              >
                <div>
                  <div
                    style={{
                      fontSize: fonts.size.sm,
                      fontWeight: 800,
                      color: tokens.textPrimary,
                      marginBottom: 6,
                    }}
                  >
                    Category
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {CATEGORY_OPTIONS.map((opt) => {
                      const active = category === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setCategory(opt.value)}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                            padding: '7px 12px',
                            borderRadius: 999,
                            border: `1.5px solid ${active ? brand.primary : tokens.borderStrong}`,
                            backgroundColor: active ? tokens.primaryLight : tokens.bgSurface,
                            color: active ? brand.primary : tokens.textSecondary,
                            fontSize: fonts.size.xs,
                            fontWeight: 700,
                            cursor: 'pointer',
                          }}
                        >
                          {opt.icon}
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="attendsure-feedback-subject"
                    style={{
                      display: 'block',
                      fontSize: fonts.size.xs,
                      fontWeight: 800,
                      color: tokens.textPrimary,
                      marginBottom: 4,
                    }}
                  >
                    Short Subject
                  </label>
                  <input
                    id="attendsure-feedback-subject"
                    type="text"
                    maxLength={160}
                    required
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="Example: QR scan sound or SF2 print suggestion"
                    style={{
                      width: '100%',
                      padding: '10px 12px',
                      borderRadius: 10,
                      border: `1px solid ${tokens.borderStrong}`,
                      backgroundColor: tokens.bgSurface,
                      color: tokens.textPrimary,
                      fontSize: '16px',
                      boxSizing: 'border-box',
                    }}
                  />
                </div>

                <div>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginBottom: 4,
                    }}
                  >
                    <label
                      htmlFor="attendsure-feedback-message"
                      style={{
                        fontSize: fonts.size.xs,
                        fontWeight: 800,
                        color: tokens.textPrimary,
                      }}
                    >
                      Details
                    </label>
                    <span style={{ fontSize: '0.70rem', color: tokens.textMuted }}>
                      {message.length}/2500
                    </span>
                  </div>
                  <textarea
                    id="attendsure-feedback-message"
                    rows={4}
                    maxLength={2500}
                    required
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="Tell us what happened or what would make AttendSure easier for teachers and advisers..."
                    style={{
                      width: '100%',
                      padding: '10px 12px',
                      borderRadius: 10,
                      border: `1px solid ${tokens.borderStrong}`,
                      backgroundColor: tokens.bgSurface,
                      color: tokens.textPrimary,
                      fontSize: '16px',
                      fontFamily: 'inherit',
                      resize: 'vertical',
                      boxSizing: 'border-box',
                    }}
                  />
                </div>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 10,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontSize: fonts.size.xs, fontWeight: 700, color: tokens.textSecondary }}>
                      Experience Rating (Optional):
                    </span>
                    <div style={{ display: 'inline-flex', gap: 3 }}>
                      {[1, 2, 3, 4, 5].map((starNum) => {
                        const active = starNum <= rating;
                        return (
                          <button
                            key={starNum}
                            type="button"
                            onClick={() => setRating(rating === starNum ? 0 : starNum)}
                            aria-label={`Rate ${starNum} out of 5`}
                            style={{
                              width: 32,
                              height: 32,
                              borderRadius: 8,
                              border: `1px solid ${active ? brand.warning : tokens.borderSubtle}`,
                              backgroundColor: active ? tokens.warningLight : tokens.bgSurface,
                              color: active ? brand.warning : tokens.textMuted,
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              cursor: 'pointer',
                            }}
                          >
                            <Star size={15} fill={active ? brand.warning : 'none'} />
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    disabled={submitting}
                    icon={<Send size={14} />}
                  >
                    {submitting ? 'Sending...' : 'Send Feedback'}
                  </Button>
                </div>

                <div style={{ fontSize: '0.70rem', color: tokens.textMuted }}>
                  Includes app version ({appVersion}) and platform ({platformLabel}) to help school
                  administrators diagnose issues faster.
                </div>
              </form>

              {/* User's Submitted Feedback History */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <span style={{ fontSize: fonts.size.sm, fontWeight: 800, color: tokens.textPrimary }}>
                    My Submitted Feedback ({feedbackList.length})
                  </span>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    icon={<RefreshCw size={13} />}
                    onClick={() => void loadFeedback('feedback')}
                    disabled={loadingList}
                  >
                    Refresh
                  </Button>
                </div>

                {loadingList ? (
                  <div style={{ padding: 16, textAlign: 'center', color: tokens.textMuted, fontSize: fonts.size.xs }}>
                    Loading your feedback history...
                  </div>
                ) : feedbackList.length === 0 ? (
                  <div
                    style={{
                      padding: 18,
                      borderRadius: 12,
                      border: `1px dashed ${tokens.borderStrong}`,
                      textAlign: 'center',
                      color: tokens.textMuted,
                      fontSize: fonts.size.xs,
                    }}
                  >
                    You have not sent any feedback yet. Use the form above anytime to report an issue
                    or suggest an improvement.
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {feedbackList.map((item) => {
                      const pill = getStatusStyle(item.status);
                      return (
                        <div
                          key={item.id}
                          style={{
                            padding: 12,
                            borderRadius: 12,
                            backgroundColor: tokens.bgSurface,
                            border: `1px solid ${tokens.borderSubtle}`,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 6,
                          }}
                        >
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 8,
                              flexWrap: 'wrap',
                            }}
                          >
                            <div style={{ fontSize: fonts.size.sm, fontWeight: 800, color: tokens.textPrimary }}>
                              {item.subject}
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <span
                                style={{
                                  padding: '2px 8px',
                                  borderRadius: 999,
                                  backgroundColor: tokens.bgSurfaceSubtle,
                                  color: tokens.textSecondary,
                                  fontSize: '0.68rem',
                                  fontWeight: 700,
                                }}
                              >
                                {item.category_label}
                              </span>
                              <span
                                style={{
                                  padding: '2px 8px',
                                  borderRadius: 999,
                                  backgroundColor: pill.bg,
                                  color: pill.fg,
                                  border: `1px solid ${pill.border}`,
                                  fontSize: '0.68rem',
                                  fontWeight: 800,
                                }}
                              >
                                {item.status_label}
                              </span>
                              {item.can_delete && (
                                <button
                                  type="button"
                                  title="Delete pending feedback"
                                  onClick={() => void handleDeleteEntry(item)}
                                  style={{
                                    border: 'none',
                                    background: 'transparent',
                                    color: brand.danger,
                                    cursor: 'pointer',
                                    padding: 4,
                                    display: 'inline-flex',
                                  }}
                                >
                                  <Trash2 size={14} />
                                </button>
                              )}
                            </div>
                          </div>

                          <div
                            style={{
                              fontSize: fonts.size.xs,
                              color: tokens.textSecondary,
                              whiteSpace: 'pre-wrap',
                              lineHeight: 1.5,
                            }}
                          >
                            {item.message}
                          </div>

                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: 10,
                              flexWrap: 'wrap',
                              fontSize: '0.70rem',
                              color: tokens.textMuted,
                            }}
                          >
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              <Clock size={12} />
                              {item.created_at_display}
                            </span>
                            <span>{item.platform_label}</span>
                            {item.app_version && <span>v{item.app_version}</span>}
                            {item.rating ? <span>Rating: {item.rating}/5</span> : null}
                          </div>

                          {item.admin_reply && (
                            <div
                              style={{
                                marginTop: 4,
                                padding: 10,
                                borderRadius: 10,
                                backgroundColor: tokens.successLight,
                                border: `1px solid ${brand.success}`,
                                fontSize: fonts.size.xs,
                                color: tokens.textPrimary,
                              }}
                            >
                              <div style={{ fontWeight: 800, color: brand.success, marginBottom: 2 }}>
                                Admin Reply{item.reviewed_by_name ? ` (${item.reviewed_by_name})` : ''}
                                {item.reviewed_at_display ? ` • ${item.reviewed_at_display}` : ''}
                              </div>
                              <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.45 }}>{item.admin_reply}</div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: ADMIN / PRINCIPAL REVIEW INBOX */}
          {activeTab === 'inbox' && canReviewFeedback && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {[
                    { key: 'ALL', label: `All (${summary.total})` },
                    { key: 'NEW', label: `New (${summary.new_count})` },
                    { key: 'REVIEWING', label: `Reviewing (${summary.reviewing_count})` },
                    { key: 'RESOLVED', label: `Resolved (${summary.resolved_count})` },
                  ].map((chip) => {
                    const active = statusFilter === chip.key;
                    return (
                      <button
                        key={chip.key}
                        type="button"
                        onClick={() => setStatusFilter(chip.key)}
                        style={{
                          padding: '6px 11px',
                          borderRadius: 999,
                          border: `1px solid ${active ? brand.primary : tokens.borderStrong}`,
                          backgroundColor: active ? tokens.primaryLight : tokens.bgSurface,
                          color: active ? brand.primary : tokens.textSecondary,
                          fontSize: fonts.size.xs,
                          fontWeight: 700,
                          cursor: 'pointer',
                        }}
                      >
                        {chip.label}
                      </button>
                    );
                  })}
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  icon={<RefreshCw size={13} />}
                  onClick={() => void loadFeedback('inbox', statusFilter)}
                  disabled={loadingList}
                >
                  Refresh
                </Button>
              </div>

              {loadingList ? (
                <div style={{ padding: 20, textAlign: 'center', color: tokens.textMuted, fontSize: fonts.size.xs }}>
                  Loading staff feedback inbox...
                </div>
              ) : feedbackList.length === 0 ? (
                <div
                  style={{
                    padding: 22,
                    borderRadius: 12,
                    border: `1px dashed ${tokens.borderStrong}`,
                    textAlign: 'center',
                    color: tokens.textMuted,
                    fontSize: fonts.size.xs,
                  }}
                >
                  No staff feedback entries match this filter yet.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {feedbackList.map((item) => {
                    const pill = getStatusStyle(item.status);
                    return (
                      <div
                        key={item.id}
                        style={{
                          padding: 14,
                          borderRadius: 12,
                          backgroundColor: tokens.bgSurface,
                          border: `1px solid ${tokens.borderSubtle}`,
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 8,
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'flex-start',
                            justifyContent: 'space-between',
                            gap: 8,
                            flexWrap: 'wrap',
                          }}
                        >
                          <div>
                            <div style={{ fontSize: fonts.size.sm, fontWeight: 800, color: tokens.textPrimary }}>
                              {item.subject}
                            </div>
                            <div style={{ fontSize: '0.72rem', color: tokens.textMuted, marginTop: 2 }}>
                              By <strong style={{ color: tokens.textSecondary }}>{item.submitted_by_name}</strong> (
                              {item.submitted_by_role}) &bull; {item.created_at_display} &bull;{' '}
                              {item.platform_label}
                              {item.app_version ? ` v${item.app_version}` : ''}
                              {item.screen_name ? ` • ${item.screen_name}` : ''}
                              {item.rating ? ` • ${item.rating}/5 stars` : ''}
                            </div>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span
                              style={{
                                padding: '2px 8px',
                                borderRadius: 999,
                                backgroundColor: tokens.bgSurfaceSubtle,
                                color: tokens.textSecondary,
                                fontSize: '0.68rem',
                                fontWeight: 700,
                              }}
                            >
                              {item.category_label}
                            </span>
                            <span
                              style={{
                                padding: '2px 8px',
                                borderRadius: 999,
                                backgroundColor: pill.bg,
                                color: pill.fg,
                                border: `1px solid ${pill.border}`,
                                fontSize: '0.68rem',
                                fontWeight: 800,
                              }}
                            >
                              {item.status_label}
                            </span>
                          </div>
                        </div>

                        <div
                          style={{
                            padding: 10,
                            borderRadius: 9,
                            backgroundColor: tokens.bgSurfaceSubtle,
                            fontSize: fonts.size.xs,
                            color: tokens.textPrimary,
                            whiteSpace: 'pre-wrap',
                            lineHeight: 1.5,
                          }}
                        >
                          {item.message}
                        </div>

                        <div
                          style={{
                            display: 'grid',
                            gridTemplateColumns: 'minmax(130px, 160px) 1fr auto',
                            gap: 8,
                            alignItems: 'center',
                          }}
                        >
                          <select
                            aria-label="Feedback review status"
                            value={statusDrafts[item.id] || item.status}
                            onChange={(e) =>
                              setStatusDrafts((prev) => ({
                                ...prev,
                                [item.id]: e.target.value as FeedbackStatus,
                              }))
                            }
                            style={{
                              padding: '8px 10px',
                              borderRadius: 9,
                              border: `1px solid ${tokens.borderStrong}`,
                              backgroundColor: tokens.bgSurface,
                              color: tokens.textPrimary,
                              fontSize: fonts.size.xs,
                              fontWeight: 700,
                            }}
                          >
                            {STATUS_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>

                          <input
                            type="text"
                            maxLength={1500}
                            value={replyDrafts[item.id] ?? ''}
                            onChange={(e) =>
                              setReplyDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))
                            }
                            placeholder="Write an optional reply to this teacher..."
                            style={{
                              width: '100%',
                              padding: '8px 10px',
                              borderRadius: 9,
                              border: `1px solid ${tokens.borderStrong}`,
                              backgroundColor: tokens.bgSurface,
                              color: tokens.textPrimary,
                              fontSize: fonts.size.xs,
                              boxSizing: 'border-box',
                            }}
                          />

                          <div style={{ display: 'flex', gap: 6 }}>
                            <Button
                              type="button"
                              variant="primary"
                              size="sm"
                              disabled={savingId === item.id}
                              onClick={() => void handleSaveReview(item)}
                            >
                              {savingId === item.id ? 'Saving...' : 'Save'}
                            </Button>
                            {item.can_delete && (
                              <Button
                                type="button"
                                variant="danger"
                                size="sm"
                                icon={<Trash2 size={13} />}
                                onClick={() => void handleDeleteEntry(item)}
                              >
                                Delete
                              </Button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </Modal>

      {legalDoc && (
        <LegalPoliciesModal
          isOpen
          initialDoc={legalDoc}
          schoolName={school.school_name || 'AttendSure School Campus'}
          onClose={() => setLegalDoc(null)}
        />
      )}
    </>
  );
};

export default AboutFeedbackModal;
