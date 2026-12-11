// AttendSure Web - Printable Export Modal
// File: D:\AttendSure\web\src\components\modals\PrintableExportModal.tsx

/**
 * AttendSure - Printable & Downloadable Schedules, Class Lists, QR ID Cards & Directory Modal
 * File: web/src/components/modals/PrintableExportModal.tsx
 *
 * Supports Print, PDF (.pdf), Excel (.xls), Word (.doc), and CSV (.csv) exports
 * with All vs Selected Only filtering, DepEd headers/signatures, and AuditLog recording.
 */

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Loader2, AlertCircle } from 'lucide-react';
import apiClient, { registerApiCacheClearListener } from '../../api/client';
import { API_ROUTES, extractApiError } from '../../api/routes';
import { useTheme } from '../../context/ThemeContext';
import { useAlert } from '../../context/AlertContext';
import { QR_COLORS } from '../../theme/tokens';
import { Modal } from '../ui/Modal';
import { PageSetupModal } from '../common/PageSetupModal';
import { usePageSetup } from '../../hooks/usePageSetup';
import { PAPER_SIZES } from '../../types/pageSetup';
import { getManilaDateString, getServerNow } from '../../utils/timeFormat';
import {
  buildAuditStamp,
  logOfficialReportAudit,
  exportReportJson,
  printHtmlWithPageSetup,
} from '../../utils/reportExporters';
import {
  clearDownloadExportCache,
  downloadAuthenticatedExport,
  type CanonicalExportFormat,
} from '../../utils/downloadExport';
import {
  DEFAULT_PRINT_PACK_PAGE_SETUP,
  EMPTY_IDS,
  EMPTY_OPTIONS,
  PACK_LABELS,
  type PrintPackPayload,
  type PrintPackScope,
  type PrintPackType,
  type PrintableExportModalProps,
  type SelectableOption,
} from './printable/printableShared';
import { PrintableControlsBar } from './printable/PrintableControlsBar';
import { PrintablePreviewContent } from './printable/PrintablePreviewContent';

export type {
  PrintPackType,
  PrintPackScope,
  SelectableOption,
  PrintableExportModalProps,
};

const PRINT_PACK_PREVIEW_CACHE = new Map<string, { payload: PrintPackPayload; expiresAt: number }>();
const PRINT_PACK_HTML_CACHE = new Map<string, { html: string; expiresAt: number }>();
const PRINT_PACK_PREVIEW_TTL_MS = 60_000;
const PRINT_PACK_PREVIEW_MAX = 15;

registerApiCacheClearListener(() => {
  PRINT_PACK_PREVIEW_CACHE.clear();
  PRINT_PACK_HTML_CACHE.clear();
});

const extractServerPrintParts = (rawHtml: string): { extraCss: string; bodyHtml: string } => {
  const styleMatches = Array.from(rawHtml.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi));
  const extraCss = styleMatches
    .map((m) => m[1] || '')
    .join('\n')
    .replace(/@page\s*\{[^}]*\}/gi, '');
  const bodyMatch = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(rawHtml);
  const bodyHtml = bodyMatch ? bodyMatch[1] : rawHtml;
  return { extraCss, bodyHtml };
};

export const PrintableExportModal: React.FC<PrintableExportModalProps> = ({
  isOpen,
  onClose,
  title = 'Download & Print Official Sheets',
  defaultPackType,
  allowedPackTypes,
  initialScope = 'ALL',
  preselectedSectionIds = EMPTY_IDS,
  preselectedPeriodIds = EMPTY_IDS,
  preselectedTeacherIds = EMPTY_IDS,
  preselectedStudentIds = EMPTY_IDS,
  sectionOptions = EMPTY_OPTIONS,
  teacherOptions = EMPTY_OPTIONS,
  isSchoolLeader = false,
}) => {
  const { tokens, brand, fonts, radius, ui } = useTheme();
  const { showAlert } = useAlert();

  const [packType, setPackType] = useState<PrintPackType>(defaultPackType);
  const [scope, setScope] = useState<PrintPackScope>(initialScope);
  const [pickedSectionIds, setPickedSectionIds] = useState<number[]>(() => [...preselectedSectionIds]);
  const [pickedTeacherIds, setPickedTeacherIds] = useState<number[]>(() => [...preselectedTeacherIds]);
  const [pickedPeriodIds, setPickedPeriodIds] = useState<number[]>(() => [...preselectedPeriodIds]);
  const [pickedStudentIds, setPickedStudentIds] = useState<number[]>(() => [...preselectedStudentIds]);
  const [syncedOpen, setSyncedOpen] = useState<boolean>(false);
  const [refreshTick, setRefreshTick] = useState<number>(0);

  const [payload, setPayload] = useState<PrintPackPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const {
    config: pageConfig,
    setConfig: setPageConfig,
    saveConfig: savePageConfig,
  } = usePageSetup('print_pack', DEFAULT_PRINT_PACK_PAGE_SETUP);
  const [isPageSetupOpen, setIsPageSetupOpen] = useState(false);

  const paperDims = useMemo(() => {
    const p = PAPER_SIZES[pageConfig.paperSize] || PAPER_SIZES.a4;
    return pageConfig.orientation === 'landscape'
      ? { widthIn: p.height, heightIn: p.width }
      : { widthIn: p.width, heightIn: p.height };
  }, [pageConfig.paperSize, pageConfig.orientation]);

  const sheetPageStyle = useMemo<React.CSSProperties>(
    () => ({
      width: '100%',
      maxWidth: `${paperDims.widthIn}in`,
      margin: '0 auto 18px',
      paddingTop: `${pageConfig.margins.top}in`,
      paddingRight: `${pageConfig.margins.right}in`,
      paddingBottom: `${pageConfig.margins.bottom}in`,
      paddingLeft: `${pageConfig.margins.left}in`,
      backgroundColor: pageConfig.pageColor || QR_COLORS.background,
      color: QR_COLORS.foreground,
      boxSizing: 'border-box',
      borderWidth: 1,
      borderStyle: 'solid',
      borderColor: tokens.borderSubtle,
      borderRadius: 6,
    }),
    [paperDims.widthIn, pageConfig.margins, pageConfig.pageColor, tokens.borderSubtle]
  );

  const abortRef = useRef<AbortController | null>(null);
  const wasOpenRef = useRef<boolean>(false);

  // Sync incoming selection props ONLY when transitioning from closed -> open
  // (Prevents infinite re-fetch loops and avoids firing a stale preview request before props sync)
  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      setPackType(defaultPackType);
      setScope(initialScope);
      setPickedSectionIds([...preselectedSectionIds]);
      setPickedTeacherIds([...preselectedTeacherIds]);
      setPickedPeriodIds([...preselectedPeriodIds]);
      setPickedStudentIds([...preselectedStudentIds]);
      setError(null);
      setSyncedOpen(true);
    } else if (!isOpen && wasOpenRef.current) {
      abortRef.current?.abort();
      setSyncedOpen(false);
    }
    wasOpenRef.current = isOpen;
  }, [
    isOpen,
    defaultPackType,
    initialScope,
    preselectedSectionIds,
    preselectedTeacherIds,
    preselectedPeriodIds,
    preselectedStudentIds,
  ]);

  const hasAnySelection = useMemo(() => {
    const hasTeachers = isSchoolLeader && pickedTeacherIds.length > 0;
    if (packType === 'TEACHER_DIRECTORY') {
      return hasTeachers;
    }
    if (packType === 'CLASS_SCHEDULE') {
      return pickedSectionIds.length > 0 || pickedPeriodIds.length > 0 || hasTeachers;
    }
    if (packType === 'CLASS_LIST' || packType === 'QR_ID_CARDS') {
      return pickedSectionIds.length > 0 || pickedStudentIds.length > 0 || hasTeachers;
    }
    return (
      pickedSectionIds.length > 0 ||
      pickedPeriodIds.length > 0 ||
      pickedStudentIds.length > 0 ||
      hasTeachers
    );
  }, [packType, isSchoolLeader, pickedSectionIds, pickedTeacherIds, pickedPeriodIds, pickedStudentIds]);

  const buildRequestBody = useCallback(
    (
      exportFormat: 'json' | 'html' | 'csv' | 'pdf' | 'xls' | 'doc',
      actionMode: 'PRINT' | 'EXPORT' = 'EXPORT',
      extra?: { download?: boolean; wrapJson?: boolean }
    ) => {
      const body: Record<string, unknown> = {
        pack_type: packType,
        scope,
        export_format: exportFormat,
        action_mode: actionMode,
      };
      if (extra?.download) {
        body.download = 1;
      }
      if (extra?.wrapJson) {
        body.wrap_json = 1;
      }
      if (scope === 'SELECTED') {
        if (pickedSectionIds.length > 0 && packType !== 'TEACHER_DIRECTORY') {
          body.section_ids = pickedSectionIds;
        }
        if (pickedTeacherIds.length > 0 && isSchoolLeader) {
          body.teacher_ids = pickedTeacherIds;
        }
        if (
          pickedPeriodIds.length > 0 &&
          (packType === 'CLASS_SCHEDULE' || packType === 'COMPLETE_TEACHER_PACKET')
        ) {
          body.period_ids = pickedPeriodIds;
        }
        if (
          pickedStudentIds.length > 0 &&
          (packType === 'CLASS_LIST' ||
            packType === 'QR_ID_CARDS' ||
            packType === 'COMPLETE_TEACHER_PACKET')
        ) {
          body.student_ids = pickedStudentIds;
        }
      }
      return body;
    },
    [
      packType,
      scope,
      pickedSectionIds,
      pickedTeacherIds,
      pickedPeriodIds,
      pickedStudentIds,
      isSchoolLeader,
    ]
  );

  const canExport = scope === 'ALL' || hasAnySelection;

  // Primitive serialized key guarantees preview fetches ONLY when query parameters genuinely change
  const previewRequestKey = useMemo(
    () => JSON.stringify(buildRequestBody('json', 'EXPORT')),
    [buildRequestBody]
  );

  useEffect(() => {
    if (!isOpen || !syncedOpen) return;
    if (scope === 'SELECTED' && !hasAnySelection) {
      abortRef.current?.abort();
      setPayload(null);
      setError(null);
      setLoading(false);
      return;
    }

    abortRef.current?.abort();

    if (refreshTick === 0) {
      const cached = PRINT_PACK_PREVIEW_CACHE.get(previewRequestKey);
      if (cached && cached.expiresAt > Date.now()) {
        setPayload(cached.payload);
        setError(null);
        setLoading(false);
        return;
      }
    }

    const controller = new AbortController();
    abortRef.current = controller;

    let cancelled = false;
    setLoading(true);
    setError(null);

    const requestBody = JSON.parse(previewRequestKey) as Record<string, unknown>;
    apiClient
      .post<PrintPackPayload>(API_ROUTES.reports.printPack, requestBody, {
        signal: controller.signal,
      })
      .then((res) => {
        if (!cancelled) {
          PRINT_PACK_PREVIEW_CACHE.set(previewRequestKey, {
            payload: res.data,
            expiresAt: Date.now() + PRINT_PACK_PREVIEW_TTL_MS,
          });
          while (PRINT_PACK_PREVIEW_CACHE.size > PRINT_PACK_PREVIEW_MAX) {
            const oldestKey = PRINT_PACK_PREVIEW_CACHE.keys().next().value;
            if (!oldestKey) break;
            PRINT_PACK_PREVIEW_CACHE.delete(oldestKey);
          }
          setPayload(res.data);
        }
      })
      .catch((err: unknown) => {
        const maybeCancel = err as { code?: string; name?: string };
        if (
          cancelled ||
          maybeCancel?.code === 'ERR_CANCELED' ||
          maybeCancel?.name === 'CanceledError'
        ) {
          return;
        }
        setPayload(null);
        setError(extractApiError(err, 'Could not load the printable sheet right now.'));
      })
      .finally(() => {
        if (!cancelled && abortRef.current === controller) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [isOpen, syncedOpen, scope, hasAnySelection, previewRequestKey, refreshTick]);

  const handleRefreshPreview = () => {
    PRINT_PACK_PREVIEW_CACHE.delete(previewRequestKey);
    PRINT_PACK_HTML_CACHE.clear();
    clearDownloadExportCache();
    setRefreshTick((prev) => prev + 1);
  };

  const toggleId = (
    list: number[],
    id: number,
    setter: React.Dispatch<React.SetStateAction<number[]>>
  ) => {
    setter(list.includes(id) ? list.filter((item) => item !== id) : [...list, id]);
  };

  const baseFilename = useMemo(() => {
    const stamp = getManilaDateString(getServerNow());
    return `AttendSure_${packType.toLowerCase()}_${scope.toLowerCase()}_${stamp}`;
  }, [packType, scope]);

  const handlePrint = async () => {
    if (!canExport || exporting) return;
    setExporting('PRINT');
    try {
      const printBody = buildRequestBody('html', 'PRINT', { wrapJson: true });
      const htmlCacheKey = JSON.stringify(printBody);
      let serverHtml = '';
      const cachedHtml = PRINT_PACK_HTML_CACHE.get(htmlCacheKey);
      if (cachedHtml && cachedHtml.expiresAt > Date.now()) {
        serverHtml = cachedHtml.html;
      } else {
        const res = await apiClient.post<{ html?: string } | string>(
          API_ROUTES.reports.printPack,
          printBody,
          { timeout: 60000 }
        );
        serverHtml = typeof res.data === 'string' ? res.data : res.data?.html || '';
        if (serverHtml) {
          PRINT_PACK_HTML_CACHE.set(htmlCacheKey, {
            html: serverHtml,
            expiresAt: Date.now() + PRINT_PACK_PREVIEW_TTL_MS,
          });
          while (PRINT_PACK_HTML_CACHE.size > PRINT_PACK_PREVIEW_MAX) {
            const oldestKey = PRINT_PACK_HTML_CACHE.keys().next().value;
            if (!oldestKey) break;
            PRINT_PACK_HTML_CACHE.delete(oldestKey);
          }
        }
      }

      if (!serverHtml) {
        throw new Error('Could not prepare the printable document.');
      }

      const audit = buildAuditStamp(packType, payload?.school?.school_id);
      const { extraCss, bodyHtml } = extractServerPrintParts(serverHtml);
      printHtmlWithPageSetup({
        title: PACK_LABELS[packType],
        bodyHtml,
        pageConfig,
        auditFooter: audit,
        extraCss,
      });
    } catch (err) {
      showAlert({
        title: 'Print Failed',
        message: extractApiError(err, 'Could not open the print dialog.'),
        type: 'error',
      });
    } finally {
      setExporting(null);
    }
  };

  const handleServerDownload = async (opts: {
    format: CanonicalExportFormat;
    busyKey: string;
    expectedContentType: string;
    successTitle: string;
    successMessage: string;
    errorTitle: string;
    errorFallback: string;
  }) => {
    if (!canExport || exporting) return;
    setExporting(opts.busyKey);
    try {
      await downloadAuthenticatedExport({
        url: API_ROUTES.reports.printPack,
        method: 'post',
        data: buildRequestBody(opts.format, 'EXPORT', { download: true }),
        fallbackFilename: `${baseFilename}.${opts.format}`,
        expectedContentType: opts.expectedContentType,
      });
      showAlert({
        title: opts.successTitle,
        message: opts.successMessage,
        type: 'success',
      });
    } catch (err: unknown) {
      showAlert({
        title: opts.errorTitle,
        message: err instanceof Error ? err.message : extractApiError(err, opts.errorFallback),
        type: 'error',
      });
    } finally {
      setExporting(null);
    }
  };

  const handleExportPdf = async () => {
    await handleServerDownload({
      format: 'pdf',
      busyKey: 'PDF',
      expectedContentType: 'application/pdf',
      successTitle: 'PDF Saved',
      successMessage: `${PACK_LABELS[packType]} was saved as a PDF file.`,
      errorTitle: 'PDF Export Failed',
      errorFallback: 'Could not download the PDF file.',
    });
  };

  const handleExportOffice = async (kind: 'EXCEL' | 'WORD') => {
    const isExcel = kind === 'EXCEL';
    await handleServerDownload({
      format: isExcel ? 'xls' : 'doc',
      busyKey: kind,
      expectedContentType: isExcel ? 'application/vnd.ms-excel' : 'application/msword',
      successTitle: isExcel ? 'Excel File Downloaded' : 'Word Document Downloaded',
      successMessage: `${PACK_LABELS[packType]} is ready in your downloads folder.`,
      errorTitle: 'Download Failed',
      errorFallback: 'Could not download the document file.',
    });
  };

  const handleExportCsv = async () => {
    await handleServerDownload({
      format: 'csv',
      busyKey: 'CSV',
      expectedContentType: 'text/csv',
      successTitle: 'CSV Downloaded',
      successMessage: `${PACK_LABELS[packType]} CSV was saved safely.`,
      errorTitle: 'CSV Export Failed',
      errorFallback: 'Could not download the CSV file.',
    });
  };

  const handleExportJson = async () => {
    if (!canExport || exporting) return;
    if (payload) {
      setExporting('JSON');
      try {
        const audit = buildAuditStamp(packType, payload.school?.school_id);
        await exportReportJson(baseFilename, audit, payload);
        void logOfficialReportAudit({
          reportName: PACK_LABELS[packType],
          trackingId: audit.trackingId,
          printedAt: audit.printedAt,
          action: 'JSON',
        });
        showAlert({
          title: 'JSON Downloaded',
          message: `${PACK_LABELS[packType]} JSON was saved safely.`,
          type: 'success',
        });
      } catch (err) {
        showAlert({
          title: 'JSON Export Failed',
          message: extractApiError(err, 'Could not save the JSON file.'),
          type: 'error',
        });
      } finally {
        setExporting(null);
      }
      return;
    }

    await handleServerDownload({
      format: 'json',
      busyKey: 'JSON',
      expectedContentType: 'application/json',
      successTitle: 'JSON Downloaded',
      successMessage: `${PACK_LABELS[packType]} JSON was saved safely.`,
      errorTitle: 'JSON Export Failed',
      errorFallback: 'Could not download the JSON file.',
    });
  };

  const showSectionPicker =
    scope === 'SELECTED' && sectionOptions.length > 0 && packType !== 'TEACHER_DIRECTORY';
  const showTeacherPicker =
    scope === 'SELECTED' &&
    isSchoolLeader &&
    teacherOptions.length > 0 &&
    (packType === 'TEACHER_DIRECTORY' ||
      packType === 'CLASS_SCHEDULE' ||
      packType === 'COMPLETE_TEACHER_PACKET');

  const selectedSummaryText = useMemo(() => {
    const parts: string[] = [];
    if (pickedStudentIds.length > 0) parts.push(`${pickedStudentIds.length} students`);
    if (pickedPeriodIds.length > 0) parts.push(`${pickedPeriodIds.length} periods`);
    if (pickedSectionIds.length > 0) parts.push(`${pickedSectionIds.length} sections`);
    if (pickedTeacherIds.length > 0) parts.push(`${pickedTeacherIds.length} teachers`);
    return parts.join(', ');
  }, [pickedStudentIds, pickedPeriodIds, pickedSectionIds, pickedTeacherIds]);

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={title} maxWidth="1060px">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <PrintableControlsBar
          packType={packType}
          allowedPackTypes={allowedPackTypes}
          onSelectPackType={setPackType}
          scope={scope}
          onSelectScope={setScope}
          selectedSummaryText={selectedSummaryText}
          showSectionPicker={showSectionPicker}
          sectionOptions={sectionOptions}
          pickedSectionIds={pickedSectionIds}
          onToggleSection={(id) => toggleId(pickedSectionIds, id, setPickedSectionIds)}
          showTeacherPicker={showTeacherPicker}
          teacherOptions={teacherOptions}
          pickedTeacherIds={pickedTeacherIds}
          onToggleTeacher={(id) => toggleId(pickedTeacherIds, id, setPickedTeacherIds)}
          pageConfig={pageConfig}
          onOpenPageSetup={() => setIsPageSetupOpen(true)}
          canExport={canExport}
          loading={loading}
          exporting={exporting}
          onPrint={() => void handlePrint()}
          onExportPdf={() => void handleExportPdf()}
          onExportExcel={() => void handleExportOffice('EXCEL')}
          onExportWord={() => void handleExportOffice('WORD')}
          onExportCsv={() => void handleExportCsv()}
          onExportJson={() => void handleExportJson()}
          onRefreshPreview={handleRefreshPreview}
        />

        {/* 3. Live Paper Preview */}
        {error && (
          <div
            style={{
              ...ui.subtleBox,
              backgroundColor: tokens.dangerLight,
              borderColor: brand.danger,
              color: brand.danger,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              fontWeight: 700,
              fontSize: fonts.size.sm,
            }}
          >
            <AlertCircle size={16} />
            <span>{error}</span>
          </div>
        )}

        {scope === 'SELECTED' && !hasAnySelection ? (
          <div
            style={{
              ...ui.subtleBox,
              padding: 28,
              textAlign: 'center',
              color: tokens.textSecondary,
              fontSize: fonts.size.sm,
            }}
          >
            Check at least one item in the table or pick sections/teachers above to preview{' '}
            <strong>Selected Only</strong>, or switch to <strong>All Accessible</strong>.
          </div>
        ) : loading ? (
          <div style={{ padding: 48, textAlign: 'center', color: tokens.textMuted }}>
            <Loader2
              size={26}
              className="animate-spin"
              color={brand.primary}
              style={{ margin: '0 auto 8px', display: 'block' }}
            />
            <span style={{ fontSize: fonts.size.sm, fontWeight: 700 }}>
              Preparing printable {PACK_LABELS[packType].toLowerCase()}...
            </span>
          </div>
        ) : (
          <div
            style={{
              maxHeight: '52vh',
              overflowY: 'auto',
              borderWidth: 1,
              borderStyle: 'solid',
              borderColor: tokens.borderStrong,
              borderRadius: radius.md,
              backgroundColor: QR_COLORS.background,
              color: QR_COLORS.foreground,
              padding: 18,
            }}
          >
            <PrintablePreviewContent
              payload={payload}
              pageConfig={pageConfig}
              sheetPageStyle={sheetPageStyle}
            />
          </div>
        )}
      </div>

      <PageSetupModal
        isOpen={isPageSetupOpen}
        onClose={() => setIsPageSetupOpen(false)}
        currentConfig={pageConfig}
        onLiveChange={setPageConfig}
        onApply={savePageConfig}
        reportTitle={PACK_LABELS[packType]}
      />
    </Modal>
  );
};

export default PrintableExportModal;
