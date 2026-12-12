// AttendSure Mobile - Global Screen Crash Recovery Boundary
// File: D:\AttendSure\mobile\src\components\common\MobileErrorBoundary.tsx

/**
 * Catches unexpected JavaScript render errors anywhere inside the mobile UI
 * so AttendSure stays open and recoverable instead of closing back to the
 * phone home screen. Preserves active offline sessions and saved records.
 */

import React, { Component, type ErrorInfo, type ReactNode } from 'react';
import { SafeAreaView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useThemeMode } from '../../context/ThemeContext';
import { type ThemePalette } from '../../constants/theme';

interface ErrorBoundaryInnerProps {
  children: ReactNode;
  palette: ThemePalette;
}

interface ErrorBoundaryInnerState {
  hasError: boolean;
  errorCount: number;
}

class ErrorBoundaryInner extends Component<ErrorBoundaryInnerProps, ErrorBoundaryInnerState> {
  public state: ErrorBoundaryInnerState = {
    hasError: false,
    errorCount: 0,
  };

  public static getDerivedStateFromError(): Partial<ErrorBoundaryInnerState> {
    return { hasError: true };
  }

  public componentDidCatch(_error: Error, _errorInfo: ErrorInfo): void {
    // Kept silent in production; user can recover cleanly without losing offline data
  }

  private handleRecover = (): void => {
    this.setState((prev) => ({
      hasError: false,
      errorCount: prev.errorCount + 1,
    }));
  };

  public render(): ReactNode {
    const { palette, children } = this.props;
    if (!this.state.hasError) {
      return children;
    }

    return (
      <SafeAreaView style={[styles.container, { backgroundColor: palette.background }]}>
        <View
          style={[
            styles.card,
            {
              backgroundColor: palette.surface,
              borderColor: palette.border,
            },
          ]}
        >
          <View style={[styles.iconWrap, { backgroundColor: palette.warningLight }]}>
            <Ionicons name="shield-checkmark-outline" size={32} color={palette.warning} />
          </View>
          <Text style={[styles.title, { color: palette.textPrimary }]}>
            Screen Paused Safely
          </Text>
          <Text style={[styles.body, { color: palette.textSecondary }]}>
            AttendSure caught a display problem so the app stays open and your saved offline
            records remain safe. Tap below to reload this screen.
          </Text>
          <TouchableOpacity
            style={[styles.button, { backgroundColor: palette.buttonBg }]}
            onPress={this.handleRecover}
            activeOpacity={0.85}
          >
            <Ionicons name="refresh-outline" size={18} color={palette.onPrimary} />
            <Text style={[styles.buttonText, { color: palette.onPrimary }]}>Reload Screen</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }
}

export const MobileErrorBoundary: React.FC<{ children: ReactNode }> = ({ children }) => {
  const { palette } = useThemeMode();
  return <ErrorBoundaryInner palette={palette}>{children}</ErrorBoundaryInner>;
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    borderRadius: 18,
    borderWidth: 1,
    padding: 24,
    alignItems: 'center',
  },
  iconWrap: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 8,
    textAlign: 'center',
  },
  body: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    marginBottom: 20,
  },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 12,
    minWidth: 170,
    minHeight: 46,
  },
  buttonText: {
    fontSize: 15,
    fontWeight: '600',
  },
});

export default MobileErrorBoundary;
