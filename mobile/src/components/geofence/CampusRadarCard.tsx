// AttendSure Mobile - Campus Radar Boundary Circle Card
// File: D:\AttendSure\mobile\src\components\geofence\CampusRadarCard.tsx

import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Line, Text as SvgText } from 'react-native-svg';
import { useThemeMode } from '../../context/ThemeContext';
import type { ThemePalette } from '../../constants/theme';
import { bearingRadians, formatDistanceLabel, type StatusMeta } from './geofenceShared';

export interface CampusRadarCardProps {
  boundary: {
    latitude?: number | null;
    longitude?: number | null;
    radius_meters: number;
  } | null;
  liveCoords: { latitude: number; longitude: number } | null;
  distanceMeters: number | null;
  accuracyMeters: number | null;
  zoneStatus: string;
  statusMeta: StatusMeta;
}

export const CampusRadarCard: React.FC<CampusRadarCardProps> = ({
  boundary,
  liveCoords,
  distanceMeters,
  accuracyMeters,
  zoneStatus,
  statusMeta,
}) => {
  const { palette, fonts } = useThemeMode();
  const styles = useMemo(() => createStyles(palette, fonts), [palette, fonts]);

  const radarGeometry = useMemo(() => {
    const size = 276;
    const cx = size / 2;
    const cy = size / 2;
    const boundaryRadiusPx = 98;
    const radiusM = boundary?.radius_meters || 150;
    const hasBoundary =
      boundary?.latitude !== null &&
      boundary?.latitude !== undefined &&
      boundary?.longitude !== null &&
      boundary?.longitude !== undefined;

    let teacherX = cx;
    let teacherY = cy;
    let hasTeacherPoint = false;
    let isInside = false;

    if (hasBoundary && liveCoords && distanceMeters !== null) {
      hasTeacherPoint = true;
      const driftBuffer = Math.min(Math.max(accuracyMeters || 0, 0), 35);
      isInside = distanceMeters <= radiusM + driftBuffer;
      const angle = bearingRadians(
        boundary!.latitude!,
        boundary!.longitude!,
        liveCoords.latitude,
        liveCoords.longitude
      );
      const ratio = distanceMeters / Math.max(radiusM, 1);
      const distPx = isInside
        ? Math.min(boundaryRadiusPx - 10, ratio * (boundaryRadiusPx - 10))
        : Math.min(
            cx - 18,
            boundaryRadiusPx + 14 + Math.min(14, Math.log10(Math.max(ratio, 1)) * 12)
          );
      teacherX = cx + Math.sin(angle) * distPx;
      teacherY = cy - Math.cos(angle) * distPx;
    }

    return {
      size,
      cx,
      cy,
      boundaryRadiusPx,
      hasTeacherPoint,
      teacherX,
      teacherY,
      isInside,
    };
  }, [boundary, liveCoords, distanceMeters, accuracyMeters]);

  const teacherDotColor = radarGeometry.isInside
    ? palette.success
    : zoneStatus === 'LOAFING_ALERT'
      ? palette.danger
      : palette.warning;

  return (
    <View style={styles.card}>
      <View style={styles.cardRowBetween}>
        <View style={{ flex: 1 }}>
          <Text style={styles.cardLabel}>SCHOOL BOUNDARY CIRCLE &amp; CENTER</Text>
          <Text style={styles.radarSubText}>
            {boundary?.latitude !== null &&
            boundary?.latitude !== undefined &&
            boundary?.longitude !== null &&
            boundary?.longitude !== undefined
              ? `Center: ${boundary.latitude.toFixed(5)}°, ${boundary.longitude.toFixed(5)}° • Radius: ${boundary.radius_meters}m`
              : 'Loading school center coordinates...'}
          </Text>
        </View>
        <View style={[styles.statusBadge, { backgroundColor: statusMeta.bg }]}>
          <Text style={[styles.statusBadgeText, { color: statusMeta.color }]}>
            {statusMeta.label}
          </Text>
        </View>
      </View>

      <View style={styles.radarContainer}>
        <Svg width={radarGeometry.size} height={radarGeometry.size}>
          <Circle
            cx={radarGeometry.cx}
            cy={radarGeometry.cy}
            r={radarGeometry.boundaryRadiusPx + 24}
            fill="none"
            stroke={palette.border}
            strokeWidth={1}
            strokeDasharray="4,5"
          />
          <Circle
            cx={radarGeometry.cx}
            cy={radarGeometry.cy}
            r={radarGeometry.boundaryRadiusPx}
            fill={palette.primarySoft}
            fillOpacity={0.55}
            stroke={palette.primary}
            strokeWidth={3.5}
          />
          <Circle
            cx={radarGeometry.cx}
            cy={radarGeometry.cy}
            r={radarGeometry.boundaryRadiusPx * 0.5}
            fill="none"
            stroke={palette.primary}
            strokeOpacity={0.38}
            strokeWidth={1.2}
            strokeDasharray="5,5"
          />
          <Line
            x1={radarGeometry.cx}
            y1={radarGeometry.cy - radarGeometry.boundaryRadiusPx}
            x2={radarGeometry.cx}
            y2={radarGeometry.cy + radarGeometry.boundaryRadiusPx}
            stroke={palette.primary}
            strokeOpacity={0.2}
            strokeWidth={1}
          />
          <Line
            x1={radarGeometry.cx - radarGeometry.boundaryRadiusPx}
            y1={radarGeometry.cy}
            x2={radarGeometry.cx + radarGeometry.boundaryRadiusPx}
            y2={radarGeometry.cy}
            stroke={palette.primary}
            strokeOpacity={0.2}
            strokeWidth={1}
          />
          <SvgText x={radarGeometry.cx} y={13} fill={palette.textMuted} fontSize={10} fontWeight="700" textAnchor="middle">
            N
          </SvgText>
          <SvgText x={radarGeometry.cx} y={radarGeometry.size - 4} fill={palette.textMuted} fontSize={10} fontWeight="700" textAnchor="middle">
            S
          </SvgText>
          <SvgText x={10} y={radarGeometry.cy + 3} fill={palette.textMuted} fontSize={10} fontWeight="700" textAnchor="middle">
            W
          </SvgText>
          <SvgText x={radarGeometry.size - 10} y={radarGeometry.cy + 3} fill={palette.textMuted} fontSize={10} fontWeight="700" textAnchor="middle">
            E
          </SvgText>
          <SvgText
            x={radarGeometry.cx}
            y={radarGeometry.cy - radarGeometry.boundaryRadiusPx + 14}
            fill={palette.primary}
            fontSize={9.5}
            fontWeight="800"
            textAnchor="middle"
          >
            {`${boundary?.radius_meters ?? 150}m GEOFENCE`}
          </SvgText>

          {radarGeometry.hasTeacherPoint && (
            <Line
              x1={radarGeometry.cx}
              y1={radarGeometry.cy}
              x2={radarGeometry.teacherX}
              y2={radarGeometry.teacherY}
              stroke={teacherDotColor}
              strokeWidth={2}
              strokeDasharray="4,4"
            />
          )}

          <Circle cx={radarGeometry.cx} cy={radarGeometry.cy} r={17} fill={palette.primary} fillOpacity={0.18} />
          <Circle
            cx={radarGeometry.cx}
            cy={radarGeometry.cy}
            r={8}
            fill={palette.primary}
            stroke={palette.onPrimary}
            strokeWidth={2.5}
          />
          <SvgText
            x={radarGeometry.cx}
            y={radarGeometry.cy + 27}
            fill={palette.textPrimary}
            fontSize={9}
            fontWeight="800"
            textAnchor="middle"
          >
            SCHOOL CENTER
          </SvgText>

          {radarGeometry.hasTeacherPoint && (
            <>
              <Circle
                cx={radarGeometry.teacherX}
                cy={radarGeometry.teacherY}
                r={12}
                fill={teacherDotColor}
                fillOpacity={0.25}
              />
              <Circle
                cx={radarGeometry.teacherX}
                cy={radarGeometry.teacherY}
                r={6.5}
                fill={teacherDotColor}
                stroke={palette.onPrimary}
                strokeWidth={2}
              />
            </>
          )}
        </Svg>
      </View>

      <View style={styles.radarLegendRow}>
        <View style={styles.radarLegendItem}>
          <View style={[styles.legendDot, { backgroundColor: palette.primary }]} />
          <Text style={styles.radarLegendText}>School Boundary Center</Text>
        </View>
        <View style={styles.radarLegendItem}>
          <View style={[styles.legendDot, { backgroundColor: teacherDotColor }]} />
          <Text style={styles.radarLegendText}>You ({formatDistanceLabel(distanceMeters)})</Text>
        </View>
      </View>
    </View>
  );
};

const createStyles = (palette: ThemePalette, fonts: ReturnType<typeof useThemeMode>['fonts']) =>
  StyleSheet.create({
    card: {
      backgroundColor: palette.surface,
      borderRadius: 16,
      padding: 16,
      borderWidth: 1,
      borderColor: palette.border,
      gap: 12,
    },
    cardRowBetween: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    cardLabel: {
      fontSize: fonts.xs,
      fontWeight: fonts.weight.extrabold,
      color: palette.textMuted,
      letterSpacing: 0.5,
    },
    radarSubText: {
      fontSize: fonts.xxs,
      color: palette.textSecondary,
      marginTop: 2,
      fontWeight: fonts.weight.semibold,
    },
    statusBadge: {
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 8,
    },
    statusBadgeText: {
      fontSize: fonts.xxs,
      fontWeight: fonts.weight.extrabold,
    },
    radarContainer: {
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 6,
    },
    radarLegendRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-around',
      paddingTop: 8,
      borderTopWidth: 1,
      borderTopColor: palette.border,
    },
    radarLegendItem: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    legendDot: {
      width: 10,
      height: 10,
      borderRadius: 5,
    },
    radarLegendText: {
      fontSize: fonts.xs,
      color: palette.textSecondary,
      fontWeight: fonts.weight.bold,
    },
  });

export default CampusRadarCard;
