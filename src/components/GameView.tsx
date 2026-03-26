import React from 'react';
import { StyleSheet, Platform, View } from 'react-native';
import Constants from 'expo-constants';

const GAME_PORT = 5173;

/**
 * Derive the Vite dev-server URL from the Expo dev-server host so it
 * works on simulators, emulators, and physical devices automatically.
 */
function getGameUrl(): string {
  // Expo's debuggerHost is "192.168.x.x:8081" — strip the port to get the LAN IP.
  const debuggerHost = Constants.expoConfig?.hostUri ?? Constants.manifest2?.extra?.expoGo?.debuggerHost;
  const hostIp = typeof debuggerHost === 'string' ? debuggerHost.split(':')[0] : null;

  if (Platform.OS === 'web') {
    return `http://localhost:${GAME_PORT}`;
  }
  if (Platform.OS === 'android' && !hostIp) {
    return `http://10.0.2.2:${GAME_PORT}`;
  }
  return `http://${hostIp ?? 'localhost'}:${GAME_PORT}`;
}

/**
 * Renders the Phaser game inside a WebView (native) or iframe (web).
 *
 * Prerequisites: the Vite dev server must be running.
 *   cd game && npm run dev
 */
export default function GameView() {
  const gameUrl = getGameUrl();

  if (Platform.OS === 'web') {
    return (
      <View style={styles.container}>
        {/* @ts-expect-error — iframe is a DOM element, not available in RN types */}
        <iframe
          src={gameUrl}
          style={{
            width: '100%',
            height: '100%',
            border: 'none',
            backgroundColor: '#1a1a2e',
          }}
          title="Slingshot Siege"
          allow="autoplay"
        />
      </View>
    );
  }

  // Native (iOS / Android) — use react-native-webview
  const { WebView } = require('react-native-webview');

  return (
    <View style={styles.container}>
      <WebView
        source={{ uri: gameUrl }}
        style={styles.webview}
        javaScriptEnabled
        domStorageEnabled
        scrollEnabled={false}
        bounces={false}
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        originWhitelist={['*']}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#1a1a2e',
  },
  webview: {
    flex: 1,
    backgroundColor: 'transparent',
  },
});
