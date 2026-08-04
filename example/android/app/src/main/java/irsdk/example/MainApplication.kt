package irsdk.example

import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
import com.margelo.nitro.camera.VisionCameraPackage

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          // Packages that cannot be autolinked yet can be added manually here, for example:
          // add(MyReactNativePackage())
        },
    )
  }

  override fun onCreate() {
    super.onCreate()
    // VisionCamera registers its Nitro HybridObjects when its package class is
    // initialized. Do this before JavaScript can import VisionCamera; reactHost
    // is lazy, so relying only on PackageList can register CameraFactory too late.
    VisionCameraPackage()
    loadReactNative(this)
  }
}
