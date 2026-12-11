// AttendSure Web - Campus GPS Boundary, Duty Hours & Attendance Rules Panel
// File: D:\AttendSure\web\src\components\tabs\settings\CampusRulesPanel.tsx

import React, { useState } from 'react';
import { useTheme } from '../../../context/ThemeContext';
import { useAlert } from '../../../context/AlertContext';
import { Button } from '../../ui/Button';
import {
  CheckCircle2,
  Clock,
  Compass,
  Crosshair,
  Loader2,
  Save,
  ShieldCheck,
} from 'lucide-react';
import type { SchoolSettingsFormData } from './types';

interface CampusRulesPanelProps {
  formData: SchoolSettingsFormData;
  canEditSettings: boolean;
  saving: boolean;
  saveSuccess: boolean;
  onChangeFormData: React.Dispatch<React.SetStateAction<SchoolSettingsFormData>>;
  onSubmit: (e: React.FormEvent) => void;
}

const RADIUS_PRESETS = [100, 150, 250, 500];

const formatHhMm12h = (hhmm: string, fallback: string): string => {
  const parts = String(hhmm || '').split(':');
  if (parts.length < 2) return fallback;
  const h = Number(parts[0]);
  const m = Number(parts[1]);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return fallback;
  }
  const suffix = h < 12 ? 'AM' : 'PM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
};

const addMinutesToHhMm = (hhmm: string, minutesToAdd: number): string => {
  const parts = String(hhmm || '').split(':');
  if (parts.length < 2) return '7:40 AM';
  const h = Number(parts[0]);
  const m = Number(parts[1]);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return '7:40 AM';
  const total = Math.max(0, Math.min(23 * 60 + 59, h * 60 + m + Math.max(0, minutesToAdd)));
  const nh = Math.floor(total / 60);
  const nm = total % 60;
  return formatHhMm12h(`${String(nh).padStart(2, '0')}:${String(nm).padStart(2, '0')}`, '7:40 AM');
};

export const CampusRulesPanel: React.FC<CampusRulesPanelProps> = ({
  formData,
  canEditSettings,
  saving,
  saveSuccess,
  onChangeFormData,
  onSubmit,
}) => {
  const { tokens, brand, ui } = useTheme();
  const { showAlert } = useAlert();
  const [locating, setLocating] = useState(false);

  const handleUseCurrentGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      showAlert({
        title: 'Location Unavailable',
        message: 'This browser does not support GPS lookup. Enter the campus coordinates manually.',
        type: 'warning',
      });
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        onChangeFormData((prev) => ({
          ...prev,
          latitude: pos.coords.latitude.toFixed(6),
          longitude: pos.coords.longitude.toFixed(6),
        }));
        showAlert({
          title: 'Campus Pin Filled',
          message: `Detected coordinates (${pos.coords.latitude.toFixed(6)}, ${pos.coords.longitude.toFixed(6)}) with ±${Math.round(pos.coords.accuracy)}m accuracy. Click Save Campus & Duty Rules to apply.`,
          type: 'success',
        });
      },
      () => {
        setLocating(false);
        showAlert({
          title: 'Could Not Read Location',
          message: 'Allow browser location permission (works on https:// or localhost) or enter coordinates manually.',
          type: 'warning',
        });
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 }
    );
  };

  const safeGrace = Math.max(0, Math.min(180, Number(formData.loafing_grace_minutes) || 0));
  const signalLostThreshold = Math.max(15, safeGrace + 5);
  const startLabel = formatHhMm12h(formData.duty_start_time, '7:30 AM');
  const endLabel = formatHhMm12h(formData.duty_end_time, '5:00 PM');
  const lateCutoffLabel = addMinutesToHhMm(formData.duty_start_time || '07:30', safeGrace);

  const cardStyle: React.CSSProperties = {
    backgroundColor: tokens.bgSurface,
    borderRadius: 14,
    padding: '18px 22px',
    border: `1px solid ${tokens.borderSubtle}`,
    boxShadow: tokens.cardShadow,
  };

  const cardHeaderStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 14,
    paddingBottom: 10,
    borderBottom: `1px solid ${tokens.borderSubtle}`,
    flexWrap: 'wrap',
  };

  const labelStyle: React.CSSProperties = {
    display: 'block',
    fontSize: '0.74rem',
    fontWeight: 700,
    color: tokens.textSecondary,
    marginBottom: 4,
  };

  const inputStyle: React.CSSProperties = {
    ...ui.input,
    borderRadius: 8,
    backgroundColor: tokens.bgSurfaceSubtle,
    fontSize: '0.82rem',
  };

  return (
    <form onSubmit={onSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <fieldset
        disabled={!canEditSettings}
        style={{ border: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 16 }}
      >
        {/* Card 1: Campus Boundary & Coordinates */}
        <div style={cardStyle}>
          <div style={cardHeaderStyle}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Compass size={18} color={brand.primary} />
              <h2 style={{ fontSize: '0.96rem', fontWeight: 800, color: tokens.textPrimary, margin: 0 }}>
                Campus GPS Boundary &amp; Radius
              </h2>
            </div>
            {canEditSettings && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleUseCurrentGps}
                disabled={locating}
                icon={locating ? <Loader2 className="animate-spin" size={13} /> : <Crosshair size={13} />}
              >
                {locating ? 'Reading GPS...' : 'Use My Current Location'}
              </Button>
            )}
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 210px), 1fr))',
              gap: 12,
            }}
          >
            <div style={{ gridColumn: '1 / -1' }}>
              <label style={labelStyle}>Campus Boundary Name</label>
              <input
                type="text"
                maxLength={150}
                value={formData.campus_name}
                onChange={(e) => onChangeFormData({ ...formData, campus_name: e.target.value })}
                placeholder="Main School Campus"
                style={inputStyle}
              />
            </div>

            <div>
              <label style={labelStyle}>Campus Center Latitude (°N)</label>
              <input
                type="number"
                step="any"
                value={formData.latitude}
                onChange={(e) => onChangeFormData({ ...formData, latitude: e.target.value })}
                placeholder="8.485800"
                style={inputStyle}
              />
            </div>

            <div>
              <label style={labelStyle}>Campus Center Longitude (°E)</label>
              <input
                type="number"
                step="any"
                value={formData.longitude}
                onChange={(e) => onChangeFormData({ ...formData, longitude: e.target.value })}
                placeholder="124.656700"
                style={inputStyle}
              />
            </div>

            <div>
              <label style={labelStyle}>Allowed Radius (20–5,000 meters)</label>
              <input
                type="number"
                min={20}
                max={5000}
                required
                value={formData.geofence_radius_meters || ''}
                onChange={(e) => {
                  const parsed = parseInt(e.target.value, 10);
                  onChangeFormData({
                    ...formData,
                    geofence_radius_meters: Number.isNaN(parsed) ? 0 : parsed,
                  });
                }}
                placeholder="150"
                style={inputStyle}
              />
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
            <span style={{ fontSize: '0.7rem', color: tokens.textMuted, fontWeight: 700 }}>
              Quick Radius Presets:
            </span>
            {RADIUS_PRESETS.map((preset) => {
              const selected = Number(formData.geofence_radius_meters) === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => onChangeFormData((prev) => ({ ...prev, geofence_radius_meters: preset }))}
                  style={{
                    padding: '4px 10px',
                    borderRadius: 999,
                    border: `1px solid ${selected ? brand.primary : tokens.borderSubtle}`,
                    backgroundColor: selected ? tokens.primaryLight : tokens.bgSurfaceSubtle,
                    color: selected ? brand.primary : tokens.textSecondary,
                    fontSize: '0.72rem',
                    fontWeight: 700,
                    cursor: canEditSettings ? 'pointer' : 'default',
                  }}
                >
                  {preset} m
                </button>
              );
            })}
          </div>
        </div>

        {/* Card 2: Official Duty Hours, Grace Time & Attendance Policies */}
        <div style={cardStyle}>
          <div style={cardHeaderStyle}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Clock size={18} color={brand.primary} />
              <h2 style={{ fontSize: '0.96rem', fontWeight: 800, color: tokens.textPrimary, margin: 0 }}>
                Official Duty Hours, Grace Time &amp; Attendance Rules
              </h2>
            </div>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 200px), 1fr))',
              gap: 12,
            }}
          >
            <div>
              <label style={labelStyle}>Official Duty Start Time (Manila Time)</label>
              <input
                type="time"
                value={formData.duty_start_time || '07:30'}
                onChange={(e) => onChangeFormData({ ...formData, duty_start_time: e.target.value })}
                style={inputStyle}
              />
            </div>

            <div>
              <label style={labelStyle}>Official Duty End Time (Manila Time)</label>
              <input
                type="time"
                value={formData.duty_end_time || '17:00'}
                onChange={(e) => onChangeFormData({ ...formData, duty_end_time: e.target.value })}
                style={inputStyle}
              />
            </div>

            <div>
              <label style={labelStyle}>Arrival &amp; Outside-Campus Grace (0–180 min)</label>
              <input
                type="number"
                min={0}
                max={180}
                value={formData.loafing_grace_minutes}
                onChange={(e) => {
                  const parsed = parseInt(e.target.value, 10);
                  onChangeFormData({
                    ...formData,
                    loafing_grace_minutes: Number.isNaN(parsed) ? 0 : Math.max(0, Math.min(180, parsed)),
                  });
                }}
                style={inputStyle}
              />
            </div>
          </div>

          {/* Live Calculated Rule Preview */}
          <div
            style={{
              marginTop: 12,
              padding: '10px 14px',
              borderRadius: 10,
              backgroundColor: tokens.primaryLight,
              border: `1px solid ${tokens.borderSubtle}`,
              fontSize: '0.74rem',
              color: tokens.textPrimary,
              lineHeight: 1.5,
            }}
          >
            <strong>Live Rule Preview:</strong> Official CSC Form No. 48 shift is{' '}
            <strong>
              {startLabel} – {endLabel}
            </strong>{' '}
            (12:00 PM – 1:00 PM lunch deducted). Teachers arriving after{' '}
            <strong>{lateCutoffLabel}</strong> are marked <strong>Late</strong>; continuous time outside
            campus over <strong>{safeGrace} min</strong> raises a boundary alert; phone silent over{' '}
            <strong>{signalLostThreshold} min</strong> during duty hours raises a Signal Lost alert.
          </div>

          {/* Clear Toggle Switches */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))',
              gap: 12,
              marginTop: 14,
            }}
          >
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: '12px 14px',
                borderRadius: 10,
                backgroundColor: tokens.bgSurfaceSubtle,
                border: `1px solid ${tokens.borderSubtle}`,
                cursor: canEditSettings ? 'pointer' : 'default',
              }}
            >
              <div>
                <div style={{ fontSize: '0.8rem', fontWeight: 700, color: tokens.textPrimary }}>
                  Require Campus Boundary on Check-In
                </div>
                <div style={{ fontSize: '0.7rem', color: tokens.textSecondary, marginTop: 2 }}>
                  Teachers must stand inside the campus circle (or hold an approved Locator Slip) to Time In or Time Out.
                </div>
              </div>
              <input
                type="checkbox"
                checked={formData.enforce_geofence_checkin}
                onChange={(e) =>
                  onChangeFormData({ ...formData, enforce_geofence_checkin: e.target.checked })
                }
                style={{ width: 18, height: 18, accentColor: brand.primary, flexShrink: 0 }}
              />
            </label>

            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: '12px 14px',
                borderRadius: 10,
                backgroundColor: tokens.bgSurfaceSubtle,
                border: `1px solid ${tokens.borderSubtle}`,
                cursor: canEditSettings ? 'pointer' : 'default',
              }}
            >
              <div>
                <div style={{ fontSize: '0.8rem', fontWeight: 700, color: tokens.textPrimary }}>
                  Weekend Rest Day Mode
                </div>
                <div style={{ fontSize: '0.7rem', color: tokens.textSecondary, marginTop: 2 }}>
                  Marks Saturday &amp; Sunday as rest days across DTR calendars and automated campus alerts.
                </div>
              </div>
              <input
                type="checkbox"
                checked={formData.weekend_rest_enabled}
                onChange={(e) =>
                  onChangeFormData({ ...formData, weekend_rest_enabled: e.target.checked })
                }
                style={{ width: 18, height: 18, accentColor: brand.primary, flexShrink: 0 }}
              />
            </label>
          </div>
        </div>

        {/* Card 3: Built-In GPS Precision & Anti-Spoof Safeguards */}
        <div style={cardStyle}>
          <div style={cardHeaderStyle}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <ShieldCheck size={18} color={brand.success} />
              <h2 style={{ fontSize: '0.96rem', fontWeight: 800, color: tokens.textPrimary, margin: 0 }}>
                Active GPS Precision &amp; Anti-Fake-GPS Safeguards
              </h2>
            </div>
            <span
              style={{
                fontSize: '0.66rem',
                fontWeight: 800,
                backgroundColor: tokens.successLight,
                color: brand.success,
                padding: '3px 9px',
                borderRadius: 999,
              }}
            >
              CALIBRATED &amp; ENFORCED
            </span>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 190px), 1fr))',
              gap: 10,
            }}
          >
            {[
              {
                label: 'DISTANCE FORMULA',
                value: 'Haversine (0.1 m)',
                note: 'Earth radius 6,371,000 m',
              },
              {
                label: 'MAX GPS ACCURACY',
                value: '≤ 250 meters',
                note: 'Blurrier readings rejected',
              },
              {
                label: 'INDOOR DRIFT CUSHION',
                value: 'Up to 35 meters',
                note: 'min(accuracy, 35 m)',
              },
              {
                label: 'GPS JUMP GUARD',
                value: '≥ 200 m @ > 45 m/s',
                note: 'Needs 2nd ping ≤ 100 m',
              },
              {
                label: 'MOBILE CHECK-IN LOCK',
                value: '3-Sample Weighted',
                note: 'Mock GPS always blocked',
              },
            ].map((item) => (
              <div
                key={item.label}
                style={{
                  backgroundColor: tokens.bgSurfaceSubtle,
                  borderRadius: 10,
                  padding: '10px 12px',
                  border: `1px solid ${tokens.borderSubtle}`,
                }}
              >
                <div style={{ fontSize: '0.64rem', fontWeight: 800, color: tokens.textMuted }}>
                  {item.label}
                </div>
                <div style={{ fontSize: '0.88rem', fontWeight: 800, color: tokens.textPrimary, marginTop: 2 }}>
                  {item.value}
                </div>
                <div style={{ fontSize: '0.68rem', color: tokens.textSecondary, marginTop: 2 }}>
                  {item.note}
                </div>
              </div>
            ))}
          </div>
        </div>
      </fieldset>

      {canEditSettings && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 12 }}>
          {saveSuccess && (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                fontSize: '0.78rem',
                fontWeight: 700,
                color: brand.success,
              }}
            >
              <CheckCircle2 size={15} /> Campus &amp; duty rules saved!
            </span>
          )}
          <Button
            type="submit"
            variant="primary"
            disabled={saving}
            icon={saving ? <Loader2 className="animate-spin" size={15} /> : <Save size={15} />}
          >
            {saving ? 'Saving Rules...' : 'Save Campus & Duty Rules'}
          </Button>
        </div>
      )}
    </form>
  );
};

export default CampusRulesPanel;
