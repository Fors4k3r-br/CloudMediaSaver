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
            BackupControl.clear(getContext(),false);
            BackupControl.prefs(getContext()).edit().remove("skipAutoRetry").apply();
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
    static final String MANUAL="cms_manual_backup";
    private boolean pending() throws Exception{
        for(WorkInfo info:WorkManager.getInstance(getContext()).getWorkInfosForUniqueWork(MANUAL).get(5,TimeUnit.SECONDS))
            if(!info.getState().isFinished())return true;
        return false;
    }
    private void queueManual(JSObject settings,boolean replacing)throws Exception{
        if(!BackupControl.visible(getContext()))throw new IllegalStateException("Ative as notificações do CloudMediaSaver.");
        settings.remove("previousProgress");
        if(!replacing){
            settings.put("batchId",java.util.UUID.randomUUID().toString());
            BackupControl.clear(getContext(),true);
        }
        settings.put("manual",true).put("startMin",0).put("endMin",0).put("charging",false).put("battery",0);
        OneTimeWorkRequest.Builder builder=new OneTimeWorkRequest.Builder(BackupWorker.class)
            .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setInputData(new Data.Builder().putString("policy",settings.toString()).build())
            .setBackoffCriteria(BackoffPolicy.LINEAR,10,TimeUnit.SECONDS);
        if(Build.VERSION.SDK_INT>=31)builder.setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST);
        WorkManager.getInstance(getContext()).enqueueUniqueWork(MANUAL,
            replacing?ExistingWorkPolicy.REPLACE:ExistingWorkPolicy.KEEP,builder.build()).getResult().get(10,TimeUnit.SECONDS);
    }
    @PluginMethod public void manual(PluginCall call){
        try{
            if(BackupControl.active!=null||BackupControl.held(getContext())!=null||pending()){
                call.resolve(new JSObject().put("ok",false));return;
            }
            queueManual(call.getData(),false);
            call.resolve(new JSObject().put("ok",true));
        }catch(Exception e){call.reject("Não foi possível agendar o backup manual.",e);}
    }
    @PluginMethod public void answer(PluginCall call){
        BackupControl r=BackupControl.active;
        if(r!=null)r.answer(call.getData());
        call.resolve();
    }
    @PluginMethod public void status(PluginCall call){
        BackupControl r=BackupControl.active;
        JSObject data=new JSObject().put("active",r!=null).put("eligible",BackupControl.eligible(getContext(),call.getData()));
        if(r!=null){
            data.put("paused",r.paused).put("cancelled",r.cancelled).put("progress",r.progress);
            if(r.question!=null)data.put("question",r.question);
        }else{
            boolean held=BackupControl.held(getContext())!=null;
            try{
                boolean manual=held||pending();
                JSObject saved=BackupControl.snapshot(getContext(),manual);
                if(manual||saved.optBoolean("waitingNetwork")){
                    data.put("active",true).put("paused",held).put("waiting",true)
                     .put("progress",saved.put("stage",held?"Toque em Continuar para retomar":saved.optBoolean("waitingNetwork")?"Aguardando conexão":"Aguardando execução pelo Android ou rede disponível"));
                }
            }catch(Exception ignored){}
        }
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
        String action=call.getString("action");
        try{
            if(r!=null)r.command(action);
            else{
                String held=BackupControl.held(getContext());
                if("resume".equals(action)&&held!=null){
                    BackupControl.hold(getContext(),null);
                    try{queueManual(new JSObject(held),true);}
                    catch(Exception e){BackupControl.hold(getContext(),held);throw e;}
                }else if("cancel".equals(action)){
                    BackupControl.hold(getContext(),null);
                    if(held!=null||pending()){
                        BackupControl.clear(getContext(),true);
                        WorkManager.getInstance(getContext()).cancelUniqueWork(MANUAL);
                    }else{
                        BackupControl.clear(getContext(),false);
            BackupControl.prefs(getContext()).edit().remove("skipAutoRetry").apply();
                        getContext().getSharedPreferences("cms_work",0).edit().putBoolean("skipAutoRetry",true).apply();
                    }
                }
            }
            call.resolve();
        }catch(Exception e){call.reject("Não foi possível alterar a execução.",e);}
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
