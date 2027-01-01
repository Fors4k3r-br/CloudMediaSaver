package br.com.cloudmediasaver.scheduler;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.*;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import com.getcapacitor.JSObject;
import java.util.concurrent.*;

public final class BackupWorker extends Worker {
    private final Handler main=new Handler(Looper.getMainLooper());
    private final CountDownLatch done=new CountDownLatch(1);
    private volatile BackupRuntime runtime;
    private volatile BackupControl run;
    private volatile JSObject activePolicy;
    private volatile boolean networkLost;
    private volatile String summary="";
    private volatile boolean retry=true, attention=false;

    public BackupWorker(Context context,WorkerParameters params){super(context,params);}
    void complete(JSObject result){
        summary=result.optBoolean("quiet")?"":result.optString("summary","");
        networkLost=result.optBoolean("waitingNetwork");
        retry=result.optBoolean("retry");
        attention=result.optBoolean("attention");
        done.countDown();
    }
    private Result later(){return getRunAttemptCount()<3?Result.retry():Result.success();}
    @Override public Result doWork(){
        Context c=getApplicationContext();
        JSObject policy=null;
        try{
            policy=new JSObject(getInputData().getString("policy"));
            boolean manual=policy.optBoolean("manual");
            activePolicy=policy;
            if(!policy.has("batchId")){
                String previous=BackupControl.snapshot(c,manual).optString("batchId","");
                policy.put("batchId",manual?getId().toString():previous.isEmpty()?java.util.UUID.randomUUID().toString():previous);
            }
            if(!manual && BackupControl.prefs(c).getBoolean("skipAutoRetry",false)){
                BackupControl.prefs(c).edit().remove("skipAutoRetry").apply();
                return Result.success();
            }
            if(BackupControl.held(c)!=null)return Result.success();
            BackupControl.channels(c);
            if(!BackupControl.visible(c)){BackupControl.clear(c,manual);return Result.success();}
            SharedPreferences times=c.getSharedPreferences("cms_work",Context.MODE_PRIVATE);
            boolean windowed=policy.optInt("startMin")!=policy.optInt("endMin");
            long start=System.currentTimeMillis();
            long last=times.getLong("last",0);
            if(windowed && start>=last && start-last<policy.optInt("minutes",15)*60000L)return Result.success();
            if(!BackupControl.connected(c,policy))return Result.retry();
            if(!BackupControl.eligible(c,policy))return manual?Result.retry():windowed?Result.success():later();
            run=BackupControl.acquire(c);
            if(run==null)return Result.retry();
            run.restore(policy.optString("batchId"),manual);
            if(run.progress.optBoolean("resuming"))policy.put("previousProgress",new JSObject(run.progress.toString()));
            if(manual)run.manualPolicy=policy;
            boolean promoted=true;
            try{setForegroundAsync(run.foreground()).get(20,TimeUnit.SECONDS);}
            catch(ExecutionException e){promoted=false;run.publish(new JSObject(),true);}
            long deadline=SystemClock.elapsedRealtime()+(promoted?3600000L:510000L);
            JSObject settings=policy;
            main.post(()->{
                if(isStopped()||BackupControl.active!=run)return;
                try{
                    runtime=new BackupRuntime(c,run,this,settings);
                    runtime.start();
                }catch(Exception e){summary="Não foi possível iniciar. Verifique o Android System WebView."; attention=true;done.countDown();}
            });
            long stopping=0;

            while(!done.await(1,TimeUnit.SECONDS)){
                if(isStopped())return later();
                long now=SystemClock.elapsedRealtime();
                if(run.paused && manual && (now>=deadline || !BackupControl.eligible(c,settings))) return Result.success();
                if(!run.cancelled && !BackupControl.connected(c,settings)){
                    run.suspend();
                    return Result.retry();
                }
                if(!run.cancelled && (!BackupControl.eligible(c,settings)||now>=deadline))return Result.retry();
                if(run.cancelled){
                    if(stopping==0){
                        stopping=now;
                        retry=false;
                    }
                    if(now-stopping>10000)break;
                }
                if(runtime!=null&&now-runtime.heartbeat>120000){summary="Backup interrompido. Arquivos pendentes na fila.";break;}
            }
            if(isStopped())return Result.retry();
            if(run.cancelled)retry=false;
            else if(networkLost||!BackupControl.connected(c,settings)){
                run.suspend();
                return Result.retry();
            }
            if(!retry || getRunAttemptCount()>=3)BackupControl.clear(c,manual);
            if(manual && retry && !run.cancelled && getRunAttemptCount()>=3){attention=true;summary="O envio ficou pendente. Toque em Fazer backup agora para retomar."; }
            if(!manual && !retry && !isStopped())times.edit().putLong("last",start).apply();
            return retry?later():Result.success();
        }catch(Exception e){return later();}
        finally{
            if(run!=null){
                BackupControl session=run;
                if(isStopped() && !session.cancelled && !BackupControl.connected(c,activePolicy))session.suspend();
                boolean notify=!session.suspended && (attention||(policy!=null&&policy.optBoolean("notifyEnd")));
                CountDownLatch released=new CountDownLatch(1);
                main.post(()->{
                    try{if(runtime!=null)runtime.close();}
                    finally{session.finish(summary,notify&&!isStopped());released.countDown();}
                });
                try{released.await(5,TimeUnit.SECONDS);}catch(InterruptedException ignored){}
            }
        }
    }
    @Override public void onStopped(){
        super.onStopped();
        BackupControl session=run;
        if(session!=null && !session.cancelled && activePolicy!=null &&
           !BackupControl.connected(getApplicationContext(),activePolicy))session.suspend();
        done.countDown();
    }
}
