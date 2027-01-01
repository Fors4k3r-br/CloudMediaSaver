package br.com.cloudmediasaver.video;

import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import androidx.media3.common.Format;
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

    // Perfis com áudio AAC personalizado. Sem audioNeedsEncoding o Media3 pode copiar o AAC original.
    private static Codec.EncoderFactory audioEncoder(Codec.EncoderFactory delegate, int kbps) {
        return new Codec.EncoderFactory() {
            @Override public boolean audioNeedsEncoding() { return true; }
            @Override public boolean videoNeedsEncoding() { return true; }

            @Override public Codec createForAudioEncoding(Format format) throws ExportException {
                return delegate.createForAudioEncoding(format.buildUpon()
                        .setAverageBitrate(kbps * 1000).setPeakBitrate(Format.NO_VALUE).build());
            }

            @Override public Codec createForVideoEncoding(Format format) throws ExportException {
                return delegate.createForVideoEncoding(format);
            }
        };
    }

    // Copy just the verified MP4 range, never expose the entire JPEG to Transformer.
    @PluginMethod
    public void motionInput(PluginCall call) {
        File file = null;
        try {
            int offset = call.getInt("offset"), length = call.getInt("length");
            Uri uri = Uri.parse(call.getString("uri"));
            if (!"content".equals(uri.getScheme()) || offset < 24 || length < 16 || length > 32*1024*1024)
                throw new IOException("Intervalo inválido");
            java.security.MessageDigest hash = java.security.MessageDigest.getInstance("SHA-256");
            file = File.createTempFile("cps_motion_", ".mp4", getContext().getCacheDir());
            try (InputStream in = getContext().getContentResolver().openInputStream(original(uri));
                 OutputStream out = new FileOutputStream(file)) {
                byte[] buffer = new byte[65536];
                while (offset > 0) {
                    long skipped = in.skip(offset);
                    if (skipped <= 0) {
                        skipped = in.read(buffer, 0, Math.min(buffer.length, offset));
                        if (skipped <= 0) throw new EOFException();
                    }
                    offset -= (int) skipped;
                }
                while (length > 0) {
                    int n = in.read(buffer, 0, Math.min(buffer.length, length));
                    if (n <= 0) throw new EOFException();
                    hash.update(buffer, 0, n);
                    out.write(buffer, 0, n);
                    length -= n;
                }
            }
            if (!Base64.encodeToString(hash.digest(), Base64.NO_WRAP).equals(call.getString("digest")))
                throw new IOException("A foto mudou durante a leitura");
            // Verify the original digest first. Only the private temporary MP4 is patched.
            org.json.JSONArray patches = call.getArray("patches");
            if (patches != null) {
                if (patches.length() > 7) throw new IOException("Plano de áudio inválido");
                try (RandomAccessFile copy = new RandomAccessFile(file,"rw")) {
                    for (int i=0; i<patches.length(); i++) {
                        org.json.JSONObject word = patches.getJSONObject(i);
                        int at = word.getInt("at");
                        if (at < 8 || at+4L > copy.length()) throw new IOException("Posição MP4 inválida");
                        copy.seek(at);
                        if (copy.readInt() != word.getInt("expected"))
                            throw new IOException("Cabeçalho MP4 divergente");
                        copy.seek(at);
                        copy.writeInt((int)word.getLong("value"));
                    }
                }
            }
            call.resolve(new JSObject().put("uri", Uri.fromFile(file).toString()));
        } catch (Exception e) {
            if (file != null) file.delete();
            call.reject("Falha ao extrair o movimento • " + e.getMessage(), e);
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
                int height = call.getInt("height", 1080);
                double mbps = call.getDouble("mbps", 12.0);
                int audioKbps = call.getInt("audioKbps", 0);
                boolean motion = call.getBoolean("motion", false);
                boolean transcodeAudio = !motion && audioKbps != 0;
                if (transcodeAudio && !(audioKbps == 64 || audioKbps == 96 || audioKbps == 128
                        || audioKbps == 160 || audioKbps == 192 || audioKbps == 256))
                    throw new IllegalArgumentException("Taxa de áudio inválida");
                if ((height != 480 && height != 720 && height != 1080 && height != 1440 && height != 2160)
                        || mbps < 1 || mbps > 100) throw new IllegalArgumentException("Perfil inválido");
                long inputRate = 0;
                float fps = 30f;
                try {
                    meta.setDataSource(getContext(), input);
                    w = Integer.parseInt(meta.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH));
                    h = Integer.parseInt(meta.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT));
                    try {
                        inputRate = Long.parseLong(meta.extractMetadata(MediaMetadataRetriever.METADATA_KEY_BITRATE));
                    } catch (NumberFormatException ignored) { }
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
                int width = height == 480 ? 854 : height == 1440 ? 2560 : height * 16 / 9;
                int bitrate = Math.round((float) mbps * 1000000f * Math.max(1f, Math.min(2f, fps / 30f)));
                if (motion) bitrate = (int) (mbps * 1000000);
                int longer = Math.max(w, h), shorter = Math.min(w, h);
                boolean downscale = longer > width || shorter > height;
                if (!downscale && (inputRate == 0 || inputRate <= bitrate)) {
                    call.resolve(new JSObject().put("skipped", true));
                    return;
                }
                // Respeitar a orientação de exibição e nunca ampliar a fonte.
                boolean portrait = (rotation % 180 == 0) ? h > w : w > h;
                int x = Math.min(width, longer), y = Math.min(height, shorter);
                LanczosResample resize = LanczosResample.scaleToFit(portrait ? y : x, portrait ? x : y);
                VideoEncoderSettings settings = new VideoEncoderSettings.Builder().setBitrate(bitrate).build();
                DefaultEncoderFactory encoder = new DefaultEncoderFactory.Builder(getContext())
                    .setRequestedVideoEncoderSettings(settings).build();
                output = File.createTempFile("cps_", ".mp4", getContext().getCacheDir());
                EditedMediaItem item = new EditedMediaItem.Builder(MediaItem.fromUri(input))
                    .setRemoveAudio(motion) // AAC original reinserido pelo montador das fotos Samsung.
                    .setEffects(new Effects(ImmutableList.of(),
                        ImmutableList.of(resize)))
                    .build();
                Transformer.Builder builder = new Transformer.Builder(getContext())
                    .setEncoderFactory(transcodeAudio ? audioEncoder(encoder, audioKbps) : encoder)
                    .setVideoMimeType(motion ? MimeTypes.VIDEO_H265 : MimeTypes.VIDEO_H264);
                if (transcodeAudio) builder.setAudioMimeType(MimeTypes.AUDIO_AAC);
                transformer = builder.addListener(new Transformer.Listener() {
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
    public void audioDelay(PluginCall call) {
        try {
            Uri converted=Uri.parse(call.getString("converted"));
            File temp=new File(converted.getPath()).getCanonicalFile();
            if (!temp.getParentFile().equals(getContext().getCacheDir().getCanonicalFile()) || !temp.getName().startsWith("cps_"))
                throw new IllegalArgumentException("Arquivo temporário inválido");
            boolean motion=call.getBoolean("motion", false);
            AudioAlignment.Sample a=AudioAlignment.decode(getContext(),original(Uri.parse(call.getString("uri"))),motion);
            AudioAlignment.Sample b=AudioAlignment.decode(getContext(),Uri.fromFile(temp),motion);
            if (a.rate>0 && b.rate==0) throw new IllegalStateException("Áudio ausente na cópia");
            JSObject result=new JSObject();
            int lag=motion ? AudioAlignment.motionDelay(a,b) : AudioAlignment.delay(a,b);
            result.put("samples",lag);
            if (motion && a.complete && b.complete) {
                result.put("sourceFrames",a.length);
                result.put("decodedFrames",b.length);
                result.put("silentFrames",b.verifiedSilence(lag+a.length));
                result.put("channels",b.channels);
            }
            result.put("rate",b.rate);
            call.resolve(result);
        } catch(Exception e){call.reject("Falha ao conferir sincronismo do áudio • " + e.getMessage(),e);}
    }

    @PluginMethod
    public void connection(PluginCall call) {
        try {
            android.net.ConnectivityManager cm=(android.net.ConnectivityManager)getContext()
                    .getSystemService(android.content.Context.CONNECTIVITY_SERVICE);
            android.net.NetworkCapabilities n=cm.getNetworkCapabilities(cm.getActiveNetwork());
            boolean wifi=n!=null && n.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI);
            boolean mobile=n!=null && n.hasTransport(android.net.NetworkCapabilities.TRANSPORT_CELLULAR);
            String kind=n==null?"offline":wifi==mobile?"unknown":wifi?"wifi":"mobile";
            call.resolve(new JSObject().put("kind",kind));
        }catch(Exception e){call.reject("Não foi possível verificar a rede",e);}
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
