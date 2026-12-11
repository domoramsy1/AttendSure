// AttendSure Web - Use Official Report Export Hook
// File: D:\AttendSure\web\src\hooks\useOfficialReportExport.ts

/**
 * AttendSure - Unified Print, PDF, Excel, Word, CSV & JSON Export Hook for Official DepEd Reports
 * File: web/src/hooks/useOfficialReportExport.ts
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { exportToCsv } from '../components/common/Pagination';
import {
  DEFAULT_DEPED_LANDSCAPE_SETUP,
  resolvePaperDimensionsInches,
} from '../components/reports/ReportViewerShell';
import {
  buildAuditStamp,
  exportElementToExcel,
  exportElementToLocalPdf,
  exportElementToWord,
  exportReportJson,
  logOfficialReportAudit,
  preloadExportDependencies,
  saveBlobWithOptionalPicker,
  type AuditStampMeta,
} from '../utils/reportExporters';
import { useAlert } from '../context/AlertContext';
import { usePageSetup } from './usePageSetup';
import type { PageSetupConfig } from '../types/pageSetup';

export interface OfficialReportExportOptions<TReport> {
  formCode: 'SF1' | 'SF2' | 'SF4';
  reportData: TReport | null;
  reportRef: RefObject<HTMLDivElement | null>;
  schoolId?: string;
  sectionId?: string | number;
  getBaseFilename: () => string;
  buildCsvData: () => { headers: string[]; rows: Array<Array<string | number>> };
  initialPageSetup?: PageSetupConfig;
}

const FORMULA_PREFIX_RE = /^[=+\-@\t\r\n|]/;

const escapeCsvCell = (val: unknown): string => {
  const raw = String(val ?? '');
  const safe = FORMULA_PREFIX_RE.test(raw.trimStart()) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
};

export function useOfficialReportExport<TReport>({
  formCode,
  reportData,
  reportRef,
  schoolId,
  sectionId,
  getBaseFilename,
  buildCsvData,
  initialPageSetup = DEFAULT_DEPED_LANDSCAPE_SETUP,
}: OfficialReportExportOptions<TReport>) {
  const { showAlert } = useAlert();

  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);
  const [isPrinting, setIsPrinting] = useState<boolean>(false);
  const [auditMeta, setAuditMeta] = useState<AuditStampMeta>(() => buildAuditStamp(formCode));
  const {
    config: pageConfig,
    setConfig: setPageConfig,
    saveConfig: savePageConfig,
  } = usePageSetup(formCode.toLowerCase(), initialPageSetup);
  const [isPageSetupOpen, setIsPageSetupOpen] = useState<boolean>(false);
  const schoolIdRef = useRef<string | undefined>(schoolId);
  const exportLockRef = useRef<boolean>(false);
  const printStartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const printDoneTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    schoolIdRef.current = schoolId;
  }, [schoolId]);

  useEffect(() => {
    preloadExportDependencies();
    return () => {
      if (printStartTimerRef.current) clearTimeout(printStartTimerRef.current);
      if (printDoneTimerRef.current) clearTimeout(printDoneTimerRef.current);
    };
  }, []);

  const { widthIn: pageWidthInches, heightIn: pageHeightInches } = useMemo(
    () => resolvePaperDimensionsInches(pageConfig),
    [pageConfig]
  );

  const refreshAuditMeta = useCallback(
    (schoolIdOverride?: string) => {
      const next = buildAuditStamp(formCode, schoolIdOverride || schoolIdRef.current);
      setAuditMeta(next);
      return next;
    },
    [formCode]
  );

  const logAudit = useCallback(
    (action: 'VIEW' | 'PRINT' | 'PDF' | 'EXCEL' | 'WORD' | 'CSV' | 'JSON', meta: AuditStampMeta) => {
      void logOfficialReportAudit({
        reportName: formCode,
        trackingId: meta.trackingId,
        printedAt: meta.printedAt,
        action,
        sectionId,
      });
    },
    [formCode, sectionId]
  );

  const stampView = useCallback(
    (schoolIdOverride?: string) => {
      const meta = refreshAuditMeta(schoolIdOverride);
      logAudit('VIEW', meta);
      return meta;
    },
    [refreshAuditMeta, logAudit]
  );

  useEffect(() => {
    const handleBeforePrint = () => {
      refreshAuditMeta();
      setIsPrinting(true);
    };
    const handleAfterPrint = () => {
      setIsPrinting(false);
    };
    window.addEventListener('beforeprint', handleBeforePrint);
    window.addEventListener('afterprint', handleAfterPrint);
    return () => {
      window.removeEventListener('beforeprint', handleBeforePrint);
      window.removeEventListener('afterprint', handleAfterPrint);
    };
  }, [refreshAuditMeta]);

  const handleDirectPrint = useCallback(() => {
    const meta = refreshAuditMeta();
    logAudit('PRINT', meta);
    setIsPrinting(true);
    if (printStartTimerRef.current) clearTimeout(printStartTimerRef.current);
    if (printDoneTimerRef.current) clearTimeout(printDoneTimerRef.current);
    printStartTimerRef.current = setTimeout(() => {
      printStartTimerRef.current = null;
      if (typeof window !== 'undefined' && window.attendSureDesktop?.printPage) {
        void window.attendSureDesktop.printPage().finally(() => setIsPrinting(false));
        return;
      }
      window.print();
      printDoneTimerRef.current = setTimeout(() => {
        printDoneTimerRef.current = null;
        setIsPrinting(false);
      }, 250);
    }, 30);
  }, [refreshAuditMeta, logAudit]);

  const handleExportPdf = useCallback(
    async (usePicker = false) => {
      if (!reportData || !reportRef.current || exportLockRef.current) return;
      exportLockRef.current = true;
      const meta = refreshAuditMeta();
      logAudit('PDF', meta);

      setIsExportingPdf(true);
      setIsPrinting(true);
      let fellBackToPrint = false;
      try {
        await new Promise((resolve) => setTimeout(resolve, 30));
        await exportElementToLocalPdf({
          element: reportRef.current,
          filename: `${getBaseFilename()}.pdf`,
          pageWidthInches,
          pageHeightInches,
          orientation: pageConfig.orientation,
          pageColor: pageConfig.pageColor,
          pageless: pageConfig.layoutMode === 'pageless',
          usePicker,
        });
      } catch {
        fellBackToPrint = true;
        showAlert({
          title: 'Opening Print Dialog',
          message: 'Choose "Save as PDF" in your browser print dialog.',
          type: 'info',
        });
        handleDirectPrint();
      } finally {
        exportLockRef.current = false;
        if (!fellBackToPrint) {
          setIsPrinting(false);
        }
        setIsExportingPdf(false);
      }
    },
    [
      reportData,
      reportRef,
      refreshAuditMeta,
      logAudit,
      getBaseFilename,
      pageWidthInches,
      pageHeightInches,
      pageConfig.orientation,
      pageConfig.pageColor,
      pageConfig.layoutMode,
      showAlert,
      handleDirectPrint,
    ]
  );

  const handleExportCsv = useCallback(
    async (usePicker = false) => {
      if (!reportData) return;
      const meta = refreshAuditMeta();
      logAudit('CSV', meta);
      const { headers, rows } = buildCsvData();
      const filename = `${getBaseFilename()}.csv`;

      if (usePicker) {
        const csvString =
          '\uFEFF' +
          [headers.map(escapeCsvCell).join(','), ...rows.map((r) => r.map(escapeCsvCell).join(','))].join(
            '\r\n'
          );
        const blob = new Blob([csvString], { type: 'text/csv;charset=utf-8;' });
        await saveBlobWithOptionalPicker(blob, filename, 'text/csv', 'csv', 'CSV Spreadsheet (*.csv)');
      } else {
        exportToCsv(filename, headers, rows);
      }
    },
    [reportData, refreshAuditMeta, logAudit, buildCsvData, getBaseFilename]
  );

  const handleExportExcel = useCallback(
    async (usePicker = false) => {
      if (!reportData || !reportRef.current || exportLockRef.current) return;
      exportLockRef.current = true;
      const meta = refreshAuditMeta();
      logAudit('EXCEL', meta);
      setIsPrinting(true);
      try {
        await new Promise((resolve) => setTimeout(resolve, 20));
        if (reportRef.current) {
          await exportElementToExcel(reportRef.current, getBaseFilename(), meta, usePicker);
        }
      } finally {
        exportLockRef.current = false;
        setIsPrinting(false);
      }
    },
    [reportData, reportRef, refreshAuditMeta, logAudit, getBaseFilename, pageConfig.orientation]
  );

  const handleExportWord = useCallback(
    async (usePicker = false) => {
      if (!reportData || !reportRef.current || exportLockRef.current) return;
      exportLockRef.current = true;
      const meta = refreshAuditMeta();
      logAudit('WORD', meta);
      setIsPrinting(true);
      try {
        await new Promise((resolve) => setTimeout(resolve, 20));
        if (reportRef.current) {
          await exportElementToWord(
            reportRef.current,
            getBaseFilename(),
            meta,
            usePicker,
            pageConfig.orientation === 'landscape'
          );
        }
      } finally {
        exportLockRef.current = false;
        setIsPrinting(false);
      }
    },
    [reportData, reportRef, refreshAuditMeta, logAudit, getBaseFilename, pageConfig.orientation]
  );

  const handleExportJson = useCallback(
    async (usePicker = false) => {
      if (!reportData) return;
      const meta = refreshAuditMeta();
      logAudit('JSON', meta);
      await exportReportJson(getBaseFilename(), meta, reportData, usePicker);
    },
    [reportData, refreshAuditMeta, logAudit, getBaseFilename]
  );

  return {
    auditMeta,
    isExportingPdf,
    isPrinting,
    pageConfig,
    setPageConfig,
    savePageConfig,
    isPageSetupOpen,
    setIsPageSetupOpen,
    pageWidthInches,
    pageHeightInches,
    refreshAuditMeta,
    stampView,
    handleDirectPrint,
    handleExportPdf,
    handleExportCsv,
    handleExportExcel,
    handleExportWord,
    handleExportJson,
  };
}
