package br.com.cloudmediasaver.scheduler;

import android.app.*;
import android.content.*;
import android.content.pm.*;
import android.net.*;
import android.os.*;
import androidx.core.app.NotificationCompat;
import androidx.work.ForegroundInfo;
import com.getcapacitor.JSObject;
import java.util.*;

public final class BackupControl extends BroadcastReceiver {
    static final String CHANNEL="cms_backup", END_CHANNEL="cms_result";
    static final int ID=2401;
    static volatile BackupControl active;
    volatile boolean paused, cancelled, suspended;
    String batchId;
    boolean manual;
    static final int WAIT=2403;
    static SharedPreferences prefs(Context c){return c.getSharedPreferences("cms_work",Context.MODE_PRIVATE);}
    static String key(boolean manual){return manual?"manualProgress":"autoProgress";}
    static JSObject snapshot(Context c,boolean manual){
        try{return new JSObject(prefs(c).getString(key(manual),"{}"));}
        catch(Exception e){return new JSObject();}
    }
    static void clear(Context c,boolean manual){
        prefs(c).edit().remove(key(manual)).apply();
        c.getSystemService(NotificationManager.class).cancel(manual?WAIT:WAIT+1);
    }
    void restore(String id,boolean isManual){
        batchId=id;manual=isManual;
        JSObject saved=snapshot(context,manual);
        if(id.equals(saved.optString("batchId")))progress=saved.put("resuming",true).put("waitingNetwork",false).put("speed","—").put("stage","Retomando backup…");
        context.getSystemService(NotificationManager.class).cancel(manual?WAIT:WAIT+1);
    }
    synchronized void suspend(){
        if(active!=this || cancelled || paused || batchId==null)return;
        suspended=true;
        progress.put("waitingNetwork",true).put("batchId",batchId).put("speed","—").put("stage","Aguardando conexão");
        prefs(context).edit().putString(key(manual),progress.toString()).apply();
        if(visible(context))try{
            context.getSystemService(NotificationManager.class).notify(manual?WAIT:WAIT+1,notification());
        }catch(SecurityException ignored){}
    }
    volatile JSObject manualPolicy,question;
    private com.getcapacitor.PluginCall waiting;
    static String held(Context c){
        return c.getSharedPreferences("cms_work",Context.MODE_PRIVATE).getString("heldManual",null);
    }
    static void hold(Context c,String value){
        c.getSharedPreferences("cms_work",Context.MODE_PRIVATE).edit().putString("heldManual",value).commit();
    }
    synchronized void ask(JSObject q,com.getcapacitor.PluginCall call){
        if(cancelled||active!=this){call.resolve(new JSObject().put("action","cancel"));return;}
        waiting=call;
        question=q.put("key",UUID.randomUUID().toString());
        publish(progress,true);
    }
    synchronized void answer(JSObject result){
        if(waiting==null||!question.optString("key").equals(result.optString("key")))return;
        question=null;
        waiting.resolve(result);
        waiting=null;
        publish(progress,true);
    }
    final String token=UUID.randomUUID().toString();
    volatile JSObject progress=new JSObject();
    private Context context;
    private long last;

    static synchronized BackupControl acquire(Context c) {
        if(active!=null||held(c)!=null)return null;
        BackupControl run=new BackupControl();
        run.context=c.getApplicationContext();
        active=run;
        return run;
    }
    static void channels(Context c) {
        if(Build.VERSION.SDK_INT>=26) {
            NotificationManager nm=c.getSystemService(NotificationManager.class);
            nm.createNotificationChannel(new NotificationChannel(CHANNEL,"Backup em andamento",NotificationManager.IMPORTANCE_LOW));
            nm.createNotificationChannel(new NotificationChannel(END_CHANNEL,"Resultado do backup",NotificationManager.IMPORTANCE_DEFAULT));
        }
    }
    static boolean visible(Context c) {
        if(Build.VERSION.SDK_INT>=33 && c.checkSelfPermission("android.permission.POST_NOTIFICATIONS")!=PackageManager.PERMISSION_GRANTED)return false;
        NotificationManager nm=c.getSystemService(NotificationManager.class);
        if(Build.VERSION.SDK_INT>=24&&!nm.areNotificationsEnabled())return false;
        return Build.VERSION.SDK_INT<26||nm.getNotificationChannel(CHANNEL)==null||nm.getNotificationChannel(CHANNEL).getImportance()!=NotificationManager.IMPORTANCE_NONE;
    }
    static String network(Context c) {
        ConnectivityManager cm=c.getSystemService(ConnectivityManager.class);
        NetworkCapabilities n=cm.getNetworkCapabilities(cm.getActiveNetwork());
        if(n==null || !n.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) || !n.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED))return "offline";
        boolean w=n.hasTransport(NetworkCapabilities.TRANSPORT_WIFI),m=n.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR);
        return w==m?"unknown":w?"wifi":"mobile";
    }
    static boolean connected(Context c, JSObject p) {
        String net=network(c),wanted=p.optString("network","both");
        if("offline".equals(net)||(!"both".equals(wanted)&&!net.equals(wanted)))return false;
        return true;
    }
    static boolean eligible(Context c, JSObject p) {
        if(!connected(c,p))return false;
        BatteryManager bm=c.getSystemService(BatteryManager.class);
        if(p.optBoolean("charging")&&!bm.isCharging())return false;
        int min=p.optInt("battery",0);
        if(min>0&&bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)<min)return false;
        Calendar now=Calendar.getInstance();
        int t=now.get(Calendar.HOUR_OF_DAY)*60+now.get(Calendar.MINUTE);
        int start=p.optInt("startMin"),end=p.optInt("endMin");
        return start==end || (start<end?t>=start&&t<end:t>=start||t<end);
    }
    private PendingIntent open() {
        Intent app=context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        return PendingIntent.getActivity(context,0,app,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
    }
    private PendingIntent action(String name) {
        Intent i=new Intent(context,BackupControl.class).setAction(name).putExtra("session",token);
        return PendingIntent.getBroadcast(context,name.hashCode(),i,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
    }
    @Override public void onReceive(Context c,Intent i){
        BackupControl r=active;
        if(r!=null&&r.token.equals(i.getStringExtra("session")))r.command(i.getAction());
    }
    synchronized void command(String action) {
        if(active!=this)return;
        if(manualPolicy!=null&&!cancelled){
            if("pause".equals(action))hold(context,manualPolicy.toString());
            if("resume".equals(action)||"cancel".equals(action))hold(context,null);
        }
        if("cancel".equals(action)){cancelled=true;paused=false;clear(context,manual);}
        if(!cancelled && ("pause".equals(action)||"resume".equals(action)))paused="pause".equals(action);
        if(cancelled&&waiting!=null)answer(new JSObject().put("key",question.optString("key")).put("action","cancel"));
        publish(progress,true);
    }
    Notification notification(){
        JSObject p=progress;
        int count=p.optInt("count"),pct=p.optInt("pct");
        String title=cancelled?"Cancelando backup…":paused?"Backup pausado":suspended?"Aguardando conexão":p.optBoolean("resuming")?"Retomando backup…":"Backup em andamento";
        int done=p.optInt("done"),pending=Math.max(0,count-done);
        String detail=count>0?done+" de "+count+" conferidos · "+pending+" pendentes":"Preparando…";
        String stats=p.optInt("sent")+" enviados · "+p.optInt("skipped")+" ignorados";
        if(p.optInt("errors")>0)stats+=" · "+p.optInt("errors")+" erros";
        if(!suspended && question!=null){title="Arquivo já existente";detail="Toque para decidir no aplicativo";}
        String speed=p.optString("speed","");
        if(!suspended&&!paused&&!speed.isEmpty()&&!"—".equals(speed))detail+=" · "+speed;
        NotificationCompat.Builder builder=new NotificationCompat.Builder(context,CHANNEL)
            .setSmallIcon(android.R.drawable.stat_sys_upload).setOnlyAlertOnce(true).setOngoing(true)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setContentIntent(open())
            .setContentTitle(title+(count>0?" · "+pct+"%":"")).setContentText(detail)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(detail+"\n"+stats+"\n"+(suspended?"Retomada automática na rede permitida":p.optString("stage",""))+"\n"+p.optString("name","")))
            .setProgress(100,pct,count==0);
        if(!cancelled&&!suspended)builder.addAction(0,paused?"Continuar":"Pausar",action(paused?"resume":"pause"))
            .addAction(0,"Cancelar",action("cancel"));
        return builder.build();
    }
    ForegroundInfo foreground(){
        return Build.VERSION.SDK_INT>=29?new ForegroundInfo(ID,notification(),ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC):new ForegroundInfo(ID,notification());
    }
    synchronized void publish(JSObject data,boolean force) {
        if(active!=this)return;
        if(suspended || (cancelled&&!force))return;
        if(progress.optInt("count")>0 && data.optInt("count")==0 && data.optBoolean("preparing"))return;
        if(batchId!=null&&!cancelled){
            data.put("batchId",batchId);
            prefs(context).edit().putString(key(manual),data.toString()).apply();
        }
        progress=data;
        if(!force&&SystemClock.elapsedRealtime()-last<900)return;
        last=SystemClock.elapsedRealtime();
        try{if(visible(context))context.getSystemService(NotificationManager.class).notify(ID,notification());}
        catch(SecurityException ignored){}
    }
    void finish(String summary,boolean notify){
        synchronized(BackupControl.class){
            if(active!=this)return;
            active=null;
            NotificationManager nm=context.getSystemService(NotificationManager.class);
            nm.cancel(ID);
            if(notify&&!summary.isEmpty()&&visible(context)){
                try{nm.notify(ID+1,new NotificationCompat.Builder(context,END_CHANNEL)
                    .setSmallIcon(android.R.drawable.stat_sys_upload_done).setContentTitle("CloudMediaSaver")
                    .setContentText(summary).setStyle(new NotificationCompat.BigTextStyle().bigText(summary))
                    .setAutoCancel(true).setContentIntent(open()).build());}catch(SecurityException ignored){}
            }
        }
    }
}
