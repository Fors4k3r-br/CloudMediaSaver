package br.com.cloudmediasaver.video;

import android.content.Context;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.net.Uri;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;

// Compara PCM das duas faixas, sem assumir o atraso de um modelo de aparelho.
final class AudioAlignment {
    static final class Sample {
        final short[] pcm;
        final short[] peaks;
        int rate, length, channels;
        boolean complete;

        Sample() { this(false); }
        Sample(boolean motion) {
            pcm = new short[motion ? 480000 : 144000];
            peaks = motion ? new short[pcm.length] : null;
        }

        // Count only a continuous quiet suffix. Inspect every channel independently
        // so stereo cancellation or sound in just the right channel cannot pass.
        void append(ByteBuffer data, int offset, int size, int count, boolean motion) {
            if (count <= 0 || count > 32 || size % (count * 2) != 0 ||
                    (channels != 0 && channels != count))
                throw new IllegalStateException("PCM incompleto ou canais inconsistentes");
            channels = count;
            for (int j = offset; j < offset + size; j += count*2) {
                if (length == pcm.length) {
                    if (motion) throw new IllegalStateException("Áudio excede o limite de análise");
                    break;
                }
                pcm[length++] = data.getShort(j);
                if (!motion) continue;
                int peak = 0;
                for (int channel=0; channel<count; channel++)
                    peak = Math.max(peak, Math.abs((int)data.getShort(j+2*channel)));
                peaks[length-1] = (short)Math.min(peak, Short.MAX_VALUE);
            }
        }

        int verifiedSilence(int from) {
            if (!complete || peaks == null || from < 0 || from >= length || channels <= 0) return 0;
            // The AAC filter can ring briefly at the transition to silence.
            // Require RMS <= -60 dBFS in every 256-frame window, even across
            // the boundary. Use the loudest channel per frame, never a downmix.
            for (int start=from; start<length; start+=256) {
                long energy=0;
                int end=Math.min(start+256,length);
                for (int i=start; i<end; i++) {
                    int peak=peaks[i];
                    if (peak > (start==from ? 256 : 32)) return 0;
                    energy += peak*peak;
                }
                if (energy > 32L*32*(end-start)) return 0;
            }
            return length-from;
        }
    }

    static Sample decode(Context context, Uri uri, boolean motion) throws Exception {
        MediaExtractor extractor = new MediaExtractor();
        MediaCodec codec = null;
        Sample sample = new Sample(motion);
        try {
            if ("file".equals(uri.getScheme())) extractor.setDataSource(uri.getPath());
            else extractor.setDataSource(context, uri, null);
            for (int i=0; i<extractor.getTrackCount(); i++) {
                MediaFormat format = extractor.getTrackFormat(i);
                String mime = format.getString(MediaFormat.KEY_MIME);
                if (mime == null || !mime.startsWith("audio/")) continue;
                extractor.selectTrack(i);
                sample.rate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE);
                int channels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
                codec = MediaCodec.createDecoderByType(mime);
                codec.configure(format,null,null,0);
                codec.start();
                MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
                boolean eos = false;
                long deadline = android.os.SystemClock.elapsedRealtime()+6000;
                while ((motion || sample.length<sample.pcm.length) && android.os.SystemClock.elapsedRealtime()<deadline) {
                    int in = eos ? -1 : codec.dequeueInputBuffer(3000);
                    if (in>=0) {
                        ByteBuffer buf = codec.getInputBuffer(in);
                        buf.clear();
                        int size = extractor.readSampleData(buf,0);
                        eos = size<0;
                        codec.queueInputBuffer(in,0,Math.max(0,size),eos?0:extractor.getSampleTime(),
                                eos?MediaCodec.BUFFER_FLAG_END_OF_STREAM:0);
                        if (!eos) extractor.advance();
                    }
                    int out = codec.dequeueOutputBuffer(info,3000);
                    if (out==MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                        MediaFormat decoded = codec.getOutputFormat();
                        channels = decoded.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
                        sample.rate = decoded.getInteger(MediaFormat.KEY_SAMPLE_RATE);
                        if (decoded.containsKey("pcm-encoding") && decoded.getInteger("pcm-encoding")!=2)
                            throw new IllegalStateException("Formato PCM não suportado");
                    }
                    if (out<0) continue;
                    if (channels<=0) throw new IllegalStateException("Faixa inválida");
                    if (info.size>0) {
                        ByteBuffer data = codec.getOutputBuffer(out).order(ByteOrder.LITTLE_ENDIAN);
                        sample.append(data,info.offset,info.size,channels,motion);
                    }
                    codec.releaseOutputBuffer(out,false);
                    if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM)!=0) {
                        sample.complete=true;
                        break;
                    }
                }
                if (motion && (!sample.complete || sample.length==0))
                    throw new IllegalStateException("Fim da faixa AAC não confirmado");
                break;
            }
            return sample;
        } finally {
            if (codec!=null) codec.release();
            extractor.release();
        }
    }

    // A short motion clip may have a leading silence in addition to AAC priming.
    // Only accept a common lag that also matches both halves of the clip.
    static int motionDelay(Sample src, Sample dst) {
        if (src.rate == 0 && dst.rate == 0) return 0;
        if (src.channels != dst.channels)
            throw new IllegalStateException("Canais de áudio esperados " + src.channels + ", encontrados " + dst.channels);
        if (src.rate != dst.rate || src.rate <= 0)
            throw new IllegalStateException("Taxa de áudio esperada " + src.rate + " Hz, encontrada " + dst.rate + " Hz");
        int limit = Math.min(src.rate / 2, Math.max(4096, dst.length - src.length + 4096));
        if (dst.length == dst.pcm.length) limit = src.rate / 2;
        int n = Math.min(src.length, dst.length - limit);
        if (n < 8192) throw new IllegalStateException("Esperadas pelo menos 8192 amostras, encontradas " + n);
        double best = -1;
        int lag = 0;
        for (int offset=0; offset<=limit; offset++) {
            double score = correlation(src,dst,offset,0,n,Math.max(1,n/512));
            if (score > best) { best=score; lag=offset; }
        }
        int end = Math.min(src.length, dst.length - lag);
        double first = correlation(src,dst,lag,0,end/2,3);
        double last = correlation(src,dst,lag,end/2,end,3);
        if (best < .65 || first < .6 || last < .6)
            throw new IllegalStateException(String.format(java.util.Locale.US,
                "Sincronismo inconclusivo • correlação mínima 0.65/0.60/0.60, encontrada %.3f/%.3f/%.3f", best, first, last));
        return lag;
    }

    private static double correlation(Sample a, Sample b, int lag, int from, int end, int step) {
        // Center both signals. A DC bias can mask drift in unrelated segments.
        double xx=0, yy=0, xy=0, sx=0, sy=0;
        int n=0;
        for (int i=from; i<end; i+=step) {
            double x=a.pcm[i], y=b.pcm[i+lag];
            xx+=x*x; yy+=y*y; xy+=x*y;
            sx+=x; sy+=y; n++;
        }
        if (n<2) return 0;
        xx-=sx*sx/n;
        yy-=sy*sy/n;
        if (xx<=0 || yy<=0) return 0;
        return (xy-sx*sy/n) / Math.sqrt(xx*yy);
    }

    static int delay(Sample src, Sample dst) {
        if (src.rate!=dst.rate || src.rate<=0) return 0;
        int length=Math.min(src.length,dst.length-4096);
        if (length<4096) return 0;
        // Primeiro uma busca esparsa, depois refina em torno do pico encontrado.
        double best=0,zero=0;
        int lag=0;
        for(int pass=0;pass<2;pass++) {
            int lo=pass==0?0:Math.max(0,lag-4),hi=pass==0?4096:Math.min(4096,lag+4);
            int stride=pass==0?23:3;
            if(pass==1) best=0;
            for(int offset=lo;offset<=hi;offset+=pass==0?4:1) {
                double xx=0,yy=0,xy=0;
                for(int i=0;i<length;i+=stride){
                    double x=src.pcm[i], y=dst.pcm[i+offset];
                    xx+=x*x; yy+=y*y; xy+=x*y;
                }
                double score=xy/Math.sqrt(Math.max(1,xx*yy));
                if(offset==0) zero=score;
                if(score>best){best=score;lag=offset;}
            }
        }
        return best>.65 && best>zero+.10 && lag>=16 ? lag : 0;
    }
}
