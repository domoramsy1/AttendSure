// AttendSure Mobile - App Navigator
// File: D:\AttendSure\mobile\src\navigation\AppNavigator.tsx

/**
 * AttendSure Mobile - Root Stack Navigator
 * File: mobile/src/navigation/AppNavigator.tsx
 */

import React from 'react';
import { View, ActivityIndicator, StyleSheet } from 'react-native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import { useAuth } from '../context/AuthContext';
import { useThemeMode } from '../context/ThemeContext';
import { OfflineSyncProvider } from '../context/OfflineSyncContext';
import { TeacherDutyLocationProvider } from '../context/TeacherDutyLocationContext';
import LoginScreen from '../screens/LoginScreen';
import MainTabNavigator from './MainTabNavigator';

export type RootStackParamList = {
  Login: undefined;
  Main: undefined;
};

interface AppNavigatorProps {
  hideLoadingSpinner?: boolean;
}

const Stack = createNativeStackNavigator<RootStackParamList>();

export const AppNavigator: React.FC<AppNavigatorProps> = ({ hideLoadingSpinner = false }) => {
  const { user, isLoading, loading } = useAuth();
  const { palette } = useThemeMode();
  const isCheckingSession = Boolean(isLoading ?? loading);

  if (isCheckingSession) {
    return (
      <View style={[styles.loadingContainer, { backgroundColor: palette.background }]}>
        {!hideLoadingSpinner && <ActivityIndicator size="large" color={palette.primary} />}
      </View>
    );
  }

  return (
    <OfflineSyncProvider>
      <TeacherDutyLocationProvider>
        <Stack.Navigator
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: palette.background },
          }}
        >
          {!user ? (
            <Stack.Screen name="Login" component={LoginScreen} />
          ) : (
            <Stack.Screen name="Main" component={MainTabNavigator} />
          )}
        </Stack.Navigator>
      </TeacherDutyLocationProvider>
    </OfflineSyncProvider>
  );
};

const styles = StyleSheet.create({
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

export default AppNavigator;
