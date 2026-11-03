# KymoPay app (iOS + Android)

React Native shell that opens https://app.kymopay.com full screen, with native camera, location and
push notification permissions. Code: `App.tsx` (screen), `bridge.ts` (page <-> phone), `index.js`.

## One-time setup
1. Firebase project `payairo-x` -> Add app:
   - Android, package `com.kymopay` -> download `google-services.json` -> `android/app/`
   - iOS, bundle id `com.kymopay` -> download `GoogleService-Info.plist` -> `ios/KymoPay/`
     (also add it to the KymoPay target in Xcode)
   - Project settings -> Cloud Messaging -> upload the APNs key (.p8) from developer.apple.com
2. Android upload key (keep the .jks and passwords safe, never commit them):
   ```
   keytool -genkey -v -keystore android/app/kymopay-upload.jks -keyalg RSA -keysize 2048 -validity 10000 -alias upload
   ```
   `android/keystore.properties`:
   ```
   storeFile=app/kymopay-upload.jks
   storePassword=...
   keyAlias=upload
   keyPassword=...
   ```
3. iOS: Xcode (App Store), then `cd ios && bundle install && bundle exec pod install`.
   Open `ios/KymoPay.xcworkspace` -> Signing & Capabilities -> pick the team; Push Notifications is
   already in `KymoPay.entitlements`.

## Release
- Raise `versionCode` / `versionName` in `android/app/build.gradle` (and the version in Xcode) every upload.
- Android: `cd android && ./gradlew bundleRelease` -> `android/app/build/outputs/bundle/release/app-release.aab`
- iOS: Xcode -> Product -> Archive -> Distribute App -> App Store Connect.

## Web side
`payairox/src/services/push/webPush.ts` registers the native FCM token (platform `ios` / `android`)
when `window.KymoNative` is present. The page can listen for `kymo-back` (Android back button) and
call `preventDefault()` to go back one screen itself.
