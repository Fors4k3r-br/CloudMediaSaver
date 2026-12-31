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
    private volatile String summary="";
    private volatile boolean retry=true, attention=false;

    public BackupWorker(Context context,WorkerParameters params){super(context,params);}
    void complete(JSObject result){
        summary=result.optBoolean("quiet")?"":result.optString("summary","");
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
            if(BackupControl.held(c)!=null)return Result.success();
            BackupControl.channels(c);
            if(!BackupControl.visible(c))return Result.success();
            SharedPreferences times=c.getSharedPreferences("cms_work",Context.MODE_PRIVATE);
            boolean windowed=policy.optInt("startMin")!=policy.optInt("endMin");
            long start=System.currentTimeMillis();
            long last=times.getLong("last",0);
            if(windowed && start>=last && start-last<policy.optInt("minutes",15)*60000L)return Result.success();
            if(!BackupControl.eligible(c,policy))return manual?Result.retry():windowed?Result.success():later();
            run=BackupControl.acquire(c);
            if(run==null)return later();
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
            boolean interruptedByPolicy=false;
            while(!done.await(1,TimeUnit.SECONDS)){
                if(isStopped())return later();
                long now=SystemClock.elapsedRealtime();
                if(run.paused && manual && (now>=deadline || !BackupControl.eligible(c,settings))) return Result.success();
                if(run.cancelled||!BackupControl.eligible(c,settings)||now>=deadline){
                    if(stopping==0){
                        stopping=now;
                        interruptedByPolicy=!run.cancelled;
                        if(!interruptedByPolicy)retry=false;
                        run.command("cancel");
                    }
                    if(now-stopping>10000)break;
                }
                if(runtime!=null&&now-runtime.heartbeat>120000){summary="Backup interrompido. Arquivos pendentes na fila.";break;}
            }
            if(interruptedByPolicy)retry=true;
            if(manual && retry && !run.cancelled && getRunAttemptCount()>=3){attention=true;summary="O envio ficou pendente. Toque em Fazer backup agora para retomar."; }
            if(!manual && !retry && !isStopped())times.edit().putLong("last",start).apply();
            return retry?later():Result.success();
        }catch(Exception e){return later();}
        finally{
            if(run!=null){
                BackupControl session=run;
                boolean notify=attention||(policy!=null&&policy.optBoolean("notifyEnd"));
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
        if(run!=null)run.cancelled=true;
        done.countDown();
    }
}
