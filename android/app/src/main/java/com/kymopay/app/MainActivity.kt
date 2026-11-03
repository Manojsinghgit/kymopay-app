package com.kymopay.app

import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewFeature
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled
import com.facebook.react.defaults.DefaultReactActivityDelegate

class MainActivity : ReactActivity() {

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "KymoPay"

  /**
   * Returns the instance of the [ReactActivityDelegate]. We use [DefaultReactActivityDelegate]
   * which allows you to enable New Architecture with a single boolean flags [fabricEnabled]
   */
  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName, fabricEnabled)

  /**
   * Passkeys (WebAuthn) for app.kymopay.com inside the WebView: Android WebView only offers them when the app turns
   * them on (WebView 128+ / androidx.webkit 1.12+) and the site's /.well-known/assetlinks.json lists this app with
   * get_login_creds. react-native-webview creates its WebView itself, so every WebView that appears is switched on here.
   */
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val root = window.decorView
    root.viewTreeObserver.addOnGlobalLayoutListener { enablePasskeys(root) }
  }

  private fun enablePasskeys(view: View) {
    if (view is WebView) {
      if (view.getTag(R.id.passkeys_enabled) == null &&
          WebViewFeature.isFeatureSupported(WebViewFeature.WEB_AUTHENTICATION)) {
        WebSettingsCompat.setWebAuthenticationSupport(view.settings, WebSettingsCompat.WEB_AUTHENTICATION_SUPPORT_FOR_APP)
        view.setTag(R.id.passkeys_enabled, true)
        // react-native-webview has already started loading app.kymopay.com by the first layout, and the setting only
        // applies to the next page load: without this reload the page kept passkeys off and every passkey was refused
        // at once (shown as "Passkeys do not work inside the Kymo Pay app yet"). Behind the splash, so not visible.
        if (view.url != null) view.reload()
      }
      return
    }
    if (view is ViewGroup) for (i in 0 until view.childCount) enablePasskeys(view.getChildAt(i))
  }
}
