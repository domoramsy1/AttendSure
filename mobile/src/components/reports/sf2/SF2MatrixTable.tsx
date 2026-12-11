// AttendSure Mobile - SF2 25-Day Learner Attendance Matrix Table
// File: D:\AttendSure\mobile\src\components\reports\sf2\SF2MatrixTable.tsx

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { cleanText } from '../../../constants/theme';
import {
  SF2_COL_ABSENT,
  SF2_COL_MONTH_TOTAL,
  SF2_COL_NAME,
  SF2_COL_NUM,
  SF2_COL_REMARKS,
  SF2_COL_TARDY,
  SF2_DAY_CELL_WIDTH,
  SF2_DAYS_TOTAL_WIDTH,
  SF2_TABLE_WIDTH,
  SF2_TALLY_LABEL_WIDTH,
  type SF2DailyTotals,
  type SF2Learner,
  type SF2TotalsSummary,
  type SchoolDay,
} from './sf2Shared';

export interface SF2MatrixTableProps {
  males: SF2Learner[];
  females: SF2Learner[];
  schoolDays: SchoolDay[];
  standardSchoolDays: SchoolDay[];
  dailyAttendanceTotals: SF2DailyTotals;
  totalsSummary: SF2TotalsSummary;
  sectionName?: string;
  notice?: string;
}

const renderAttendanceCell = (
  status?: string | number | null,
  isSchoolDay = true,
  isFuture = false
) => {
  if (!isSchoolDay) {
    return <View style={styles.attCell} />;
  }
  if (isFuture) {
    return <View style={[styles.attCell, styles.attCellFuture]} />;
  }

  const s = String(status ?? '').toLowerCase().trim();
  if (!s) {
    return (
      <View style={[styles.attCell, styles.attCellUnrecorded]}>
        <Text style={styles.textUnrecorded}>—</Text>
      </View>
    );
  }
  if (s === 'absent' || s === 'x' || s === '1' || s === 'a') {
    return (
      <View style={styles.attCell}>
        <Text style={styles.textAbsent}>(x)</Text>
      </View>
    );
  }
  if (s === 'tardy' || s === 'late' || s === '2' || s === 't') {
    return (
      <View style={styles.attCell}>
        <View style={styles.triangleUpperShaded} />
      </View>
    );
  }
  if (s === 'cutting' || s === 'cc' || s === '3' || s === 'c') {
    return (
      <View style={styles.attCell}>
        <View style={styles.triangleLowerShaded} />
      </View>
    );
  }
  return <View style={styles.attCell} />;
};

export const SF2MatrixTable: React.FC<SF2MatrixTableProps> = ({
  males,
  females,
  schoolDays,
  standardSchoolDays,
  dailyAttendanceTotals,
  totalsSummary,
  sectionName,
  notice,
}) => {
  const isListEmpty = males.length === 0 && females.length === 0;

  const renderLearnerRow = (learner: SF2Learner, rowIdx: number, prefix: 'male' | 'female') => (
    <View key={`${prefix}-row-${rowIdx}-${learner.id || rowIdx}`} style={styles.tableRowData}>
      <View style={[styles.tdCell, { width: SF2_COL_NUM }]}>
        <Text style={styles.tdText}>{rowIdx + 1}</Text>
      </View>
      <View style={[styles.tdCell, { width: SF2_COL_NAME, alignItems: 'flex-start', paddingLeft: 4 }]}>
        <Text style={styles.tdLearnerName} numberOfLines={1}>
          {cleanText(learner.name, 120)}
        </Text>
      </View>

      {standardSchoolDays.map((sd, colIdx) => {
        const isRealDay = colIdx < schoolDays.length;
        const status = isRealDay ? learner.attendance?.[sd.dateNumber] : undefined;
        return (
          <View key={`${prefix[0]}-${learner.id || rowIdx}-col-${colIdx}`} style={styles.dayDataCell}>
            {renderAttendanceCell(status, isRealDay, Boolean(sd.isFuture))}
          </View>
        );
      })}

      <View style={[styles.tdCell, { width: SF2_COL_ABSENT }]}>
        <Text style={styles.tdTotalAbsent}>{learner.total_absent || ''}</Text>
      </View>
      <View style={[styles.tdCell, { width: SF2_COL_TARDY }]}>
        <Text style={styles.tdTotalTardy}>{learner.total_tardy || ''}</Text>
      </View>
      <View
        style={[
          styles.tdCell,
          styles.lastCell,
          { width: SF2_COL_REMARKS, alignItems: 'flex-start', paddingLeft: 4 },
        ]}
      >
        <Text style={styles.tdRemarks} numberOfLines={1}>
          {cleanText(learner.remarks, 120)}
        </Text>
      </View>
    </View>
  );

  return (
    <View style={styles.matrixTable}>
      <View style={styles.tableRowHeader}>
        <View style={[styles.thCell, { width: SF2_COL_NUM }]}>
          <Text style={styles.thText}>#</Text>
        </View>
        <View style={[styles.thCell, { width: SF2_COL_NAME, paddingHorizontal: 3 }]}>
          <Text style={styles.thText}>LEARNER&apos;S NAME</Text>
          <Text style={styles.thSubText}>(Last Name, First Name, Middle Name)</Text>
        </View>

        <View style={styles.daysContainer}>
          <View style={styles.daysTopBanner}>
            <Text style={styles.daysBannerText}>
              (1st row for date, 2nd row for Day: M,T,W,TH,F)
            </Text>
          </View>
          <View style={styles.daysRowNumbers}>
            {standardSchoolDays.map((sd, colIdx) => (
              <View key={`dnum-col-${colIdx}`} style={styles.dayColCell}>
                <Text style={styles.dayNumText}>{sd.dateNumber}</Text>
              </View>
            ))}
          </View>
          <View style={styles.daysRowLetters}>
            {standardSchoolDays.map((sd, colIdx) => (
              <View key={`dday-col-${colIdx}`} style={styles.dayColCell}>
                <Text style={styles.dayLetterText}>{sd.dayOfWeek}</Text>
              </View>
            ))}
          </View>
        </View>

        <View style={[styles.thCell, { width: SF2_COL_MONTH_TOTAL }]}>
          <Text style={styles.thText}>Total for the{'\n'}Month</Text>
          <View style={styles.absTarSubRow}>
            <View
              style={[
                styles.absTarCell,
                { width: SF2_COL_ABSENT, borderRightWidth: 1, borderColor: '#000000' },
              ]}
            >
              <Text style={styles.thSmall}>ABSENT</Text>
            </View>
            <View style={[styles.absTarCell, { width: SF2_COL_TARDY }]}>
              <Text style={styles.thSmall}>TARDY</Text>
            </View>
          </View>
        </View>

        <View
          style={[styles.thCell, styles.lastCell, { width: SF2_COL_REMARKS, paddingHorizontal: 4 }]}
        >
          <Text style={styles.thText}>
            REMARK/S (If DROPPED OUT, state reason, please refer to legend number 2.{'\n'}
            If TRANSFERRED IN/OUT, write the name of School.)
          </Text>
        </View>
      </View>

      {isListEmpty ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyText}>
            {notice ||
              `No student attendance records found for Section ${sectionName || 'this class'}.`}
          </Text>
        </View>
      ) : (
        <>
          {males.map((m, idx) => renderLearnerRow(m, idx, 'male'))}

          <View style={styles.tallyRow}>
            <View
              style={[
                styles.tdCell,
                { width: SF2_TALLY_LABEL_WIDTH, alignItems: 'flex-start', paddingLeft: 6 },
              ]}
            >
              <Text style={styles.tallyLabel}>&larr; MALE | TOTAL Per Day &rarr;</Text>
            </View>
            {standardSchoolDays.map((sd, colIdx) => (
              <View key={`m-tot-col-${colIdx}`} style={styles.dayDataCell}>
                <Text style={styles.tallyCountText}>
                  {colIdx < schoolDays.length && !sd.isFuture
                    ? dailyAttendanceTotals.males[colIdx]
                    : ''}
                </Text>
              </View>
            ))}
            <View style={[styles.tdCell, { width: SF2_COL_ABSENT }]}>
              <Text style={styles.tallyCountText}>{totalsSummary.maleAbsent || ''}</Text>
            </View>
            <View style={[styles.tdCell, { width: SF2_COL_TARDY }]}>
              <Text style={styles.tallyCountText}>{totalsSummary.maleTardy || ''}</Text>
            </View>
            <View style={[styles.tdCell, styles.lastCell, { width: SF2_COL_REMARKS }]} />
          </View>

          {females.map((f, idx) => renderLearnerRow(f, idx, 'female'))}

          <View style={styles.tallyRow}>
            <View
              style={[
                styles.tdCell,
                { width: SF2_TALLY_LABEL_WIDTH, alignItems: 'flex-start', paddingLeft: 6 },
              ]}
            >
              <Text style={styles.tallyLabel}>&larr; FEMALE | TOTAL Per Day &rarr;</Text>
            </View>
            {standardSchoolDays.map((sd, colIdx) => (
              <View key={`f-tot-col-${colIdx}`} style={styles.dayDataCell}>
                <Text style={styles.tallyCountText}>
                  {colIdx < schoolDays.length && !sd.isFuture
                    ? dailyAttendanceTotals.females[colIdx]
                    : ''}
                </Text>
              </View>
            ))}
            <View style={[styles.tdCell, { width: SF2_COL_ABSENT }]}>
              <Text style={styles.tallyCountText}>{totalsSummary.femaleAbsent || ''}</Text>
            </View>
            <View style={[styles.tdCell, { width: SF2_COL_TARDY }]}>
              <Text style={styles.tallyCountText}>{totalsSummary.femaleTardy || ''}</Text>
            </View>
            <View style={[styles.tdCell, styles.lastCell, { width: SF2_COL_REMARKS }]} />
          </View>

          <View style={[styles.tallyRow, { backgroundColor: '#f1f5f9', borderBottomWidth: 0 }]}>
            <View
              style={[
                styles.tdCell,
                { width: SF2_TALLY_LABEL_WIDTH, alignItems: 'flex-start', paddingLeft: 6 },
              ]}
            >
              <Text style={[styles.tallyLabel, { fontWeight: '900' }]}>Combined TOTAL PER DAY</Text>
            </View>
            {standardSchoolDays.map((sd, colIdx) => (
              <View key={`c-tot-col-${colIdx}`} style={styles.dayDataCell}>
                <Text style={[styles.tallyCountText, { fontWeight: '900' }]}>
                  {colIdx < schoolDays.length && !sd.isFuture
                    ? dailyAttendanceTotals.combined[colIdx]
                    : ''}
                </Text>
              </View>
            ))}
            <View style={[styles.tdCell, { width: SF2_COL_ABSENT }]}>
              <Text style={[styles.tallyCountText, { fontWeight: '900' }]}>
                {totalsSummary.combinedAbsent || ''}
              </Text>
            </View>
            <View style={[styles.tdCell, { width: SF2_COL_TARDY }]}>
              <Text style={[styles.tallyCountText, { fontWeight: '900' }]}>
                {totalsSummary.combinedTardy || ''}
              </Text>
            </View>
            <View style={[styles.tdCell, styles.lastCell, { width: SF2_COL_REMARKS }]} />
          </View>
        </>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  matrixTable: {
    borderWidth: 1,
    borderColor: '#000000',
    backgroundColor: '#ffffff',
    width: SF2_TABLE_WIDTH,
  },
  tableRowHeader: {
    flexDirection: 'row',
    borderBottomWidth: 1.2,
    borderColor: '#000000',
    backgroundColor: '#ffffff',
  },
  thCell: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRightWidth: 1,
    borderColor: '#000000',
    paddingVertical: 2,
  },
  thText: {
    fontSize: 7.5,
    fontWeight: '800',
    color: '#000000',
    textAlign: 'center',
    lineHeight: 9.5,
  },
  thSubText: {
    fontSize: 6.5,
    color: '#000000',
    textAlign: 'center',
    marginTop: 1,
  },
  thSmall: {
    fontSize: 6.5,
    fontWeight: '800',
    color: '#000000',
    textAlign: 'center',
  },
  lastCell: { borderRightWidth: 0 },
  daysContainer: { width: SF2_DAYS_TOTAL_WIDTH },
  daysTopBanner: {
    borderBottomWidth: 1,
    borderRightWidth: 0.8,
    borderColor: '#000000',
    paddingVertical: 1,
    alignItems: 'center',
  },
  daysBannerText: { fontSize: 6.8, fontStyle: 'italic', color: '#000000' },
  daysRowNumbers: { flexDirection: 'row', borderBottomWidth: 1, borderColor: '#000000' },
  daysRowLetters: { flexDirection: 'row' },
  dayColCell: {
    width: SF2_DAY_CELL_WIDTH,
    alignItems: 'center',
    justifyContent: 'center',
    borderRightWidth: 0.8,
    borderColor: '#000000',
    paddingVertical: 1,
  },
  dayNumText: { fontSize: 7.2, fontWeight: '800', color: '#000000' },
  dayLetterText: { fontSize: 6.5, fontWeight: '700', color: '#000000' },
  absTarSubRow: {
    flexDirection: 'row',
    width: '100%',
    borderTopWidth: 1,
    borderColor: '#000000',
    marginTop: 2,
  },
  absTarCell: { alignItems: 'center', justifyContent: 'center', paddingVertical: 1 },
  tableRowData: {
    flexDirection: 'row',
    borderBottomWidth: 0.8,
    borderColor: '#000000',
    minHeight: 16,
    alignItems: 'center',
  },
  tdCell: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRightWidth: 0.8,
    borderColor: '#000000',
    paddingVertical: 1,
    height: 16,
  },
  tdText: { fontSize: 7.5, color: '#000000', fontWeight: '600' },
  tdLearnerName: { fontSize: 7.5, color: '#000000', fontWeight: '700' },
  dayDataCell: {
    width: SF2_DAY_CELL_WIDTH,
    height: 16,
    borderRightWidth: 0.8,
    borderColor: '#000000',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 0,
    backgroundColor: '#ffffff',
  },
  tdTotalAbsent: { fontSize: 7.5, fontWeight: '800', color: '#dc2626' },
  tdTotalTardy: { fontSize: 7.5, fontWeight: '800', color: '#d97706' },
  tdRemarks: { fontSize: 6.8, color: '#000000' },
  attCell: {
    width: 20,
    height: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#ffffff',
    position: 'relative',
    overflow: 'hidden',
  },
  attCellFuture: { backgroundColor: '#f1f5f9' },
  attCellUnrecorded: { backgroundColor: '#f8fafc' },
  textUnrecorded: {
    fontSize: 7.5,
    fontWeight: '700',
    color: '#94a3b8',
    lineHeight: 9,
    textAlign: 'center',
  },
  textAbsent: {
    fontSize: 7.5,
    fontWeight: '900',
    color: '#000000',
    lineHeight: 9,
    textAlign: 'center',
  },
  triangleUpperShaded: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: 0,
    height: 0,
    borderStyle: 'solid',
    borderTopWidth: 15,
    borderRightWidth: 20,
    borderTopColor: '#000000',
    borderRightColor: 'transparent',
  },
  triangleLowerShaded: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 0,
    height: 0,
    borderStyle: 'solid',
    borderBottomWidth: 15,
    borderLeftWidth: 20,
    borderBottomColor: '#000000',
    borderLeftColor: 'transparent',
  },
  tallyRow: {
    flexDirection: 'row',
    borderBottomWidth: 1.2,
    borderColor: '#000000',
    minHeight: 17,
    alignItems: 'center',
    backgroundColor: '#ffffff',
  },
  tallyLabel: { fontSize: 7.5, fontWeight: '800', color: '#000000' },
  tallyCountText: { fontSize: 7.5, fontWeight: '800', color: '#000000' },
  emptyBox: { padding: 18, alignItems: 'center' },
  emptyText: { fontSize: 10, color: '#64748b' },
});

export default SF2MatrixTable;
