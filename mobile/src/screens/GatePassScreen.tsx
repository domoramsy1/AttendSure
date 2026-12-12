// AttendSure Mobile - Gate Pass Screen
// File: D:\AttendSure\mobile\src\screens\GatePassScreen.tsx

/**
 * AttendSure Mobile - Authorized Exit Passes & Official Locator Slips (100% Web Parity)
 * File: mobile/src/screens/GatePassScreen.tsx
 *
 * Sub-modules under `mobile/src/components/gatepass/`:
 * - `gatePassShared.ts`: types, constants, and file/status helpers
 * - `GatePassIssueModal.tsx`: create/edit pass form and proof picker modal
 * - `GatePassDetailModal.tsx`: QR pass slip details and lifecycle actions modal
 */

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  RefreshControl,
  TextInput,
  ActivityIndicator,
  Platform,
  Linking,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import { apiClient } from '../api/client';
import { ENDPOINTS } from '../api/endpoints';
import { useAuth } from '../context/AuthContext';
import { useThemeMode } from '../context/ThemeContext';
import {
  cleanText,
  getFriendlyErrorMessage,
  isSafeUrl,
  type ThemePalette,
} from '../constants/theme';
import { canApproveOrCancelLocatorSlip, canIssueStudentExitPass } from '../utils/permissions';
import { formatDateTime12h, formatTime12h, getManilaDateString, getServerNow, getServerNowMs } from '../utils/formatters';
import { confirmAction, isCanceledError, resolveMediaUrl, showNotice } from '../utils/helpers';
import { getServerBaseUrl } from '../services/configService';
import { dbGetCachedJson, dbSetCachedJson } from '../services/offlineDb';
import ChipRow from '../components/common/ChipRow';
import MobileExportBar from '../components/common/MobileExportBar';
import {
  exportMobileStructuredDocument,
  type CanonicalExportFormat,
} from '../utils/mobileExport';
import GatePassIssueModal from '../components/gatepass/GatePassIssueModal';
import GatePassDetailModal from '../components/gatepass/GatePassDetailModal';
import {
  ALLOWED_PROOF_EXTENSIONS,
  ALLOWED_PROOF_MIMES,
  MAX_PROOF_BYTES,
  PASSES_CACHE_KEY,
  STATUS_FILTER_OPTIONS,
  STUDENT_PASS_TYPES,
  TEACHER_PASS_TYPES,
  estimateBase64Bytes,
  formatPassStatusLabel,
  getLowerExtension,
  isPdfReference,
  readFileAsDataUrlWeb,
  type ExitPassItem,
  type GatePassFormState,
  type PendingProofSelection,
  type StudentChoice,
  type TeacherChoice,
} from '../components/gatepass/gatePassShared';

export type { ExitPassItem } from '../components/gatepass/gatePassShared';

interface GatePassScreenProps {
  onBack?: () => void;
}

export const GatePassScreen: React.FC<GatePassScreenProps> = ({ onBack }) => {
  const { user } = useAuth();
  const { palette, fonts } = useThemeMode();
  const styles = useMemo(() => createStyles(palette, fonts), [palette, fonts]);

  const isLeader = canApproveOrCancelLocatorSlip(user);
  const allowStudentPass = canIssueStudentExitPass(user);

  const [passes, setPasses] = useState<ExitPassItem[]>([]);
  const [studentChoices, setStudentChoices] = useState<StudentChoice[]>([]);
  const [teacherChoices, setTeacherChoices] = useState<TeacherChoice[]>([]);
  const [serverBase, setServerBase] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const [selectedPass, setSelectedPass] = useState<ExitPassItem | null>(null);
  const [showIssueModal, setShowIssueModal] = useState(false);
  const [editingPass, setEditingPass] = useState<ExitPassItem | null>(null);
  const [passScope, setPassScope] = useState<'STUDENT' | 'TEACHER'>(
    allowStudentPass ? 'STUDENT' : 'TEACHER'
  );
  const [studentPickerSearch, setStudentPickerSearch] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [pickingProof, setPickingProof] = useState(false);
  const [exportingPassesFmt, setExportingPassesFmt] = useState<string | null>(null);

  const [pendingProof, setPendingProof] = useState<PendingProofSelection | null>(null);
  const [existingProofUrl, setExistingProofUrl] = useState<string | null>(null);
  const [clearExistingProof, setClearExistingProof] = useState<boolean>(false);

  const [form, setForm] = useState<GatePassFormState>({
    student_id: '',
    teacher_id: user?.teacher_id ? String(user.teacher_id) : '',
    pass_type: STUDENT_PASS_TYPES[0],
    destination: '',
    reason: '',
    duration_hours: '2',
  });

  const isMountedRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);

  const passesCacheKey = `${PASSES_CACHE_KEY}_${user?.id ?? 'anon'}`;

  const fetchPasses = useCallback(
    async (silent = false) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      if (!silent) {
        if (isMountedRef.current) setLoading(true);
        try {
          const userScope = `user:${user?.id ?? 'anon'}`;
          const [cached, sqliteCached, base] = await Promise.all([
            AsyncStorage.getItem(passesCacheKey),
            dbGetCachedJson<{ results?: ExitPassItem[] } | ExitPassItem[]>('exit_passes', userScope).catch(
              () => null
            ),
            getServerBaseUrl(),
          ]);
          if (isMountedRef.current && !controller.signal.aborted) {
            if (base) setServerBase(base);
            if (cached) {
              const parsed = JSON.parse(cached);
              if (Array.isArray(parsed)) setPasses(parsed);
            } else if (sqliteCached?.data) {
              const rawSql = sqliteCached.data;
              const sqlList = Array.isArray(rawSql)
                ? rawSql
                : Array.isArray(rawSql?.results)
                  ? rawSql.results
                  : [];
              if (sqlList.length > 0) setPasses(sqlList);
            }
          }
        } catch {}
      }

      try {
        const [passRes, stuRes, teaRes] = await Promise.allSettled([
          apiClient.get<{ results?: ExitPassItem[] } | ExitPassItem[]>(ENDPOINTS.EXIT_PASSES, {
            params: { page_size: 200 },
            signal: controller.signal,
          }),
          allowStudentPass
            ? apiClient.get(ENDPOINTS.STUDENT_DROPDOWN, { signal: controller.signal })
            : Promise.resolve({ data: [] }),
          isLeader
            ? apiClient.get(ENDPOINTS.TEACHERS_DROPDOWN, { signal: controller.signal })
            : Promise.resolve({ data: [] }),
        ]);

        if (!isMountedRef.current || controller.signal.aborted) return;

        if (passRes.status === 'fulfilled' && passRes.value?.data) {
          const data = passRes.value.data;
          const list = Array.isArray(data)
            ? data
            : Array.isArray(data?.results)
              ? data.results
              : [];
          setPasses(list);
          AsyncStorage.setItem(passesCacheKey, JSON.stringify(list)).catch(() => {});
          if (user?.id) {
            void dbSetCachedJson('exit_passes', `user:${user.id}`, list);
          }
        }

        if (stuRes.status === 'fulfilled' && stuRes.value?.data) {
          const raw = stuRes.value.data;
          const list = Array.isArray(raw) ? raw : Array.isArray(raw?.results) ? raw.results : [];
          setStudentChoices(list);
        }

        if (teaRes.status === 'fulfilled' && teaRes.value?.data) {
          const raw = teaRes.value.data;
          const list = Array.isArray(raw) ? raw : Array.isArray(raw?.results) ? raw.results : [];
          setTeacherChoices(list);
        }
      } catch (err: unknown) {
        if (!isMountedRef.current || isCanceledError(err)) return;
        if (!silent) {
          showNotice('Notice', getFriendlyErrorMessage(err, 'Could not load exit passes right now.'));
        }
      } finally {
        if (isMountedRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [allowStudentPass, isLeader, passesCacheKey]
  );

  useEffect(() => {
    isMountedRef.current = true;
    void fetchPasses(false);
    return () => {
      isMountedRef.current = false;
      abortRef.current?.abort();
    };
  }, [fetchPasses]);

  const filteredPasses = useMemo(() => {
    const q = cleanText(searchQuery, 80).toLowerCase();
    return passes.filter((p) => {
      const matchesStatus = statusFilter === 'ALL' || p.pass_status === statusFilter;
      const hay = `${p.pass_number || ''} ${p.person_name || ''} ${p.pass_type || ''} ${p.destination || ''} ${p.reason || ''}`.toLowerCase();
      return matchesStatus && (!q || hay.includes(q));
    });
  }, [passes, statusFilter, searchQuery]);

  const filteredStudentChoices = useMemo(() => {
    const q = studentPickerSearch.trim().toLowerCase();
    if (!q) return studentChoices.slice(0, 30);
    return studentChoices
      .filter((s) => `${s.full_name} ${s.lrn} ${s.section_name || ''}`.toLowerCase().includes(q))
      .slice(0, 30);
  }, [studentChoices, studentPickerSearch]);

  const openCreateModal = () => {
    const nextScope: 'STUDENT' | 'TEACHER' = allowStudentPass ? 'STUDENT' : 'TEACHER';
    setEditingPass(null);
    setPassScope(nextScope);
    setStudentPickerSearch('');
    setPendingProof(null);
    setExistingProofUrl(null);
    setClearExistingProof(false);
    setForm({
      student_id: '',
      teacher_id: user?.teacher_id ? String(user.teacher_id) : '',
      pass_type: nextScope === 'STUDENT' ? STUDENT_PASS_TYPES[0] : TEACHER_PASS_TYPES[0],
      destination: '',
      reason: '',
      duration_hours: '2',
    });
    setShowIssueModal(true);
  };

  const openEditModal = (pass: ExitPassItem) => {
    setEditingPass(pass);
    setPassScope(pass.pass_scope);
    setStudentPickerSearch('');
    setPendingProof(null);
    setExistingProofUrl(pass.attachment_url || pass.attachment || null);
    setClearExistingProof(false);
    const issuedMs = pass.issued_at ? new Date(pass.issued_at).getTime() : NaN;
    const validMs = pass.valid_until ? new Date(pass.valid_until).getTime() : NaN;
    const diffHours =
      Number.isFinite(issuedMs) && Number.isFinite(validMs) && validMs > issuedMs
        ? Math.round((validMs - issuedMs) / 3600000)
        : 2;
    setForm({
      student_id: pass.student ? String(pass.student) : '',
      teacher_id: pass.teacher ? String(pass.teacher) : '',
      pass_type:
        pass.pass_type ||
        (pass.pass_scope === 'STUDENT' ? STUDENT_PASS_TYPES[0] : TEACHER_PASS_TYPES[0]),
      destination: pass.destination || '',
      reason: pass.reason || '',
      duration_hours: String(Math.max(1, Math.min(12, diffHours || 2))),
    });
    setSelectedPass(null);
    setShowIssueModal(true);
  };

  const handleOpenExternalDocument = async (rawUrl: string | null) => {
    const safe = resolveMediaUrl(rawUrl, serverBase);
    if (!safe || !isSafeUrl(safe)) {
      showNotice('Cannot Open File', 'This attachment link is missing or invalid.');
      return;
    }
    try {
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.open(safe, '_blank', 'noopener,noreferrer');
        return;
      }
      const supported = await Linking.canOpenURL(safe);
      if (supported) {
        await Linking.openURL(safe);
      } else {
        showNotice('No Viewer Available', 'Install a PDF or document viewer app on your phone to open this file.');
      }
    } catch {
      showNotice('Open Failed', 'Could not open this document right now.');
    }
  };

  const handlePickProofFromCamera = async () => {
    if (pickingProof || submitting) return;
    if (Platform.OS === 'web') {
      await handlePickProofDocument();
      return;
    }
    setPickingProof(true);
    try {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        showNotice(
          'Camera Permission Needed',
          'Allow camera access in your phone settings to photograph the hardcopy excuse letter.'
        );
        return;
      }
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        quality: 0.78,
        base64: true,
        cameraType: ImagePicker.CameraType.back,
      });
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      if (typeof asset.fileSize === 'number' && asset.fileSize > MAX_PROOF_BYTES) {
        showNotice('File Too Large', 'Please attach a photo smaller than 2 MB.');
        return;
      }
      if (!asset.base64 || estimateBase64Bytes(asset.base64) > MAX_PROOF_BYTES) {
        showNotice('File Too Large', 'Captured photo exceeded 2 MB. Please retake closer or clearer.');
        return;
      }
      const mime =
        asset.mimeType && ALLOWED_PROOF_MIMES.has(asset.mimeType.toLowerCase())
          ? asset.mimeType.toLowerCase()
          : 'image/jpeg';
      const dataUrl = `data:${mime};base64,${asset.base64}`;
      setPendingProof({
        kind: 'image',
        name: asset.fileName || 'excuse_letter_photo.jpg',
        mimeType: mime,
        sizeBytes: asset.fileSize ?? estimateBase64Bytes(asset.base64),
        dataUrl,
        nativeUri: asset.uri,
      });
      setClearExistingProof(false);
    } catch {
      showNotice('Camera Error', 'Could not take a photo right now. Please try again.');
    } finally {
      setPickingProof(false);
    }
  };

  const handlePickProofFromGallery = async () => {
    if (pickingProof || submitting) return;
    if (Platform.OS === 'web') {
      await handlePickProofDocument();
      return;
    }
    setPickingProof(true);
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        showNotice(
          'Photo Library Permission Needed',
          'Allow photo library access in your phone settings to pick a proof image.'
        );
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.8,
        base64: true,
      });
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      if (typeof asset.fileSize === 'number' && asset.fileSize > MAX_PROOF_BYTES) {
        showNotice('File Too Large', 'Please choose an image smaller than 2 MB.');
        return;
      }
      if (!asset.base64 || estimateBase64Bytes(asset.base64) > MAX_PROOF_BYTES) {
        showNotice('File Too Large', 'Please choose a smaller image (under 2 MB).');
        return;
      }
      const mime =
        asset.mimeType && ALLOWED_PROOF_MIMES.has(asset.mimeType.toLowerCase())
          ? asset.mimeType.toLowerCase()
          : 'image/jpeg';
      const dataUrl = `data:${mime};base64,${asset.base64}`;
      setPendingProof({
        kind: 'image',
        name: asset.fileName || 'proof_image.jpg',
        mimeType: mime,
        sizeBytes: asset.fileSize ?? estimateBase64Bytes(asset.base64),
        dataUrl,
        nativeUri: asset.uri,
      });
      setClearExistingProof(false);
    } catch {
      showNotice('Gallery Error', 'Could not open your photo gallery right now.');
    } finally {
      setPickingProof(false);
    }
  };

  const handlePickProofDocument = async () => {
    if (pickingProof || submitting) return;
    setPickingProof(true);
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets?.[0]) return;
      const doc = result.assets[0];
      const ext = getLowerExtension(doc.name || doc.uri);
      const cleanMime = String(doc.mimeType || '').trim().toLowerCase();
      const mimeAllowed = cleanMime ? ALLOWED_PROOF_MIMES.has(cleanMime) : false;
      const extAllowed = ext ? ALLOWED_PROOF_EXTENSIONS.has(ext) : false;

      if (!mimeAllowed && !extAllowed) {
        showNotice('Unsupported File', 'Please select a PDF, JPG, PNG, or WebP file.');
        return;
      }
      if (typeof doc.size === 'number' && doc.size > MAX_PROOF_BYTES) {
        showNotice('File Too Large', 'Please choose a document or image smaller than 2 MB.');
        return;
      }

      const isPdf = cleanMime === 'application/pdf' || ext === '.pdf';
      const resolvedMime = isPdf
        ? 'application/pdf'
        : cleanMime || (ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg');

      if (Platform.OS === 'web' && doc.file) {
        const dataUrl = await readFileAsDataUrlWeb(doc.file);
        setPendingProof({
          kind: isPdf ? 'pdf' : 'image',
          name: doc.name || (isPdf ? 'excuse_letter.pdf' : 'proof_image.jpg'),
          mimeType: resolvedMime,
          sizeBytes: doc.size ?? doc.file.size,
          dataUrl: isPdf ? undefined : dataUrl,
          webFile: doc.file,
        });
      } else {
        setPendingProof({
          kind: isPdf ? 'pdf' : 'image',
          name: doc.name || (isPdf ? 'excuse_letter.pdf' : 'proof_image.jpg'),
          mimeType: resolvedMime,
          sizeBytes: doc.size,
          dataUrl: !isPdf && doc.base64 ? `data:${resolvedMime};base64,${doc.base64}` : undefined,
          nativeUri: doc.uri,
        });
      }
      setClearExistingProof(false);
    } catch {
      showNotice('File Picker Error', 'Could not open your file picker right now. Please try again.');
    } finally {
      setPickingProof(false);
    }
  };

  const handleRemoveProofSelection = () => {
    setPendingProof(null);
    setExistingProofUrl(null);
    setClearExistingProof(true);
  };

  const handleIssueSubmit = async () => {
    if (submitting) return;
    let parsedStudentId: number | null = null;
    if (!editingPass && passScope === 'STUDENT') {
      const cleanId = cleanText(form.student_id, 12);
      parsedStudentId = Number.parseInt(cleanId, 10);
      if (!cleanId || !Number.isFinite(parsedStudentId) || parsedStudentId <= 0) {
        showNotice('Required', 'Please select a student from the list.');
        return;
      }
    }
    if (!editingPass && passScope === 'TEACHER' && isLeader) {
      const selectedTid = Number.parseInt(cleanText(form.teacher_id, 12), 10);
      const fallbackTid = user?.teacher_id ? Number(user.teacher_id) : NaN;
      if (!Number.isFinite(selectedTid) && !Number.isFinite(fallbackTid)) {
        showNotice('Required', 'Please select an active teacher from the list.');
        return;
      }
    }

    const cleanedDest = cleanText(form.destination, 160);
    const cleanedReason = cleanText(form.reason, 300);
    if (!cleanedDest || !cleanedReason) {
      showNotice('Required', 'Please enter both destination and reason.');
      return;
    }

    const parsedHours = Number.parseInt(cleanText(form.duration_hours, 2), 10);
    const hours = Math.max(1, Math.min(12, Number.isFinite(parsedHours) ? parsedHours : 2));
    const issuedMs =
      editingPass && editingPass.issued_at ? new Date(editingPass.issued_at).getTime() : NaN;
    const nowMs = getServerNowMs();
    const baseMs =
      editingPass && Number.isFinite(issuedMs) ? Math.max(issuedMs, nowMs) : nowMs;
    const expiry = new Date(baseMs + hours * 3600000);

    setSubmitting(true);
    try {
      const needsMultipart = Boolean(
        pendingProof && (pendingProof.kind === 'pdf' || !pendingProof.dataUrl)
      );

      let requestBody: FormData | Record<string, string | number | boolean | null>;
      if (needsMultipart && pendingProof) {
        const fd = new FormData();
        fd.append('pass_scope', passScope);
        fd.append('pass_type', cleanText(form.pass_type, 80));
        fd.append('destination', cleanedDest);
        fd.append('reason', cleanedReason);
        fd.append('valid_until', expiry.toISOString());
        if (!editingPass) {
          if (passScope === 'STUDENT' && parsedStudentId !== null) {
            fd.append('student_id', String(parsedStudentId));
          } else if (form.teacher_id) {
            fd.append('teacher_id', String(Number(form.teacher_id)));
          } else if (user?.teacher_id) {
            fd.append('teacher_id', String(Number(user.teacher_id)));
          }
        }
        if (Platform.OS === 'web' && pendingProof.webFile) {
          fd.append('attachment', pendingProof.webFile, pendingProof.name);
        } else if (pendingProof.nativeUri) {
          fd.append('attachment', {
            uri: pendingProof.nativeUri,
            name: pendingProof.name,
            type: pendingProof.mimeType,
          } as unknown as Blob);
        }
        requestBody = fd;
      } else {
        const payload: Record<string, string | number | boolean | null> = {
          pass_scope: passScope,
          pass_type: cleanText(form.pass_type, 80),
          destination: cleanedDest,
          reason: cleanedReason,
          valid_until: expiry.toISOString(),
        };
        if (!editingPass) {
          if (passScope === 'STUDENT' && parsedStudentId !== null) {
            payload.student_id = parsedStudentId;
          } else if (form.teacher_id) {
            payload.teacher_id = Number(form.teacher_id);
          } else if (user?.teacher_id) {
            payload.teacher_id = Number(user.teacher_id);
          }
        }
        if (pendingProof?.dataUrl) {
          payload.attachment = pendingProof.dataUrl;
        } else if (editingPass && clearExistingProof) {
          payload.clear_proof = true;
        }
        requestBody = payload;
      }

      if (editingPass) {
        await apiClient.patch(
          `${ENDPOINTS.EXIT_PASSES}${encodeURIComponent(String(editingPass.id))}/`,
          requestBody,
          { timeout: needsMultipart ? 20000 : 12000 }
        );
        showNotice('Updated', `Exit pass ${editingPass.pass_number} updated.`);
      } else {
        const res = await apiClient.post<ExitPassItem>(ENDPOINTS.EXIT_PASSES, requestBody, {
          timeout: needsMultipart ? 20000 : 12000,
        });
        const isPending = res.data?.pass_status === 'PENDING_APPROVAL';
        showNotice(
          isPending ? 'Request Submitted' : 'Exit Pass Issued',
          isPending
            ? 'Your Official Locator Slip has been submitted and is waiting for school leader approval.'
            : 'The authorized exit pass is now active.'
        );
      }

      if (!isMountedRef.current) return;
      setShowIssueModal(false);
      setEditingPass(null);
      setPendingProof(null);
      setExistingProofUrl(null);
      setClearExistingProof(false);
      void fetchPasses(true);
    } catch (err: unknown) {
      if (!isMountedRef.current) return;
      showNotice('Could Not Save Pass', getFriendlyErrorMessage(err, 'Unable to save exit pass.'));
    } finally {
      if (isMountedRef.current) setSubmitting(false);
    }
  };

  const handleMarkReturned = async (pass: ExitPassItem) => {
    if (actionBusy) return;
    setActionBusy(true);
    try {
      await apiClient.post(
        `${ENDPOINTS.EXIT_PASSES}${encodeURIComponent(String(pass.id))}/mark-returned/`
      );
      if (!isMountedRef.current) return;
      showNotice('Returned', 'Return to campus has been recorded.');
      setSelectedPass(null);
      void fetchPasses(true);
    } catch (err: unknown) {
      if (isMountedRef.current) {
        showNotice('Error', getFriendlyErrorMessage(err, 'Could not mark pass as returned.'));
      }
    } finally {
      if (isMountedRef.current) setActionBusy(false);
    }
  };

  const handleApprovePass = async (pass: ExitPassItem) => {
    if (actionBusy || !isLeader) return;
    setActionBusy(true);
    try {
      await apiClient.post(
        `${ENDPOINTS.EXIT_PASSES}${encodeURIComponent(String(pass.id))}/approve/`
      );
      if (!isMountedRef.current) return;
      showNotice('Approved', `Official Locator Slip ${pass.pass_number} is now active.`);
      setSelectedPass(null);
      void fetchPasses(true);
    } catch (err: unknown) {
      if (isMountedRef.current) {
        showNotice('Error', getFriendlyErrorMessage(err, 'Could not approve this locator slip.'));
      }
    } finally {
      if (isMountedRef.current) setActionBusy(false);
    }
  };

  const handleCancelPass = async (pass: ExitPassItem) => {
    if (actionBusy) return;
    setActionBusy(true);
    try {
      await apiClient.post(
        `${ENDPOINTS.EXIT_PASSES}${encodeURIComponent(String(pass.id))}/cancel/`
      );
      if (!isMountedRef.current) return;
      showNotice('Cancelled', `Pass ${pass.pass_number} has been cancelled.`);
      setSelectedPass(null);
      void fetchPasses(true);
    } catch (err: unknown) {
      if (isMountedRef.current) {
        showNotice('Error', getFriendlyErrorMessage(err, 'Could not cancel this pass.'));
      }
    } finally {
      if (isMountedRef.current) setActionBusy(false);
    }
  };

  const handleDeletePass = (pass: ExitPassItem) => {
    const run = async () => {
      setActionBusy(true);
      try {
        await apiClient.delete(`${ENDPOINTS.EXIT_PASSES}${encodeURIComponent(String(pass.id))}/`);
        if (!isMountedRef.current) return;
        showNotice('Deleted', `Exit pass ${pass.pass_number} removed.`);
        setSelectedPass(null);
        void fetchPasses(true);
      } catch (err: unknown) {
        if (isMountedRef.current) {
          showNotice('Delete Failed', getFriendlyErrorMessage(err, 'Could not delete pass.'));
        }
      } finally {
        if (isMountedRef.current) setActionBusy(false);
      }
    };
    confirmAction('Delete Pass', `Delete exit pass ${pass.pass_number}?`, 'Delete', () => void run());
  };

  const getStatusStyle = (st: ExitPassItem['pass_status']) => {
    if (st === 'PENDING_APPROVAL') return { bg: palette.warningLight, text: palette.warning };
    if (st === 'ACTIVE') return { bg: palette.successLight, text: palette.success };
    if (st === 'OVERDUE') return { bg: palette.dangerLight, text: palette.danger };
    if (st === 'RETURNED') return { bg: palette.infoLight, text: palette.info };
    return { bg: palette.surfaceSubtle, text: palette.textMuted };
  };

  const resolvedExistingProof = !clearExistingProof
    ? resolveMediaUrl(existingProofUrl, serverBase)
    : null;

  const handleExportPassesLog = async (fmt: CanonicalExportFormat | 'print') => {
    if (filteredPasses.length === 0 || exportingPassesFmt) return;
    setExportingPassesFmt(fmt);
    try {
      const today = getManilaDateString(getServerNow());
      await exportMobileStructuredDocument({
        format: fmt,
        baseFilename: `AttendSure_Exit_Passes_${statusFilter.toLowerCase()}_${today}`,
        title: 'Official Campus Exit & Travel Passes Log',
        subtitle: `Filter: ${statusFilter} | Records: ${filteredPasses.length}`,
        headers: [
          'Pass #',
          'Scope',
          'Bearer Name',
          'Category',
          'Destination',
          'Reason',
          'Issued By',
          'Valid Until',
          'Status',
        ],
        rows: filteredPasses.map((p) => [
          p.pass_number,
          p.pass_scope,
          p.person_name || '—',
          p.pass_type || '—',
          p.destination || '—',
          p.reason || '—',
          p.issued_by_name || 'School Staff',
          formatDateTime12h(p.valid_until),
          formatPassStatusLabel(p.pass_status),
        ]),
        jsonPayload: filteredPasses,
        landscape: true,
      });
    } catch (err: unknown) {
      showNotice('Export Failed', getFriendlyErrorMessage(err, 'Could not export the exit passes log.'));
    } finally {
      if (isMountedRef.current) setExportingPassesFmt(null);
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          {onBack && (
            <TouchableOpacity style={styles.backBtn} onPress={onBack} accessibilityLabel="Go back">
              <Ionicons name="arrow-back" size={20} color={palette.primary} />
            </TouchableOpacity>
          )}
          <View>
            <Text style={styles.headerTitle}>Authorized Exit Passes</Text>
            <Text style={styles.headerSubtitle}>Student Exit Passes &amp; Teacher Locator Slips</Text>
          </View>
        </View>

        <TouchableOpacity style={styles.newBtn} onPress={openCreateModal}>
          <Ionicons name="add" size={16} color={palette.onPrimary} />
          <Text style={styles.newBtnText}>{allowStudentPass ? 'New Pass' : 'Locator Slip'}</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.searchBox}>
        <Ionicons name="search" size={16} color={palette.textMuted} />
        <TextInput
          style={styles.searchInput}
          placeholder="Search pass number, name, destination..."
          placeholderTextColor={palette.textMuted}
          value={searchQuery}
          onChangeText={setSearchQuery}
          maxLength={80}
        />
        {searchQuery.length > 0 && (
          <TouchableOpacity onPress={() => setSearchQuery('')}>
            <Ionicons name="close-circle" size={16} color={palette.textMuted} />
          </TouchableOpacity>
        )}
      </View>

      <View style={styles.filterRow}>
        <ChipRow
          options={STATUS_FILTER_OPTIONS.map((opt) => ({
            key: opt.key,
            label: opt.label,
          }))}
          selected={statusFilter}
          onSelect={setStatusFilter}
        />
      </View>

      {!loading && filteredPasses.length > 0 && (
        <View style={{ paddingHorizontal: 14, paddingBottom: 8 }}>
          <MobileExportBar
            compact
            fullWidth
            onExport={(fmt) => void handleExportPassesLog(fmt)}
            onPrint={() => void handleExportPassesLog('print')}
            loadingFormat={exportingPassesFmt}
            exportLabel="Download Exit Passes Log"
            printLabel="Print"
          />
        </View>
      )}

      {loading && passes.length === 0 ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="small" color={palette.primary} />
          <Text style={styles.centerText}>Loading exit passes...</Text>
        </View>
      ) : (
        <FlatList
          style={styles.listFlex}
          data={filteredPasses}
          keyExtractor={(item) => String(item.id)}
          initialNumToRender={12}
          maxToRenderPerBatch={10}
          windowSize={7}
          removeClippedSubviews={Platform.OS === 'android'}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                void fetchPasses(true);
              }}
              colors={[palette.primary]}
              tintColor={palette.primary}
            />
          }
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <Ionicons name="document-text-outline" size={38} color={palette.textMuted} />
              <Text style={styles.emptyTitle}>No exit passes here right now</Text>
              <Text style={styles.emptySub}>
                Tap &ldquo;{allowStudentPass ? 'New Pass' : 'Locator Slip'}&rdquo; at the top right to issue an approved campus exit or travel slip.
              </Text>
            </View>
          }
          renderItem={({ item }) => {
            const pillColors = getStatusStyle(item.pass_status);
            const hasProof = Boolean(item.attachment_url || item.attachment);
            return (
              <TouchableOpacity
                style={styles.card}
                activeOpacity={0.75}
                onPress={() => setSelectedPass(item)}
              >
                <View style={styles.cardTop}>
                  <View style={{ flex: 1, marginRight: 8 }}>
                    <Text style={styles.passCode}>{item.pass_number}</Text>
                    <Text style={styles.holderType}>
                      {item.pass_scope === 'TEACHER' ? 'TEACHER LOCATOR SLIP' : 'STUDENT EXIT PASS'}
                      {item.pass_type ? ` • ${item.pass_type}` : ''}
                    </Text>
                  </View>
                  <View style={[styles.statusPill, { backgroundColor: pillColors.bg }]}>
                    <Text style={[styles.statusPillText, { color: pillColors.text }]}>
                      {formatPassStatusLabel(item.pass_status)}
                    </Text>
                  </View>
                </View>

                <Text style={styles.holderName}>{item.person_name || 'Pass Holder'}</Text>
                <Text style={styles.reasonText} numberOfLines={2}>
                  {item.destination} — {item.reason}
                </Text>

                <View style={styles.cardBottom}>
                  <Text style={styles.dateText}>Valid until: {formatTime12h(item.valid_until)}</Text>
                  <Text style={styles.cardAction}>
                    {hasProof
                      ? isPdfReference(item.attachment_url || item.attachment)
                        ? 'PDF Proof • '
                        : 'Photo Proof • '
                      : ''}
                    View Pass &gt;
                  </Text>
                </View>
              </TouchableOpacity>
            );
          }}
        />
      )}

      <GatePassIssueModal
        visible={showIssueModal}
        onClose={() => setShowIssueModal(false)}
        editingPass={editingPass}
        allowStudentPass={allowStudentPass}
        isLeader={isLeader}
        passScope={passScope}
        onChangePassScope={(nextScope) => {
          setPassScope(nextScope);
          setForm((p) => ({
            ...p,
            pass_type: nextScope === 'STUDENT' ? STUDENT_PASS_TYPES[0] : TEACHER_PASS_TYPES[0],
          }));
        }}
        form={form}
        setForm={setForm}
        studentPickerSearch={studentPickerSearch}
        setStudentPickerSearch={setStudentPickerSearch}
        filteredStudentChoices={filteredStudentChoices}
        teacherChoices={teacherChoices}
        pendingProof={pendingProof}
        resolvedExistingProof={resolvedExistingProof}
        pickingProof={pickingProof}
        submitting={submitting}
        onPickFromCamera={() => void handlePickProofFromCamera()}
        onPickFromGallery={() => void handlePickProofFromGallery()}
        onPickDocument={() => void handlePickProofDocument()}
        onRemoveProof={handleRemoveProofSelection}
        onOpenExternalDocument={(url) => void handleOpenExternalDocument(url)}
        onSubmit={() => void handleIssueSubmit()}
      />

      <GatePassDetailModal
        selectedPass={selectedPass}
        onClose={() => setSelectedPass(null)}
        serverBase={serverBase}
        currentUserId={user?.id}
        currentTeacherId={user?.teacher_id ?? null}
        isSuperuser={Boolean(user?.is_superuser)}
        isLeader={isLeader}
        allowStudentPass={allowStudentPass}
        actionBusy={actionBusy}
        onOpenExternalDocument={(url) => void handleOpenExternalDocument(url)}
        onMarkReturned={(pass) => void handleMarkReturned(pass)}
        onApprove={(pass) => void handleApprovePass(pass)}
        onEdit={openEditModal}
        onCancel={(pass) => void handleCancelPass(pass)}
        onDelete={handleDeletePass}
      />
    </SafeAreaView>
  );
};

const createStyles = (palette: ThemePalette, fonts: ReturnType<typeof useThemeMode>['fonts']) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: palette.background },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 14,
      paddingVertical: 10,
      backgroundColor: palette.surface,
      borderBottomWidth: 1,
      borderBottomColor: palette.border,
    },
    headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
    backBtn: {
      width: 34,
      height: 34,
      borderRadius: 17,
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    headerTitle: { fontSize: fonts.lg, fontWeight: fonts.weight.extrabold, color: palette.textPrimary },
    headerSubtitle: { fontSize: fonts.xs, color: palette.textSecondary },
    newBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: palette.buttonBg,
      paddingVertical: 8,
      paddingHorizontal: 12,
      borderRadius: 10,
    },
    newBtnText: { color: palette.onPrimary, fontSize: fonts.xs, fontWeight: fonts.weight.extrabold },
    searchBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginHorizontal: 14,
      marginTop: 10,
      paddingHorizontal: 12,
      height: 42,
      borderRadius: 12,
      backgroundColor: palette.surface,
      borderWidth: 1,
      borderColor: palette.border,
    },
    searchInput: { flex: 1, fontSize: fonts.sm, color: palette.textPrimary },
    filterRow: { flexShrink: 0, paddingHorizontal: 14, paddingVertical: 10 },
    listFlex: { flex: 1 },
    centerBox: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8 },
    centerText: { fontSize: fonts.sm, color: palette.textSecondary },
    listContent: { paddingHorizontal: 14, paddingBottom: 115, gap: 10 },
    emptyBox: { alignItems: 'center', paddingVertical: 44, gap: 6 },
    emptyTitle: { fontSize: fonts.md, fontWeight: fonts.weight.extrabold, color: palette.textPrimary },
    emptySub: { fontSize: fonts.xs, color: palette.textSecondary, textAlign: 'center' },
    card: {
      backgroundColor: palette.surface,
      borderRadius: 14,
      padding: 14,
      borderWidth: 1,
      borderColor: palette.border,
      gap: 6,
    },
    cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
    passCode: { fontSize: fonts.xs, fontWeight: fonts.weight.extrabold, color: palette.primary },
    holderType: { fontSize: fonts.xxs, fontWeight: fonts.weight.bold, color: palette.textMuted },
    statusPill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
    statusPillText: { fontSize: fonts.xxs, fontWeight: fonts.weight.extrabold },
    holderName: { fontSize: fonts.md, fontWeight: fonts.weight.extrabold, color: palette.textPrimary },
    reasonText: { fontSize: fonts.xs, color: palette.textSecondary, lineHeight: 17 },
    cardBottom: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingTop: 6,
      borderTopWidth: 1,
      borderTopColor: palette.border,
    },
    dateText: { fontSize: fonts.xs, color: palette.textMuted },
    cardAction: { fontSize: fonts.xs, fontWeight: fonts.weight.extrabold, color: palette.primary },
  });

export default GatePassScreen;
