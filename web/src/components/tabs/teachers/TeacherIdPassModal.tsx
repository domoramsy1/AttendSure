// AttendSure Web - Official DepEd Order No. 31, s. 2019 Employee / Teacher ID Pass Modal
// File: D:\AttendSure\web\src\components\tabs\teachers\TeacherIdPassModal.tsx

import React, { useEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { useSchool } from '../../../context/SchoolContext';
import { useTheme } from '../../../context/ThemeContext';
import {
  buildTeacherIdPassPrintPayload,
  exportStructuredDocument,
  printHtmlWithPageSetup,
} from '../../../utils/reportExporters';
import { exportIdCardElementTo1080pPdf } from '../../../utils/idCardExporter';
import type { CanonicalExportFormat } from '../../../utils/downloadExport';
import {
  DEPED_ID_VARIANT_OPTIONS,
  DepEdTeacherIdCard,
  detectDepEdIdVariant,
  type DepEdIdCardVariant,
} from '../../common/DepEdTeacherIdCard';
import { IdCardImageMenu } from '../../common/IdCardImageMenu';
import { buildQrSvgDataUri } from '../../common/QrCodeSvg';
import { ExportFormatMenu } from '../../ui/ExportFormatMenu';
import { Modal } from '../../ui/Modal';
import { Button } from '../../ui/Button';
import { getSafeAvatarUrl, type Teacher } from './types';

interface TeacherIdPassModalProps {
  teacher: Teacher | null;
  schoolName: string;
  canResetPhoneLock: boolean;
  resettingDeviceId: number | null;
  onResetDeviceBinding: (teacher: Teacher) => void;
  onClose: () => void;
}

export const TeacherIdPassModal: React.FC<TeacherIdPassModalProps> = ({
  teacher,
  schoolName,
  canResetPhoneLock,
  resettingDeviceId,
  onResetDeviceBinding,
  onClose,
}) => {
  const { tokens, brand, fonts, radius } = useTheme();
  const { school } = useSchool();
  const [exportingFmt, setExportingFmt] = useState<string | null>(null);
  const [cardVariant, setCardVariant] = useState<DepEdIdCardVariant>('red');
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (teacher) {
      setCardVariant(detectDepEdIdVariant(teacher.position));
    }
  }, [teacher]);

  if (!teacher) return null;

  const avatarUrl = getSafeAvatarUrl(teacher);
  const qrValue = `ATTENDSURE:TEACHER:${teacher.employee_id}`;
  const phoneStatus = teacher.bound_device_id
    ? teacher.device_model || 'Linked Phone Active'
    : 'Pairs on first mobile Time In';

  const handlePrintPass = () => {
    const qrUri = buildQrSvgDataUri(qrValue, 180);
    printHtmlWithPageSetup(
      buildTeacherIdPassPrintPayload({
        firstName: teacher.first_name,
        middleName: teacher.middle_name,
        lastName: teacher.last_name,
        suffix: teacher.suffix,
        fullName: teacher.full_name,
        employeeId: teacher.employee_id,
        position: teacher.position,
        department: teacher.department,
        contactNumber: teacher.contact_number,
        schoolName,
        qrDataUri: qrUri,
        photoUrl: avatarUrl,
        phoneStatus,
        variant: cardVariant,
        school,
      })
    );
  };

  const handleExportPass = async (fmt: CanonicalExportFormat) => {
    setExportingFmt(fmt);
    try {
      if (fmt === 'pdf' && cardRef.current) {
        await exportIdCardElementTo1080pPdf({
          element: cardRef.current,
          filename: `DepEd_Employee_ID_${teacher.employee_id}_1080p.pdf`,
          pageWidthInches: 8.5,
          pageHeightInches: 11,
          orientation: 'portrait',
          marginsInches: [0.45, 0.45, 0.45, 0.45],
        });
      } else {
        await exportStructuredDocument({
          format: fmt,
          baseFilename: `DepEd_Employee_ID_${teacher.employee_id}`,
          formCode: 'TCHID',
          title: 'Official DepEd Employee ID Pass (DO 31, s. 2019)',
          subtitle: `${teacher.full_name} • Employee No. ${teacher.employee_id}`,
          headers: ['Field', 'Details'],
          rows: [
            ['Full Name', teacher.full_name],
            ['Employee No.', teacher.employee_id],
            ['Current Position', teacher.position],
            ['Card Tier (DO 31, s. 2019)', cardVariant.toUpperCase()],
            ['Department', teacher.department],
            ['School Name', schoolName],
            ['Region', school.region || '—'],
            ['Division', school.division || '—'],
            ['Emergency Contact', teacher.contact_number || school.contact_number || '—'],
            ['Mobile Device Status', phoneStatus],
            ['Verification QR Code', qrValue],
          ],
          school,
          jsonPayload: { ...teacher, card_variant: cardVariant },
          landscape: false,
        });
      }
    } finally {
      setExportingFmt(null);
    }
  };

  return (
    <Modal
      isOpen={Boolean(teacher)}
      onClose={onClose}
      title="Official DepEd Employee ID (DO 31, s. 2019)"
      maxWidth="760px"
    >
      <div
        style={{
          backgroundColor: tokens.bgSurface,
          color: tokens.textPrimary,
          margin: -20,
          padding: 20,
          fontFamily: fonts.sans,
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center' }}>
          {/* DepEd Order No. 31, s. 2019 Color Tier Selector */}
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 6,
              justifyContent: 'center',
              marginBottom: 12,
            }}
          >
            {DEPED_ID_VARIANT_OPTIONS.map((opt) => {
              const active = cardVariant === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  title={opt.hint}
                  onClick={() => setCardVariant(opt.value)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '5px 10px',
                    borderRadius: radius.pill,
                    border: `1.5px solid ${active ? brand.primary : tokens.borderStrong}`,
                    backgroundColor: active ? tokens.primaryLight : tokens.bgSurfaceSubtle,
                    color: active ? brand.primary : tokens.textSecondary,
                    fontSize: fonts.size.xs,
                    fontWeight: fonts.weight.bold,
                    cursor: 'pointer',
                  }}
                >
                  <span
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: '50%',
                      backgroundColor: opt.swatch,
                      border: `1px solid ${tokens.borderStrong}`,
                    }}
                  />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          <DepEdTeacherIdCard
            cardRef={cardRef}
            firstName={teacher.first_name}
            middleName={teacher.middle_name}
            lastName={teacher.last_name}
            suffix={teacher.suffix}
            fullName={teacher.full_name}
            employeeId={teacher.employee_id}
            position={teacher.position}
            department={teacher.department}
            contactNumber={teacher.contact_number}
            schoolName={schoolName}
            school={school}
            photoUrl={avatarUrl}
            qrValue={qrValue}
            variant={cardVariant}
            showBack
          />

          <div
            style={{
              width: '100%',
              maxWidth: 664,
              marginTop: 12,
              padding: '9px 14px',
              backgroundColor: tokens.bgSurfaceSubtle,
              border: `1px solid ${tokens.borderSubtle}`,
              borderRadius: radius.md,
              fontSize: fonts.size.xs,
              color: tokens.textSecondary,
              display: 'flex',
              flexDirection: 'column',
              gap: 3,
            }}
          >
            <div style={{ fontWeight: fonts.weight.bold, color: tokens.textPrimary }}>
              Mobile Time In / Out: {phoneStatus}
            </div>
            <div style={{ color: tokens.textMuted }}>
              Follows DepEd Order No. 31, s. 2019 (CR80 vertical Front &amp; Back with verification QR inside Other Information). Teacher check-ins use on-device phone lock &amp; Campus GPS.
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap', justifyContent: 'center' }}>
            {canResetPhoneLock && teacher.bound_device_id && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => onResetDeviceBinding(teacher)}
                loading={resettingDeviceId === teacher.id}
                icon={<RotateCcw size={14} />}
              >
                Reset Phone Lock
              </Button>
            )}
            <IdCardImageMenu
              cardRef={cardRef}
              baseFilename={`DepEd_Employee_ID_${teacher.full_name}_${teacher.employee_id}`}
              label="Download 1080p Image"
            />
            <ExportFormatMenu
              onExport={handleExportPass}
              onPrint={handlePrintPass}
              loadingFormat={exportingFmt}
              label="Export / Print"
              variant="primary"
            />
            <Button variant="secondary" size="sm" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
};
