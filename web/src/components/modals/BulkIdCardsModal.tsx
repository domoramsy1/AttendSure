// AttendSure Web - Bulk 1080p+ ID Cards Download (.png/.jpeg/.jpg/.webp/.bmp ZIP, .pdf) & Print Modal
// File: D:\AttendSure\web\src\components\modals\BulkIdCardsModal.tsx

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Image as ImageIcon,
  Layers,
  Loader2,
  Printer,
  XCircle,
} from 'lucide-react';
import { useSchool } from '../../context/SchoolContext';
import { useTheme } from '../../context/ThemeContext';
import { useAlert } from '../../context/AlertContext';
import { triggerBlobDownload } from '../../utils/reportExporters';
import { buildQrSvgDataUri } from '../common/QrCodeSvg';
import { DepEdStudentIdCard } from '../common/DepEdStudentIdCard';
import {
  DEPED_ID_VARIANT_OPTIONS,
  DepEdTeacherIdCard,
  detectDepEdIdVariant,
  type DepEdIdCardVariant,
} from '../common/DepEdTeacherIdCard';
import {
  ID_CARD_IMAGE_FORMATS,
  buildZipBlob,
  canvasToIdImageBlob,
  captureIdCardCanvas1080p,
  createStreamingBulkIdPdf,
  preloadIdCardExportEngines,
  printBulkStudentIdCards,
  printBulkTeacherIdCards,
  releaseCanvasMemory,
  sanitizeIdFilename,
  type IdCardCaptureLayout,
  type IdCardImageFormat,
  type ZipEntryInput,
} from '../../utils/idCardExporter';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';

export interface BulkStudentIdItem {
  id: number;
  lrn: string;
  fullName: string;
  sectionLabel: string;
  photoUrl?: string | null;
  qrValue: string;
  guardianName?: string | null;
  guardianContact?: string | null;
  studentAddress?: string | null;
}

export interface BulkTeacherIdItem {
  id: number;
  employeeId: string;
  firstName?: string | null;
  middleName?: string | null;
  lastName?: string | null;
  suffix?: string | null;
  fullName: string;
  position: string;
  department?: string | null;
  contactNumber?: string | null;
  photoUrl?: string | null;
  qrValue: string;
  phoneStatus?: string;
}

type BulkOutputFormat = IdCardImageFormat | 'pdf';
type BulkScope = 'selected' | 'visible' | 'all';
type BulkVariantMode = 'auto' | DepEdIdCardVariant;

export interface BulkIdCardsModalProps {
  isOpen: boolean;
  onClose: () => void;
  kind: 'students' | 'teachers';
  schoolName: string;
  visibleStudents?: BulkStudentIdItem[];
  selectedStudentIds?: number[];
  onLoadAllStudents?: () => Promise<BulkStudentIdItem[]>;
  visibleTeachers?: BulkTeacherIdItem[];
  selectedTeacherIds?: number[];
  onLoadAllTeachers?: () => Promise<BulkTeacherIdItem[]>;
  allScopeLabel?: string;
}

const waitStageImagesAndSettled = async (host: HTMLElement | null): Promise<void> => {
  await new Promise<void>((resolve) => {
    requestAnimationFrame(() => resolve());
  });
  let hadPending = false;
  if (host) {
    const imgs = Array.from(host.querySelectorAll('img')).filter((img) => !img.complete);
    if (imgs.length > 0) {
      hadPending = true;
      await Promise.all(
        imgs.map(
          (img) =>
            new Promise<void>((resolve) => {
              const timer = setTimeout(resolve, 2500);
              const done = () => {
                clearTimeout(timer);
                resolve();
              };
              img.addEventListener('load', done, { once: true });
              img.addEventListener('error', done, { once: true });
            })
        )
      );
    }
  }
  await new Promise<void>((resolve) => {
    requestAnimationFrame(() => {
      if (hadPending) {
        requestAnimationFrame(() => resolve());
      } else {
        resolve();
      }
    });
  });
};

export const BulkIdCardsModal: React.FC<BulkIdCardsModalProps> = ({
  isOpen,
  onClose,
  kind,
  schoolName,
  visibleStudents = [],
  selectedStudentIds = [],
  onLoadAllStudents,
  visibleTeachers = [],
  selectedTeacherIds = [],
  onLoadAllTeachers,
  allScopeLabel,
}) => {
  const { tokens, brand, fonts, radius } = useTheme();
  const { school } = useSchool();
  const { showAlert } = useAlert();

  const isStudents = kind === 'students';
  const selectedIds = isStudents ? selectedStudentIds : selectedTeacherIds;
  const visibleCount = isStudents ? visibleStudents.length : visibleTeachers.length;
  const hasAllLoader = Boolean(isStudents ? onLoadAllStudents : onLoadAllTeachers);

  const [scope, setScope] = useState<BulkScope>('visible');
  const [outputFormat, setOutputFormat] = useState<BulkOutputFormat>('png');
  const [imageLayout, setImageLayout] = useState<IdCardCaptureLayout>('combined');
  const [variantMode, setVariantMode] = useState<BulkVariantMode>('auto');

  const [isExporting, setIsExporting] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; label: string }>({
    done: 0,
    total: 0,
    label: '',
  });
  const [completedMsg, setCompletedMsg] = useState<string>('');
  const [stagingStudent, setStagingStudent] = useState<BulkStudentIdItem | null>(null);
  const [stagingTeacher, setStagingTeacher] = useState<BulkTeacherIdItem | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<boolean>(false);

  useEffect(() => {
    if (!isOpen) return;
    preloadIdCardExportEngines();
    setScope(selectedIds.length > 0 ? 'selected' : 'visible');
    setCompletedMsg('');
    setProgress({ done: 0, total: 0, label: '' });
    cancelRef.current = false;
  }, [isOpen, selectedIds.length]);

  const previewStudent = useMemo(() => {
    if (!isStudents) return null;
    if (scope === 'selected' && selectedStudentIds.length > 0) {
      const idSet = new Set(selectedStudentIds);
      return visibleStudents.find((s) => idSet.has(s.id)) || visibleStudents[0] || null;
    }
    return visibleStudents[0] || null;
  }, [isStudents, scope, selectedStudentIds, visibleStudents]);

  const previewTeacher = useMemo(() => {
    if (isStudents) return null;
    if (scope === 'selected' && selectedTeacherIds.length > 0) {
      const idSet = new Set(selectedTeacherIds);
      return visibleTeachers.find((t) => idSet.has(t.id)) || visibleTeachers[0] || null;
    }
    return visibleTeachers[0] || null;
  }, [isStudents, scope, selectedTeacherIds, visibleTeachers]);

  const resolveBatchItems = async (): Promise<{
    students: BulkStudentIdItem[];
    teachers: BulkTeacherIdItem[];
  }> => {
    if (isStudents) {
      if (scope === 'all' && onLoadAllStudents) {
        const all = await onLoadAllStudents();
        return { students: all, teachers: [] };
      }
      if (scope === 'selected' && selectedStudentIds.length > 0) {
        const idSet = new Set(selectedStudentIds);
        const inView = visibleStudents.filter((s) => idSet.has(s.id));
        if (inView.length === selectedStudentIds.length || !onLoadAllStudents) {
          return { students: inView, teachers: [] };
        }
        const all = await onLoadAllStudents();
        return { students: all.filter((s) => idSet.has(s.id)), teachers: [] };
      }
      return { students: visibleStudents, teachers: [] };
    }

    if (scope === 'all' && onLoadAllTeachers) {
      const all = await onLoadAllTeachers();
      return { students: [], teachers: all };
    }
    if (scope === 'selected' && selectedTeacherIds.length > 0) {
      const idSet = new Set(selectedTeacherIds);
      const inView = visibleTeachers.filter((t) => idSet.has(t.id));
      if (inView.length === selectedTeacherIds.length || !onLoadAllTeachers) {
        return { students: [], teachers: inView };
      }
      const all = await onLoadAllTeachers();
      return { students: [], teachers: all.filter((t) => idSet.has(t.id)) };
    }
    return { students: [], teachers: visibleTeachers };
  };

  const handleBulkPrint = async () => {
    setCompletedMsg('');
    setIsExporting(true);
    setProgress({ done: 0, total: 0, label: 'Preparing ID cards for printing...' });
    try {
      const { students, teachers } = await resolveBatchItems();
      if (isStudents) {
        if (students.length === 0) {
          showAlert({ title: 'No Students to Print', message: 'No active student records matched this selection.', type: 'warning' });
          return;
        }
        await printBulkStudentIdCards(
          students.map((st) => ({
            studentName: st.fullName,
            lrn: st.lrn,
            sectionLabel: st.sectionLabel,
            schoolName,
            schoolYear: school.academic_year,
            qrDataUri: buildQrSvgDataUri(st.qrValue || st.lrn, 180),
            photoUrl: st.photoUrl,
            guardianName: st.guardianName,
            guardianContact: st.guardianContact,
            studentAddress: st.studentAddress,
            school,
          })),
          `Bulk DepEd Region X Student IDs (${students.length})`
        );
        setCompletedMsg(`Sent ${students.length} Student ID card(s) to Print preview.`);
      } else {
        if (teachers.length === 0) {
          showAlert({ title: 'No Employees to Print', message: 'No employee records matched this selection.', type: 'warning' });
          return;
        }
        await printBulkTeacherIdCards(
          teachers.map((t) => ({
            firstName: t.firstName,
            middleName: t.middleName,
            lastName: t.lastName,
            suffix: t.suffix,
            fullName: t.fullName,
            employeeId: t.employeeId,
            position: t.position,
            department: t.department || '',
            contactNumber: t.contactNumber,
            schoolName,
            qrDataUri: buildQrSvgDataUri(t.qrValue || `ATTENDSURE:TEACHER:${t.employeeId}`, 180),
            photoUrl: t.photoUrl,
            phoneStatus: t.phoneStatus || 'Phone Lock & Campus GPS Active',
            variant: variantMode === 'auto' ? detectDepEdIdVariant(t.position) : variantMode,
            school,
          })),
          `Bulk DepEd Employee IDs (${teachers.length})`
        );
        setCompletedMsg(`Sent ${teachers.length} Employee ID card(s) to Print preview.`);
      }
    } catch (err) {
      showAlert({ title: 'Bulk Print Failed', message: err, type: 'error' });
    } finally {
      setIsExporting(false);
      setProgress({ done: 0, total: 0, label: '' });
    }
  };

  const handleBulkDownload = async () => {
    setCompletedMsg('');
    cancelRef.current = false;
    setIsExporting(true);
    setProgress({ done: 0, total: 0, label: 'Loading records...' });

    try {
      const { students, teachers } = await resolveBatchItems();
      const total = isStudents ? students.length : teachers.length;
      if (total === 0) {
        showAlert({
          title: 'Nothing to Download',
          message: `No ${isStudents ? 'student' : 'employee'} records matched this selection.`,
          type: 'warning',
        });
        return;
      }

      const zipEntries: ZipEntryInput[] = [];
      const pdfStream = outputFormat === 'pdf' ? await createStreamingBulkIdPdf() : null;

      for (let i = 0; i < total; i++) {
        if (cancelRef.current) {
          setCompletedMsg('Bulk export cancelled.');
          return;
        }

        const itemLabel = isStudents
          ? `${students[i].fullName} (${students[i].lrn})`
          : `${teachers[i].fullName} (${teachers[i].employeeId})`;

        setProgress({
          done: i,
          total,
          label: `Rendering 1080p ID ${i + 1} of ${total}: ${itemLabel}`,
        });

        if (isStudents) {
          setStagingTeacher(null);
          setStagingStudent(students[i]);
        } else {
          setStagingStudent(null);
          setStagingTeacher(teachers[i]);
        }

        // Wait for React commit + portrait image decode & cover rect calculation
        await waitStageImagesAndSettled(stageRef.current);
        const hostEl = stageRef.current;
        if (!hostEl) continue;

        const padIdx = String(i + 1).padStart(3, '0');
        const safeIdent = isStudents
          ? sanitizeIdFilename(`${padIdx}_${students[i].fullName}_${students[i].lrn}`)
          : sanitizeIdFilename(`${padIdx}_${teachers[i].fullName}_${teachers[i].employeeId}`);

        if (pdfStream) {
          const canvas = await captureIdCardCanvas1080p(hostEl);
          await pdfStream.addCanvas(canvas);
        } else if (imageLayout === 'separate') {
          const frontEl = hostEl.querySelector('[data-id-side="front"]') as HTMLElement | null;
          const backEl = hostEl.querySelector('[data-id-side="back"]') as HTMLElement | null;
          if (frontEl && backEl) {
            const frontCanvas = await captureIdCardCanvas1080p(frontEl);
            const backCanvas = await captureIdCardCanvas1080p(backEl);
            const [fBlob, bBlob] = await Promise.all([
              canvasToIdImageBlob(frontCanvas, outputFormat as IdCardImageFormat),
              canvasToIdImageBlob(backCanvas, outputFormat as IdCardImageFormat),
            ]);
            releaseCanvasMemory(frontCanvas);
            releaseCanvasMemory(backCanvas);
            const [fBytes, bBytes] = await Promise.all([
              fBlob.arrayBuffer().then((b) => new Uint8Array(b)),
              bBlob.arrayBuffer().then((b) => new Uint8Array(b)),
            ]);
            zipEntries.push(
              { filename: `${safeIdent}_FRONT_1080p.${outputFormat}`, data: fBytes },
              { filename: `${safeIdent}_BACK_1080p.${outputFormat}`, data: bBytes }
            );
          }
        } else {
          const canvas = await captureIdCardCanvas1080p(hostEl);
          const blob = await canvasToIdImageBlob(canvas, outputFormat as IdCardImageFormat);
          releaseCanvasMemory(canvas);
          const bytes = new Uint8Array(await blob.arrayBuffer());
          zipEntries.push({
            filename: `${safeIdent}_1080p.${outputFormat}`,
            data: bytes,
          });
        }
      }

      if (cancelRef.current) {
        setCompletedMsg('Bulk export cancelled.');
        return;
      }

      setProgress({ done: total, total, label: 'Packaging high-resolution download...' });
      const schoolSlug = sanitizeIdFilename(schoolName || 'AttendSure', 'AttendSure');
      const prefix = isStudents ? `DepEd_RegionX_Student_IDs_${schoolSlug}` : `DepEd_DO31_Employee_IDs_${schoolSlug}`;

      if (pdfStream) {
        pdfStream.save(`${prefix}_1080p.pdf`);
        setCompletedMsg(`Downloaded 1080p multi-page PDF with ${pdfStream.getCount()} ID card(s).`);
      } else {
        const zipBlob = buildZipBlob(zipEntries);
        const layoutTag = imageLayout === 'separate' ? 'PVC_Duplex' : 'FrontBack';
        triggerBlobDownload(
          zipBlob,
          `${prefix}_${layoutTag}_1080p_${outputFormat.toUpperCase()}.zip`
        );
        setCompletedMsg(
          `Downloaded ${zipEntries.length} high-resolution 1080p .${outputFormat.toUpperCase()} image(s) inside one ZIP archive.`
        );
      }
    } catch (err) {
      showAlert({ title: 'Bulk ID Download Failed', message: err, type: 'error' });
    } finally {
      setStagingStudent(null);
      setStagingTeacher(null);
      setIsExporting(false);
    }
  };

  const progressPct =
    progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0;

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => {
        if (isExporting) {
          cancelRef.current = true;
        }
        onClose();
      }}
      title={
        isStudents
          ? 'Bulk Download & Print Student IDs (DepEd Region X · 1080p+)'
          : 'Bulk Download & Print Employee IDs (DepEd DO 31 · 1080p+)'
      }
      maxWidth="760px"
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14, fontFamily: fonts.sans }}>
        {/* 1. Scope Selector */}
        <div
          style={{
            padding: 12,
            borderRadius: radius.lg,
            backgroundColor: tokens.bgSurfaceSubtle,
            border: `1px solid ${tokens.borderSubtle}`,
          }}
        >
          <div
            style={{
              fontSize: fonts.size.xs,
              fontWeight: fonts.weight.extrabold,
              color: tokens.textPrimary,
              marginBottom: 8,
              textTransform: 'uppercase',
              letterSpacing: '0.04em',
            }}
          >
            1. Choose Who to Include
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {selectedIds.length > 0 && (
              <button
                type="button"
                disabled={isExporting}
                onClick={() => setScope('selected')}
                style={{
                  padding: '6px 12px',
                  borderRadius: radius.pill,
                  border: `1.5px solid ${scope === 'selected' ? brand.primary : tokens.borderStrong}`,
                  backgroundColor: scope === 'selected' ? tokens.primaryLight : tokens.bgSurface,
                  color: scope === 'selected' ? brand.primary : tokens.textSecondary,
                  fontSize: fonts.size.sm,
                  fontWeight: fonts.weight.bold,
                  cursor: 'pointer',
                }}
              >
                Selected Only ({selectedIds.length})
              </button>
            )}
            <button
              type="button"
              disabled={isExporting || visibleCount === 0}
              onClick={() => setScope('visible')}
              style={{
                padding: '6px 12px',
                borderRadius: radius.pill,
                border: `1.5px solid ${scope === 'visible' ? brand.primary : tokens.borderStrong}`,
                backgroundColor: scope === 'visible' ? tokens.primaryLight : tokens.bgSurface,
                color: scope === 'visible' ? brand.primary : tokens.textSecondary,
                fontSize: fonts.size.sm,
                fontWeight: fonts.weight.bold,
                cursor: 'pointer',
              }}
            >
              Current Filtered List ({visibleCount})
            </button>
            {hasAllLoader && (
              <button
                type="button"
                disabled={isExporting}
                onClick={() => setScope('all')}
                style={{
                  padding: '6px 12px',
                  borderRadius: radius.pill,
                  border: `1.5px solid ${scope === 'all' ? brand.primary : tokens.borderStrong}`,
                  backgroundColor: scope === 'all' ? tokens.primaryLight : tokens.bgSurface,
                  color: scope === 'all' ? brand.primary : tokens.textSecondary,
                  fontSize: fonts.size.sm,
                  fontWeight: fonts.weight.bold,
                  cursor: 'pointer',
                }}
              >
                {allScopeLabel ||
                  (isStudents
                    ? 'All Active Students (School-Wide)'
                    : 'All Active Employees (School-Wide)')}
              </button>
            )}
          </div>
        </div>

        {/* 2. High-Quality 1080p+ Format & Layout Selector */}
        <div
          style={{
            padding: 12,
            borderRadius: radius.lg,
            backgroundColor: tokens.bgSurfaceSubtle,
            border: `1px solid ${tokens.borderSubtle}`,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
            <div
              style={{
                fontSize: fonts.size.xs,
                fontWeight: fonts.weight.extrabold,
                color: tokens.textPrimary,
                textTransform: 'uppercase',
                letterSpacing: '0.04em',
              }}
            >
              2. Choose 1080p+ Print-Quality File Format
            </div>
            <span
              style={{
                fontFamily: fonts.mono,
                fontSize: '0.68rem',
                fontWeight: fonts.weight.bold,
                color: brand.success,
                backgroundColor: tokens.successLight,
                padding: '2px 8px',
                borderRadius: radius.pill,
              }}
            >
              {outputFormat !== 'pdf' && imageLayout === 'separate'
                ? '1200 × 1920 px per side (350+ DPI)'
                : '2064 × 1644 px Front+Back (300+ DPI)'}
            </span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(112px, 1fr))', gap: 6 }}>
            {ID_CARD_IMAGE_FORMATS.map((opt) => {
              const active = outputFormat === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  disabled={isExporting}
                  title={opt.detail}
                  onClick={() => setOutputFormat(opt.key)}
                  style={{
                    padding: '8px 10px',
                    borderRadius: radius.md,
                    border: `1.5px solid ${active ? brand.primary : tokens.borderStrong}`,
                    backgroundColor: active ? tokens.primaryLight : tokens.bgSurface,
                    color: active ? brand.primary : tokens.textPrimary,
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  <div style={{ fontFamily: fonts.mono, fontWeight: fonts.weight.extrabold, fontSize: fonts.size.sm }}>
                    {opt.ext.toUpperCase()}
                  </div>
                  <div style={{ fontSize: '0.66rem', color: tokens.textMuted, marginTop: 2 }}>
                    1080p+ ZIP
                  </div>
                </button>
              );
            })}

            <button
              type="button"
              disabled={isExporting}
              title="Multi-page print-ready 1080p PDF (2 Front+Back pairs per sheet)"
              onClick={() => setOutputFormat('pdf')}
              style={{
                padding: '8px 10px',
                borderRadius: radius.md,
                border: `1.5px solid ${outputFormat === 'pdf' ? brand.primary : tokens.borderStrong}`,
                backgroundColor: outputFormat === 'pdf' ? tokens.primaryLight : tokens.bgSurface,
                color: outputFormat === 'pdf' ? brand.primary : tokens.textPrimary,
                cursor: 'pointer',
                textAlign: 'left',
              }}
            >
              <div style={{ fontFamily: fonts.mono, fontWeight: fonts.weight.extrabold, fontSize: fonts.size.sm }}>
                .PDF
              </div>
              <div style={{ fontSize: '0.66rem', color: tokens.textMuted, marginTop: 2 }}>
                1080p Multi-Page
              </div>
            </button>
          </div>

          {/* Image Layout Picker (Combined vs PVC Duplex Separate Front/Back) */}
          {outputFormat !== 'pdf' && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: fonts.size.xs, fontWeight: fonts.weight.bold, color: tokens.textSecondary, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Layers size={13} /> Image Layout:
              </span>
              <button
                type="button"
                disabled={isExporting}
                onClick={() => setImageLayout('combined')}
                style={{
                  padding: '5px 10px',
                  borderRadius: radius.md,
                  border: `1px solid ${imageLayout === 'combined' ? brand.primary : tokens.borderStrong}`,
                  backgroundColor: imageLayout === 'combined' ? brand.buttonBg : tokens.bgSurface,
                  color: imageLayout === 'combined' ? tokens.onPrimary : tokens.textSecondary,
                  fontSize: fonts.size.xs,
                  fontWeight: fonts.weight.bold,
                  cursor: 'pointer',
                }}
              >
                Front + Back Combined Sheet (Fold &amp; Laminate)
              </button>
              <button
                type="button"
                disabled={isExporting}
                onClick={() => setImageLayout('separate')}
                style={{
                  padding: '5px 10px',
                  borderRadius: radius.md,
                  border: `1px solid ${imageLayout === 'separate' ? brand.primary : tokens.borderStrong}`,
                  backgroundColor: imageLayout === 'separate' ? brand.buttonBg : tokens.bgSurface,
                  color: imageLayout === 'separate' ? tokens.onPrimary : tokens.textSecondary,
                  fontSize: fonts.size.xs,
                  fontWeight: fonts.weight.bold,
                  cursor: 'pointer',
                }}
              >
                Separate Front &amp; Back Files (PVC Card Printer)
              </button>
            </div>
          )}

          {/* Teacher DepEd Order No. 31 Color Tier Mode */}
          {!isStudents && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span style={{ fontSize: fonts.size.xs, fontWeight: fonts.weight.bold, color: tokens.textSecondary }}>
                DO 31 Color Tier:
              </span>
              <button
                type="button"
                disabled={isExporting}
                onClick={() => setVariantMode('auto')}
                style={{
                  padding: '4px 10px',
                  borderRadius: radius.pill,
                  border: `1px solid ${variantMode === 'auto' ? brand.primary : tokens.borderStrong}`,
                  backgroundColor: variantMode === 'auto' ? tokens.primaryLight : tokens.bgSurface,
                  color: variantMode === 'auto' ? brand.primary : tokens.textSecondary,
                  fontSize: fonts.size.xs,
                  fontWeight: fonts.weight.bold,
                  cursor: 'pointer',
                }}
              >
                Auto by Position
              </button>
              {DEPED_ID_VARIANT_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  disabled={isExporting}
                  onClick={() => setVariantMode(opt.value)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    padding: '4px 10px',
                    borderRadius: radius.pill,
                    border: `1px solid ${variantMode === opt.value ? brand.primary : tokens.borderStrong}`,
                    backgroundColor: variantMode === opt.value ? tokens.primaryLight : tokens.bgSurface,
                    color: variantMode === opt.value ? brand.primary : tokens.textSecondary,
                    fontSize: fonts.size.xs,
                    fontWeight: fonts.weight.bold,
                    cursor: 'pointer',
                  }}
                >
                  <span
                    style={{
                      width: 9,
                      height: 9,
                      borderRadius: '50%',
                      backgroundColor: opt.swatch,
                      border: `1px solid ${tokens.borderStrong}`,
                    }}
                  />
                  <span>{opt.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* 3. Live Preview of First Card in Batch */}
        {(previewStudent || previewTeacher) && (
          <div
            style={{
              padding: 10,
              borderRadius: radius.lg,
              border: `1px solid ${tokens.borderSubtle}`,
              backgroundColor: tokens.bgSurfaceSubtle,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                fontSize: fonts.size.xs,
                fontWeight: fonts.weight.bold,
                color: tokens.textSecondary,
                marginBottom: 6,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
              }}
            >
              <ImageIcon size={13} color={brand.primary} />
              <span>
                Sample Preview ({previewStudent ? previewStudent.fullName : previewTeacher?.fullName})
              </span>
            </div>
            <div style={{ transform: 'scale(0.68)', transformOrigin: 'top center', marginBottom: -170 }}>
              {previewStudent ? (
                <DepEdStudentIdCard
                  studentName={previewStudent.fullName}
                  lrn={previewStudent.lrn}
                  sectionLabel={previewStudent.sectionLabel}
                  schoolName={schoolName}
                  schoolYear={school.academic_year}
                  school={school}
                  photoUrl={previewStudent.photoUrl}
                  qrValue={previewStudent.qrValue || previewStudent.lrn}
                  guardianName={previewStudent.guardianName}
                  guardianContact={previewStudent.guardianContact}
                  studentAddress={previewStudent.studentAddress}
                  showBack
                />
              ) : previewTeacher ? (
                <DepEdTeacherIdCard
                  firstName={previewTeacher.firstName}
                  middleName={previewTeacher.middleName}
                  lastName={previewTeacher.lastName}
                  suffix={previewTeacher.suffix}
                  fullName={previewTeacher.fullName}
                  employeeId={previewTeacher.employeeId}
                  position={previewTeacher.position}
                  department={previewTeacher.department}
                  contactNumber={previewTeacher.contactNumber}
                  schoolName={schoolName}
                  school={school}
                  photoUrl={previewTeacher.photoUrl}
                  qrValue={previewTeacher.qrValue || `ATTENDSURE:TEACHER:${previewTeacher.employeeId}`}
                  variant={
                    variantMode === 'auto'
                      ? detectDepEdIdVariant(previewTeacher.position)
                      : variantMode
                  }
                  showBack
                />
              ) : null}
            </div>
          </div>
        )}

        {/* Live Progress Indicator */}
        {isExporting && (
          <div
            style={{
              padding: 12,
              borderRadius: radius.md,
              backgroundColor: tokens.primaryLight,
              border: `1px solid ${brand.primary}`,
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <span
                style={{
                  fontSize: fonts.size.xs,
                  fontWeight: fonts.weight.bold,
                  color: brand.primary,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <Loader2 size={14} className="spin" />
                {progress.label || 'Generating 1080p IDs...'}
              </span>
              {progress.total > 0 && (
                <span style={{ fontFamily: fonts.mono, fontSize: fonts.size.xs, fontWeight: fonts.weight.extrabold, color: brand.primary }}>
                  {progressPct}%
                </span>
              )}
            </div>
            {progress.total > 0 && (
              <div
                style={{
                  height: 6,
                  borderRadius: 999,
                  backgroundColor: tokens.bgSurface,
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    width: `${progressPct}%`,
                    height: '100%',
                    backgroundColor: brand.primary,
                    transition: 'width 180ms ease',
                  }}
                />
              </div>
            )}
          </div>
        )}

        {/* Success Message */}
        {completedMsg && !isExporting && (
          <div
            style={{
              padding: '9px 12px',
              borderRadius: radius.md,
              backgroundColor: tokens.successLight,
              border: `1px solid ${brand.success}`,
              color: brand.success,
              fontSize: fonts.size.xs,
              fontWeight: fonts.weight.bold,
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <CheckCircle2 size={15} />
            <span>{completedMsg}</span>
          </div>
        )}

        {/* Action Buttons */}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
          {isExporting ? (
            <Button
              variant="danger"
              size="sm"
              type="button"
              onClick={() => {
                cancelRef.current = true;
              }}
              icon={<XCircle size={14} />}
            >
              Cancel Export
            </Button>
          ) : (
            <>
              <Button variant="secondary" size="sm" type="button" onClick={onClose}>
                Close
              </Button>
              <Button
                variant="secondary"
                size="sm"
                type="button"
                onClick={() => void handleBulkPrint()}
                icon={<Printer size={14} />}
              >
                Print All IDs
              </Button>
              <Button
                variant="primary"
                size="sm"
                type="button"
                onClick={() => void handleBulkDownload()}
                icon={<Download size={14} />}
              >
                {outputFormat === 'pdf'
                  ? 'Download 1080p Bulk PDF'
                  : `Download 1080p .${outputFormat.toUpperCase()} ZIP`}
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Hidden Off-Screen High-Res Staging Host (renders 1 ID at a time cleanly for 1080p html2canvas capture) */}
      {(stagingStudent || stagingTeacher) && (
        <div
          aria-hidden="true"
          style={{
            position: 'fixed',
            left: -10000,
            top: 0,
            pointerEvents: 'none',
            zIndex: -1,
          }}
        >
          {stagingStudent ? (
            <DepEdStudentIdCard
              cardRef={stageRef}
              studentName={stagingStudent.fullName}
              lrn={stagingStudent.lrn}
              sectionLabel={stagingStudent.sectionLabel}
              schoolName={schoolName}
              schoolYear={school.academic_year}
              school={school}
              photoUrl={stagingStudent.photoUrl}
              qrValue={stagingStudent.qrValue || stagingStudent.lrn}
              guardianName={stagingStudent.guardianName}
              guardianContact={stagingStudent.guardianContact}
              studentAddress={stagingStudent.studentAddress}
              showBack
            />
          ) : stagingTeacher ? (
            <DepEdTeacherIdCard
              cardRef={stageRef}
              firstName={stagingTeacher.firstName}
              middleName={stagingTeacher.middleName}
              lastName={stagingTeacher.lastName}
              suffix={stagingTeacher.suffix}
              fullName={stagingTeacher.fullName}
              employeeId={stagingTeacher.employeeId}
              position={stagingTeacher.position}
              department={stagingTeacher.department}
              contactNumber={stagingTeacher.contactNumber}
              schoolName={schoolName}
              school={school}
              photoUrl={stagingTeacher.photoUrl}
              qrValue={stagingTeacher.qrValue || `ATTENDSURE:TEACHER:${stagingTeacher.employeeId}`}
              variant={
                variantMode === 'auto'
                  ? detectDepEdIdVariant(stagingTeacher.position)
                  : variantMode
              }
              showBack
            />
          ) : null}
        </div>
      )}
    </Modal>
  );
};

export default BulkIdCardsModal;

