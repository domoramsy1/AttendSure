# AttendSure: Geofencing System for Attendance and Loafing Monitoring — Complete System Calculations & Formulas Guide

**Document Version:** 1.0.1  
**Effective Date:** December 11, 2026  
**Purpose:** Plain-English explanation, exact mathematical formulas, step-by-step worked examples, and exact source-code references for every total, percentage, distance, timer, and score calculated across AttendSure.

---

> **How to Use This Guide During Capstone Defense:**  
> Every number shown on AttendSure's Dashboard, Campus Map, DepEd School Forms (`SF1`, `SF2`, `SF4`), Civil Service Form No. 48 (`DTR`), Attendance Histories, and 30-Day SARDO Tracker is computed directly from live database records using exact, verifiable formulas—zero guessed numbers and zero hidden formulas. Every section below gives you **(1) what to say in plain English**, **(2) the exact formula**, **(3) a worked example you can check on a calculator**, and **(4) the exact code file**.

---

## Table of Contents

1. [Campus GPS Distance & Precision (Haversine, Drift Buffer, Weighted Smoothing & Jump Guard)](#1-campus-gps-distance--precision-haversine-drift-buffer-weighted-smoothing--jump-guard)
2. [Student Period Attendance & Daily Rollup Rules](#2-student-period-attendance--daily-rollup-rules)
3. [DepEd School Form 1 (SF1) — Age & Registered Learner Totals](#3-deped-school-form-1-sf1--age--registered-learner-totals)
4. [DepEd School Form 2 (SF2) — Daily Totals, School Days, ADA, % Enrolment & % Attendance](#4-deped-school-form-2-sf2--daily-totals-school-days-ada--enrolment---attendance)
5. [DepEd School Form 4 (SF4) — 39-Column Grade Subtotals, Grand Totals & Cumulative Movement](#5-deped-school-form-4-sf4--39-column-grade-subtotals-grand-totals--cumulative-movement)
6. [Civil Service Form No. 48 (DTR) — Late, Early Out, Lunch, Locator Slip Deduction & Undertime](#6-civil-service-form-no-48-dtr--late-early-out-lunch-locator-slip-deduction--undertime)
7. [30-Day SARDO Risk Score & Risk Tiers](#7-30-day-sardo-risk-score--risk-tiers)
8. [Loafing, Class Cutting, Signal Lost & Exit Pass Timers](#8-loafing-class-cutting-signal-lost--exit-pass-timers)
9. [Dashboard, Student Attendance History & My Attendance Percentages](#9-dashboard-student-attendance-history--my-attendance-percentages)
10. [School Operations & Impact Summary (Live Metrics vs. Labeled Estimates)](#10-school-operations--impact-summary-live-metrics-vs-labeled-estimates)
11. [Quick Comparison Table of All Percentages Across the System](#11-quick-comparison-table-of-all-percentages-across-the-system)

---

## 1. Campus GPS Distance & Precision (Haversine, Drift Buffer, Weighted Smoothing & Jump Guard)

### 1.1. Distance Between Teacher Phone and Campus Center (Haversine Formula)
- **Plain-English Explanation:** Because the Earth is curved, AttendSure measures the exact straight surface distance in meters between the school's GPS center pin and the teacher's phone using the standard **Haversine Formula** with Earth radius **6,371,000 meters**, rounded to **0.1 meter (10 cm)** on both Backend and Mobile.
- **Exact Formula:**
  Let $(\phi_1, \lambda_1)$ be the campus center latitude/longitude in radians and $(\phi_2, \lambda_2)$ be the teacher's GPS latitude/longitude in radians, with $\Delta\phi = \phi_2 - \phi_1$ and $\Delta\lambda = \lambda_2 - \lambda_1$:
  $$a = \sin^2\left(\frac{\Delta\phi}{2}\right) + \cos(\phi_1)\cos(\phi_2)\sin^2\left(\frac{\Delta\lambda}{2}\right)$$
  $$a_{\text{safe}} = \min(1.0,\ \max(0.0,\ a))$$
  $$d = 2 \times 6{,}371{,}000 \times \operatorname{atan2}\left(\sqrt{a_{\text{safe}}},\ \sqrt{1 - a_{\text{safe}}}\right)$$
  $$\text{Distance (meters)} = \text{round}(d,\ 1)$$
- **Worked Example:**
  - Campus center: `8.485800° N, 124.656700° E`
  - Teacher phone: `8.486800° N, 124.656700° E` (`+0.001°` due north)
  - $\Delta\phi = 0.001 \times \frac{\pi}{180} = 0.0000174533\text{ rad}$, $\Delta\lambda = 0$
  - $d = 6{,}371{,}000 \times 0.0000174533 = \mathbf{111.2\text{ meters}}$
- **Invalid Coordinate Guards:** Any reading with `mocked = True`, `NaN`/`Infinity`, latitude outside `[-90, 90]`, longitude outside `[-180, 180]`, or `(0.0, 0.0)` ("Null Island") is immediately rejected.
- **Code References:** `backend/common/gps.py` (`calculate_distance_meters`, `verify_campus_gps`) and `mobile/src/utils/helpers.ts` (`calculateDistanceMeters`).

### 1.2. Inside vs. Outside Campus Check (Capped 35 m Indoor Drift Buffer)
- **Plain-English Explanation:** Smartphone GPS inside concrete classrooms naturally drifts by 10–35 meters. AttendSure adds the phone's reported GPS accuracy as a fair indoor cushion—**strictly capped at 35 meters** so a blurry 200-meter reading can never let someone clock in from 350 meters away! Any reading worse than **250 meters** accuracy is rejected outright.
- **Exact Formula:**
  - If `accuracy_meters > 250.0` → **REJECT** (weak signal).
  - Otherwise:
    $$\text{Drift Buffer} = \min(\max(\text{accuracy\_meters},\ 0),\ 35.0)$$
    $$\text{Effective Radius} = \text{radius\_meters} + \text{Drift Buffer}$$
    $$\text{Is Inside Campus} \iff \text{Distance} \le \text{Effective Radius}$$
- **Worked Examples (Campus Radius = `150 m`):**
  1. Teacher is `162 m` from center with `20 m` accuracy → Buffer = `min(20, 35) = 20 m` → Effective Radius = `150 + 20 = 170 m` → `162 <= 170` → **INSIDE CAMPUS**.
  2. Teacher is `195 m` from center with `120 m` blurry accuracy → Buffer = `min(120, 35) = 35 m` (capped!) → Effective Radius = `150 + 35 = 185 m` → `195 > 185` → **OUTSIDE CAMPUS**.
  3. Teacher sends `260 m` accuracy → `260 > 250` → **REJECTED** (asks teacher to step near a window).
- **Precision Tiers Shown to Staff:** `HIGH` (`<= 15 m`), `GOOD` (`<= 35 m`), `FAIR` (`<= 100 m`), `WEAK` (`<= 250 m`), `POOR` (`> 250 m`, blocked).
- **Code Reference:** `backend/common/gps.py` (`verify_campus_gps`, `classify_gps_precision`).

### 1.3. Mobile Multi-Sample Inverse-Variance GNSS Smoothing (Time In / Time Out)
- **Plain-English Explanation:** When a teacher taps **Time In** or **Time Out**, the mobile app requests `BestForNavigation` GPS precision. If the first sample is already sharp (`<= 15 m`), it finishes immediately; otherwise it takes up to 3 quick samples (within 4.2 seconds) and merges close high-accuracy readings (`<= 25 m` apart and `<= 45 m` accuracy) giving much higher weight to sharper fixes.
- **Exact Formula (Inverse-Variance Weighted Centroid):**
  For each close sample $i$ with effective error $\sigma_i = \max(\text{accuracy}_i,\ 3\text{ m})$:
  $$w_i = \frac{1}{\sigma_i^2}, \quad \text{lat}_{\text{final}} = \frac{\sum w_i \cdot \text{lat}_i}{\sum w_i}, \quad \text{lon}_{\text{final}} = \frac{\sum w_i \cdot \text{lon}_i}{\sum w_i}$$
  $$\sigma_{\text{combined}} = \max\left(3,\ \min\left(\sigma_{\text{best}},\ \frac{1}{\sqrt{\sum w_i}}\right)\right)$$
- **Worked Example:**
  - Sample A (`accuracy = 10 m`): weight $w_A = 1/100 = 0.0100$
  - Sample B (`accuracy = 20 m`): weight $w_B = 1/400 = 0.0025$
  - Sample A automatically receives **4× more weight** than Sample B!
- **Stationary Jitter Filter (`TeacherDutyLocationContext.tsx`):** When a sitting teacher's GPS jitters `< 6 m`, coordinates stay anchored—**except** if a new reading is significantly sharper (`newAcc <= oldAcc - 3 m` or `< 80%` of old accuracy), in which case the anchor upgrades to the sharper lock.
- **Code References:** `mobile/src/services/gpsPrecision.ts` (`acquirePreciseCampusLocation`, `mergePreciseGpsSamples`) and `mobile/src/context/TeacherDutyLocationContext.tsx` (`applyStationaryFilter`).

### 1.4. Travel Speed & GPS Jump Guard (Anti-Teleportation)
- **Plain-English Explanation:** To stop sudden indoor GPS bounces from triggering false loafing alerts (or fake GPS jumping across town), AttendSure calculates travel speed between consecutive pings. Any impossible jump (`>= 200 m` on server / `>= 150 m` on mobile faster than `45 m/s = 162 km/h` within 5 minutes) is held and **ignored unless a 2nd ping confirms the new spot within `100 m` and `3 minutes` (`180 s`, matching the 2.5-minute battery-saving telemetry interval)**.
- **Exact Formula:**
  $$\text{Speed (m/s)} = \frac{\text{Haversine Distance}(\text{prev}, \text{new})}{\max(\Delta t_{\text{seconds}},\ 1.0)}$$
  - Hard speed limit on server check: **`55 m/s` (`198 km/h`)**.
  - Jump Guard trigger: `elapsed <= 300 s` AND `moved >= 200 m` (`150 m` mobile) AND `speed > 45 m/s` (`162 km/h`).
- **Worked Example:**
  - Teacher's previous ping was 5 seconds ago inside school; next reading bounces `300 m` away.
  - Speed = `300 / 5 = 60.0 m/s` (`216 km/h > 162 km/h`).
  - Result: **Ignored (`GPS_JUMP_IGNORED`)** until a second reading confirms the teacher is actually within `100 m` of that spot within `180 s`.
- **Code References:** `backend/apps/campus/gps_jump_guard.py` (`check_teacher_gps_jump`) and `mobile/src/services/gpsJumpFilter.ts` (`TeacherGpsJumpFilter`).

---

## 2. Student Period Attendance & Daily Rollup Rules

### 2.1. Period Scan Status (`Present` vs. `Late`)
- **Plain-English Explanation:** When a teacher scans a student's signed QR ID card during a class period, AttendSure compares the Philippine (`Asia/Manila`) scan time against the period's `start_time` plus a **15-minute arrival grace window**.
- **Exact Rule:**
  - Scan time `<= period.start_time + 15 minutes` → **`PRESENT`**
  - Scan time `> period.start_time + 15 minutes` → **`LATE`**
- **Worked Example:** Period 1 starts at `7:30 AM`. Grace cutoff is `7:45 AM`. A scan at `7:44 AM` records **Present**; a scan at `7:46 AM` records **Late**.
- **Code Reference:** `backend/apps/attendance/services.py`.

### 2.2. Daily Attendance Rollup Priority (One Row Per Student Per Day)
- **Plain-English Explanation:** A student may have 6–8 subject periods per day, so AttendSure rolls period scans into one official daily record (`DailyAttendance`) using clear priority rules:
  1. If the student was scanned **`PRESENT`** or **`LATE`** in any period, the earliest scan of the day sets the daily status (`PRESENT` or `LATE`).
  2. Else if covered by an active **Student Exit Pass** (or marked `EXCUSED`), daily status is **`EXCUSED`**.
  3. Else (when marked unscanned absent), daily status is **`ABSENT`**.
- **Active Student Inclusion Rule:** Every calculation across the entire system counts **both `ENROLLED` and `TRANSFERRED_IN`** as active learners (`ACTIVE_ENROLLMENT_STATUSES`).

---

## 3. DepEd School Form 1 (SF1) — Age & Registered Learner Totals

### 3.1. Learner Age Cutoff (1st Friday of June Rule)
- **Plain-English Explanation:** Following official DepEd SF1 instructions, every learner's age is calculated as of the **1st Friday of June** of the active school year (or the custom `baseline_cutoff_date` saved on `SchoolYear`), **not** today's date—so ages stay consistent all year long.
- **Exact Formula:**
  $$\text{Cutoff} = \text{June 1} + \bigl((4 - \text{weekday}(\text{June 1})) \bmod 7\bigr)\text{ days} \quad (\text{where Mon}=0, \text{Fri}=4)$$
  $$\text{Age} = \max\Bigl(0,\ (\text{Cutoff.year} - \text{Birth.year}) - \mathbf{1}\bigl[(\text{Cutoff.month}, \text{Cutoff.day}) < (\text{Birth.month}, \text{Birth.day})\bigr]\Bigr)$$
- **Worked Example:**
  - School Year `2026-2027`: June 1, 2026 is a Monday (`weekday = 0`), so `(4 - 0) % 7 = 4` → Cutoff = **June 5, 2026**.
  - Learner born **August 15, 2012**: `(6, 5) < (8, 15)` is True (`1`), so Age = `(2026 - 2012) - 1 = 13`.
  - Learner born **May 10, 2012**: `(6, 5) < (5, 10)` is False (`0`), so Age = `(2026 - 2012) - 0 = 14`.
- **Totals:** `total_male = count(Males)`, `total_female = count(Females)`, `total_combined = total_male + total_female` (includes `ENROLLED` + `TRANSFERRED_IN` active students).
- **Code Reference:** `backend/apps/reports/sf1.py` (`compute_age`, `_compute_sf1_report`).

---

## 4. DepEd School Form 2 (SF2) — Daily Totals, School Days, ADA, % Enrolment & % Attendance

All SF2 formulas follow official DepEd guidelines and compute separate **Male (`m`)**, **Female (`f`)**, and **Total (`m + f`)** figures.

### 4.1. Elapsed School Days in the Month
- **Plain-English Explanation:** Counts all Monday–Friday weekdays in the selected month, **excluding** every date listed in **Academic Setup → School Holidays**, and stops at **today** (`<= today`) so future days never drag down your attendance average mid-month!
- **Exact Formula:**
  $$N_{\text{elapsed}} = \bigl|\{\, d \in \text{Month} \mid \text{Mon} \le d \le \text{Fri},\ d \notin \text{Holidays},\ d \le \text{Today} \,\}\bigr|$$
  *(Uses denominator $\max(N_{\text{elapsed}}, 1)$ to prevent division by zero.)*

### 4.2. Per-Student Absent & Tardy Totals + 5 Consecutive Absences Flag
- **Student Total Absent:** Count of elapsed school days where the student's status is `absent`.
- **Student Total Tardy:** Count of elapsed school days where the student's status is `late`, `tardy`, or `cutting`.
- **5 Consecutive Absences (`has_five_consecutive_absences`):** Walks through `elapsed_day_nums` in order (skipping weekends and holidays); increments a streak counter on every `absent` day and resets to `0` on any non-absent day. Flags the learner as soon as `streak >= 5`.

### 4.3. The 10 Official SF2 Monthly Summary Rows

| SF2 Summary Row | Exact Formula | Worked Example (`20 M, 20 F = 40` learners) |
|---|---|---|
| **1. Enrolment as of 1st Friday of June** | Count of learners enrolled `<= cutoff` (stays constant all school year even if someone exits later). | `20 M, 20 F` → **Total = `40`** |
| **2. Late Enrolment During the Month** | Non-`TRANSFERRED_IN` learners with `enrolled_date > cutoff` AND `month_start <= enrolled_date <= month_end`. | `1 M, 0 F` → **Total = `1`** |
| **3. Registered Learners End of Month** | Learners registered in the month minus learners who `DROPPED` or `TRANSFERRED_OUT` during the month. | `20 + 1 - 1 = 20 M`, `20 F` → **Total = `40`** |
| **4. % of Enrolment as of End of Month** | $\text{round}\left(\frac{\text{Registered End}}{\text{Enrolment June}} \times 100,\ 1\right)$ *(blank/`None` if June enrolment is `0`)* | `(40 / 40) × 100` = **`100.0%`** |
| **5. Average Daily Attendance (ADA)** | $\text{ADA}_M = \text{round}\left(\frac{\text{Total Male Present-Days}}{N_{\text{elapsed}}},\ 1\right)$, same for Female; $\text{ADA}_{\text{Total}} = \text{round}(\text{ADA}_M + \text{ADA}_F,\ 1)$. *(Present-Days count `present`, `late`, `tardy`, `excused`, and `cutting`—learners who came to school.)* | `10` school days, `185` Male present-days (`18.5`) + `192` Female present-days (`19.2`) → **ADA Total = `37.7`** |
| **6. % of Attendance for the Month** | $\text{round}\left(\frac{\text{ADA}}{\text{Registered End}} \times 100,\ 1\right)$ *(`0.0` if Registered End is `0`)* | Male: `(18.5 / 20) × 100 = 92.5%` · Female: `(19.2 / 20) × 100 = 96.0%` · Total: `(37.7 / 40) × 100` = **`94.3%`** |
| **7. Number of Students Absent for 5 Consecutive Days** | Count of learners with `has_five_consecutive_absences == True`. | `1 M, 0 F` → **Total = `1`** |
| **8. Drop Out** | Learners with `status = DROPPED` whose `status_date` is inside this month (or blank). | `1 M, 0 F` → **Total = `1`** |
| **9. Transferred Out** | Learners with `status = TRANSFERRED_OUT` whose `status_date` is inside this month (or blank). | `0 M, 0 F` → **Total = `0`** |
| **10. Transferred In** | Learners with `status = TRANSFERRED_IN` whose `enrolled_date` is inside this month. | `0 M, 1 F` → **Total = `1`** |

- **Code Reference:** `backend/apps/reports/sf2.py` (`_compute_sf2_report`, `has_five_consecutive_absences`).

---

## 5. DepEd School Form 4 (SF4) — 39-Column Grade Subtotals, Grand Totals & Cumulative Movement

- **Plain-English Explanation:** SF4 combines every section in the school into Grade-Level Subtotals and a School Grand Total across 39 columns (Male, Female, and Total for each metric).
- **Exact Aggregation Formulas:**
  1. **Section Row:**
     - `registered_end` (M, F, Total)
     - `daily_average` (ADA): $\text{round}(\text{att\_days}_M / N_{\text{elapsed}}, 1)$, $\text{round}(\text{att\_days}_F / N_{\text{elapsed}}, 1)$, and `Total = round(m + f, 1)`
     - `attendance_percentage`: $\text{round}((\text{ADA} / \text{registered\_end}) \times 100,\ 1)$ (`0.0` if `registered_end == 0`)
     - **Cumulative Movement** (for Drop Out, Transferred Out, and Transferred In):
       $$\text{Cumulative} = \text{Previous Months} + \text{For the Month}$$
  2. **Grade-Level Subtotal & School Grand Total:**
     - All count columns and `daily_average` columns are **summed** across sections (`add_triplets`).
     - **`attendance_percentage` is NEVER averaged across sections!** It is properly **recomputed from the summed totals** (weighted accurately by section size):
       $$\text{Subtotal/Grand \% Attendance} = \text{round}\left(\frac{\sum \text{ADA}}{\sum \text{Registered End}} \times 100,\ 1\right)$$
- **Worked Example (Why Weighted Recomputation Matters):**
  - Section A: `40` students, ADA `38.0` (`95.0%`)
  - Section B: `20` students, ADA `16.0` (`80.0%`)
  - Wrong simple average: `(95.0 + 80.0) / 2 = 87.5%` (WRONG!)
  - AttendSure weighted SF4 subtotal: `((38.0 + 16.0) / (40 + 20)) × 100 = (54.0 / 60) × 100` = **`90.0%`** (EXACT!)
- **Code Reference:** `backend/apps/reports/sf4.py` (`_compute_sf4_report`, `compute_attendance_pct`, `add_triplets`).

---

## 6. Civil Service Form No. 48 (DTR) — Late, Early Out, Lunch, Locator Slip Deduction & Undertime

### 6.1. Official Shift & Lunch Deduction
- **Default Official Shift:** `7:30 AM – 5:00 PM` (configurable by School System Admin in **System Settings → Campus GPS & Duty Rules**).
- **Lunch Break Automatically Deducted:** `12:00 PM – 1:00 PM` (`60` minutes).
- **Maximum Regular Working Minutes per Day:** `(9h 30m) - (1h 00m lunch) = 510 minutes (8 hours 30 minutes)`.
- **Working Minutes Between Two Times (`_working_minutes_between(a, b)`):**
  $$\text{Working Mins} = \left\lfloor \frac{(b - a) - \text{Overlap}([a, b],\ [12{:}00\text{ PM},\ 1{:}00\text{ PM}])}{60} \right\rfloor$$

### 6.2. Arrival Grace, Late Minutes, Early-Out Minutes & Official Locator Slip Subtraction
- **Plain-English Explanation:** On regular working weekdays (skipping weekends, holidays, approved leaves, and incomplete days), AttendSure computes morning tardiness and afternoon early departure, **automatically subtracting any time window covered by a peer-approved Teacher Official Locator Slip**.
- **Exact Rules:**
  1. **Arrival Grace:** If the teacher is `ON_TIME` and arrived at or before `duty_start_time + loafing_grace_minutes` (default `7:30 AM + 10 min = 7:40 AM`), **`late_mins = 0`**.
  2. **Late Minutes (if past grace cutoff):** Uncovered working minutes from `duty_start_time` to `min(time_in, duty_end_time)` (minus lunch overlap and minus any approved Locator Slip interval!).
  3. **Early-Out Minutes:** If `time_out < duty_end_time`, uncovered working minutes from `max(time_out, duty_start_time)` to `duty_end_time` (minus lunch overlap and minus any approved Locator Slip interval!).
  4. **Daily Undertime:**
     $$\text{Daily Undertime Minutes} = \min(\text{max\_duty\_mins},\ \text{late\_mins} + \text{early\_mins})$$
     $$(\text{Row Hours},\ \text{Row Minutes}) = \operatorname{divmod}(\text{Daily Undertime Minutes},\ 60)$$
- **Worked Example:**
  - Shift: `7:30 AM – 5:00 PM` (Grace: `10 min` → `7:40 AM`).
  - Teacher arrives at `7:55 AM` (past `7:40 AM` grace → `25` late minutes from `7:30 AM`).
  - Teacher has an approved **Official Locator Slip** from `3:00 PM – 5:00 PM` and taps Time Out at `3:00 PM`.
  - Early-Out raw window (`3:00 PM – 5:00 PM` = 120 min) is **100% covered** by the approved Locator Slip → `early_mins = 0`.
  - Total Daily Undertime = `25 + 0 = 25 minutes` → Displayed as **`0` Hours, `25` Minutes**.

### 6.3. PM Arrival Auto-Fill & Strict No-Total Rule
- **PM Arrival Auto-Fill:** When a teacher timed in before `12:00 PM`, AttendSure fills the afternoon `P.M. Arrival` column using the earliest distinct `INSIDE` GPS ping recorded at or after **`1:00 PM`** (at least 60 seconds away from `time_in`/`time_out`, ignoring `12:00 PM–12:59 PM` noon pings). Passive GPS pings **never** fabricate a `time_out` departure.
- **Strict No-Total Rule (Statutory Integrity):**
  - If **every** recorded workday in the month has both Arrival and Departure (`complete_days > 0` and `len(incomplete_days) == 0`):
    $$(\text{Total Hours},\ \text{Total Minutes}) = \operatorname{divmod}\left(\sum \text{Daily Undertime Minutes},\ 60\right)$$
  - If **even one** recorded workday is missing Arrival or Departure, the monthly `TOTAL` stays **intentionally blank** until the missing punch is completed via a peer-approved **Manual Time Log**.
- **Code Reference:** `backend/apps/reports/query_selectors/dtr.py` (`_compute_monthly_dtr_data`).

---

## 7. 30-Day SARDO Risk Score & Risk Tiers

- **Plain-English Explanation:** Every active student (`ENROLLED` + `TRANSFERRED_IN`) is automatically evaluated over the **rolling last 30 calendar days** so homeroom advisers and principals spot learners at risk of dropping out early.
- **Exact Formula:**
  $$\text{SARDO Score} = \min\Bigl(100,\ (15 \times \text{Absences}_{30d}) + (20 \times \text{Cutting}_{30d}) + (5 \times \text{DailyLates}_{30d}) + (3 \times \text{MorningLates}_{30d})\Bigr)$$
  - **`Absences_30d`:** Daily `ABSENT` rows in the last 30 days.
  - **`Cutting_30d`:** `STUDENT_CUTTING_CLASS` incidents in the last 30 days, **excluding** `EXCUSED` and `RETURNED` incidents (0 penalty points when excused or returned!).
  - **`DailyLates_30d`:** Daily `LATE` rows in the last 30 days.
  - **`MorningLates_30d`:** `ClassAttendance` `LATE` scans in the last 30 days for early classes starting `<= 8:30 AM`.
- **Risk Tier Classification:**
  - **Healthy (Not Flagged):** `Score < 20`
  - **Early Warning (`EARLY_WARNING`):** `20 <= Score < 60` (and `Absences < 5` and `Cutting < 3`) → *"Adviser counseling and guardian phone follow-up."*
  - **Critical SARDO (`CRITICAL_SARDO`):** `Score >= 60` **OR** `Absences_30d >= 5` **OR** `Cutting_30d >= 3` → *"Immediate guardian conference and home visit required."*
- **Worked Example:**
  - Student has `3` absences, `1` unexcused cutting incident, `2` daily lates, and `1` morning late (`<= 8:30 AM`).
  - Score = `(3 × 15) + (1 × 20) + (2 × 5) + (1 × 3) = 45 + 20 + 10 + 3 = 78` → `78 >= 60` → **`Critical SARDO (Score: 78)`**.
- **Code Reference:** `backend/apps/reports/query_selectors/risk_and_incidents.py` (`_compute_sardo_risk_rows`).

---

## 8. Loafing, Class Cutting, Signal Lost & Exit Pass Timers

| Incident Type | Exact Trigger Formula / Rule | Auto-Resolve / Fairness Guard | Code Reference |
|---|---|---|---|
| **Student Class Cutting** (`STUDENT_CUTTING_CLASS`) | Section has `>= 2` scheduled periods today (non-holiday); student scanned Present/Late earlier today; current time `>= period.start_time + 15 min`; no scan for current period; no active Student Exit Pass. | Late scan automatically sets incident to **`RETURNED`**; active Exit Pass prevents alert or sets **`EXCUSED`** (0 SARDO pts). | `backend/apps/attendance/loafing_detector.py` |
| **Teacher Outside School Boundary** (`TEACHER_OUTSIDE_GEOFENCE`) | Teacher is clocked in on duty, continuously outside `radius + min(accuracy, 35 m)` for `>= loafing_grace_minutes` (default **10 min**) without an approved Official Locator Slip. | Next `INSIDE` ping auto-resolves to **`RETURNED`**; approved Locator Slip sets `AUTHORIZED_OUTSIDE`. | `backend/apps/campus/services.py` |
| **Teacher Phone Signal Lost** (`TEACHER_SIGNAL_LOST`) | Teacher is clocked in during official duty hours (non-holiday, no approved Locator Slip or Manual Time Log) and phone has been silent for `>= max(15, loafing_grace_minutes + 5)` = **15 minutes** (default). | Next fresh heartbeat auto-resolves; already-reviewed incidents never re-spam on the same day. | `backend/apps/campus/services.py` |
| **Expired Exit Pass** (`EXPIRED_EXIT_PASS`) | Uncancelled, unreturned active pass where `server_now > valid_until`. | Marking the pass **Returned** closes active tracking cleanly (teachers cannot self-close their own expired pass alert). | `backend/apps/attendance/services.py`, `backend/apps/campus/tasks.py` |

---

## 9. Dashboard, Student Attendance History & My Attendance Percentages

### 9.1. Dashboard Today's Attendance Rate & Hourly Scan Bar Heights
- **Today's Attendance Rate (%):**
  $$\text{Attendance Rate} = \text{round}\left(\frac{\text{Distinct Students Present or Late Today}}{\text{Total Active Students in Scope}} \times 100,\ 1\right)$$
  *(Returns `0.0%` when `Total Active Students == 0`.)*
- **Not Scanned / Absent Today:** $\max(0,\ \text{Total Active Students} - \text{Students Present Today})$.
- **Hourly Scans Bar Chart Height (`6 AM – 5 PM`):**
  $$\text{Bar Height \%} = \text{round}\left(\frac{\text{Hour Scan Count}}{\max(\text{All Hour Counts},\ 1)} \times 100\right)$$
- **Code Reference:** `backend/apps/reports/query_selectors/dashboard.py` (`_compute_dashboard_overview`).

### 9.2. Student Attendance History (`Student Attendance` Summary View)
- **Plain-English Explanation:** Counts how many recorded days a student attended (`Present + Late + Excused`) out of all recorded attendance days in the selected date window.
- **Exact Formula:**
  $$\text{Student Attendance Rate \%} = \text{round}\left(\frac{\text{Present} + \text{Late} + \text{Excused}}{\text{Total Recorded Days}} \times 100,\ 1\right)$$
  *(Returns `0.0%` when `Total Recorded Days == 0`.)*
- **Worked Example:** Over Quarter 1, a student has `42` Present, `3` Late, `2` Excused, and `3` Absent (`Total = 50` days) → Attended = `42 + 3 + 2 = 47` → `(47 / 50) × 100` = **`94.0%`**.
- **Code Reference:** `backend/apps/reports/attendance_history.py` (`get_students_attendance_history`).

### 9.3. Personal Staff Attendance History (`My Attendance`)
- **Plain-English Explanation:** Counts a staff member's attended workdays (`On Time + Late + On Leave / Official Pass`) divided by their total recorded days in the selected date filter.
- **Exact Formula:**
  $$\text{Personal Attendance Rate \%} = \text{round}\left(\frac{\text{On Time} + \text{Late} + \text{On Leave}}{\text{Total Filtered Days}} \times 100,\ 1\right)$$
  *(Returns `0.0%` when `Total Filtered Days == 0`.)*
- **Code Reference:** `backend/apps/reports/attendance_history.py` (`get_personal_attendance_history`).

---

## 10. School Operations & Impact Summary (Live Metrics vs. Labeled Estimates)

AttendSure strictly separates **100% live database metrics** from **clearly labeled planning estimates** (`estimation_notes.assumptions` returned right in the API response):

### A. 100% Live Database Metrics (`is_estimated = False`)
- **SF1 Guardian Contact Coverage (%):** $\text{round}((\text{Active Students with SF1 Guardian Contact} / \text{Total Active Students}) \times 100,\ 1)$ *(measures completeness of the plain-text DepEd SF1 guardian contact field; there are no parent/guardian user accounts in AttendSure)*
- **Male / Female / Overall Attendance Rate Today (%):** $\text{round}((\text{Present Today} / \text{Active Learners}) \times 100,\ 1)$
- **UNESCO Gender Parity Index (GPI):**
  $$\text{GPI} = \text{round}\left(\frac{\text{Female Attendance Rate Today}}{\text{Male Attendance Rate Today}},\ 2\right)$$
  *(Returns `1.00` when both rates are `0%`, and `0.00` if Male is `0%` while Female is `> 0%`. Ideal parity is `0.97 – 1.03`.)*

### B. Clearly Labeled Planning Estimates (`is_estimated = True`)
- **Estimated Paper Sheets Saved:** `(QR Scans // 25) + (Daily Records // 20) + (Active Sections × 24) + (Active Teachers × 4)`
- **Estimated Trees Saved:** `round(Paper Sheets Saved / 8333.0, 2)` *(1 tree ≈ 8,333 sheets)*
- **Estimated CO2e Reduced (kg):** `round(Paper Sheets Saved × 0.005 + 150.0, 1)` *(when active students > 0)*
- **Estimated Clerical Hours Saved / Month:** `round(Active Teachers × 4.0, 1)` *(4 hours/teacher/month)*
- **Estimated Annual School Savings (PHP):** `(3,200 + Active Sections × 45) × 56` *(PHP 56/USD benchmark)*
- **Code Reference:** `backend/apps/reports/query_selectors/impact.py` (`get_sdg_impact_summary`).

---

## 11. Quick Comparison Table of All Percentages Across the System

| Screen / Report | Numerator | Denominator | Rounding | When Denominator = 0 |
|---|---|---|---|---|
| **Dashboard — Attendance Rate Today** | Distinct active students `PRESENT` or `LATE` today | Total active students in user's scope | 1 decimal (`92.5%`) | `0.0%` |
| **SF2 — % of Enrolment** | Registered Learners End of Month | Enrolment as of 1st Friday of June | 1 decimal (`100.0%`) | Blank (`None`) |
| **SF2 & SF4 — % of Attendance** | Average Daily Attendance (ADA) | Registered Learners End of Month | 1 decimal (`94.3%`) | `0.0%` |
| **Student Attendance History — Rate** | `Present + Late + Excused` days | Total recorded days in date filter | 1 decimal (`94.0%`) | `0.0%` |
| **My Attendance — Staff Rate** | `On Time + Late + On Leave` days | Total recorded days in date filter | 1 decimal (`96.2%`) | `0.0%` |
| **Operations Summary — Guardian Coverage** | Active students with guardian phone saved | Total active students | 1 decimal (`98.0%`) | `0.0%` |
| **Operations Summary — Gender Parity (GPI)** | Female Attendance Rate Today | Male Attendance Rate Today | 2 decimals (`1.02`) | `1.00` (if both 0) / `0.00` |
| **Dashboard — Hourly Scan Bar Height** | Scan count for that clock hour | Highest hourly scan count today | Whole % (`100%`) | `0%` |
