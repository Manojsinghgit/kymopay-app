/**
 * Bridge between the page (app.kymopay.com) and the phone.
 *
 * The page sees window.KymoNative = { platform, appVersion, call(type, data) -> Promise }.
 *   call('push:enable', { ask })  -> { status: 'on' | 'denied' | 'not_asked', token? }
 *   call('push:disable')          -> { ok: true }
 *   call('geo:get', options)      -> { ok, coords?, timestamp?, code?, message? }
 *   call('google:access')         -> { ok, token?, email?, code? } native Google sign-in, Drive app-folder token
 *                                    (only for app.kymopay.com; listed in KymoNative.features as 'google', see googleSignIn.ts)
 *   call('apple:status')          -> { ok, code? } is the iPhone signed in to iCloud (iOS only, feature 'apple')
 *   call('apple:read', { name })  -> { ok, found?, bPub?, secret?, code? } wallet backup record from iCloud (KymoICloud.m)
 *   call('apple:save', { name, bPub, secret }) -> { ok, code? }
 * navigator.geolocation is replaced by a native-backed version, so the phone shows the app's own
 * location prompt (not "app.kymopay.com would like to use your location").
 * Native -> page events: 'kymo-push' (notification while the app is open), 'kymo-back' (Android back, iPhone edge
 * swipe: the page goes one screen back and calls preventDefault; with nothing to go back to it posts 'back:root').
 */
import { NativeModules, Platform } from 'react-native';
import Geolocation from '@react-native-community/geolocation';
import { deleteToken, getMessaging, getToken, onMessage } from '@react-native-firebase/messaging';
import {
  checkNotifications,
  PERMISSIONS,
  request,
  requestNotifications,
  RESULTS,
} from 'react-native-permissions';
import { version as appVersion } from './package.json';
import { googleAccess, googleAvailable } from './googleSignIn';

// Native iCloud (ios/KymoPay/KymoICloud.m): Apple wallet backup inside the app, iPhone only
const KymoICloud = Platform.OS === 'ios' ? NativeModules.KymoICloud : null;
const nativeFeatures = [...(googleAvailable() ? ['google'] : []), ...(KymoICloud ? ['apple'] : [])];

type RemoteMessage = Parameters<Parameters<typeof onMessage>[1]>[0];

// Null until google-services.json / GoogleService-Info.plist are added (no Firebase app): push is off.
export function messaging() {
  try {
    return getMessaging();
  } catch {
    return null;
  }
}

export const APP_URL = 'https://app.kymopay.com/';
export const BG = '#0c0c0c';

export const injectedBeforeLoad = `
(function () {
  if (window.KymoNative) return;
  var pending = {}, seq = 0;
  window.__kymoNativeReply = function (id, payload) {
    var fn = pending[id];
    delete pending[id];
    if (fn) fn(payload);
  };
  window.KymoNative = {
    platform: ${JSON.stringify(Platform.OS)},
    appVersion: ${JSON.stringify(appVersion)},
    features: ${JSON.stringify(nativeFeatures)},
    call: function (type, data) {
      return new Promise(function (resolve) {
        var id = ++seq;
        pending[id] = resolve;
        window.ReactNativeWebView.postMessage(JSON.stringify({ id: id, type: type, data: data || {} }));
      });
    }
  };

  function getPosition(ok, fail, options) {
    window.KymoNative.call('geo:get', options || {}).then(function (r) {
      if (r.ok) ok({ coords: r.coords, timestamp: r.timestamp });
      else if (fail) fail({ code: r.code, message: r.message, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 });
    });
  }
  var watches = {}, watchSeq = 0;
  try {
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: getPosition,
        watchPosition: function (ok, fail, options) {
          var id = ++watchSeq;
          var tick = function () { if (watches[id]) getPosition(ok, fail, options); };
          watches[id] = setInterval(tick, 10000);
          tick();
          return id;
        },
        clearWatch: function (id) { clearInterval(watches[id]); delete watches[id]; }
      }
    });
  } catch (e) {}

  // Report the colour at the top of the page, so the status bar and the bottom edge match it.
  function colourAt(y) {
    var el = document.elementFromPoint(window.innerWidth / 2, y);
    while (el) {
      var c = getComputedStyle(el).backgroundColor;
      if (c && c !== 'transparent' && c !== 'rgba(0, 0, 0, 0)') return c;
      el = el.parentElement;
    }
    return 'rgb(255, 255, 255)';
  }
  var lastTheme = '';
  setInterval(function () {
    if (!document.body) return;
    var theme = colourAt(1);
    if (theme === lastTheme) return;
    lastTheme = theme;
    window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'theme', colour: theme }));
  }, 300);

  var style = document.createElement('style');
  style.textContent = '* { -webkit-tap-highlight-color: transparent; -webkit-touch-callout: none; }';
  document.addEventListener('DOMContentLoaded', function () { document.head.appendChild(style); });
})();
true;
`;

type Reply = (js: string) => void;

// 'rgb(r, g, b)' -> true when dark text would be hard to read on it.
export function isDark(colour: string) {
  const [r = 255, g = 255, b = 255] = (colour.match(/\d+(\.\d+)?/g) ?? []).map(Number);
  return 0.299 * r + 0.587 * g + 0.114 * b < 140;
}

// Calls that hand out a token answer only our own site, never another page opened in the WebView.
// (React Native's URL has no .host, so the host is read with a regex.)
const hostOf = (url: string) => (/^https:\/\/([^/?#]+)/i.exec(url)?.[1] ?? '').toLowerCase();
function fromOurSite(pageUrl: string) {
  const host = hostOf(pageUrl);
  return !!host && host === hostOf(APP_URL);
}

export async function handleBridgeMessage(
  raw: string,
  run: Reply,
  onRootBack: () => void,
  setTheme: (colour: string) => void,
  pageUrl = '',
) {
  let msg: { id?: number; type?: string; data?: any };
  try {
    msg = JSON.parse(raw);
  } catch {
    return;
  }
  // 'app:exit' from older pages means the same: back with nothing left to go back to
  if (msg.type === 'back:root' || msg.type === 'app:exit') {
    onRootBack();
    return;
  }
  if (msg.type === 'theme') {
    setTheme(String((msg as { colour?: string }).colour ?? BG));
    return;
  }
  if (!msg.id || !msg.type) return;

  let result: unknown;
  try {
    if (msg.type === 'push:enable') result = await enablePush(Boolean(msg.data?.ask));
    else if (msg.type === 'push:disable') result = await disablePush();
    else if (msg.type === 'geo:get') result = await currentPosition(msg.data ?? {});
    else if (msg.type === 'google:access')
      result = fromOurSite(pageUrl) ? await googleAccess() : { ok: false, code: 'unavailable' };
    else if (msg.type.startsWith('apple:'))
      result = fromOurSite(pageUrl) && KymoICloud ? await appleCall(msg.type, msg.data ?? {}) : { ok: false, code: 'unavailable' };
    else result = { ok: false, message: 'unknown call' };
  } catch (e: any) {
    result = { ok: false, status: 'unsupported', message: String(e?.message ?? e) };
  }
  run(`window.__kymoNativeReply(${msg.id}, ${JSON.stringify(result)})`);
}

// The record name / fields come from the page; the secret is never logged
async function appleCall(type: string, data: { name?: unknown; bPub?: unknown; secret?: unknown }) {
  if (type === 'apple:status') return KymoICloud.status();
  const name = typeof data.name === 'string' && /^kymo-wallet-recovery-[0-9a-f]{32}$/.test(data.name) ? data.name : null;
  if (!name) return { ok: false, code: 'failed' };
  if (type === 'apple:read') return KymoICloud.fetch(name);
  if (type === 'apple:save' && typeof data.bPub === 'string' && typeof data.secret === 'string')
    return KymoICloud.save(name, data.bPub, data.secret);
  return { ok: false, code: 'failed' };
}

async function enablePush(ask: boolean) {
  let { status } = await checkNotifications();
  if (status !== RESULTS.GRANTED && status !== RESULTS.LIMITED) {
    if (status === RESULTS.BLOCKED) return { status: 'denied' };
    if (!ask) return { status: 'not_asked' };
    status = (await requestNotifications(['alert', 'sound', 'badge'])).status;
    if (status !== RESULTS.GRANTED && status !== RESULTS.LIMITED) return { status: 'denied' };
  }
  const m = messaging();
  if (!m) return { status: 'unsupported' };
  const token = await getToken(m);
  return token ? { status: 'on', token } : { status: 'unsupported' };
}

async function disablePush() {
  const m = messaging();
  if (m) await deleteToken(m).catch(() => {});
  return { ok: true };
}

async function currentPosition(options: { enableHighAccuracy?: boolean; timeout?: number; maximumAge?: number }) {
  const permission = Platform.select({
    ios: PERMISSIONS.IOS.LOCATION_WHEN_IN_USE,
    default: PERMISSIONS.ANDROID.ACCESS_FINE_LOCATION,
  });
  const granted = await request(permission);
  if (granted !== RESULTS.GRANTED && granted !== RESULTS.LIMITED) {
    return { ok: false, code: 1, message: 'User denied Geolocation' };
  }
  return new Promise(resolve =>
    Geolocation.getCurrentPosition(
      pos => resolve({ ok: true, coords: pos.coords, timestamp: pos.timestamp }),
      err => resolve({ ok: false, code: err.code, message: err.message }),
      { enableHighAccuracy: options.enableHighAccuracy, timeout: options.timeout ?? 20000, maximumAge: options.maximumAge },
    ),
  );
}

// The backend puts the page to open in data.web_link (notifications/dispatcher.py _web_link):
// WEB_APP_URL/?notification=..&event=..&deep_link=.. ; the page reads that query string and opens the
// screen. Only the query is kept, so the app always stays on APP_URL whatever WEB_APP_URL is.
export function linkFromNotification(msg: RemoteMessage | null): string | null {
  const link = msg?.data?.web_link;
  if (typeof link !== 'string') return null;
  const query = link.split('?')[1];
  return query ? `${APP_URL}?${query}` : null;
}
