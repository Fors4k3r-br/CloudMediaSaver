package br.com.cloudmediasaver.scheduler;
import android.app.*;
import android.content.*;
import android.os.Bundle;
import com.getcapacitor.JSObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;
import org.robolectric.*;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk=32,manifest=Config.NONE)
public class NetworkTest {
    @Test public void networkWaitIsNotCancel() throws Exception {
        Context c=RuntimeEnvironment.getApplication();
        Intent intent=new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setPackage(c.getPackageName());
        android.content.pm.ResolveInfo activity=new android.content.pm.ResolveInfo();
        activity.activityInfo=new android.content.pm.ActivityInfo();
        activity.activityInfo.name="MainActivity";
        activity.activityInfo.packageName=c.getPackageName();
        Shadows.shadowOf(c.getPackageManager()).addResolveInfoForIntent(intent,activity);
        BackupControl.channels(c);
        BackupControl run=BackupControl.acquire(c);
        run.restore("sample",true);
        run.publish(new JSObject().put("count",135).put("done",55).put("pct",40).put("skipped",55).put("sent",0),true);
        run.suspend();
        assertFalse(run.cancelled);
        Bundle b=run.notification().extras;
        assertTrue(b.getCharSequence(Notification.EXTRA_TITLE).toString().contains("Aguardando conexão"));
        assertTrue(b.getCharSequence(Notification.EXTRA_BIG_TEXT).toString().contains("80 pendentes"));
        assertTrue(b.getCharSequence(Notification.EXTRA_BIG_TEXT).toString().contains("55 ignorados"));
        run.finish("",false);
        BackupControl fresh=BackupControl.acquire(c);
        fresh.restore("sample",true);
        fresh.publish(new JSObject().put("preparing",true).put("count",0),true);
        assertEquals(55,fresh.progress.optInt("done"));
        assertEquals(40,fresh.progress.optInt("pct"));
        fresh.command("cancel");
        assertTrue(fresh.cancelled);
        assertEquals(0,BackupControl.snapshot(c,true).length());
        fresh.finish("",false);
    }
}
