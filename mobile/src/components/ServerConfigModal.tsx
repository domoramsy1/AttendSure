// AttendSure Mobile - Server Config Modal
// File: D:\AttendSure\mobile\src\components\ServerConfigModal.tsx

/**
 * AttendSure Mobile - School Server Connection Settings Modal
 * File: mobile/src/components/ServerConfigModal.tsx
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  Modal,
  StyleSheet,
  Text,
  View,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  cleanUrl,
  getConfiguredLocalUrl,
  getDefaultProductionUrl,
  getServerBaseUrl,
  isLocalLanUrl,
  isValidServerUrl,
  setServerBaseUrl,
  resetServerBaseUrl,
  testServerConnection,
  validateProductionServerUrl,
} from '../services/configService';
import { Button } from './common/Button';
import { useThemeMode } from '../context/ThemeContext';
import { cleanText, getFriendlyErrorMessage } from '../constants/theme';
import { confirmAction, showNotice } from '../utils/helpers';

export interface ServerConfigModalProps {
  visible: boolean;
  onClose: () => void;
  onSaved?: (newBaseUrl: string) => void;
}

export function ServerConfigModal({ visible, onClose, onSaved }: ServerConfigModalProps) {
  const { palette, spacing, radius, fonts } = useThemeMode();
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const isMountedRef = useRef(true);
  const defaultServerUrl = getDefaultProductionUrl();
  const configuredLocalUrl = getConfiguredLocalUrl();
  const hasDistinctPresets = Boolean(
    configuredLocalUrl && configuredLocalUrl !== defaultServerUrl
  );

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!visible) return;
    let active = true;

    getServerBaseUrl()
      .then((resolved) => {
        if (active && isMountedRef.current) {
          setUrl(resolved || '');
        }
      })
      .catch(() => {
        if (active && isMountedRef.current) {
          setUrl('');
        }
      });

    return () => {
      active = false;
    };
  }, [visible]);

  const applyServerUrl = async (normalizedUrl: string) => {
    setBusy(true);
    try {
      const saved = await setServerBaseUrl(normalizedUrl);
      if (!saved) {
        throw new Error('Could not save the school server address on this phone.');
      }
      const check = await testServerConnection(normalizedUrl);
      if (!isMountedRef.current) return;
      setUrl(normalizedUrl);
      onSaved?.(normalizedUrl);
      showNotice(
        check.ok ? 'Connected & Saved' : 'Address Saved',
        check.ok
          ? check.message
          : `${check.message} Check your internet connection or verify the school domain name.`
      );
      onClose();
    } catch (err: unknown) {
      if (!isMountedRef.current) return;
      showNotice(
        'Unable to Save',
        getFriendlyErrorMessage(err, 'Could not save the school server address. Please try again.')
      );
    } finally {
      if (isMountedRef.current) {
        setBusy(false);
      }
    }
  };

  const handleSave = () => {
    if (busy) return;
    const rawInput = cleanText(url, 300);

    if (!__DEV__) {
      const check = validateProductionServerUrl(rawInput);
      if (!check.ok || !check.normalized) {
        showNotice(
          'Invalid School Server Address',
          check.error ||
            'Enter a remote Cloudflare HTTPS address (for example: https://macasandig.attendsure.com.ph) or a local school Wi-Fi IP (for example: http://192.168.100.9:8000).'
        );
        return;
      }
      const normalizedUrl = check.normalized;
      const modeLabel = isLocalLanUrl(normalizedUrl)
        ? 'Local School Wi-Fi (LAN)'
        : 'Remote HTTPS (Cloudflare / School Domain)';
      confirmAction(
        'Change School Server Address',
        `Switch this phone to connect via ${modeLabel}:\n${normalizedUrl}\n\nOnly school admins should change this setting.`,
        'Switch Server',
        () => {
          void applyServerUrl(normalizedUrl);
        },
        false
      );
      return;
    }

    if (!rawInput || !isValidServerUrl(rawInput)) {
      showNotice(
        'Invalid Address',
        'Enter a valid school server address (for example: https://macasandig.attendsure.com.ph or http://192.168.100.9:8000).'
      );
      return;
    }
    void applyServerUrl(cleanUrl(rawInput));
  };

  const handleReset = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await resetServerBaseUrl();
      const restoredUrl = await getServerBaseUrl();
      if (isMountedRef.current) {
        setUrl(restoredUrl);
        onSaved?.(restoredUrl);
      }
      showNotice('Reset Complete', `Default school server address restored (${restoredUrl}).`);
    } catch (err: unknown) {
      if (!isMountedRef.current) return;
      showNotice(
        'Unable to Reset',
        getFriendlyErrorMessage(err, 'Could not restore the default server address.')
      );
    } finally {
      if (isMountedRef.current) {
        setBusy(false);
      }
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={[styles.overlay, { padding: spacing.lg }]}>
        <View
          style={[
            styles.modalBox,
            {
              backgroundColor: palette.surface,
              borderColor: palette.border,
              borderRadius: radius.lg,
              padding: spacing.lg,
            },
          ]}
        >
          <View style={styles.headerRow}>
            <View style={styles.titleGroup}>
              <View style={[styles.iconBadge, { backgroundColor: palette.primarySoft }]}>
                <Ionicons name="server-outline" size={18} color={palette.primary} />
              </View>
              <Text
                style={[
                  styles.modalTitle,
                  { color: palette.textPrimary, fontSize: fonts.size.lg },
                ]}
              >
                School Server Address
              </Text>
            </View>
            <TouchableOpacity
              onPress={onClose}
              accessibilityLabel="Close server settings"
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Ionicons name="close" size={20} color={palette.textMuted} />
            </TouchableOpacity>
          </View>

          <Text
            style={[
              styles.modalDesc,
              {
                color: palette.textSecondary,
                marginVertical: spacing.xs,
                fontSize: fonts.size.sm,
              },
            ]}
          >
            Enter your remote Cloudflare Tunnel link (https://...trycloudflare.com or school HTTPS domain) or your local school Wi-Fi server address (http://192.168.x.x:8000). Tap Reset Default for automatic switching.
          </Text>

          {hasDistinctPresets && (
            <View style={[styles.presetRow, { marginTop: spacing.xs }]}>
              <TouchableOpacity
                style={[
                  styles.presetPill,
                  {
                    backgroundColor: palette.primarySoft,
                    borderColor: palette.border,
                    borderRadius: radius.md,
                  },
                ]}
                onPress={() => setUrl(defaultServerUrl)}
                disabled={busy}
                activeOpacity={0.75}
              >
                <Ionicons name="cloud-outline" size={14} color={palette.primary} />
                <Text
                  style={[
                    styles.presetPillText,
                    { color: palette.primary, fontSize: fonts.size.xs },
                  ]}
                  numberOfLines={1}
                >
                  Remote (HTTPS)
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.presetPill,
                  {
                    backgroundColor: palette.surfaceSubtle,
                    borderColor: palette.border,
                    borderRadius: radius.md,
                  },
                ]}
                onPress={() => configuredLocalUrl && setUrl(configuredLocalUrl)}
                disabled={busy}
                activeOpacity={0.75}
              >
                <Ionicons name="wifi-outline" size={14} color={palette.textPrimary} />
                <Text
                  style={[
                    styles.presetPillText,
                    { color: palette.textPrimary, fontSize: fonts.size.xs },
                  ]}
                  numberOfLines={1}
                >
                  School Wi-Fi (LAN)
                </Text>
              </TouchableOpacity>
            </View>
          )}

          <Text
            style={[
              styles.label,
              {
                color: palette.textPrimary,
                marginTop: spacing.sm,
                fontSize: fonts.size.xs,
              },
            ]}
          >
            Server Address
          </Text>
          <TextInput
            style={[
              styles.input,
              {
                borderColor: palette.borderStrong,
                borderRadius: radius.md,
                backgroundColor: palette.surfaceSubtle,
                color: palette.textPrimary,
                marginBottom: spacing.md,
                fontSize: fonts.size.base,
              },
            ]}
            value={url}
            onChangeText={setUrl}
            placeholder="https://your-school.trycloudflare.com or http://192.168.100.9:8000"
            placeholderTextColor={palette.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            editable={!busy}
            maxLength={300}
          />

          <View style={styles.buttonRow}>
            <Button
              title="Reset Default"
              variant="outline"
              onPress={() => void handleReset()}
              disabled={busy}
              style={styles.btnFlex}
            />
            <TouchableOpacity
              style={[
                styles.saveBtn,
                {
                  backgroundColor: palette.buttonBg,
                  borderRadius: radius.md,
                  opacity: busy ? 0.6 : 1,
                },
              ]}
              onPress={() => void handleSave()}
              disabled={busy}
              activeOpacity={0.8}
            >
              {busy ? (
                <ActivityIndicator size="small" color={palette.onPrimary} />
              ) : (
                <Text
                  style={[
                    styles.saveBtnText,
                    { color: palette.onPrimary, fontSize: fonts.size.sm },
                  ]}
                >
                  Save &amp; Apply
                </Text>
              )}
            </TouchableOpacity>
          </View>

          <Button
            title="Cancel"
            variant="secondary"
            onPress={onClose}
            disabled={busy}
            style={styles.cancelBtn}
          />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    justifyContent: 'center',
  },
  modalBox: {
    borderWidth: 1,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  titleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  iconBadge: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalTitle: {
    fontWeight: '800',
  },
  modalDesc: {
    lineHeight: 18,
  },
  presetRow: {
    flexDirection: 'row',
    gap: 8,
  },
  presetPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  presetPillText: {
    fontWeight: '700',
  },
  label: {
    fontWeight: '700',
    marginBottom: 4,
  },
  input: {
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    minHeight: 44,
  },
  buttonRow: {
    flexDirection: 'row',
    gap: 8,
  },
  btnFlex: {
    flex: 1,
    height: 42,
  },
  saveBtn: {
    flex: 1,
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  saveBtnText: {
    fontWeight: '800',
  },
  cancelBtn: {
    marginTop: 8,
    height: 40,
  },
});

export default ServerConfigModal;
