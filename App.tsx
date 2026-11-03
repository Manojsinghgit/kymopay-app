/**
 * KymoPay: full-screen shell around https://app.kymopay.com.
 *
 * The web app runs inside a WebView that looks and behaves like a native screen (no zoom, no bounce,
 * no link previews, native splash and offline screen, hardware back button). Camera, location and
 * push notifications use native permission prompts; the page talks to them through window.KymoNative
 * (see bridge.ts).
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Image,
  Linking,
  PanResponder,
  Platform,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  ToastAndroid,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import RNWebView, { WebViewMessageEvent, WebViewProps } from 'react-native-webview';
import { getInitialNotification, onMessage, onNotificationOpenedApp } from '@react-native-firebase/messaging';
import {
  APP_URL,
  BG,
  handleBridgeMessage,
  injectedBeforeLoad,
  isDark,
  linkFromNotification,
  messaging,
} from './bridge';

// react-native-webview types it as a plain function component, so the ref (which it does forward) is
// added here.
type WebViewHandle = { injectJavaScript: (js: string) => void; reload: () => void };
const WebView = RNWebView as unknown as React.ComponentType<WebViewProps & { ref?: React.Ref<WebViewHandle> }>;

export default function App() {
  const web = useRef<WebViewHandle>(null);
  const [uri, setUri] = useState(APP_URL);
  const [loaded, setLoaded] = useState(false);
  const [offline, setOffline] = useState(false);
  // Status bar and bottom edge follow the page colours (dark splash until the page is on screen).
  const [pageColour, setPageColour] = useState(BG);
  const edge = !loaded || offline ? BG : pageColour;

  const run = useCallback((js: string) => web.current?.injectJavaScript(`${js};true;`), []);

  // Notification tapped while the app was closed or in the background: open its screen.
  useEffect(() => {
    const m = messaging();
    if (!m) return;
    getInitialNotification(m).then(msg => {
      const link = linkFromNotification(msg);
      if (link) setUri(link);
    });
    const offOpened = onNotificationOpenedApp(m, msg => {
      const link = linkFromNotification(msg);
      if (link) run(`window.location.href = ${JSON.stringify(link)}`);
    });
    // App open: hand the message to the page, which shows its own toast (webPush.ts onForegroundMessage).
    const offMessage = onMessage(m, msg =>
      run(`window.dispatchEvent(new CustomEvent('kymo-push', { detail: ${JSON.stringify(msg)} }))`),
    );
    return () => {
      offOpened();
      offMessage();
    };
  }, [run]);

  // Back (Android back button, iPhone swipe from the left edge): the page goes one screen back itself (it listens for
  // 'kymo-back' and calls preventDefault). Browser history is not used: the page replaces history entries, so
  // history.length said "nothing to go back to" on inner screens and one back closed the app.
  // Nothing left to go back to (Home, first onboarding screen): the page says 'back:root'.
  const goBack = useCallback(
    () =>
      run(`(function () {
        var e = new CustomEvent('kymo-back', { cancelable: true });
        if (!window.dispatchEvent(e)) return;
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'back:root' }));
      })()`),
    [run],
  );

  // Android only: a second back within 2 s closes the app (iOS apps never close themselves)
  const lastRootBack = useRef(0);
  const onRootBack = useCallback(() => {
    if (Platform.OS !== 'android') return;
    const now = Date.now();
    if (now - lastRootBack.current < 2000) {
      BackHandler.exitApp();
      return;
    }
    lastRootBack.current = now;
    ToastAndroid.show('Press back again to exit', ToastAndroid.SHORT);
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      goBack();
      return true;
    });
    return () => sub.remove();
  }, [goBack]);

  // iPhone: swipe right from the left edge = back (WKWebView's own swipe walked browser history, which the page
  // replaces, and could land on an old page)
  const goBackRef = useRef(goBack);
  goBackRef.current = goBack;
  const edgeSwipe = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_e, g) => g.dx > 8 && Math.abs(g.dy) < Math.abs(g.dx),
      onPanResponderRelease: (_e, g) => {
        if (g.dx > 60 && Math.abs(g.dy) < 80) goBackRef.current();
      },
    }),
  ).current;

  const onMessageFromPage = useCallback(
    (e: WebViewMessageEvent) => {
      handleBridgeMessage(e.nativeEvent.data, run, onRootBack, setPageColour, e.nativeEvent.url);
    },
    [run, onRootBack],
  );

  const retry = () => {
    setOffline(false);
    web.current?.reload();
  };

  return (
    <SafeAreaProvider>
      <StatusBar barStyle={isDark(edge) ? 'light-content' : 'dark-content'} backgroundColor={edge} />
      <SafeAreaView style={[styles.root, { backgroundColor: edge }]} edges={['top', 'bottom']}>
        <WebView
          ref={web}
          source={{ uri }}
          style={styles.web}
          containerStyle={styles.web}
          originWhitelist={['https://*', 'about:*']}
          injectedJavaScriptBeforeContentLoaded={injectedBeforeLoad}
          onMessage={onMessageFromPage}
          applicationNameForUserAgent="KymoPayApp/1.0"
          javaScriptEnabled
          domStorageEnabled
          sharedCookiesEnabled
          thirdPartyCookiesEnabled
          cacheEnabled
          // Camera inside the page (QR scanner, ID photos): native prompt only, no second web prompt.
          mediaCapturePermissionGrantType="grant"
          allowsInlineMediaPlayback
          mediaPlaybackRequiresUserAction={false}
          allowFileAccess
          geolocationEnabled
          // Look and feel of a native screen.
          bounces={false}
          overScrollMode="never"
          pullToRefreshEnabled={false}
          allowsLinkPreview={false}
          hideKeyboardAccessoryView
          keyboardDisplayRequiresUserAction={false}
          textZoom={100}
          setBuiltInZoomControls={false}
          setDisplayZoomControls={false}
          contentInsetAdjustmentBehavior="never"
          automaticallyAdjustContentInsets={false}
          setSupportMultipleWindows={false}
          showsVerticalScrollIndicator={false}
          showsHorizontalScrollIndicator={false}
          // tel:, mailto:, wallet and bank app links go to the phone; web pages stay in the app.
          onShouldStartLoadWithRequest={req => {
            if (/^(https?|about|blob|data):/i.test(req.url)) return true;
            Linking.openURL(req.url).catch(() => {});
            return false;
          }}
          onLoadEnd={() => setLoaded(true)}
          onError={() => setOffline(true)}
          onHttpError={e => {
            if (e.nativeEvent.url.startsWith(APP_URL) && e.nativeEvent.statusCode >= 500) setOffline(true);
          }}
          onContentProcessDidTerminate={() => web.current?.reload()}
          onRenderProcessGone={() => web.current?.reload()}
        />

        {Platform.OS === 'ios' && loaded && !offline && <View style={styles.edge} {...edgeSwipe.panHandlers} />}

        {!loaded && !offline && (
          <View style={[StyleSheet.absoluteFill, styles.center]}>
            <Image source={require('./assets/logo.png')} style={styles.logo} resizeMode="contain" />
            <ActivityIndicator color="#ffffff" style={styles.spinner} />
          </View>
        )}

        {offline && (
          <View style={[StyleSheet.absoluteFill, styles.center]}>
            <Image source={require('./assets/logo.png')} style={styles.logo} resizeMode="contain" />
            <Text style={styles.title}>No internet connection</Text>
            <Text style={styles.text}>Check your connection and try again.</Text>
            <Pressable style={styles.button} onPress={retry}>
              <Text style={styles.buttonText}>Try again</Text>
            </Pressable>
          </View>
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  web: { flex: 1, backgroundColor: BG },
  // Thin strip on the left edge for the back swipe (narrower than the page's own back arrows' margin)
  edge: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 12 },
  center: { backgroundColor: BG, alignItems: 'center', justifyContent: 'center', padding: 32 },
  logo: { width: 140, height: 140 },
  spinner: { marginTop: 24 },
  title: { color: '#ffffff', fontSize: 18, fontWeight: '600', marginTop: 24 },
  text: { color: '#a1a1aa', fontSize: 14, marginTop: 8, textAlign: 'center' },
  button: { marginTop: 24, backgroundColor: '#ffffff', borderRadius: 12, paddingHorizontal: 28, paddingVertical: 12 },
  buttonText: { color: '#0c0c0c', fontSize: 15, fontWeight: '600' },
});
