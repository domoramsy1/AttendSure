// AttendSure Mobile - Expo Android Network Transport Security Plugin
// Production builds strictly disable cleartext HTTP traffic (android:usesCleartextTraffic="false")
// so all traffic uses HTTPS (https://attendsure.app). Explicit local dev LAN builds may opt in via
// EXPO_PUBLIC_ALLOW_CLEARTEXT_LAN=true.

const { withAndroidManifest } = require('@expo/config-plugins');

module.exports = function withLocalNetworkSecurity(config) {
  const allowDevCleartext =
    String(process.env.EXPO_PUBLIC_ALLOW_CLEARTEXT_LAN || '').trim().toLowerCase() === 'true';
  return withAndroidManifest(config, (modConfig) => {
    const app = modConfig.modResults?.manifest?.application?.[0];
    if (app && app.$) {
      app.$['android:usesCleartextTraffic'] = allowDevCleartext ? 'true' : 'false';
    }
    return modConfig;
  });
};
