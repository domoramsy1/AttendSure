// AttendSure Mobile - On-Device Phone Lock & Asymmetric Ed25519 Signing Service
// File: D:\AttendSure\mobile\src\services\biometricService.ts

/**
 * AttendSure Mobile - Built-In Phone Lock / Biometric & Asymmetric Keypair Service
 *
 * Uses the phone's built-in lock (Fingerprint, Face, PIN, or Pattern) via
 * `expo-local-authentication` to unlock a per-teacher Ed25519 private key stored
 * strictly in `expo-secure-store`. Only the public key, key ID, and per-action
 * digital signature ever leave the phone — zero private keys, raw face photos,
 * or biometric scans are ever sent to the server.
 *
 * File: mobile/src/services/biometricService.ts
 */

import { AppState, Platform, type AppStateStatus } from 'react-native';
import { Buffer } from 'buffer';
import type * as LocalAuthenticationType from 'expo-local-authentication';
import type * as SecureStoreType from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { getOrCreateDeviceUuid } from './deviceService';
import { getServerNowMs } from '../utils/formatters';

function getLocalAuth(): typeof LocalAuthenticationType | null {
  try {
    return require('expo-local-authentication') as typeof LocalAuthenticationType;
  } catch {
    return null;
  }
}

function getSecureStore(): typeof SecureStoreType | null {
  try {
    return require('expo-secure-store') as typeof SecureStoreType;
  } catch {
    return null;
  }
}

export type CheckInProofAction = 'TIME_IN' | 'TIME_OUT';

export interface PhoneLockCapability {
  ready: boolean;
  hasBiometric: boolean;
  securityLevel: number;
  modeLabel: string;
  methodCode: 'BIOMETRIC' | 'DEVICE_PIN_OR_PATTERN' | 'NONE' | 'UNSUPPORTED';
  setupMessage: string | null;
}

export interface BiometricProofResult {
  ok: boolean;
  biometricMethod?: 'BIOMETRIC' | 'DEVICE_PIN_OR_PATTERN';
  keyId?: string;
  publicKeyHex?: string;
  keyAlgorithm?: 'ED25519';
  signatureHex?: string;
  nonce?: string;
  proofHash?: string;
  timestampMs?: number;
  error?: string;
}

const ED25519_PRIVATE_KEY_PREFIX = 'attendsure_ed25519_priv_';
const NO_LOCK_SETUP_MESSAGE =
  'No screen lock is set on this phone. Please go to your phone Settings -> Lock screen and set a PIN, Pattern, or Fingerprint first.';
const SECURE_STORAGE_REQUIRED_MESSAGE =
  'Secure device storage is required on this phone to protect your Time In security key. Please make sure your phone screen lock is turned on, restart AttendSure, and try again.';
const SECURE_RANDOM_REQUIRED_MESSAGE =
  'This phone could not create a secure random security key. Please update or reinstall AttendSure and try again.';
const LOCK_SCREEN_STALLED_MESSAGE =
  'Your phone lock screen did not send back a confirmation in time. Tap the button to try again, or use Fingerprint / Face Unlock if available on your phone.';

const STORAGE_OP_TIMEOUT_MS = 6000;
const ENROLLED_CHECK_TIMEOUT_MS = 4000;
const AUTH_OVERALL_TIMEOUT_MS = 45000;
const AUTH_POST_RESUME_TIMEOUT_MS = 8000;

class BiometricSecurityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BiometricSecurityError';
  }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, timeoutMessage: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new BiometricSecurityError(timeoutMessage));
    }, timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function sanitizeKeySegment(userId: string | number): string {
  const cleaned = String(userId ?? 'teacher')
    .trim()
    .replace(/[^A-Za-z0-9._-]/g, '_');
  return cleaned || 'teacher';
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array | null {
  const cleaned = hex.trim().toLowerCase();
  if (cleaned.length !== 64 || !/^[0-9a-f]{64}$/.test(cleaned)) {
    return null;
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i += 1) {
    out[i] = parseInt(cleaned.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function utf8Bytes(text: string): Uint8Array {
  return Uint8Array.from(Buffer.from(text, 'utf8'));
}

/**
 * Safely cancels any lingering native Android/iOS lock-screen prompt so the next
 * Time In / Time Out attempt never hangs or returns `app_cancel`.
 */
export async function cancelPhoneLockPrompt(): Promise<void> {
  if (Platform.OS === 'web') return;
  const LocalAuthentication = getLocalAuth();
  if (LocalAuthentication && typeof LocalAuthentication.cancelAuthenticate === 'function') {
    await LocalAuthentication.cancelAuthenticate().catch(() => {});
  }
}

/**
 * Runs LocalAuthentication.authenticateAsync with an Android post-resume deadlock guard
 * and an overall ceiling timer. On some Android phones using PIN/Pattern/Password,
 * ConfirmDeviceCredentialActivity closes and returns to the app without settling the
 * native promise; this guard releases the stuck prompt cleanly instead of spinning forever.
 */
async function authenticateWithDeadlockGuard(
  LocalAuthentication: typeof LocalAuthenticationType,
  options: LocalAuthenticationType.LocalAuthenticationOptions
): Promise<LocalAuthenticationType.LocalAuthenticationResult> {
  return new Promise<LocalAuthenticationType.LocalAuthenticationResult>((resolve) => {
    let settled = false;
    let leftForeground = false;
    let postResumeTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      clearTimeout(overallTimer);
      if (postResumeTimer) {
        clearTimeout(postResumeTimer);
        postResumeTimer = null;
      }
      appStateSub.remove();
    };

    const finish = (result: LocalAuthenticationType.LocalAuthenticationResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const triggerTimeoutRecovery = (errorCode: string) => {
      if (settled) return;
      if (typeof LocalAuthentication.cancelAuthenticate === 'function') {
        void LocalAuthentication.cancelAuthenticate().catch(() => {});
      }
      finish({ success: false, error: errorCode } as LocalAuthenticationType.LocalAuthenticationResult);
    };

    const overallTimer = setTimeout(() => {
      triggerTimeoutRecovery('timeout');
    }, AUTH_OVERALL_TIMEOUT_MS);

    const appStateSub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (settled) return;
      const movedAway =
        Platform.OS === 'android'
          ? nextState === 'background'
          : nextState === 'background' || nextState === 'inactive';
      if (movedAway) {
        leftForeground = true;
        if (postResumeTimer) {
          clearTimeout(postResumeTimer);
          postResumeTimer = null;
        }
      } else if (nextState === 'active' && leftForeground) {
        // User just returned from the OS lock screen; if native callback does not fire within 8s, recover cleanly
        if (postResumeTimer) clearTimeout(postResumeTimer);
        postResumeTimer = setTimeout(() => {
          triggerTimeoutRecovery('lock_screen_stalled');
        }, AUTH_POST_RESUME_TIMEOUT_MS);
      }
    });

    LocalAuthentication.authenticateAsync(options)
      .then((res) => {
        finish(res);
      })
      .catch(() => {
        finish({ success: false, error: 'unknown' } as LocalAuthenticationType.LocalAuthenticationResult);
      });
  });
}

/**
 * Checks the enrolled phone security level using getEnrolledLevelAsync() so phones
 * without a physical fingerprint sensor (PIN / Pattern / Password only) work seamlessly.
 */
export async function checkPhoneLockCapability(): Promise<PhoneLockCapability> {
  if (Platform.OS === 'web') {
    return {
      ready: false,
      hasBiometric: false,
      securityLevel: 0,
      modeLabel: 'Mobile Phone Required',
      methodCode: 'UNSUPPORTED',
      setupMessage:
        'Teacher Time In / Time Out requires the AttendSure mobile app on a phone with a Screen Lock (PIN, Pattern, or Fingerprint).',
    };
  }

  try {
    const LocalAuthentication = getLocalAuth();
    if (!LocalAuthentication || typeof LocalAuthentication.getEnrolledLevelAsync !== 'function') {
      return {
        ready: false,
        hasBiometric: false,
        securityLevel: 0,
        modeLabel: 'Screen Lock Unavailable',
        methodCode: 'NONE',
        setupMessage: NO_LOCK_SETUP_MESSAGE,
      };
    }

    const securityLevel = await withTimeout(
      LocalAuthentication.getEnrolledLevelAsync(),
      ENROLLED_CHECK_TIMEOUT_MS,
      NO_LOCK_SETUP_MESSAGE
    );

    if (securityLevel === LocalAuthentication.SecurityLevel.NONE) {
      return {
        ready: false,
        hasBiometric: false,
        securityLevel,
        modeLabel: 'Screen Lock Not Set',
        methodCode: 'NONE',
        setupMessage: NO_LOCK_SETUP_MESSAGE,
      };
    }

    if (securityLevel >= LocalAuthentication.SecurityLevel.BIOMETRIC_WEAK) {
      return {
        ready: true,
        hasBiometric: true,
        securityLevel,
        modeLabel: 'Fingerprint / Biometric Ready',
        methodCode: 'BIOMETRIC',
        setupMessage: null,
      };
    }

    return {
      ready: true,
      hasBiometric: false,
      securityLevel,
      modeLabel: 'Phone PIN / Pattern Lock Ready',
      methodCode: 'DEVICE_PIN_OR_PATTERN',
      setupMessage: null,
    };
  } catch {
    return {
      ready: false,
      hasBiometric: false,
      securityLevel: 0,
      modeLabel: 'Screen Lock Not Set',
      methodCode: 'NONE',
      setupMessage: NO_LOCK_SETUP_MESSAGE,
    };
  }
}

/**
 * Loads or generates a per-teacher 32-byte Ed25519 private key strictly inside SecureStore.
 * Fails closed if secure device storage is unavailable — never saves private keys in plaintext AsyncStorage.
 */
async function getOrCreateTeacherEd25519PrivateKey(
  userId: string | number
): Promise<Uint8Array> {
  const storeKey = `${ED25519_PRIVATE_KEY_PREFIX}${sanitizeKeySegment(userId)}`;
  const SecureStore = getSecureStore();
  if (!SecureStore) {
    throw new BiometricSecurityError(SECURE_STORAGE_REQUIRED_MESSAGE);
  }

  let existingSecure: string | null = null;
  try {
    existingSecure = await withTimeout(
      SecureStore.getItemAsync(storeKey),
      STORAGE_OP_TIMEOUT_MS,
      SECURE_STORAGE_REQUIRED_MESSAGE
    );
  } catch (err) {
    if (err instanceof BiometricSecurityError) throw err;
    throw new BiometricSecurityError(SECURE_STORAGE_REQUIRED_MESSAGE);
  }

  if (existingSecure) {
    const decoded = hexToBytes(existingSecure);
    if (decoded) {
      // Remove any leftover plaintext copy from older app installs
      await AsyncStorage.removeItem(storeKey).catch(() => {});
      return decoded;
    }
  }

  // One-time upgrade: migrate a legacy AsyncStorage key into SecureStore, or fail closed if SecureStore rejects it.
  const existingLegacy = await AsyncStorage.getItem(storeKey).catch(() => null);
  if (existingLegacy) {
    const decoded = hexToBytes(existingLegacy);
    if (decoded) {
      try {
        await withTimeout(
          SecureStore.setItemAsync(storeKey, existingLegacy, {
            keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
          }),
          STORAGE_OP_TIMEOUT_MS,
          SECURE_STORAGE_REQUIRED_MESSAGE
        );
      } catch (err) {
        if (err instanceof BiometricSecurityError) throw err;
        throw new BiometricSecurityError(SECURE_STORAGE_REQUIRED_MESSAGE);
      }
      await AsyncStorage.removeItem(storeKey).catch(() => {});
      return decoded;
    }
    await AsyncStorage.removeItem(storeKey).catch(() => {});
  }

  let randomSeed: Uint8Array;
  try {
    randomSeed = await withTimeout(
      Crypto.getRandomBytesAsync(32),
      STORAGE_OP_TIMEOUT_MS,
      SECURE_RANDOM_REQUIRED_MESSAGE
    );
  } catch (err) {
    if (err instanceof BiometricSecurityError) throw err;
    throw new BiometricSecurityError(SECURE_RANDOM_REQUIRED_MESSAGE);
  }
  if (!(randomSeed instanceof Uint8Array) || randomSeed.length !== 32) {
    throw new BiometricSecurityError(SECURE_RANDOM_REQUIRED_MESSAGE);
  }

  const seedHex = bytesToHex(randomSeed);
  try {
    await withTimeout(
      SecureStore.setItemAsync(storeKey, seedHex, {
        keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
      }),
      STORAGE_OP_TIMEOUT_MS,
      SECURE_STORAGE_REQUIRED_MESSAGE
    );
  } catch (err) {
    if (err instanceof BiometricSecurityError) throw err;
    throw new BiometricSecurityError(SECURE_STORAGE_REQUIRED_MESSAGE);
  }

  await AsyncStorage.removeItem(storeKey).catch(() => {});
  return randomSeed;
}

function mapAuthErrorToPlainEnglish(errorCode?: string): string {
  switch (errorCode) {
    case 'user_cancel':
    case 'app_cancel':
    case 'system_cancel':
      return 'Verification was cancelled. Tap the button again when you are ready to verify.';
    case 'not_enrolled':
    case 'passcode_not_set':
      return NO_LOCK_SETUP_MESSAGE;
    case 'lockout':
      return 'Too many failed tries. Unlock your phone and try again.';
    case 'lock_screen_stalled':
      return LOCK_SCREEN_STALLED_MESSAGE;
    case 'timeout':
      return 'Verification timed out. Tap the button and confirm your phone lock again.';
    default:
      return 'Identity verification did not succeed. Please confirm your phone fingerprint, PIN, or pattern and try again.';
  }
}

/**
 * Verifies the teacher using their phone's built-in Fingerprint/Face OR Screen Lock
 * (PIN / Pattern / Password), then signs `userId:deviceId:timestampMs:action[:nonce]`
 * with the phone's SecureStore Ed25519 private key using school server time.
 */
export async function verifyTeacherBiometricProof(
  userId: string | number,
  action: CheckInProofAction,
  serverChallengeNonce?: string | null,
  serverNowMs?: number | null
): Promise<BiometricProofResult> {
  if (Platform.OS === 'web') {
    return {
      ok: false,
      error:
        'Teacher Time In / Time Out requires the AttendSure mobile app on a phone with a Screen Lock (PIN, Pattern, or Fingerprint).',
    };
  }

  try {
    const LocalAuthentication = getLocalAuth();
    if (!LocalAuthentication || typeof LocalAuthentication.getEnrolledLevelAsync !== 'function') {
      return {
        ok: false,
        error: NO_LOCK_SETUP_MESSAGE,
      };
    }

    const securityLevel = await withTimeout(
      LocalAuthentication.getEnrolledLevelAsync(),
      ENROLLED_CHECK_TIMEOUT_MS,
      NO_LOCK_SETUP_MESSAGE
    );

    if (securityLevel === LocalAuthentication.SecurityLevel.NONE) {
      return {
        ok: false,
        error: NO_LOCK_SETUP_MESSAGE,
      };
    }

    const biometricMethod: 'BIOMETRIC' | 'DEVICE_PIN_OR_PATTERN' =
      securityLevel >= LocalAuthentication.SecurityLevel.BIOMETRIC_WEAK
        ? 'BIOMETRIC'
        : 'DEVICE_PIN_OR_PATTERN';

    const authResult = await authenticateWithDeadlockGuard(LocalAuthentication, {
      promptMessage:
        action === 'TIME_OUT'
          ? 'Verify your identity to Time Out'
          : 'Verify your identity to Time In',
      disableDeviceFallback: false,
    });

    if (!authResult.success) {
      return {
        ok: false,
        error: mapAuthErrorToPlainEnglish(authResult.error),
      };
    }

    const [privateKeyBytes, deviceUuid] = await Promise.all([
      getOrCreateTeacherEd25519PrivateKey(userId),
      withTimeout(
        getOrCreateDeviceUuid(),
        STORAGE_OP_TIMEOUT_MS,
        'Could not read your phone ID in time. Please restart AttendSure and try again.'
      ),
    ]);

    const publicKeyBytes = ed25519.getPublicKey(privateKeyBytes);
    const publicKeyHex = bytesToHex(publicKeyBytes);
    const keyId = bytesToHex(sha256(publicKeyBytes));

    // Sign using server-synchronized epoch time so drifted phone clocks never expire the 2-minute window
    const timestampMs =
      typeof serverNowMs === 'number' && Number.isFinite(serverNowMs) && serverNowMs > 0
        ? Math.round(serverNowMs)
        : Math.round(getServerNowMs());
    const cleanUserId = String(userId ?? '').trim();
    const cleanAction = String(action).trim().toUpperCase();
    const cleanNonce = String(serverChallengeNonce || '').trim();

    const messageParts = [cleanUserId, deviceUuid, String(timestampMs), cleanAction];
    if (cleanNonce) {
      messageParts.push(cleanNonce);
    }
    const canonicalMessage = messageParts.join(':');
    const signatureBytes = ed25519.sign(utf8Bytes(canonicalMessage), privateKeyBytes);
    const signatureHex = bytesToHex(signatureBytes);

    return {
      ok: true,
      biometricMethod,
      keyId,
      publicKeyHex,
      keyAlgorithm: 'ED25519',
      signatureHex,
      nonce: cleanNonce || undefined,
      proofHash: signatureHex.slice(0, 64),
      timestampMs,
    };
  } catch (err: unknown) {
    if (err instanceof BiometricSecurityError && err.message) {
      return {
        ok: false,
        error: err.message,
      };
    }
    return {
      ok: false,
      error: NO_LOCK_SETUP_MESSAGE,
    };
  }
}
