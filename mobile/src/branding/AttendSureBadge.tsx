// AttendSure Mobile - Attend Sure Badge
// File: D:\AttendSure\mobile\src\branding\AttendSureBadge.tsx

/**
 * AttendSure Mobile - Animated Brand Badge
 * File: mobile/src/branding/AttendSureBadge.tsx
 */

import React, { useEffect, useRef } from 'react';
import { Animated, type StyleProp, type ViewStyle } from 'react-native';
import { AttendSureLogo } from '../components/common/AttendSureLogo';

export interface AttendSureBadgeProps {
  size?: number;
  animate?: boolean;
  style?: StyleProp<ViewStyle>;
}

export const AttendSureBadge: React.FC<AttendSureBadgeProps> = ({
  size = 96,
  animate = false,
  style,
}) => {
  const scaleAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (!animate) {
      scaleAnim.setValue(1);
      return;
    }

    const breatheAnimation = Animated.loop(
      Animated.sequence([
        Animated.timing(scaleAnim, {
          toValue: 1.05,
          duration: 1200,
          useNativeDriver: true,
        }),
        Animated.timing(scaleAnim, {
          toValue: 1,
          duration: 1200,
          useNativeDriver: true,
        }),
      ])
    );

    breatheAnimation.start();
    return () => {
      breatheAnimation.stop();
    };
  }, [animate, scaleAnim]);

  return (
    <Animated.View style={[{ transform: [{ scale: scaleAnim }] }, style]}>
      <AttendSureLogo size={size} framed="always" shape="circle" />
    </Animated.View>
  );
};

export default AttendSureBadge;
