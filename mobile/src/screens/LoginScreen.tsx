// AttendSure Mobile - Sign-In Screen
// File: D:\AttendSure\mobile\src\screens\LoginScreen.tsx

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  ScrollView,
  KeyboardAvoidingView,
  Keyboard,
  Platform,
  StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { useAuth } from '../context/AuthContext';
import { useThemeMode } from '../context/ThemeContext';
import { AttendSureLogo } from '../components/common/AttendSureLogo';
import ServerConfigModal from '../components/ServerConfigModal';
import { BRAND_SEAL, cleanText, getFriendlyErrorMessage } from '../constants/theme';
import { apiClient } from '../api/client';
import { ENDPOINTS } from '../api/endpoints';
import { getServerBaseUrl, invalidateServerCache } from '../services/configService';
import { isCanceledError, resolveMediaUrl, showNotice } from '../utils/helpers';

const SCHOOL_CACHE_KEY = 'attendsure_cached_school_profile';
const MAX_ATTEMPTS = 5;
const LOCKOUT_MS = 30000;
const BRANDING_TIMEOUT_MS = 8000;
const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/g;

interface PublicSchoolBranding {
  school_name?: string;
  school_logo?: string | null;
  left_logo?: string | null;
}

interface SignInErrorShape {
  isAxiosError?: boolean;
  code?: string;
  message?: string;
  response?: {
    status?: number;
    data?: unknown;
  };
  config?: {
    baseURL?: string;
    url?: string;
  };
}

function sanitizeBrandingData(raw: unknown): PublicSchoolBranding | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }

  const record = raw as Record<string, unknown>;
  const schoolName =
    typeof record.school_name === 'string' ? cleanText(record.school_name, 120) : '';
  const schoolLogo =
    typeof record.school_logo === 'string'
      ? record.school_logo.replace(CONTROL_CHARS_RE, '').trim()
      : null;
  const leftLogo =
    typeof record.left_logo === 'string'
      ? record.left_logo.replace(CONTROL_CHARS_RE, '').trim()
      : null;

  if (!schoolName && !schoolLogo && !leftLogo) {
    return null;
  }

  return {
    school_name: schoolName || undefined,
    school_logo: schoolLogo || null,
    left_logo: leftLogo || null,
  };
}

function parseCachedBranding(rawJson: string | null): PublicSchoolBranding | null {
  if (!rawJson) return null;
  try {
    return sanitizeBrandingData(JSON.parse(rawJson));
  } catch {
    return null;
  }
}

function classifySignInError(err: unknown): {
  kind: 'auth' | 'server' | 'timeout' | 'network' | 'client';
  message: string;
} {
  const e = (err && typeof err === 'object' ? err : {}) as SignInErrorShape;
  const status = e.response?.status;
  const code = String(e.code || '').toUpperCase();
  const rawMessage = String(e.message || '').toLowerCase();

  if (typeof status === 'number') {
    const isAuthRejection = status === 400 || status === 401 || status === 403;
    return {
      kind: isAuthRejection ? 'auth' : 'server',
      message: getFriendlyErrorMessage(
        err,
        isAuthRejection
          ? 'Incorrect username or password. Please try again.'
          : 'The school server had a problem. Please try again shortly.'
      ),
    };
  }

  const isTimeout =
    code === 'ECONNABORTED' ||
    code === 'ETIMEDOUT' ||
    rawMessage.includes('timeout');
  if (isTimeout) {
    return {
      kind: 'timeout',
      message:
        'The school server took too long to reply. Check your internet signal and try again.',
    };
  }

  const isNetworkDrop =
    Boolean(e.isAxiosError) ||
    code === 'ERR_NETWORK' ||
    rawMessage.includes('network error') ||
    rawMessage.includes('network request failed') ||
    rawMessage.includes('failed to fetch');
  if (isNetworkDrop) {
    return {
      kind: 'network',
      message:
        'Cannot reach the school server right now. Check your internet connection and try again.',
    };
  }

  return {
    kind: 'client',
    message: getFriendlyErrorMessage(err, 'Unable to sign in right now. Please try again.'),
  };
}

export const LoginScreen: React.FC = () => {
  const { login } = useAuth();
  const { palette, fonts, ui, isDark } = useThemeMode();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [focusedField, setFocusedField] = useState<'username' | 'password' | null>(null);
  const [loading, setLoading] = useState(false);

  const [school, setSchool] = useState<PublicSchoolBranding | null>(null);
  const [serverBase, setServerBase] = useState('');
  const [logoError, setLogoError] = useState(false);
  const [serverModalVisible, setServerModalVisible] = useState(false);

  const passwordRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);
  const attemptsRef = useRef(0);
  const lockedUntilRef = useRef(0);
  const adminTapCountRef = useRef(0);
  const adminTapWindowStartRef = useRef(0);
  const isMountedRef = useRef(true);
  const isSubmittingRef = useRef(false);
  const brandingAbortRef = useRef<AbortController | null>(null);

  const loadSchoolBranding = useCallback(async () => {
    brandingAbortRef.current?.abort();
    const controller = new AbortController();
    brandingAbortRef.current = controller;

    // Paint cached real school data right away without blocking live server fetch
    const cacheTask = AsyncStorage.getItem(SCHOOL_CACHE_KEY)
      .then((cachedRaw) => {
        if (!cachedRaw || !isMountedRef.current || controller.signal.aborted) return;
        const parsed = parseCachedBranding(cachedRaw);
        if (parsed) {
          setSchool((prev) => prev ?? parsed);
        } else {
          AsyncStorage.removeItem(SCHOOL_CACHE_KEY).catch(() => {});
        }
      })
      .catch(() => {});

    try {
      const activeBase = await getServerBaseUrl();
      if (!isMountedRef.current || controller.signal.aborted) return;
      setServerBase(activeBase);
      setLogoError(false);

      const res = await apiClient.get<PublicSchoolBranding>(ENDPOINTS.PUBLIC_BRANDING, {
        timeout: BRANDING_TIMEOUT_MS,
        signal: controller.signal,
      });

      if (!isMountedRef.current || controller.signal.aborted) return;

      const freshBranding = sanitizeBrandingData(res.data);
      if (freshBranding) {
        setSchool(freshBranding);
        setLogoError(false);
        AsyncStorage.setItem(SCHOOL_CACHE_KEY, JSON.stringify(freshBranding)).catch(() => {});
      }
    } catch (err: unknown) {
      if (isCanceledError(err)) return;
    } finally {
      void cacheTask;
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    void loadSchoolBranding();
    return () => {
      isMountedRef.current = false;
      brandingAbortRef.current?.abort();
    };
  }, [loadSchoolBranding]);

  const handleSignIn = async () => {
    if (isSubmittingRef.current) return;

    const now = Date.now();
    if (now < lockedUntilRef.current) {
      const waitSec = Math.ceil((lockedUntilRef.current - now) / 1000);
      return showNotice(
        'Please Wait',
        `Too many wrong sign-in tries. Wait ${waitSec} seconds before trying again.`
      );
    }

    const userClean = cleanText(username, 150);
    const passClean = password.replace(CONTROL_CHARS_RE, '').trim();

    if (!userClean || !passClean) {
      return showNotice('Missing Details', 'Please enter your username and password.');
    }

    Keyboard.dismiss();
    isSubmittingRef.current = true;
    setLoading(true);

    try {
      await login(userClean, passClean);
      attemptsRef.current = 0;
      lockedUntilRef.current = 0;
      if (isMountedRef.current) {
        // Clear plaintext password from component state immediately after sign-in
        setPassword('');
        setShowPassword(false);
      }
    } catch (err: unknown) {
      const classified = classifySignInError(err);

      if (__DEV__) {
        const debugErr = (err && typeof err === 'object' ? err : {}) as SignInErrorShape;
        console.warn('[LoginScreen] Sign-in failed:', {
          kind: classified.kind,
          code: debugErr.code,
          status: debugErr.response?.status,
          baseURL: debugErr.config?.baseURL,
          url: debugErr.config?.url,
          message: debugErr.message,
        });
      }

      if (classified.kind === 'auth') {
        attemptsRef.current += 1;
        if (attemptsRef.current >= MAX_ATTEMPTS) {
          lockedUntilRef.current = Date.now() + LOCKOUT_MS;
          attemptsRef.current = 0;
        }
      } else if (classified.kind === 'network' || classified.kind === 'timeout') {
        // Clear stale server cache so the next try checks the live address again
        invalidateServerCache();
      }

      showNotice('Sign In Failed', classified.message);
    } finally {
      isSubmittingRef.current = false;
      if (isMountedRef.current) {
        setLoading(false);
      }
    }
  };

  const handleAdminLogoTap = useCallback(() => {
    const now = Date.now();
    if (now - adminTapWindowStartRef.current > 3000) {
      adminTapWindowStartRef.current = now;
      adminTapCountRef.current = 1;
      return;
    }
    adminTapCountRef.current += 1;
    if (adminTapCountRef.current >= 7) {
      adminTapCountRef.current = 0;
      adminTapWindowStartRef.current = 0;
      setServerModalVisible(true);
    }
  }, []);

  const safeLogoUrl = resolveMediaUrl(school?.school_logo || school?.left_logo, serverBase);
  const brandName = school?.school_name ? cleanText(school.school_name, 120) : 'AttendSure';

  return (
    <SafeAreaView style={ui.screen} edges={['top', 'bottom']}>
      <StatusBar style={isDark ? 'light' : 'dark'} />

      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* School Brand Header */}
          <View style={styles.brandBlock}>
            {safeLogoUrl && !logoError ? (
              <TouchableOpacity
                activeOpacity={1}
                onPress={handleAdminLogoTap}
                style={[
                  styles.logoBadge,
                  {
                    backgroundColor: palette.onPrimary,
                    borderColor: palette.primary,
                    shadowColor: palette.primary,
                  },
                ]}
              >
                <Image
                  source={{ uri: safeLogoUrl }}
                  style={styles.schoolLogo}
                  contentFit="contain"
                  cachePolicy="memory-disk"
                  onError={() => setLogoError(true)}
                />
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                activeOpacity={1}
                onPress={handleAdminLogoTap}
                style={styles.transparentLogoWrap}
              >
                <AttendSureLogo size="xl" surface="auto" />
              </TouchableOpacity>
            )}
            {brandName === 'AttendSure' ? (
              <Text style={styles.brandName}>
                <Text style={{ color: isDark ? BRAND_SEAL.white : BRAND_SEAL.navy }}>Attend</Text>
                <Text style={{ color: isDark ? BRAND_SEAL.azureBright : BRAND_SEAL.azure }}>
                  Sure
                </Text>
              </Text>
            ) : (
              <Text style={[styles.brandName, { color: palette.textPrimary }]}>{brandName}</Text>
            )}
            <Text style={[styles.brandSubcaption, { color: palette.textSecondary }]}>
              Geofencing System for Attendance and Loafing Monitoring
            </Text>
          </View>

          {/* Sign-In Form Card */}
          <View
            style={[
              styles.formCard,
              {
                backgroundColor: palette.surface,
                borderColor: palette.border,
                shadowColor: palette.shadowColor,
              },
            ]}
          >
            <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>Username</Text>
            <View
              style={[
                styles.inputWrap,
                {
                  backgroundColor: palette.surfaceSubtle,
                  borderColor:
                    focusedField === 'username' ? palette.primary : palette.borderStrong,
                },
              ]}
            >
              <Ionicons
                name="person-outline"
                size={18}
                color={focusedField === 'username' ? palette.primary : palette.textMuted}
                style={styles.inputIcon}
              />
              <TextInput
                style={[styles.inputField, { fontSize: fonts.md, color: palette.textPrimary }]}
                placeholder="Username or Employee ID"
                placeholderTextColor={palette.textMuted}
                value={username}
                onChangeText={setUsername}
                onFocus={() => setFocusedField('username')}
                onBlur={() => setFocusedField((prev) => (prev === 'username' ? null : prev))}
                autoCapitalize="none"
                autoCorrect={false}
                spellCheck={false}
                autoComplete="username"
                textContentType="username"
                editable={!loading}
                maxLength={150}
                returnKeyType="next"
                onSubmitEditing={() => passwordRef.current?.focus()}
              />
            </View>

            <Text style={[styles.fieldLabel, { color: palette.textSecondary, marginTop: 16 }]}>
              Password
            </Text>
            <View
              style={[
                styles.inputWrap,
                {
                  backgroundColor: palette.surfaceSubtle,
                  borderColor:
                    focusedField === 'password' ? palette.primary : palette.borderStrong,
                },
              ]}
            >
              <Ionicons
                name="lock-closed-outline"
                size={18}
                color={focusedField === 'password' ? palette.primary : palette.textMuted}
                style={styles.inputIcon}
              />
              <TextInput
                ref={passwordRef}
                style={[styles.inputField, { fontSize: fonts.md, color: palette.textPrimary }]}
                placeholder="Password"
                placeholderTextColor={palette.textMuted}
                value={password}
                onChangeText={setPassword}
                onFocus={() => setFocusedField('password')}
                onBlur={() => setFocusedField((prev) => (prev === 'password' ? null : prev))}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                autoCorrect={false}
                spellCheck={false}
                autoComplete="password"
                textContentType="password"
                editable={!loading}
                maxLength={128}
                returnKeyType="go"
                onSubmitEditing={() => void handleSignIn()}
              />
              <TouchableOpacity
                onPress={() => setShowPassword((prev) => !prev)}
                disabled={loading}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
              >
                <Ionicons
                  name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                  size={19}
                  color={palette.textMuted}
                />
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              style={[
                styles.signInBtn,
                { backgroundColor: palette.buttonBg },
                loading && { opacity: 0.65 },
              ]}
              onPress={() => void handleSignIn()}
              disabled={loading}
              activeOpacity={0.85}
            >
              {loading ? (
                <ActivityIndicator size="small" color={palette.onPrimary} />
              ) : (
                <Text style={[styles.signInText, { color: palette.onPrimary }]}>Sign In</Text>
              )}
            </TouchableOpacity>
          </View>

          {safeLogoUrl && !logoError ? (
            <View style={styles.systemFooter}>
              <AttendSureLogo size="xs" surface="auto" showWordmark />
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>

      <ServerConfigModal
        visible={serverModalVisible}
        onClose={() => setServerModalVisible(false)}
        onSaved={(nextUrl) => {
          setServerBase(nextUrl);
          setLogoError(false);
          void loadSchoolBranding();
        }}
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 28,
  },
  brandBlock: {
    alignItems: 'center',
    marginBottom: 28,
    paddingHorizontal: 8,
  },
  logoBadge: {
    width: 96,
    height: 96,
    borderRadius: 48,
    borderWidth: 2,
    padding: 6,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
    overflow: 'hidden',
    ...Platform.select({
      ios: {
        shadowOffset: { width: 0, height: 6 },
        shadowOpacity: 0.16,
        shadowRadius: 12,
      },
      android: { elevation: 5 },
    }),
  },
  schoolLogo: {
    width: '100%',
    height: '100%',
    borderRadius: 42,
  },
  transparentLogoWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  brandName: {
    fontSize: 22,
    fontWeight: '900',
    textAlign: 'center',
    letterSpacing: -0.35,
    lineHeight: 28,
  },
  brandSubcaption: {
    fontSize: 12.5,
    fontWeight: '600',
    marginTop: 4,
    textAlign: 'center',
  },
  systemFooter: {
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 22,
    opacity: 0.9,
  },
  formCard: {
    borderRadius: 20,
    padding: 22,
    borderWidth: 1,
    ...Platform.select({
      ios: {
        shadowOffset: { width: 0, height: 6 },
        shadowOpacity: 0.1,
        shadowRadius: 14,
      },
      android: { elevation: 3 },
    }),
  },
  fieldLabel: {
    fontSize: 12.5,
    fontWeight: '700',
    marginBottom: 7,
  },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 50,
    borderRadius: 12,
    borderWidth: 1.25,
    paddingHorizontal: 14,
  },
  inputIcon: {
    marginRight: 10,
  },
  inputField: {
    flex: 1,
  },
  signInBtn: {
    height: 52,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 24,
  },
  signInText: {
    fontSize: 15.5,
    fontWeight: '800',
    letterSpacing: 0.2,
  },
});

export default LoginScreen;