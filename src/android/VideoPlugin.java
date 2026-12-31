package br.com.cloudmediasaver.video;

import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.effect.LanczosResample;
import androidx.media3.transformer.*;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.common.collect.ImmutableList;
import java.io.*;

@CapacitorPlugin(name = "CpsVideo")
public class VideoPlugin extends Plugin {
    private final Handler main = new Handler(Looper.getMainLooper());
    private Transformer transformer;
    private PluginCall pending;
    private File output;

    /** Pede o arquivo sem a ocultação de GPS; se não for possível, usa a URI recebida. */
    private Uri original(Uri uri) {
        if (Build.VERSION.SDK_INT < 29 || !"content".equals(uri.getScheme())) return uri;
        try {
            Uri full = MediaStore.setRequireOriginal(MediaStore.getMediaUri(getContext(), uri));
            getContext().getContentResolver().openInputStream(full).close();
            return full;
        } catch (Exception e) {
            return uri;
        }
    }

    @PluginMethod
    public void compress(PluginCall call) {
        main.post(() -> {
            if (pending != null) { call.reject("Já há uma compressão em andamento"); return; }
            try {
                output = null;
                Uri input = original(Uri.parse(call.getString("uri")));
                MediaMetadataRetriever meta = new MediaMetadataRetriever();
                int w, h, rotation;
                float fps = 30f;
                try {
                    meta.setDataSource(getContext(), input);
                    w = Integer.parseInt(meta.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH));
                    h = Integer.parseInt(meta.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT));
                    String r = meta.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION);
                    rotation = r == null ? 0 : Integer.parseInt(r);
                    if (Build.VERSION.SDK_INT >= 28) {
                        try {
                            long frames = Long.parseLong(meta.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_FRAME_COUNT));
                            long ms = Long.parseLong(meta.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION));
                            if (frames > 0 && ms > 0) fps = frames * 1000f / ms;
                        } catch (NumberFormatException ignored) { /* FPS desconhecido */ }
                    }
                } finally { meta.release(); }
                if (Math.min(w, h) <= 1080) { call.resolve(new JSObject().put("skipped", true)); return; }
                boolean portrait = (rotation % 180 == 0) ? h > w : w > h;
                // Reamostragem nas duas direções antes da codificação, sem alterar o FPS.
                LanczosResample resize = LanczosResample.scaleToFit(portrait ? 1080 : 1920, portrait ? 1920 : 1080);
                int bitrate = Math.round(12000000f * Math.max(1f, Math.min(2f, fps / 30f)));
                VideoEncoderSettings settings = new VideoEncoderSettings.Builder().setBitrate(bitrate).build();
                DefaultEncoderFactory encoder = new DefaultEncoderFactory.Builder(getContext())
                    .setRequestedVideoEncoderSettings(settings).build();
                output = File.createTempFile("cps_", ".mp4", getContext().getCacheDir());
                EditedMediaItem item = new EditedMediaItem.Builder(MediaItem.fromUri(input))
                    .setEffects(new Effects(ImmutableList.of(),
                        ImmutableList.of(resize)))
                    .build();
                transformer = new Transformer.Builder(getContext())
                    .setEncoderFactory(encoder)
                    .setVideoMimeType(MimeTypes.VIDEO_H264)
                    .addListener(new Transformer.Listener() {
                        @Override public void onCompleted(Composition c, ExportResult result) {
                            if (pending != call) return;
                            PluginCall done = finish();
                            done.resolve(new JSObject().put("uri", Uri.fromFile(output).toString()).put("size", output.length()));
                        }
                        @Override public void onError(Composition c, ExportResult result, ExportException e) {
                            if (pending != call) return;
                            output.delete();
                            finish().reject("Falha na compressão: " + e.getMessage());
                        }
                    })
                    .build();
                pending = call;
                transformer.start(item, output.getAbsolutePath());
                report();
            } catch (Exception e) {
                pending = null;
                if (output != null) output.delete();
                call.reject("Não foi possível comprimir: " + e.getMessage());
            }
        });
    }

    private PluginCall finish() {
        PluginCall call = pending;
        pending = null;
        return call;
    }

    private void report() {
        if (pending == null) return;
        ProgressHolder progress = new ProgressHolder();
        if (transformer.getProgress(progress) == Transformer.PROGRESS_STATE_AVAILABLE) {
            notifyListeners("progress", new JSObject().put("percent", progress.progress));
        }
        main.postDelayed(this::report, 1000);
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        main.post(() -> {
            if (pending != null) {
                transformer.cancel();
                output.delete();
                finish().reject("Cancelado");
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void read(PluginCall call) {
        try (InputStream in = getContext().getContentResolver().openInputStream(original(Uri.parse(call.getString("uri"))))) {
            long left = call.getData().getLong("offset");
            while (left > 0) {
                long skipped = in.skip(left);
                if (skipped <= 0) throw new IOException("Posição inválida");
                left -= skipped;
            }
            byte[] buffer = new byte[call.getInt("length")];
            int total = 0;
            while (total < buffer.length) {
                int n = in.read(buffer, total, buffer.length - total);
                if (n < 0) throw new EOFException("Arquivo menor que o esperado");
                total += n;
            }
            call.resolve(new JSObject().put("base64", Base64.encodeToString(buffer, Base64.NO_WRAP)));
        } catch (Exception e) {
            call.reject("Falha na leitura: " + e.getMessage());
        }
    }

    @PluginMethod
    public void remove(PluginCall call) {
        File file = new File(Uri.parse(call.getString("uri")).getPath());
        if (file.getName().startsWith("cps_")) file.delete();
        call.resolve();
    }
}
