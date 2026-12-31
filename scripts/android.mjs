import fs from 'node:fs';
import { APP_VERSION, APP_BUILD } from '../changelog.js';
const java = 'android/app/src/main/java/br/com/cloudmediasaver';
fs.mkdirSync(`${java}/saf`, { recursive: true });
fs.copyFileSync('src/android/CloudMediaSaverSAFPlugin.java', `${java}/saf/CloudMediaSaverSAFPlugin.java`);
fs.writeFileSync(`${java}/app/MainActivity.java`, `package br.com.cloudmediasaver.app;

import android.os.Bundle;
import br.com.cloudmediasaver.video.VideoPlugin;
import br.com.cloudmediasaver.backup.BackupJournal;
import br.com.cloudmediasaver.saf.CloudMediaSaverSAFPlugin;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle state) {
        registerPlugin(CloudMediaSaverSAFPlugin.class);
        registerPlugin(VideoPlugin.class);
        registerPlugin(BackupJournal.class);
        super.onCreate(state);
    }
}
`);
fs.mkdirSync(`${java}/backup`, { recursive: true });
fs.copyFileSync("src/android/BackupJournal.java", `${java}/backup/BackupJournal.java`);
fs.mkdirSync(`${java}/video`, { recursive: true });
fs.copyFileSync('src/android/VideoPlugin.java', `${java}/video/VideoPlugin.java`);
fs.copyFileSync('src/android/AudioAlignment.java', `${java}/video/AudioAlignment.java`);
const manifest = 'android/app/src/main/AndroidManifest.xml';
// O token salvo não deve ir para o backup do Android.
fs.writeFileSync(manifest, fs.readFileSync(manifest, 'utf8').replace('android:allowBackup="true"', 'android:allowBackup="false"'));
fs.writeFileSync(manifest, fs.readFileSync(manifest, 'utf8').replace('</activity>', `    <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="cloudmediasaver" android:host="auth" />
            </intent-filter>
        </activity>`));
const permissions = ['ACCESS_NETWORK_STATE', 'ACCESS_MEDIA_LOCATION', 'READ_MEDIA_IMAGES', 'READ_MEDIA_VIDEO', 'READ_MEDIA_VISUAL_USER_SELECTED']
  .map(name => `    <uses-permission android:name="android.permission.${name}" />\n`).join('')
  + '    <uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />\n';
fs.writeFileSync(manifest, fs.readFileSync(manifest, 'utf8').replace('</manifest>', `${permissions}</manifest>`));
const gradle = 'android/app/build.gradle';
fs.writeFileSync(gradle, fs.readFileSync(gradle, 'utf8').replace(/dependencies\s*\{/, '$&\n    implementation "androidx.documentfile:documentfile:1.0.1"\n    implementation "androidx.media3:media3-transformer:1.4.1"\n    implementation "androidx.media3:media3-effect:1.4.1"\n    implementation "androidx.media3:media3-common:1.4.1"'));
const version = APP_VERSION;
fs.writeFileSync(gradle, fs.readFileSync(gradle, 'utf8')
  .replace(/versionName ".*?"/, `versionName "${version}"`)
  .replace(/versionCode \d+/, `versionCode ${APP_BUILD}`));
