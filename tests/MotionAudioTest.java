package br.com.cloudmediasaver.video;

import static org.junit.Assert.*;
import java.util.Random;
import org.junit.Test;

public class MotionAudioTest {
    @Test public void detectsLeadingSilenceAndAacPriming() {
        AudioAlignment.Sample a = new AudioAlignment.Sample();
        AudioAlignment.Sample b = new AudioAlignment.Sample();
        a.rate = b.rate = 48000;
        a.length = b.length = a.pcm.length;
        Random r = new Random(11);
        for (int i=0; i<a.length; i++) a.pcm[i]=(short)r.nextInt(32000);
        for (int shift : new int[]{0,1024,12242}) {
            java.util.Arrays.fill(b.pcm,(short)0);
            System.arraycopy(a.pcm,0,b.pcm,shift,a.length-shift);
            assertEquals(shift,AudioAlignment.motionDelay(a,b));
        }
    }

    @Test(expected=IllegalStateException.class)
    public void rejectsMissingAudio() {
        AudioAlignment.Sample a = new AudioAlignment.Sample();
        a.rate=48000;
        AudioAlignment.motionDelay(a,new AudioAlignment.Sample());
    }

    @Test(expected=IllegalStateException.class)
    public void rejectsDrift() {
        AudioAlignment.Sample a = new AudioAlignment.Sample();
        AudioAlignment.Sample b = new AudioAlignment.Sample();
        a.rate = b.rate = 48000;
        a.length = b.length = a.pcm.length;
        Random r = new Random(12);
        for (int i=0; i<a.length; i++) a.pcm[i]=(short)r.nextInt(32000);
        System.arraycopy(a.pcm,0,b.pcm,0,72000);
        System.arraycopy(a.pcm,72000,b.pcm,73024,70000);
        AudioAlignment.motionDelay(a,b);
    }
}
