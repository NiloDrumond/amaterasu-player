package dev.amaterasu.player;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Local plugins are not found by `cap sync`; they register before the bridge starts.
        registerPlugin(NotificationPermissionPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
