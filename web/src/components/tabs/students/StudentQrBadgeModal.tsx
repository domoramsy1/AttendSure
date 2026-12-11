// AttendSure Web - Official DepEd Region X Student ID Card Preview & Multi-Format Export Modal
// File: D:\AttendSure\web\src\components\tabs\students\StudentQrBadgeModal.tsx

import React, { useRef, useState } from 'react';
import { useSchool } from '../../../context/SchoolContext';
import { useTheme } from '../../../context/ThemeContext';
import { DepEdStudentIdCard } from '../../common/DepEdStudentIdCard';
import { IdCardImageMenu } from '../../common/IdCardImageMenu';
import { buildQrSvgDataUri } from '../../common/QrCodeSvg';
import {
  buildStudentQrPassPrintPayload,
  exportStructuredDocument,
  printHtmlWithPageSetup,
} from '../../../utils/reportExporters';
import { exportIdCardElementTo1080pPdf } from '../../../utils/idCardExporter';
import type { CanonicalExportFormat } from '../../../utils/downloadExport';
import { ExportFormatMenu } from '../../ui/ExportFormatMenu';
import { Modal } from '../../ui/Modal';
import { Button } from '../../ui/Button';
import { maskQrToken, type StudentRecord } from './types';

interface StudentQrBadgeModalProps {
  student: StudentRecord | null;
  schoolName: string;
  onClose: () => void;
}

export const StudentQrBadgeModal: React.FC<StudentQrBadgeModalProps> = ({
  student,
  schoolName,
  onClose,
}) => {
  const { tokens, brand, fonts } = useTheme();
  const { school } = useSchool();
  const [exportingFmt, setExportingFmt] = useState<string | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);

  if (!student) return null;

  const statusLabel = student.qr_token ? `Active (${maskQrToken(student.qr_token)})` : 'LRN Mode';
  const sectionLabel =
    student.grade_level_name && student.current_section && !student.current_section.toLowerCase().includes('grade')
      ? `${student.grade_level_name} - ${student.current_section}`
      : student.current_section || student.grade_level_name || 'Enrolled Learner';
  const studentAddress = [
    student.house_street_sitio,
    student.barangay,
    student.municipality_city,
    student.province,
  ]
    .filter(Boolean)
    .join(', ');
  const emergencyGuardian =
    student.guardian_name || student.mother_maiden_name || student.father_name || '';

  const handlePrint = () => {
    printHtmlWithPageSetup(
      buildStudentQrPassPrintPayload({
        studentName: student.full_name,
        lrn: student.lrn,
        sectionLabel,
        schoolName,
        schoolYear: school.academic_year,
        qrDataUri: buildQrSvgDataUri(student.qr_payload || student.lrn, 180),
        photoUrl: student.photo_url || student.photo,
        statusLabel,
        guardianName: emergencyGuardian,
        guardianContact: student.guardian_contact,
        studentAddress,
        school,
      })
    );
  };

  const handleExport = async (fmt: CanonicalExportFormat) => {
    setExportingFmt(fmt);
    try {
      if (fmt === 'pdf' && cardRef.current) {
        await exportIdCardElementTo1080pPdf({
          element: cardRef.current,
          filename: `DepEd_RegionX_Student_ID_${student.lrn}_1080p.pdf`,
          pageWidthInches: 8.5,
          pageHeightInches: 11,
          orientation: 'portrait',
          marginsInches: [0.45, 0.45, 0.45, 0.45],
        });
      } else {
        await exportStructuredDocument({
          format: fmt,
          baseFilename: `DepEd_RegionX_Student_ID_${student.lrn}`,
          formCode: 'STUQR',
          title: 'Official DepEd Region X Student ID Card',
          subtitle: `${student.full_name} • LRN: ${student.lrn}`,
          headers: ['Field', 'Details'],
          rows: [
            ['Student Full Name', student.full_name],
            ['12-Digit LRN', student.lrn],
            ['Grade & Section', sectionLabel],
            ['School Year', school.academic_year || '—'],
            ['School Name', schoolName],
            ['Region', school.region || 'Region X — Northern Mindanao'],
            ['Division', school.division || '—'],
            ['Emergency Contact Person', emergencyGuardian || '—'],
            ['Emergency Contact Number', student.guardian_contact || '—'],
            ['Home Address', studentAddress || '—'],
            ['QR Card Status', statusLabel],
            ['Signed QR Payload', student.qr_payload || student.lrn],
          ],
          school,
          jsonPayload: student,
          landscape: false,
        });
      }
    } finally {
      setExportingFmt(null);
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
          cardRef={cardRef}
          studentName={student.full_name}
          lrn={student.lrn}
          sectionLabel={sectionLabel}
          schoolName={schoolName}
          schoolYear={school.academic_year}
          school={school}
          photoUrl={student.photo_url || student.photo}
          qrValue={student.qr_payload || student.lrn}
          guardianName={emergencyGuardian}
          guardianContact={student.guardian_contact}
          studentAddress={studentAddress}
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
            fontSize: fonts.size.xs,
            color: tokens.textSecondary,
          }}
        >
          Card Signature Status:{' '}
          <strong style={{ color: student.qr_token ? brand.success : brand.warning }}>
            {statusLabel}
          </strong>{' '}
          &middot; Signed AttendSure QR code is printed on the Back for classroom webcam &amp; mobile scanning.
        </div>

        <div style={{ display: 'flex', gap: 10, marginTop: 14, flexWrap: 'wrap', justifyContent: 'center' }}>
          <Button variant="secondary" type="button" onClick={onClose}>
            Close
          </Button>
          <IdCardImageMenu
            cardRef={cardRef}
            baseFilename={`DepEd_RegionX_Student_ID_${student.full_name}_${student.lrn}`}
            label="Download 1080p Image"
          />
          <ExportFormatMenu
            onExport={handleExport}
            onPrint={handlePrint}
            loadingFormat={exportingFmt}
            label="Export / Print"
            variant="primary"
          />
        </div>
      </div>
    </Modal>
  );
};
