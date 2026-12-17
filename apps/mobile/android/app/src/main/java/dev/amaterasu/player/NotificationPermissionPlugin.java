package dev.amaterasu.player;

import android.Manifest;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * Asks for POST_NOTIFICATIONS on Android 13 and later, so the media session's
 * notification and lockscreen controls can show. The media-session plugin
 * declares the foreground service but never asks for this.
 *
 * `request` shows Android's prompt only while it has never been answered: a
 * refusal is final, and the web side does not ask again. Playback does not
 * depend on the answer.
 */
@CapacitorPlugin(
    name = "NotificationPermission",
    permissions = { @Permission(alias = NotificationPermissionPlugin.ALIAS, strings = { Manifest.permission.POST_NOTIFICATIONS }) }
)
public class NotificationPermissionPlugin extends Plugin {

    static final String ALIAS = "notifications";

    @PluginMethod
    public void request(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            // Granted at install below Android 13.
            resolve(call, PermissionState.GRANTED);
            return;
        }
        PermissionState state = getPermissionState(ALIAS);
        if (state == PermissionState.PROMPT) {
            requestPermissionForAlias(ALIAS, call, "onRequestResult");
        } else {
            resolve(call, state);
        }
    }

    @PermissionCallback
    private void onRequestResult(PluginCall call) {
        resolve(call, getPermissionState(ALIAS));
    }

    private static void resolve(PluginCall call, PermissionState state) {
        JSObject result = new JSObject();
        result.put(ALIAS, state.toString());
        call.resolve(result);
    }
}
