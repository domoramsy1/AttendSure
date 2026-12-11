// AttendSure Web - Official DepEd Region X Student ID Pass Modal
// File: D:\AttendSure\web\src\components\modals\StudentIdPassModal.tsx

import React, { useRef, useState } from 'react';
import { useTheme } from '../../context/ThemeContext';
import { useSchool } from '../../context/SchoolContext';
import { useAlert } from '../../context/AlertContext';
import { QR_COLORS } from '../../theme/tokens';
import { useCopyFeedback } from '../../utils/clipboard';
import { DepEdStudentIdCard } from '../common/DepEdStudentIdCard';
import { IdCardImageMenu } from '../common/IdCardImageMenu';
import { buildQrSvgDataUri } from '../common/QrCodeSvg';
import { PageSetupModal } from '../common/PageSetupModal';
import { usePageSetup } from '../../hooks/usePageSetup';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { ExportFormatMenu } from '../ui/ExportFormatMenu';
import type { CanonicalExportFormat } from '../../utils/downloadExport';
import {
  buildAuditStamp,
  buildStudentQrPassPrintPayload,
  exportElementToExcel,
  exportElementToWord,
  exportStructuredDocument,
  printHtmlWithPageSetup,
} from '../../utils/reportExporters';
import { exportIdCardElementTo1080pPdf } from '../../utils/idCardExporter';
import {
  DEFAULT_PAGE_SETUP,
  PAPER_SIZES,
  type PageSetupConfig,
} from '../../types/pageSetup';
import { Copy, Check, SlidersHorizontal } from 'lucide-react';
import type { StudentItem, AssignedClass } from '../tabs/MyAssignedClassesTab';

const DEFAULT_ID_PASS_PAGE_SETUP: PageSetupConfig = {
  ...DEFAULT_PAGE_SETUP,
  layoutMode: 'pages',
  orientation: 'portrait',
  paperSize: 'letter',
  pageColor: QR_COLORS.background,
  marginPreset: 'narrow',
  margins: { top: 0.45, right: 0.45, bottom: 0.45, left: 0.45 },
  headerRepeat: 'first_page_only',
};

interface StudentIdPassModalProps {
  student:
    | (Partial<StudentItem> & {
        name: string;
        lrn: string;
        qr_token?: string;
        qr_payload?: string;
        photo_url?: string | null;
        guardian_name?: string;
        guardian_contact?: string;
        student_address?: string;
      })
    | null;
  selectedClass?: AssignedClass | null;
  onClose: () => void;
  onCopyLrn: (lrn: string) => void;
}

export const StudentIdPassModal: React.FC<StudentIdPassModalProps> = ({
  student,
  selectedClass,
  onClose,
  onCopyLrn,
}) => {
  const { tokens, brand, fonts } = useTheme();
  const { school } = useSchool();
  const { showAlert } = useAlert();
  const { copied, copy } = useCopyFeedback();
  const {
    config: pageConfig,
    setConfig: setPageConfig,
    saveConfig: savePageConfig,
  } = usePageSetup('student_id_pass', DEFAULT_ID_PASS_PAGE_SETUP);
  const [isPageSetupOpen, setIsPageSetupOpen] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<CanonicalExportFormat | null>(null);
  const passCardRef = useRef<HTMLDivElement>(null);

  if (!student) return null;

  const identifier = student.lrn || 'ID-00000';
  const qrData = student.qr_payload || identifier;
  const schoolName = school.school_name || 'Authorized DepEd School';
  const subtitle = selectedClass?.grade_level
    ? `${selectedClass.grade_level} - ${selectedClass.section_name}`
    : selectedClass?.section_name || 'Enrolled Learner';
  const signatureLabel = student.qr_payload ? 'Digitally Verified' : 'Active';
  const safeBaseName = `DepEd_RegionX_Student_ID_${(student.name || identifier).replace(/[^a-zA-Z0-9_-]/g, '_') || 'Student'}`;

  const handleCopyIdentifier = () => {
    void copy(identifier, 'lrn');
    onCopyLrn(identifier);
  };

  const handlePrintPass = () => {
    const qrDataUri = buildQrSvgDataUri(qrData, 180);
    const payload = buildStudentQrPassPrintPayload({
      studentName: student.name,
      lrn: identifier,
      sectionLabel: subtitle,
      schoolName,
      schoolYear: school.academic_year,
      qrDataUri,
      photoUrl: student.photo_url,
      statusLabel: signatureLabel,
      guardianName: student.guardian_name,
      guardianContact: student.guardian_contact,
      studentAddress: student.student_address,
      school,
    });

    printHtmlWithPageSetup({
      ...payload,
      pageConfig,
    });
  };

  const handleExportPass = async (format: CanonicalExportFormat) => {
    setExportingFormat(format);
    try {
      if (format === 'pdf') {
        if (!passCardRef.current) return;
        const paper = PAPER_SIZES[pageConfig.paperSize] || PAPER_SIZES.letter;
        const isLandscape = pageConfig.orientation === 'landscape';
        await exportIdCardElementTo1080pPdf({
          element: passCardRef.current,
          filename: `${safeBaseName}_1080p.pdf`,
          pageWidthInches: isLandscape ? paper.height : paper.width,
          pageHeightInches: isLandscape ? paper.width : paper.height,
          orientation: pageConfig.orientation,
          marginsInches: [
            pageConfig.margins.top,
            pageConfig.margins.right,
            pageConfig.margins.bottom,
            pageConfig.margins.left,
          ],
        });
        return;
      }
      if (format === 'xls' && passCardRef.current) {
        await exportElementToExcel(
          passCardRef.current,
          safeBaseName,
          buildAuditStamp('IDPASS', school.school_id || undefined),
          false
        );
        return;
      }
      if (format === 'doc' && passCardRef.current) {
        await exportElementToWord(
          passCardRef.current,
          safeBaseName,
          buildAuditStamp('IDPASS', school.school_id || undefined),
          false,
          pageConfig.orientation === 'landscape'
        );
        return;
      }
      await exportStructuredDocument({
        format,
        baseFilename: safeBaseName,
        formCode: 'IDPASS',
        title: 'Official DepEd Region X Student ID Card',
        subtitle: `${schoolName} — ${subtitle}`,
        school,
        landscape: false,
        headers: ['Student Name', 'LRN', 'Class / Section', 'School', 'Card Status', 'QR Code Data'],
        rows: [[student.name, identifier, subtitle, schoolName, signatureLabel, qrData]],
        jsonPayload: {
          document_type: 'STUDENT_QR_ID_PASS',
          school_name: schoolName,
          student_name: student.name,
          lrn: identifier,
          section: subtitle,
          card_status: signatureLabel,
          qr_payload: qrData,
          generated_at: new Date().toISOString(),
        },
      });
    } catch (err) {
      showAlert({
        title: `${format.toUpperCase()} Export Failed`,
        message: err,
        type: 'error',
      });
    } finally {
      setExportingFormat(null);
    }
  };

  return (
    <Modal
      isOpen={Boolean(student)}
      onClose={onClose}
      title="Official DepEd Region X Student ID Card"
      maxWidth="760px"
    >
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center' }}>
        <DepEdStudentIdCard
          cardRef={passCardRef}
          studentName={student.name}
          lrn={identifier}
          sectionLabel={subtitle}
          schoolName={schoolName}
          schoolYear={school.academic_year}
          school={school}
          photoUrl={student.photo_url}
          qrValue={qrData}
          guardianName={student.guardian_name}
          guardianContact={student.guardian_contact}
          studentAddress={student.student_address}
          showBack
        />

        <div
          style={{
            width: '100%',
            maxWidth: 664,
            marginTop: 12,
            padding: '8px 14px',
            backgroundColor: tokens.bgSurfaceSubtle,
            border: `1px solid ${tokens.borderSubtle}`,
            borderRadius: 10,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            fontSize: fonts.size.xs,
            color: tokens.textSecondary,
          }}
        >
          <div>
            Verification Signature:{' '}
            <strong style={{ color: student.qr_payload ? brand.success : brand.warning }}>
              {signatureLabel}
            </strong>
          </div>
          <button
            type="button"
            onClick={handleCopyIdentifier}
            className="no-print"
            style={{
              backgroundColor: tokens.bgSurface,
              border: `1px solid ${tokens.borderStrong}`,
              borderRadius: 7,
              padding: '4px 9px',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              fontFamily: fonts.mono,
              fontSize: fonts.size.xs,
              fontWeight: 700,
              color: copied ? brand.success : tokens.textPrimary,
            }}
          >
            <span>LRN: {identifier}</span>
            {copied ? <Check size={12} color={brand.success} /> : <Copy size={12} color={tokens.textMuted} />}
          </button>
        </div>

        <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap', justifyContent: 'center' }}>
          <Button variant="secondary" size="sm" type="button" onClick={() => setIsPageSetupOpen(true)}>
            <SlidersHorizontal size={13} style={{ marginRight: 5 }} /> Page Setup
          </Button>
          <IdCardImageMenu
            cardRef={passCardRef}
            baseFilename={safeBaseName}
            label="Download 1080p Image"
          />
          <ExportFormatMenu
            onExport={(fmt) => void handleExportPass(fmt)}
            onPrint={handlePrintPass}
            loadingFormat={exportingFormat}
            label="Export / Print"
            variant="primary"
          />
          <Button variant="secondary" size="sm" type="button" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>

      <PageSetupModal
        isOpen={isPageSetupOpen}
        onClose={() => setIsPageSetupOpen(false)}
        currentConfig={pageConfig}
        onLiveChange={setPageConfig}
        onApply={savePageConfig}
        reportTitle="DepEd Region X Student ID Card"
      />
    </Modal>
  );
};

export default StudentIdPassModal;
