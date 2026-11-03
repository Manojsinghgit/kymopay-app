/**
 * Native Google sign-in for the page's Google wallet backup / restore (app.kymopay.com googleDrive.ts).
 *
 * Google blocks its web sign-in popup inside a WebView (403 disallowed_useragent), so the app signs in natively and
 * hands the page an access token for the Drive app folder only (scope drive.appdata): the page saves / reads the
 * wallet's recovery secret there itself. The token is never stored or logged here.
 *
 * Setup (Google Cloud project of the web client id NEXT_PUBLIC_GOOGLE_CLIENT_ID; it must be the SAME project, else
 * the app sees a different Drive app folder than the website):
 *   1. GOOGLE_WEB_CLIENT_ID below = the web app's NEXT_PUBLIC_GOOGLE_CLIENT_ID.
 *   2. Android: create an OAuth client "Android", package com.kymopay, SHA-1 of the signing key (upload key and, with
 *      Play App Signing, the Play key too). Nothing to paste here.
 *   3. iOS: create an OAuth client "iOS", bundle com.kymopay; GOOGLE_IOS_CLIENT_ID below = its client id, and add its
 *      "iOS URL scheme" (com.googleusercontent.apps.xxxx) to ios/KymoPay/Info.plist CFBundleURLTypes.
 *   4. npm install, cd ios && pod install, new builds.
 * While the ids are empty the app does not offer the 'google' feature and the page keeps the Google buttons hidden.
 */
import { Platform } from 'react-native';
import {
  GoogleSignin,
  isErrorWithCode,
  isSuccessResponse,
  statusCodes,
} from '@react-native-google-signin/google-signin';

export const GOOGLE_WEB_CLIENT_ID = '564142000876-352orj688vc1o6tl2l7f1j3ft9fcsrui.apps.googleusercontent.com';
export const GOOGLE_IOS_CLIENT_ID = '564142000876-m9fl3vv7eqadhbsqaaj2735r8qa898me.apps.googleusercontent.com';

const DRIVE_APPDATA = 'https://www.googleapis.com/auth/drive.appdata';

export const googleAvailable = (): boolean =>
  !!GOOGLE_WEB_CLIENT_ID && (Platform.OS !== 'ios' || !!GOOGLE_IOS_CLIENT_ID);

let configured = false;

function configure() {
  if (configured) return;
  GoogleSignin.configure({
    webClientId: GOOGLE_WEB_CLIENT_ID,
    iosClientId: GOOGLE_IOS_CLIENT_ID || undefined,
    scopes: [DRIVE_APPDATA],
  });
  configured = true;
}

/** -> { ok: true, token, email } | { ok: false, code: 'cancelled' | 'drive_denied' | 'unavailable' | 'failed' } */
export async function googleAccess() {
  if (!googleAvailable()) return { ok: false, code: 'unavailable' };
  configure();
  try {
    if (Platform.OS === 'android') await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    // Always let the user pick the account ("Use another Google account" in Settings)
    await GoogleSignin.signOut().catch(() => {});
    const res = await GoogleSignin.signIn();
    if (!isSuccessResponse(res)) return { ok: false, code: 'cancelled' };
    let scopes = res.data.scopes ?? [];
    if (!scopes.includes(DRIVE_APPDATA)) {
      const more = await GoogleSignin.addScopes({ scopes: [DRIVE_APPDATA] });
      scopes = more && isSuccessResponse(more) ? more.data.scopes ?? [] : [];
      if (!scopes.includes(DRIVE_APPDATA)) return { ok: false, code: 'drive_denied' };
    }
    const { accessToken } = await GoogleSignin.getTokens();
    if (!accessToken) return { ok: false, code: 'failed' };
    return { ok: true, token: accessToken, email: res.data.user.email ?? null };
  } catch (e) {
    if (isErrorWithCode(e) && (e.code === statusCodes.SIGN_IN_CANCELLED || e.code === statusCodes.IN_PROGRESS)) {
      return { ok: false, code: 'cancelled' };
    }
    if (isErrorWithCode(e) && e.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) {
      return { ok: false, code: 'unavailable' };
    }
    return { ok: false, code: 'failed' };
  }
}
