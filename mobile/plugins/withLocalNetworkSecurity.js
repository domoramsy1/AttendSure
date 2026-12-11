// AttendSure Mobile - Expo Android Local School Wi-Fi Network Config Plugin
// Enables local LAN HTTP access (192.168.x.x / 10.x.x.x / 172.16-31.x.x) in Android
// preview/release builds alongside iOS NSAllowsLocalNetworking, while configService.ts
// strictly enforces HTTPS-only for all remote/Cloudflare Tunnel hosts.

const { withAndroidManifest } = require('@expo/config-plugins');

module.exports = function withLocalNetworkSecurity(config) {
  return withAndroidManifest(config, (modConfig) => {
    const app = modConfig.modResults?.manifest?.application?.[0];
    if (app && app.$) {
      app.$['android:usesCleartextTraffic'] = 'true';
    }
    return modConfig;
  });
};
