// AttendSure Mobile - SF2 Guidelines, Codes & Monthly Summary Block
// File: D:\AttendSure\mobile\src\components\reports\sf2\SF2BottomSummary.tsx

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { formatEnrolmentPct, SF2_TABLE_WIDTH } from './sf2Shared';

export interface SF2BottomSummaryProps {
  monthLabel: string;
  daysOfClassesDisplay: string;
  metrics: any;
  malesCount: number;
  femalesCount: number;
  resolvedTeacherName: string;
  resolvedSchoolHead: string;
}

export const SF2BottomSummary: React.FC<SF2BottomSummaryProps> = ({
  monthLabel,
  daysOfClassesDisplay,
  metrics,
  malesCount,
  femalesCount,
  resolvedTeacherName,
  resolvedSchoolHead,
}) => {
  const safeMetrics = metrics || {};
  const maleEnrolmentJune = safeMetrics?.enrolment_june?.m ?? 0;
  const femaleEnrolmentJune = safeMetrics?.enrolment_june?.f ?? 0;
  const totalEnrolmentJune =
    safeMetrics?.enrolment_june?.total ?? maleEnrolmentJune + femaleEnrolmentJune;

  const maleRegisteredEnd = safeMetrics?.registered_end?.m ?? malesCount;
  const femaleRegisteredEnd = safeMetrics?.registered_end?.f ?? femalesCount;
  const totalRegisteredEnd =
    safeMetrics?.registered_end?.total ?? maleRegisteredEnd + femaleRegisteredEnd;

  const percEnrolmentM = formatEnrolmentPct(safeMetrics?.percentage_enrolment?.m);
  const percEnrolmentF = formatEnrolmentPct(safeMetrics?.percentage_enrolment?.f);
  const percEnrolmentTotal = formatEnrolmentPct(safeMetrics?.percentage_enrolment?.total);

  const adaM = Number(safeMetrics?.average_daily_attendance?.m ?? 0).toFixed(1);
  const adaF = Number(safeMetrics?.average_daily_attendance?.f ?? 0).toFixed(1);
  const adaTotal = Number(
    safeMetrics?.average_daily_attendance?.total ?? Number(adaM) + Number(adaF)
  ).toFixed(1);

  const percAttM = Number(safeMetrics?.percentage_attendance?.m ?? 0).toFixed(1);
  const percAttF = Number(safeMetrics?.percentage_attendance?.f ?? 0).toFixed(1);
  const percAttTotal = Number(safeMetrics?.percentage_attendance?.total ?? 0).toFixed(1);

  return (
    <View style={styles.bottomBlockContainer}>
      <View style={styles.guidelinesCol}>
        <Text style={styles.blockHeading}>GUIDELINES:</Text>
        <Text style={styles.guidelineP}>
          1. The attendance shall be accomplished daily. Refer to the codes for checking
          learners&apos; attendance.
        </Text>
        <Text style={styles.guidelineP}>
          2. Dates shall be written in the preceding columns beside Learner&apos;s Name.
        </Text>
        <Text style={styles.guidelineP}>3. To compute the following:</Text>

        <View style={styles.formulaRow}>
          <Text style={styles.formulaLabel}>a. Percentage of Enrolment =</Text>
          <View style={styles.fractionWrap}>
            <Text style={styles.fractionNumerator}>
              Registered Learner as of End of the Month
            </Text>
            <View style={styles.fractionBar} />
            <Text style={styles.fractionDenominator}>
              Enrolment as of 1st Friday of June
            </Text>
          </View>
          <Text style={styles.multiplyText}>x 100</Text>
        </View>

        <View style={styles.formulaRow}>
          <Text style={styles.formulaLabel}>b. Average Daily Attendance =</Text>
          <View style={styles.fractionWrap}>
            <Text style={styles.fractionNumerator}>Total Daily Attendance</Text>
            <View style={styles.fractionBar} />
            <Text style={styles.fractionDenominator}>
              Number of School Days in reporting month
            </Text>
          </View>
        </View>

        <View style={styles.formulaRow}>
          <Text style={styles.formulaLabel}>c. Percentage of Attendance for the month =</Text>
          <View style={styles.fractionWrap}>
            <Text style={styles.fractionNumerator}>Average daily attendance</Text>
            <View style={styles.fractionBar} />
            <Text style={styles.fractionDenominator}>
              Registered Learner as of End of the month
            </Text>
          </View>
          <Text style={styles.multiplyText}>x 100</Text>
        </View>

        <Text style={styles.guidelineP}>
          4. Every End of the month, the class adviser will submit this form to the office of the
          principal for recording of summary table into the School Form 4. Once signed by the
          principal, this form should be returned to the adviser.
        </Text>
        <Text style={styles.guidelineP}>
          5. The adviser will extend necessary intervention including but not limited to home
          visitation to learner/s that committed 5 consecutive days of absences or those with
          potentials of dropping out.
        </Text>
        <Text style={styles.guidelineP}>
          6. Attendance performance of learner is expected to reflect in Form 137 and Form 138
          every grading period.
        </Text>
        <Text style={styles.guidelineFooter}>
          Beginning of School Year cut-off report is every 1st Friday of School Calendar Days
        </Text>
      </View>

      <View style={styles.codesAndReasonsCol}>
        <Text style={styles.blockHeading}>1. CODES FOR CHECKING ATTENDANCE</Text>
        <Text style={styles.codeText}>
          <Text style={{ fontWeight: '800' }}>blank </Text>- Present
        </Text>
        <Text style={styles.codeText}>
          <Text style={{ fontWeight: '800' }}>(x) </Text>- Absent
        </Text>
        <Text style={styles.codeText}>
          <Text style={{ fontWeight: '800' }}>Tardy </Text>(half shaded Upper for Late Comer,
          Lower for Cutting Classes)
        </Text>
        <Text style={styles.codeText}>
          <Text style={{ fontWeight: '800' }}>— </Text>- Not Recorded •{' '}
          <Text style={{ fontWeight: '800' }}>Shaded </Text>- Upcoming
        </Text>

        <View style={styles.legendVisualRow}>
          <View style={styles.legendBox}>
            <View style={styles.triangleUpperShadedLegend} />
          </View>
          <Text style={styles.legendLabel}>Late Comer</Text>

          <View style={[styles.legendBox, { marginLeft: 12 }]}>
            <View style={styles.triangleLowerShadedLegend} />
          </View>
          <Text style={styles.legendLabel}>Cutting Classes</Text>
        </View>

        <Text style={[styles.blockHeading, { marginTop: 6 }]}>2. REASONS/CAUSES OF DROP-OUTS</Text>

        <Text style={styles.reasonSection}>a. Domestic-Related Factors</Text>
        <Text style={styles.reasonItem}>a.1. Had to take care of siblings</Text>
        <Text style={styles.reasonItem}>a.2. Early marriage/pregnancy</Text>
        <Text style={styles.reasonItem}>a.3. Family or guardian attitude toward schooling</Text>
        <Text style={styles.reasonItem}>a.4. Family problems</Text>

        <Text style={styles.reasonSection}>b. Individual-Related Factors</Text>
        <Text style={styles.reasonItem}>b.1. Illness</Text>
        <Text style={styles.reasonItem}>b.2. Overage</Text>
        <Text style={styles.reasonItem}>b.3. Death</Text>
        <Text style={styles.reasonItem}>b.4. Drug Abuse</Text>
        <Text style={styles.reasonItem}>b.5. Poor academic performance</Text>
        <Text style={styles.reasonItem}>b.6. Lack of interest/Distractions</Text>
        <Text style={styles.reasonItem}>b.7. Hunger/Malnutrition</Text>

        <Text style={styles.reasonSection}>c. School-Related Factors</Text>
        <Text style={styles.reasonItem}>c.1. Teacher Factor</Text>
        <Text style={styles.reasonItem}>c.2. Physical condition of classroom</Text>
        <Text style={styles.reasonItem}>c.3. Peer influence</Text>

        <Text style={styles.reasonSection}>d. Geographic/Environmental</Text>
        <Text style={styles.reasonItem}>d.1. Distance between home and school</Text>
        <Text style={styles.reasonItem}>
          d.2. Armed conflict (incl. Tribal wars &amp; clan feuds)
        </Text>
        <Text style={styles.reasonItem}>d.3. Calamities/Disasters</Text>

        <Text style={styles.reasonSection}>e. Financial-Related</Text>
        <Text style={styles.reasonItem}>e.1. Child labor, work</Text>

        <Text style={styles.reasonSection}>f. Others</Text>
      </View>

      <View style={styles.summaryTableCol}>
        <View style={styles.summaryMonthHeader}>
          <Text style={styles.summaryMonthTitle}>
            Month: <Text style={styles.summaryMonthVal}>{monthLabel}</Text>
          </Text>
          <Text style={styles.summaryDaysTitle}>
            No. of Days of Classes:{' '}
            <Text style={styles.summaryMonthVal}>{daysOfClassesDisplay}</Text>
          </Text>
        </View>

        <View style={styles.sumTableWrap}>
          <View style={styles.sumTableRowHeader}>
            <Text style={[styles.sumTableColTitle, { flex: 2.2 }]}>Summary for the Month</Text>
            <Text style={[styles.sumTableColTitle, { flex: 0.6 }]}>M</Text>
            <Text style={[styles.sumTableColTitle, { flex: 0.6 }]}>F</Text>
            <Text style={[styles.sumTableColTitle, { flex: 0.8 }]}>TOTAL</Text>
          </View>

          <View style={styles.sumTableRow}>
            <Text style={[styles.sumTableCellLabel, { flex: 2.2 }]}>
              Enrolment as of (1st Friday of June)
            </Text>
            <Text style={[styles.sumTableCellVal, { flex: 0.6 }]}>{maleEnrolmentJune}</Text>
            <Text style={[styles.sumTableCellVal, { flex: 0.6 }]}>{femaleEnrolmentJune}</Text>
            <Text style={[styles.sumTableCellVal, styles.lastCell, { flex: 0.8, fontWeight: '700' }]}>
              {totalEnrolmentJune}
            </Text>
          </View>

          <View style={styles.sumTableRow}>
            <Text style={[styles.sumTableCellLabel, { flex: 2.2 }]}>
              Late Enrollment during the month{'\n'}(beyond cut-off)
            </Text>
            <Text style={[styles.sumTableCellVal, { flex: 0.6 }]}>
              {safeMetrics?.late_enrolment?.m ?? 0}
            </Text>
            <Text style={[styles.sumTableCellVal, { flex: 0.6 }]}>
              {safeMetrics?.late_enrolment?.f ?? 0}
            </Text>
            <Text style={[styles.sumTableCellVal, styles.lastCell, { flex: 0.8, fontWeight: '700' }]}>
              {safeMetrics?.late_enrolment?.total ?? 0}
            </Text>
          </View>

          <View style={styles.sumTableRow}>
            <Text style={[styles.sumTableCellLabel, { flex: 2.2 }]}>
              Registered Learner as of end of the month
            </Text>
            <Text style={[styles.sumTableCellVal, { flex: 0.6 }]}>{maleRegisteredEnd}</Text>
            <Text style={[styles.sumTableCellVal, { flex: 0.6 }]}>{femaleRegisteredEnd}</Text>
            <Text style={[styles.sumTableCellVal, styles.lastCell, { flex: 0.8, fontWeight: '700' }]}>
              {totalRegisteredEnd}
            </Text>
          </View>

          <View style={styles.sumTableRow}>
            <Text style={[styles.sumTableCellLabel, { flex: 2.2 }]}>
              Percentage of Enrolment as of end of the month
            </Text>
            <Text style={[styles.sumTableCellVal, { flex: 0.6 }]}>{percEnrolmentM}</Text>
            <Text style={[styles.sumTableCellVal, { flex: 0.6 }]}>{percEnrolmentF}</Text>
            <Text style={[styles.sumTableCellVal, styles.lastCell, { flex: 0.8, fontWeight: '700' }]}>
              {percEnrolmentTotal}
            </Text>
          </View>

          <View style={styles.sumTableRow}>
            <Text style={[styles.sumTableCellLabel, { flex: 2.2 }]}>Average Daily Attendance</Text>
            <Text style={[styles.sumTableCellVal, { flex: 0.6 }]}>{adaM}</Text>
            <Text style={[styles.sumTableCellVal, { flex: 0.6 }]}>{adaF}</Text>
            <Text style={[styles.sumTableCellVal, styles.lastCell, { flex: 0.8, fontWeight: '700' }]}>
              {adaTotal}
            </Text>
          </View>

          <View style={styles.sumTableRow}>
            <Text style={[styles.sumTableCellLabel, { flex: 2.2 }]}>
              Percentage of Attendance for the month
            </Text>
            <Text style={[styles.sumTableCellVal, { flex: 0.6 }]}>{percAttM}%</Text>
            <Text style={[styles.sumTableCellVal, { flex: 0.6 }]}>{percAttF}%</Text>
            <Text style={[styles.sumTableCellVal, styles.lastCell, { flex: 0.8, fontWeight: '700' }]}>
              {percAttTotal}%
            </Text>
          </View>

          <View style={styles.sumTableRow}>
            <Text style={[styles.sumTableCellLabel, { flex: 2.2 }]}>
              Number of students with 5 consecutive days of absences:
            </Text>
            <Text style={[styles.sumTableCellVal, { flex: 0.6 }]}>
              {safeMetrics?.consecutive_5?.m ?? 0}
            </Text>
            <Text style={[styles.sumTableCellVal, { flex: 0.6 }]}>
              {safeMetrics?.consecutive_5?.f ?? 0}
            </Text>
            <Text style={[styles.sumTableCellVal, styles.lastCell, { flex: 0.8, fontWeight: '700' }]}>
              {safeMetrics?.consecutive_5?.total ?? safeMetrics?.consecutive_5_absent_count ?? 0}
            </Text>
          </View>

          <View style={styles.sumTableRow}>
            <Text style={[styles.sumTableCellLabel, { flex: 2.2 }]}>Drop out</Text>
            <Text style={[styles.sumTableCellVal, { flex: 0.6 }]}>
              {safeMetrics?.drop_out?.m ?? 0}
            </Text>
            <Text style={[styles.sumTableCellVal, { flex: 0.6 }]}>
              {safeMetrics?.drop_out?.f ?? 0}
            </Text>
            <Text style={[styles.sumTableCellVal, styles.lastCell, { flex: 0.8, fontWeight: '700' }]}>
              {safeMetrics?.drop_out?.total ?? 0}
            </Text>
          </View>

          <View style={styles.sumTableRow}>
            <Text style={[styles.sumTableCellLabel, { flex: 2.2 }]}>Transferred out</Text>
            <Text style={[styles.sumTableCellVal, { flex: 0.6 }]}>
              {safeMetrics?.transferred_out?.m ?? 0}
            </Text>
            <Text style={[styles.sumTableCellVal, { flex: 0.6 }]}>
              {safeMetrics?.transferred_out?.f ?? 0}
            </Text>
            <Text style={[styles.sumTableCellVal, styles.lastCell, { flex: 0.8, fontWeight: '700' }]}>
              {safeMetrics?.transferred_out?.total ?? 0}
            </Text>
          </View>

          <View style={[styles.sumTableRow, { borderBottomWidth: 0 }]}>
            <Text style={[styles.sumTableCellLabel, { flex: 2.2 }]}>Transferred in</Text>
            <Text style={[styles.sumTableCellVal, { flex: 0.6 }]}>
              {safeMetrics?.transferred_in?.m ?? 0}
            </Text>
            <Text style={[styles.sumTableCellVal, { flex: 0.6 }]}>
              {safeMetrics?.transferred_in?.f ?? 0}
            </Text>
            <Text style={[styles.sumTableCellVal, styles.lastCell, { flex: 0.8, fontWeight: '700' }]}>
              {safeMetrics?.transferred_in?.total ?? 0}
            </Text>
          </View>
        </View>

        <View style={styles.signSection}>
          <Text style={styles.certifyDeclaration}>
            I certify that this is a true and correct report.
          </Text>

          <View style={styles.signFieldBox}>
            <Text style={styles.signPersonName}>
              {String(resolvedTeacherName).toUpperCase()}
            </Text>
            <View style={styles.signUnderline} />
            <Text style={styles.signPositionLabel}>
              (Signature of Teacher over Printed Name)
            </Text>
          </View>

          <View style={[styles.signFieldBox, { marginTop: 14 }]}>
            <Text style={styles.attestLabel}>Attested by:</Text>
            <Text style={styles.signPersonName}>{resolvedSchoolHead.toUpperCase()}</Text>
            <View style={styles.signUnderline} />
            <Text style={styles.signPositionLabel}>
              (Signature of School Head over Printed Name)
            </Text>
          </View>
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  bottomBlockContainer: {
    flexDirection: 'row',
    borderWidth: 1,
    borderColor: '#000000',
    borderTopWidth: 0,
    backgroundColor: '#ffffff',
    width: SF2_TABLE_WIDTH,
  },
  guidelinesCol: {
    flex: 1.4,
    padding: 5,
    borderRightWidth: 1,
    borderRightColor: '#000000',
  },
  blockHeading: {
    fontSize: 7.5,
    fontWeight: '900',
    color: '#000000',
    marginBottom: 2,
    textTransform: 'uppercase',
  },
  guidelineP: {
    fontSize: 6.8,
    color: '#000000',
    lineHeight: 9.5,
    marginVertical: 1,
    textAlign: 'justify',
  },
  formulaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: 2,
    flexWrap: 'wrap',
  },
  formulaLabel: { fontSize: 6.6, color: '#000000', fontWeight: '600', marginRight: 4 },
  fractionWrap: { alignItems: 'center', marginHorizontal: 2 },
  fractionNumerator: { fontSize: 6.2, color: '#000000', fontWeight: '600' },
  fractionBar: { width: '100%', height: 0.8, backgroundColor: '#000000', marginVertical: 1 },
  fractionDenominator: { fontSize: 6.2, color: '#000000', fontWeight: '600' },
  multiplyText: { fontSize: 6.6, color: '#000000', fontWeight: '700', marginLeft: 3 },
  guidelineFooter: { fontSize: 6.5, fontStyle: 'italic', color: '#000000', marginTop: 4 },
  codesAndReasonsCol: {
    flex: 1.2,
    padding: 5,
    borderRightWidth: 1,
    borderRightColor: '#000000',
  },
  codeText: { fontSize: 6.8, color: '#000000', marginVertical: 0.5 },
  legendVisualRow: { flexDirection: 'row', alignItems: 'center', marginTop: 3, marginBottom: 4 },
  legendBox: {
    width: 14,
    height: 14,
    borderWidth: 0.8,
    borderColor: '#000000',
    position: 'relative',
    overflow: 'hidden',
    backgroundColor: '#ffffff',
  },
  triangleUpperShadedLegend: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: 0,
    height: 0,
    borderStyle: 'solid',
    borderTopWidth: 14,
    borderRightWidth: 14,
    borderTopColor: '#000000',
    borderRightColor: 'transparent',
  },
  triangleLowerShadedLegend: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 0,
    height: 0,
    borderStyle: 'solid',
    borderBottomWidth: 14,
    borderLeftWidth: 14,
    borderBottomColor: '#000000',
    borderLeftColor: 'transparent',
  },
  legendLabel: { fontSize: 6.5, color: '#000000', marginLeft: 3 },
  reasonSection: { fontSize: 6.8, fontWeight: '700', color: '#000000', marginTop: 2 },
  reasonItem: { fontSize: 6.3, color: '#1e293b', marginLeft: 4, lineHeight: 8.5 },
  summaryTableCol: { flex: 1.6, padding: 5 },
  summaryMonthHeader: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 3 },
  summaryMonthTitle: { fontSize: 7, fontWeight: '700', color: '#000000' },
  summaryDaysTitle: { fontSize: 7, fontWeight: '700', color: '#000000' },
  summaryMonthVal: { fontWeight: '900' },
  sumTableWrap: { borderWidth: 1, borderColor: '#000000' },
  sumTableRowHeader: {
    flexDirection: 'row',
    backgroundColor: '#ffffff',
    borderBottomWidth: 1,
    borderColor: '#000000',
    paddingVertical: 1.5,
  },
  sumTableColTitle: { fontSize: 6.5, fontWeight: '800', color: '#000000', textAlign: 'center' },
  sumTableRow: {
    flexDirection: 'row',
    borderBottomWidth: 0.6,
    borderColor: '#000000',
    minHeight: 12,
    alignItems: 'center',
  },
  sumTableCellLabel: {
    fontSize: 6.1,
    color: '#000000',
    paddingLeft: 3,
    borderRightWidth: 0.6,
    borderColor: '#000000',
    lineHeight: 8,
    paddingVertical: 1,
  },
  sumTableCellVal: {
    fontSize: 6.5,
    color: '#000000',
    textAlign: 'center',
    borderRightWidth: 0.6,
    borderColor: '#000000',
    paddingVertical: 1,
  },
  lastCell: { borderRightWidth: 0 },
  signSection: { marginTop: 8 },
  certifyDeclaration: { fontSize: 6.8, fontStyle: 'italic', color: '#000000', marginBottom: 6 },
  signFieldBox: { alignItems: 'center', width: '100%' },
  signPersonName: { fontSize: 8, fontWeight: '800', color: '#000000', textAlign: 'center' },
  signUnderline: { width: '80%', height: 1, backgroundColor: '#000000', marginTop: 1 },
  signPositionLabel: { fontSize: 6.2, color: '#000000', textAlign: 'center', marginTop: 1 },
  attestLabel: {
    fontSize: 6.8,
    color: '#000000',
    marginBottom: 2,
    alignSelf: 'flex-start',
    marginLeft: '10%',
  },
});

export default SF2BottomSummary;
