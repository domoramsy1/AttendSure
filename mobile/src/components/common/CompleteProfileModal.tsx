// AttendSure Mobile - First-Login Profile Completion Modal (100% Web Parity)
// File: D:\AttendSure\mobile\src\components\common\CompleteProfileModal.tsx

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { apiClient, isDeviceConnected } from '../../api/client';
import { ENDPOINTS } from '../../api/endpoints';
import { useAuth } from '../../context/AuthContext';
import { useThemeMode } from '../../context/ThemeContext';
import { cleanText, getFriendlyErrorMessage, isSafeUrl, type ThemePalette } from '../../constants/theme';
import { getServerBaseUrl } from '../../services/configService';
import { isCanceledError, showNotice } from '../../utils/helpers';
import ImageUploadField from './ImageUploadField';
import ChipRow from './ChipRow';

export interface CompleteProfileModalProps {
  visible: boolean;
  onCompleted: () => void;
}

const SUFFIX_OPTIONS = [
  { key: '', label: 'None' },
  { key: 'Jr.', label: 'Jr.' },
  { key: 'Sr.', label: 'Sr.' },
  { key: 'II', label: 'II' },
  { key: 'III', label: 'III' },
  { key: 'IV', label: 'IV' },
  { key: 'V', label: 'V' },
];

const sanitizePassword = (raw: string): string =>
  String(raw || '').replace(/[\u0000-\u001F\u007F]/g, '').slice(0, 128);

const isValidInternationalOrPhPhone = (raw: string): boolean => {
  const cleaned = raw.trim().replace(/[\s\-().]/g, '');
  if (!cleaned) return false;
  if (/^(09\d{9}|9\d{9}|639\d{9}|\+639\d{9}|\+6309\d{9})$/.test(cleaned)) {
    return true;
  }
  if (/^00[1-9]\d{7,14}$/.test(cleaned)) {
    return true;
  }
  return /^\+[1-9]\d{7,14}$/.test(cleaned);
};

export const CompleteProfileModal: React.FC<CompleteProfileModalProps> = ({
  visible,
  onCompleted,
}) => {
  const { logout, updateUser, updateSessionToken } = useAuth();
  const { palette, fonts } = useThemeMode();
  const styles = useMemo(() => createStyles(palette, fonts), [palette, fonts]);

  const [serverBase, setServerBase] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [departments, setDepartments] = useState<string[]>([]);
  const [isAdminUser, setIsAdminUser] = useState<boolean>(false);
  const [initialDepartment, setInitialDepartment] = useState<string>('');
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [pendingPhoto, setPendingPhoto] = useState<string | null>(null);
  const [photoRemoved, setPhotoRemoved] = useState<boolean>(false);

  const [formData, setFormData] = useState({
    first_name: '',
    middle_name: '',
    last_name: '',
    suffix: '',
    contact_number: '',
    department: '',
    current_password: '',
    password: '',
  });

  const mountedRef = useRef<boolean>(true);

  useEffect(() => {
    mountedRef.current = true;
    void getServerBaseUrl()
      .then((base) => {
        if (mountedRef.current && base) setServerBase(base);
      })
      .catch(() => {});
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    setLoading(true);
    Promise.all([
      apiClient.get(ENDPOINTS.CURRENT_USER, { params: { nocache: 1 }, signal: controller.signal }),
      apiClient
        .get(ENDPOINTS.DEPARTMENTS, { params: { page_size: 200 }, signal: controller.signal })
        .catch(() => null),
    ])
      .then(([res, deptRes]) => {
        if (controller.signal.aborted || !mountedRef.current || !res.data) return;
        const rawDepts = deptRes?.data
          ? Array.isArray(deptRes.data)
            ? deptRes.data
            : Array.isArray(deptRes.data.results)
              ? deptRes.data.results
              : []
          : [];
        const deptNames = rawDepts
          .map((d: Record<string, unknown>) => cleanText(String(d?.name || d?.department_name || ''), 100))
          .filter(Boolean);
        setDepartments(deptNames);

        const u = res.data;
        const existingDept = cleanText(String(u.department || ''), 100);
        const defaultDept = existingDept || deptNames[0] || 'Junior High School';
        setIsAdminUser(String(u.role || '').toUpperCase() === 'ADMIN' || Boolean(u.is_superuser));
        setInitialDepartment(existingDept);
        setFormData({
          first_name: cleanText(String(u.first_name || ''), 100),
          middle_name: cleanText(String(u.middle_name || ''), 100),
          last_name: cleanText(String(u.last_name || ''), 100),
          suffix: cleanText(String(u.suffix || ''), 12),
          contact_number: cleanText(String(u.contact_number || ''), 20),
          department: defaultDept,
          current_password: '',
          password: '',
        });
        setPhotoPreview(u.photo_url || u.photo || null);
        setPendingPhoto(null);
        setPhotoRemoved(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || !mountedRef.current || isCanceledError(err)) return;
        showNotice('Notice', getFriendlyErrorMessage(err, 'Could not pre-load profile details.'));
      })
      .finally(() => {
        if (mountedRef.current && !controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [visible]);

  const cleanPhone = formData.contact_number.trim().replace(/[\s\-().]/g, '');
  const isFirstNameValid = formData.first_name.trim().length >= 2;
  const isLastNameValid = formData.last_name.trim().length >= 2;
  const isPhoneValid = isValidInternationalOrPhPhone(cleanPhone);
  const isPasswordValid =
    !formData.password ||
    (formData.password.length >= 8 &&
      /[A-Za-z]/.test(formData.password) &&
      /[0-9]/.test(formData.password));
  const needsCurrentPassword = Boolean(formData.password.trim() && !formData.current_password.trim());
  const isFormValid =
    isFirstNameValid &&
    isLastNameValid &&
    isPhoneValid &&
    isPasswordValid &&
    !needsCurrentPassword;

  const departmentOptions = useMemo(() => {
    const base =
      departments.length > 0
        ? departments
        : ['Junior High School', 'Senior High School', 'Office of the Principal / Administration'];
    const current = formData.department.trim();
    if (current && !base.includes(current)) {
      return [current, ...base];
    }
    return base;
  }, [departments, formData.department]);

  const handleSubmit = async () => {
    if (!isFormValid || saving) return;
    const connected = await isDeviceConnected().catch(() => true);
    if (!connected) {
      showNotice(
        'Offline Mode',
        'Please connect to the internet to complete and activate your profile.'
      );
      return;
    }

    const cleanPw = sanitizePassword(formData.password).trim();
    const cleanCurrentPw = sanitizePassword(formData.current_password).trim();
    if (cleanPw && !cleanCurrentPw) {
      showNotice(
        'Current Password Required',
        'Enter your current password to update your password.'
      );
      return;
    }

    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        first_name: cleanText(formData.first_name, 100),
        middle_name: cleanText(formData.middle_name, 100),
        last_name: cleanText(formData.last_name, 100),
        suffix: cleanText(formData.suffix, 12),
        contact_number: cleanPhone,
        department: cleanText(formData.department, 100),
      };
      if (photoRemoved) {
        payload.photo = null;
        payload.remove_photo = true;
      } else if (pendingPhoto && isSafeUrl(pendingPhoto)) {
        payload.photo = pendingPhoto;
      }

      const res = await apiClient.put(ENDPOINTS.CURRENT_USER, payload);
      if (!mountedRef.current) return;

      if (res.data?.access) {
        await updateSessionToken(res.data.access, res.data.refresh || null);
      }

      if (cleanPw && cleanCurrentPw) {
        const pwRes = await apiClient.post(ENDPOINTS.CHANGE_PASSWORD, {
          current_password: cleanCurrentPw,
          new_password: cleanPw,
        });
        if (!mountedRef.current) return;
        if (pwRes.data?.access) {
          await updateSessionToken(pwRes.data.access, pwRes.data.refresh || null);
        }
      }

      await updateUser({
        first_name: res.data?.first_name ?? payload.first_name,
        middle_name: res.data?.middle_name ?? payload.middle_name,
        last_name: res.data?.last_name ?? payload.last_name,
        suffix: res.data?.suffix ?? payload.suffix,
        full_name:
          res.data?.full_name ||
          `${payload.first_name} ${payload.last_name}`.trim(),
        contact_number: res.data?.contact_number ?? cleanPhone,
        department: res.data?.department ?? payload.department,
        photo: res.data?.photo_url ?? res.data?.photo ?? undefined,
        photo_url: res.data?.photo_url ?? res.data?.photo ?? undefined,
        is_profile_completed: true,
      });

      showNotice('Profile Completed', 'Your teacher profile is now active.');
      onCompleted();
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      showNotice(
        'Save Failed',
        getFriendlyErrorMessage(err, 'Could not complete your profile right now.')
      );
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const departmentLocked = !isAdminUser && Boolean(initialDepartment);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={() => {}}>
      <View style={styles.overlay}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Ionicons name="shield-checkmark" size={20} color={palette.primary} />
              <Text style={styles.title}>Complete Your Profile</Text>
            </View>
          </View>

          {loading ? (
            <View style={styles.centerBox}>
              <ActivityIndicator size="small" color={palette.primary} />
              <Text style={styles.mutedText}>Loading your account details...</Text>
            </View>
          ) : (
            <ScrollView
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ gap: 10, paddingBottom: 8 }}
            >
              <View style={styles.noticeBanner}>
                <Ionicons name="information-circle-outline" size={18} color={palette.info} />
                <Text style={styles.noticeText}>
                  Please complete your personal details to activate your Daily Time Record and class
                  list access.
                </Text>
              </View>

              <ImageUploadField
                label="Profile Photo (Optional)"
                value={photoRemoved ? null : pendingPhoto || photoPreview}
                serverBase={serverBase}
                variant="avatar"
                disabled={saving}
                onChange={(dataUrl) => {
                  setPendingPhoto(dataUrl);
                  setPhotoRemoved(false);
                }}
                onRemove={() => {
                  setPendingPhoto(null);
                  setPhotoPreview(null);
                  setPhotoRemoved(true);
                }}
              />

              <View style={{ gap: 4 }}>
                <Text style={styles.label}>First Name *</Text>
                <TextInput
                  style={styles.input}
                  value={formData.first_name}
                  onChangeText={(val) =>
                    setFormData((p) => ({ ...p, first_name: cleanText(val, 100) }))
                  }
                  placeholder="Enter your first name"
                  placeholderTextColor={palette.textMuted}
                  maxLength={100}
                />
                {formData.first_name.length > 0 && !isFirstNameValid ? (
                  <Text style={styles.errText}>Enter at least 2 characters for your first name.</Text>
                ) : null}
              </View>

              <View style={{ gap: 4 }}>
                <Text style={styles.label}>Last Name *</Text>
                <TextInput
                  style={styles.input}
                  value={formData.last_name}
                  onChangeText={(val) =>
                    setFormData((p) => ({ ...p, last_name: cleanText(val, 100) }))
                  }
                  placeholder="Enter your last name"
                  placeholderTextColor={palette.textMuted}
                  maxLength={100}
                />
                {formData.last_name.length > 0 && !isLastNameValid ? (
                  <Text style={styles.errText}>Enter at least 2 characters for your last name.</Text>
                ) : null}
              </View>

              <View style={{ gap: 4 }}>
                <Text style={styles.label}>Middle Name</Text>
                <TextInput
                  style={styles.input}
                  value={formData.middle_name}
                  onChangeText={(val) =>
                    setFormData((p) => ({ ...p, middle_name: cleanText(val, 100) }))
                  }
                  placeholder="Optional"
                  placeholderTextColor={palette.textMuted}
                  maxLength={100}
                />
              </View>

              <View style={{ gap: 4 }}>
                <Text style={styles.label}>Suffix</Text>
                <ChipRow<string>
                  options={SUFFIX_OPTIONS}
                  selected={formData.suffix}
                  onSelect={(val) => setFormData((p) => ({ ...p, suffix: val }))}
                />
              </View>

              <View style={{ gap: 4 }}>
                <Text style={styles.label}>Mobile / Contact Number *</Text>
                <TextInput
                  style={styles.input}
                  value={formData.contact_number}
                  onChangeText={(val) =>
                    setFormData((p) => ({ ...p, contact_number: cleanText(val, 20) }))
                  }
                  placeholder="09171234567 or +639171234567"
                  placeholderTextColor={palette.textMuted}
                  keyboardType="phone-pad"
                  maxLength={20}
                />
                {!isPhoneValid ? (
                  <Text style={formData.contact_number ? styles.errText : styles.helperText}>
                    Use Philippine mobile format (09XXXXXXXXX or +639XXXXXXXXX).
                  </Text>
                ) : null}
              </View>

              <View style={{ gap: 4 }}>
                <Text style={styles.label}>Department *</Text>
                {departmentLocked ? (
                  <View style={styles.lockedBox}>
                    <Text style={styles.lockedText}>{formData.department}</Text>
                    <Text style={styles.helperText}>
                      Department assignments are managed by the System Admin.
                    </Text>
                  </View>
                ) : (
                  <ChipRow<string>
                    options={departmentOptions.map((dept) => ({ key: dept, label: dept }))}
                    selected={formData.department}
                    onSelect={(val) => setFormData((p) => ({ ...p, department: val }))}
                  />
                )}
              </View>

              <View style={{ gap: 4 }}>
                <Text style={styles.label}>Current Password (Only if changing password)</Text>
                <TextInput
                  style={styles.input}
                  value={formData.current_password}
                  onChangeText={(val) =>
                    setFormData((p) => ({ ...p, current_password: sanitizePassword(val) }))
                  }
                  placeholder="Current password"
                  placeholderTextColor={palette.textMuted}
                  secureTextEntry
                  maxLength={128}
                />
                {needsCurrentPassword ? (
                  <Text style={styles.errText}>
                    Enter your current password to set a new password.
                  </Text>
                ) : null}
              </View>

              <View style={{ gap: 4 }}>
                <Text style={styles.label}>New Password (Optional)</Text>
                <TextInput
                  style={styles.input}
                  value={formData.password}
                  onChangeText={(val) =>
                    setFormData((p) => ({ ...p, password: sanitizePassword(val) }))
                  }
                  placeholder="Min 8 chars, letters & numbers"
                  placeholderTextColor={palette.textMuted}
                  secureTextEntry
                  maxLength={128}
                />
                {!isPasswordValid ? (
                  <Text style={styles.errText}>
                    Password must be at least 8 characters with both letters and numbers.
                  </Text>
                ) : null}
              </View>

              <View style={styles.footerRow}>
                <TouchableOpacity
                  style={styles.signOutBtn}
                  onPress={() => void logout()}
                  disabled={saving}
                  activeOpacity={0.85}
                >
                  <Ionicons name="log-out-outline" size={16} color={palette.textSecondary} />
                  <Text style={styles.signOutText}>Sign Out</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.submitBtn, (!isFormValid || saving) && { opacity: 0.6 }]}
                  onPress={() => void handleSubmit()}
                  disabled={!isFormValid || saving}
                  activeOpacity={0.85}
                >
                  {saving ? (
                    <ActivityIndicator size="small" color={palette.onPrimary} />
                  ) : (
                    <>
                      <Ionicons name="checkmark-circle-outline" size={16} color={palette.onPrimary} />
                      <Text style={styles.submitText}>Activate Profile</Text>
                    </>
                  )}
                </TouchableOpacity>
              </View>
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  );
};

const createStyles = (palette: ThemePalette, fonts: ReturnType<typeof useThemeMode>['fonts']) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      backgroundColor: palette.modalBackdrop,
      justifyContent: 'center',
      padding: 14,
    },
    sheet: {
      maxHeight: '92%',
      backgroundColor: palette.surface,
      borderRadius: 16,
      padding: 16,
      borderWidth: 1,
      borderColor: palette.borderStrong,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 10,
    },
    title: { fontSize: fonts.lg, fontWeight: fonts.weight.extrabold, color: palette.textPrimary },
    centerBox: { paddingVertical: 32, alignItems: 'center', gap: 8 },
    mutedText: { fontSize: fonts.sm, color: palette.textMuted },
    noticeBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: palette.infoLight,
      borderRadius: 10,
      padding: 10,
      borderWidth: 1,
      borderColor: palette.info,
    },
    noticeText: { flex: 1, fontSize: fonts.xs, color: palette.textPrimary, fontWeight: fonts.weight.semibold },
    label: { fontSize: fonts.xs, fontWeight: fonts.weight.bold, color: palette.textSecondary },
    input: {
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      borderRadius: 10,
      paddingHorizontal: 12,
      height: 42,
      fontSize: fonts.sm,
      color: palette.textPrimary,
    },
    lockedBox: {
      backgroundColor: palette.surfaceSubtle,
      borderRadius: 10,
      padding: 10,
      borderWidth: 1,
      borderColor: palette.border,
      gap: 2,
    },
    lockedText: { fontSize: fonts.sm, fontWeight: fonts.weight.bold, color: palette.textPrimary },
    helperText: { fontSize: fonts.xxs, color: palette.textMuted },
    errText: { fontSize: fonts.xxs, color: palette.danger, fontWeight: fonts.weight.bold },
    footerRow: { flexDirection: 'row', gap: 8, marginTop: 8 },
    signOutBtn: {
      flex: 1,
      height: 44,
      borderRadius: 10,
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
    },
    signOutText: { fontSize: fonts.xs, fontWeight: fonts.weight.bold, color: palette.textSecondary },
    submitBtn: {
      flex: 1.5,
      height: 44,
      borderRadius: 10,
      backgroundColor: palette.buttonBg,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
    },
    submitText: { fontSize: fonts.sm, fontWeight: fonts.weight.extrabold, color: palette.onPrimary },
  });

export default CompleteProfileModal;
