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

    @Test public void verifiesAllChannelsBeyondThreeSeconds() {
        int start=147456+2048;
        for (int blocks : new int[]{3,8,12}) {
            int extra=blocks*1024;
            java.nio.ByteBuffer data=java.nio.ByteBuffer.allocate((start+extra)*4);
            data.putShort((start-1)*4,(short)8000);
            data.putShort(start*4,(short)180);
            AudioAlignment.Sample clean=new AudioAlignment.Sample(true);
            clean.append(data,0,data.capacity(),2,true);
            assertEquals(0,clean.verifiedSilence(start));
            clean.complete=true;
            assertEquals(extra,clean.verifiedSilence(start));
            assertEquals(0,clean.verifiedSilence(start-1));
            data.putShort(data.capacity()-2,Short.MIN_VALUE);
            AudioAlignment.Sample right=new AudioAlignment.Sample(true);
            right.append(data,0,data.capacity(),2,true);
            right.complete=true;
            assertEquals(0,right.verifiedSilence(start));
        }
    }

    @Test public void rejectsSustainedSoundAtBoundary() {
        java.nio.ByteBuffer data=java.nio.ByteBuffer.allocate(4096);
        for(int i=0;i<256;i++) data.putShort(i*4+2,(short)100);
        AudioAlignment.Sample sample=new AudioAlignment.Sample(true);
        sample.append(data,0,data.capacity(),2,true);
        sample.complete=true;
        assertEquals(0,sample.verifiedSilence(0));
    }
}
