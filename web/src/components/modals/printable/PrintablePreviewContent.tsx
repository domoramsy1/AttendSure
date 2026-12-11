// AttendSure Web - Printable Pack Paper Preview Renderer
// File: D:\AttendSure\web\src\components\modals\printable\PrintablePreviewContent.tsx

import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, ShieldCheck } from 'lucide-react';
import { resolveMediaUrl } from '../../../api/client';
import { useSchool } from '../../../context/SchoolContext';
import { useTheme } from '../../../context/ThemeContext';
import { isSafeImageUrl, QR_COLORS } from '../../../theme/tokens';
import { QrCodeSvg } from '../../common/QrCodeSvg';
import type { PageSetupConfig } from '../../../types/pageSetup';
import type {
  ClassListBlock,
  PrintPackPayload,
  QrCardItem,
  TeacherScheduleBlock,
} from './printableShared';
import {
  ClassListSheet,
  DepEdSheetFooter,
  DepEdSheetHeader,
  SheetSignatures,
  TeacherScheduleSheet,
} from './PrintableSheetParts';

interface PrintablePreviewContentProps {
  payload: PrintPackPayload | null;
  pageConfig: PageSetupConfig;
  sheetPageStyle: React.CSSProperties;
}

const TEACHER_DIR_PREVIEW_PAGE_SIZE = 40;

type PacketPreviewEntry =
  | { kind: 'SCHEDULE'; key: string; schedule: TeacherScheduleBlock }
  | { kind: 'CLASS_LIST'; key: string; classList: ClassListBlock };

export const PrintablePreviewContent: React.FC<PrintablePreviewContentProps> = ({
  payload,
  pageConfig,
  sheetPageStyle,
}) => {
  const { tokens, brand, fonts, radius } = useTheme();
  const { school: ctxSchool } = useSchool();
  const [previewPage, setPreviewPage] = useState<number>(1);

  useEffect(() => {
    setPreviewPage(1);
  }, [payload, pageConfig.orientation, pageConfig.layoutMode]);

  const packetEntries = useMemo<PacketPreviewEntry[]>(() => {
    if (!payload || payload.pack_type !== 'COMPLETE_TEACHER_PACKET') return [];
    const list: PacketPreviewEntry[] = [];
    (payload.packets || []).forEach((pkt) => {
      list.push({
        kind: 'SCHEDULE',
        key: `pkt-sched-${pkt.teacher_id}`,
        schedule: pkt,
      });
      (pkt.class_lists || []).forEach((cl) => {
        list.push({
          kind: 'CLASS_LIST',
          key: `pkt-${pkt.teacher_id}-cl-${cl.section_id}`,
          classList: cl,
        });
      });
    });
    return list;
  }, [payload]);

  if (!payload) return null;

  const rawCardLogo = resolveMediaUrl(
    payload.school?.school_logo ||
      ctxSchool.school_logo ||
      payload.school?.left_logo ||
      ctxSchool.left_logo
  );
  const cardEmblemUrl = rawCardLogo && isSafeImageUrl(rawCardLogo) ? rawCardLogo : null;

  const paperCellStyle: React.CSSProperties = {
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: tokens.borderStrong,
    padding: '5px 7px',
    fontSize: '0.74rem',
    color: QR_COLORS.foreground,
    verticalAlign: 'top',
  };

  const paperThStyle: React.CSSProperties = {
    ...paperCellStyle,
    backgroundColor: tokens.primaryLight,
    fontWeight: 800,
    fontSize: '0.70rem',
    textTransform: 'uppercase',
  };

  const renderPreviewPager = (totalPages: number, summaryLabel: string) => {
    if (totalPages <= 1) return null;
    const safePage = Math.min(Math.max(1, previewPage), totalPages);
    return (
      <div
        className="no-print"
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 8,
          marginBottom: 12,
          padding: '8px 12px',
          borderRadius: radius.sm,
          borderWidth: 1,
          borderStyle: 'solid',
          borderColor: tokens.borderSubtle,
          backgroundColor: tokens.bgSurfaceSubtle,
          color: tokens.textPrimary,
          fontSize: fonts.size.xs,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <strong style={{ color: brand.primary }}>
            Preview Page {safePage} of {totalPages}
          </strong>
          <span style={{ color: tokens.textSecondary }}>
            &bull; {summaryLabel} (Print &amp; Downloads always include all pages)
          </span>
        </div>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => setPreviewPage((p) => Math.max(1, p - 1))}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              padding: '4px 10px',
              borderRadius: radius.sm,
              borderWidth: 1,
              borderStyle: 'solid',
              borderColor: tokens.borderStrong,
              backgroundColor: tokens.bgSurface,
              color: safePage <= 1 ? tokens.textMuted : tokens.textPrimary,
              fontWeight: 700,
              fontSize: fonts.size.xs,
              cursor: safePage <= 1 ? 'not-allowed' : 'pointer',
              opacity: safePage <= 1 ? 0.55 : 1,
            }}
          >
            <ChevronLeft size={13} />
            <span>Prev</span>
          </button>
          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => setPreviewPage((p) => Math.min(totalPages, p + 1))}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              padding: '4px 10px',
              borderRadius: radius.sm,
              borderWidth: 1,
              borderStyle: 'solid',
              borderColor: tokens.borderStrong,
              backgroundColor: tokens.bgSurface,
              color: safePage >= totalPages ? tokens.textMuted : tokens.textPrimary,
              fontWeight: 700,
              fontSize: fonts.size.xs,
              cursor: safePage >= totalPages ? 'not-allowed' : 'pointer',
              opacity: safePage >= totalPages ? 0.55 : 1,
            }}
          >
            <span>Next</span>
            <ChevronRight size={13} />
          </button>
        </div>
      </div>
    );
  };

  if (payload.pack_type === 'CLASS_SCHEDULE') {
    const blocks = payload.teacher_schedules || [];
    if (blocks.length === 0) {
      return <div style={{ textAlign: 'center', padding: 28 }}>No active class schedules matched your filter.</div>;
    }
    const safePage = Math.min(Math.max(1, previewPage), blocks.length);
    const activeSchedule = blocks[safePage - 1];
    return (
      <>
        {renderPreviewPager(blocks.length, `${blocks.length} teacher schedule sheets`)}
        <TeacherScheduleSheet
          key={`ts-${activeSchedule.teacher_id}`}
          schedule={activeSchedule}
          school={payload.school}
          sheetPageStyle={sheetPageStyle}
          paperCellStyle={paperCellStyle}
          paperThStyle={paperThStyle}
        />
      </>
    );
  }

  if (payload.pack_type === 'CLASS_LIST') {
    const lists = payload.class_lists || [];
    if (lists.length === 0) {
      return <div style={{ textAlign: 'center', padding: 28 }}>No enrolled students matched your filter.</div>;
    }
    const safePage = Math.min(Math.max(1, previewPage), lists.length);
    const activeList = lists[safePage - 1];
    return (
      <>
        {renderPreviewPager(lists.length, `${lists.length} section class lists`)}
        <ClassListSheet
          key={`cl-${activeList.section_id}`}
          classList={activeList}
          school={payload.school}
          sheetPageStyle={sheetPageStyle}
          paperCellStyle={paperCellStyle}
          paperThStyle={paperThStyle}
        />
      </>
    );
  }

  if (payload.pack_type === 'QR_ID_CARDS') {
    const cards = payload.cards || [];
    if (cards.length === 0) {
      return (
        <div className="print-pack-page" data-print-page="true" style={sheetPageStyle}>
          <DepEdSheetHeader
            school={payload.school}
            docTitle="Printable Student QR ID Cards"
            subtitle="Total Cards: 0 • Cut along dashed lines • Signed classroom camera QR codes"
          />
          <div style={{ textAlign: 'center', padding: 28 }}>No students matched your filter for QR ID cards.</div>
        </div>
      );
    }

    const perPage = pageConfig.orientation === 'landscape' ? 8 : 6;
    const totalPages = Math.max(1, Math.ceil(cards.length / perPage));
    const safePage = Math.min(Math.max(1, previewPage), totalPages);
    const startIdx = (safePage - 1) * perPage;
    const chunk: QrCardItem[] = cards.slice(startIdx, startIdx + perPage);

    return (
      <>
        {renderPreviewPager(totalPages, `${cards.length} student QR ID cards`)}
        <div key={`qr-page-${safePage}`} className="print-pack-page" data-print-page="true" style={sheetPageStyle}>
          <DepEdSheetHeader
            school={payload.school}
            docTitle="Printable Student QR ID Cards"
            subtitle={`Total Cards: ${cards.length} • Page ${safePage} of ${totalPages} • Cut along dashed lines`}
          />
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12 }}>
            {chunk.map((card) => (
              <div
                key={card.student_id}
                className="qr-card-item"
                style={{
                  borderWidth: 1.5,
                  borderStyle: 'dashed',
                  borderColor: tokens.borderStrong,
                  borderRadius: 10,
                  overflow: 'hidden',
                  backgroundColor: QR_COLORS.background,
                }}
              >
                <div
                  style={{
                    backgroundColor: brand.buttonBg,
                    color: tokens.onPrimary,
                    padding: '8px 10px',
                    textAlign: 'center',
                  }}
                >
                  <div
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      fontSize: '0.68rem',
                      fontWeight: 800,
                    }}
                  >
                    {cardEmblemUrl ? (
                      <img
                        src={cardEmblemUrl}
                        alt="School Logo"
                        crossOrigin="anonymous"
                        style={{
                          width: 20,
                          height: 20,
                          objectFit: 'contain',
                          borderRadius: 4,
                          backgroundColor: QR_COLORS.background,
                          padding: 1,
                        }}
                      />
                    ) : (
                      <ShieldCheck size={12} />
                    )}
                    <span>OFFICIAL STUDENT QR ID</span>
                  </div>
                  <div style={{ fontSize: '0.64rem', opacity: 0.92, marginTop: 1 }}>{card.school_name}</div>
                </div>

                <div
                  style={{
                    padding: '10px 12px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                  }}
                >
                  <div style={{ textAlign: 'left', flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 800, fontSize: '0.84rem', color: QR_COLORS.foreground }}>
                      {card.full_name}
                    </div>
                    <div style={{ fontSize: '0.72rem', color: QR_COLORS.foreground, marginTop: 2 }}>
                      {card.grade_section}
                    </div>
                    <div
                      style={{
                        fontFamily: fonts.mono,
                        fontSize: '0.74rem',
                        fontWeight: 800,
                        color: brand.primary,
                        marginTop: 5,
                      }}
                    >
                      LRN: {card.lrn}
                    </div>
                    <div style={{ fontSize: '0.66rem', color: QR_COLORS.foreground, marginTop: 4 }}>
                      Adviser: {card.adviser_name}
                    </div>
                    <div style={{ fontSize: '0.64rem', color: QR_COLORS.foreground, marginTop: 1 }}>
                      SY {card.school_year || payload.school?.school_year || '—'}
                    </div>
                  </div>

                  <div
                    style={{
                      padding: 4,
                      borderWidth: 1,
                      borderStyle: 'solid',
                      borderColor: tokens.borderStrong,
                      borderRadius: 6,
                      backgroundColor: QR_COLORS.background,
                      flexShrink: 0,
                    }}
                  >
                    <QrCodeSvg value={card.qr_payload} size={92} label={`QR code for ${card.full_name}`} />
                  </div>
                </div>
              </div>
            ))}
          </div>
          <DepEdSheetFooter school={payload.school} generatedAt={payload.generated_at} />
        </div>
      </>
    );
  }

  if (payload.pack_type === 'TEACHER_DIRECTORY') {
    const teachers = payload.teachers || [];
    const totalPages = Math.max(1, Math.ceil(teachers.length / TEACHER_DIR_PREVIEW_PAGE_SIZE));
    const safePage = Math.min(Math.max(1, previewPage), totalPages);
    const startIdx = (safePage - 1) * TEACHER_DIR_PREVIEW_PAGE_SIZE;
    const visibleTeachers = teachers.slice(startIdx, startIdx + TEACHER_DIR_PREVIEW_PAGE_SIZE);

    return (
      <>
        {renderPreviewPager(totalPages, `${teachers.length} teachers`)}
        <div className="print-pack-page" data-print-page="true" style={sheetPageStyle}>
          <DepEdSheetHeader
            school={payload.school}
            docTitle="School Teachers Directory"
            subtitle={`Total Teachers: ${teachers.length} • Generated: ${payload.generated_at}`}
          />
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                <th style={paperThStyle}>Employee ID</th>
                <th style={paperThStyle}>Full Name</th>
                <th style={paperThStyle}>Position</th>
                <th style={paperThStyle}>Department</th>
                <th style={paperThStyle}>Status</th>
                <th style={paperThStyle}>Advisory Class</th>
                <th style={{ ...paperThStyle, textAlign: 'right' }}>Classes</th>
                <th style={paperThStyle}>Contact</th>
                <th style={paperThStyle}>Phone Binding</th>
              </tr>
            </thead>
            <tbody>
              {visibleTeachers.length === 0 ? (
                <tr>
                  <td colSpan={9} style={{ ...paperCellStyle, textAlign: 'center', fontStyle: 'italic' }}>
                    No teachers matched your filter.
                  </td>
                </tr>
              ) : (
                visibleTeachers.map((t) => (
                  <tr key={t.teacher_id}>
                    <td style={{ ...paperCellStyle, fontFamily: fonts.mono }}>{t.employee_id}</td>
                    <td style={{ ...paperCellStyle, fontWeight: 700 }}>{t.full_name}</td>
                    <td style={paperCellStyle}>{t.position}</td>
                    <td style={paperCellStyle}>{t.department}</td>
                    <td style={paperCellStyle}>{t.teaching_status}</td>
                    <td style={paperCellStyle}>{t.advisory_label}</td>
                    <td style={{ ...paperCellStyle, textAlign: 'right' }}>
                      {t.scheduled_periods_count} ({t.weekly_hours.toFixed(1)}h)
                    </td>
                    <td style={paperCellStyle}>{t.contact_number || t.email || '—'}</td>
                    <td style={paperCellStyle}>{t.phone_status}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          <SheetSignatures school={payload.school} preparedLabel="Prepared By:" preparedName={payload.generated_by} />
          <DepEdSheetFooter school={payload.school} generatedAt={payload.generated_at} />
        </div>
      </>
    );
  }

  // COMPLETE_TEACHER_PACKET
  if (packetEntries.length === 0) {
    return <div style={{ textAlign: 'center', padding: 28 }}>No schedules or class lists matched your filter.</div>;
  }

  const safePage = Math.min(Math.max(1, previewPage), packetEntries.length);
  const activeEntry = packetEntries[safePage - 1];

  return (
    <>
      {renderPreviewPager(packetEntries.length, `${packetEntries.length} total sheets in teacher packet`)}
      {activeEntry.kind === 'SCHEDULE' ? (
        <TeacherScheduleSheet
          key={activeEntry.key}
          schedule={activeEntry.schedule}
          school={payload.school}
          sheetPageStyle={sheetPageStyle}
          paperCellStyle={paperCellStyle}
          paperThStyle={paperThStyle}
        />
      ) : (
        <ClassListSheet
          key={activeEntry.key}
          classList={activeEntry.classList}
          school={payload.school}
          sheetPageStyle={sheetPageStyle}
          paperCellStyle={paperCellStyle}
          paperThStyle={paperThStyle}
        />
      )}
    </>
  );
};
