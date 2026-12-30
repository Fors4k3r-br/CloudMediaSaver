import fs from 'node:fs';
const java = 'android/app/src/main/java/br/com/cloudphotosaver';
fs.mkdirSync(`${java}/saf`, { recursive: true });
fs.copyFileSync('src/android/CloudPhotoSaverSAFPlugin.java', `${java}/saf/CloudPhotoSaverSAFPlugin.java`);
fs.writeFileSync(`${java}/app/MainActivity.java`, `package br.com.cloudphotosaver.app;

import android.os.Bundle;
import br.com.cloudphotosaver.video.VideoPlugin;
import br.com.cloudphotosaver.saf.CloudPhotoSaverSAFPlugin;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle state) {
        registerPlugin(CloudPhotoSaverSAFPlugin.class);
        registerPlugin(VideoPlugin.class);
        super.onCreate(state);
    }
}
`);
fs.mkdirSync(`${java}/video`, { recursive: true });
fs.copyFileSync('src/android/VideoPlugin.java', `${java}/video/VideoPlugin.java`);
const gradle = 'android/app/build.gradle';
fs.writeFileSync(gradle, fs.readFileSync(gradle, 'utf8').replace(/dependencies\s*\{/, '$&\n    implementation "androidx.documentfile:documentfile:1.0.1"\n    implementation "androidx.media3:media3-transformer:1.4.1"\n    implementation "androidx.media3:media3-effect:1.4.1"\n    implementation "androidx.media3:media3-common:1.4.1"'));
const { version } = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const [major, minor, patch] = version.split('.').map(Number);
fs.writeFileSync(gradle, fs.readFileSync(gradle, 'utf8')
  .replace(/versionName ".*?"/, `versionName "${version}"`)
  .replace(/versionCode \d+/, `versionCode ${major * 10000 + minor * 100 + patch}`));
