package br.com.cloudmediasaver.scheduler;

import android.os.Build;
import androidx.work.*;
import com.getcapacitor.*;
import com.getcapacitor.annotation.*;
import java.util.concurrent.TimeUnit;

@CapacitorPlugin(name="BackupScheduler",permissions={@Permission(alias="alerts",strings={"android.permission.POST_NOTIFICATIONS"})})
public class BackupScheduler extends Plugin {
    static final String JOB="cms_periodic_backup";
    private BackupControl own;
    @Override public void load(){BackupControl.channels(getContext());}
    @PluginMethod public void alerts(PluginCall call){
        if(Build.VERSION.SDK_INT>=33 && getPermissionState("alerts")!=PermissionState.GRANTED)
            requestPermissionForAlias("alerts",call,"afterAlerts");
        else afterAlerts(call);
    }
    @PermissionCallback private void afterAlerts(PluginCall call){
        call.resolve(new JSObject().put("ok",BackupControl.visible(getContext())));
    }
    @PluginMethod public void schedule(PluginCall call){
        JSObject p=call.getData();
        try{
            WorkManager wm=WorkManager.getInstance(getContext());
            Operation op;
            if(!p.optBoolean("auto")||!p.optBoolean("background")){
                op=wm.cancelUniqueWork(JOB);
            }else{
                if(!BackupControl.visible(getContext())){call.reject("Ative as notificações do app nas configurações do Android.");return;}
                int minutes=Math.max(15,p.optInt("minutes",15));
                Constraints limits=new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED)
                    .setRequiresCharging(p.optBoolean("charging")).build();
                // A daily tick outside the allowed hours could miss every window.
                boolean windowed=p.optInt("startMin")!=p.optInt("endMin");
                PeriodicWorkRequest task=new PeriodicWorkRequest.Builder(BackupWorker.class,windowed?15:minutes,TimeUnit.MINUTES)
                    .setInitialDelay(minutes,TimeUnit.MINUTES).setConstraints(limits)
                    .setInputData(new Data.Builder().putString("policy",p.toString()).build())
                    .setBackoffCriteria(BackoffPolicy.EXPONENTIAL,5,TimeUnit.MINUTES).build();
                op=wm.enqueueUniquePeriodicWork(JOB,ExistingPeriodicWorkPolicy.CANCEL_AND_REENQUEUE,task);
            }
            op.getResult().get(15,TimeUnit.SECONDS);
            call.resolve();
        }catch(Exception e){call.reject("Não foi possível agendar o backup.",e);}
    }
    @PluginMethod public void status(PluginCall call){
        BackupControl r=BackupControl.active;
        JSObject data=new JSObject().put("active",r!=null).put("eligible",BackupControl.eligible(getContext(),call.getData()));
        if(r!=null)data.put("paused",r.paused).put("cancelled",r.cancelled).put("progress",r.progress);
        call.resolve(data);
    }
    @PluginMethod public void start(PluginCall call){
        BackupControl r=BackupControl.acquire(getContext());
        if(r!=null)own=r;
        call.resolve(new JSObject().put("ok",r!=null));
    }
    @PluginMethod public void update(PluginCall call){
        if(own!=null)own.publish(call.getData(),false);
        call.resolve();
    }
    @PluginMethod public void command(PluginCall call){
        BackupControl r=BackupControl.active;
        if(r!=null)r.command(call.getString("action"));
        call.resolve();
    }
    @PluginMethod public void finish(PluginCall call){
        if(own!=null)own.finish(call.getString("summary",""),call.getBoolean("notify",false));
        own=null;
        call.resolve();
    }
    @Override protected void handleOnDestroy(){
        if(own!=null)own.finish("",false);
        super.handleOnDestroy();
    }
}
