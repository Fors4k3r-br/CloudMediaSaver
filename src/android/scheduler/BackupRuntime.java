package br.com.cloudmediasaver.scheduler;

import android.content.Context;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.*;
import android.webkit.*;
import androidx.webkit.*;
import br.com.cloudmediasaver.saf.CloudMediaSaverSAFPlugin;
import br.com.cloudmediasaver.video.VideoPlugin;
import br.com.cloudmediasaver.backup.BackupJournal;
import com.getcapacitor.*;
import java.io.*;
import java.net.*;
import java.util.*;
import java.util.concurrent.*;
import javax.net.ssl.HttpsURLConnection;

// Execute only the packaged engine, at the same local origin used by Capacitor.
// No activity, interactive permission prompts or arbitrary native method dispatch.
final class BackupRuntime {
    private final Context context;
    private final BackupControl run;
    private final BackupWorker worker;
    private final JSObject policy;
    private final Handler main=new Handler(Looper.getMainLooper());
    private final ExecutorService io=Executors.newSingleThreadExecutor();
    private volatile boolean closed;
    volatile long heartbeat=SystemClock.elapsedRealtime();
    private WebView web;
    private final class Files extends CloudMediaSaverSAFPlugin {
        @Override public Context getContext(){return context;}
        @Override public PermissionState getPermissionState(String alias){
            return granted("ACCESS_MEDIA_LOCATION")?PermissionState.GRANTED:PermissionState.DENIED;
        }
        void release(){handleOnDestroy();}
    }
    private final Files files=new Files();
    private final VideoPlugin video=new VideoPlugin(){
        @Override public Context getContext(){return context;}
        @Override protected void notifyListeners(String name,JSObject data){
            sendEvent("video",data);
        }
    };
    private final BackupJournal journal=new BackupJournal(){
        @Override public Context getContext(){return context;}
    };
    BackupRuntime(Context c,BackupControl r,BackupWorker w,JSObject p){
        context=c;run=r;worker=w;policy=p;
    }
    private boolean granted(String permission){
        return context.checkSelfPermission("android.permission."+permission)==PackageManager.PERMISSION_GRANTED;
    }
    private void sendEvent(String name,JSObject data){
        main.post(()->{if(!closed)web.evaluateJavascript("window.cmsEvent?.('"+name+"',"+data+")",null);});
    }
    void start(){
        if(!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER))throw new IllegalStateException();
        journal.load();
        web=new WebView(context);
        WebSettings settings=web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v,String url){return true;}
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest req){return true;}
            @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest req){
                Uri u=req.getUrl();
                if(!"localhost".equals(u.getHost())&&"https".equals(u.getScheme())&&!req.isForMainFrame())return null;
                String path=u.getPath();
                if("localhost".equals(u.getHost())&&path!=null && (path.equals("/index.html")||path.matches("/assets/[a-zA-Z0-9_.-]+"))){
                    String mime=path.endsWith(".js")?"application/javascript":path.endsWith(".html")?"text/html":path.endsWith(".css")?"text/css":"image/webp";
                    try{
                        WebResourceResponse result=new WebResourceResponse(mime,"UTF-8",context.getAssets().open("public"+path));
                        result.setResponseHeaders(Collections.singletonMap("Content-Security-Policy","default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src https:; img-src 'self' data: blob:; frame-src 'none'; base-uri 'none'"));
                        return result;
                    }catch(IOException ignored){}
                }
                return new WebResourceResponse("text/plain","UTF-8",new ByteArrayInputStream(new byte[0]));
            }
            @Override public boolean onRenderProcessGone(WebView v,RenderProcessGoneDetail d){
                worker.complete(new JSObject().put("retry",true));return true;
            }
        });
        WebViewCompat.addWebMessageListener(web,"cmsNative",Collections.singleton("https://localhost"),(v,msg,origin,top,reply)->{
            if(!top||closed)return;
            heartbeat=SystemClock.elapsedRealtime();
            String raw=msg.getData();
            try{
                JSObject request=new JSObject(raw);
                String method=request.getString("method");
                JSObject args=new JSObject(request.optJSONObject("args").toString());
                Call call=new Call(method,args,request.optInt("id"),reply);
                if("job".equals(method)){call.resolve(policy);return;}
                if("ask".equals(method)&&policy.optBoolean("manual")){run.ask(args,call);return;}
                if("finish".equals(method)){worker.complete(args);return;}
                if("status".equals(method)){
                    call.resolve(new JSObject().put("cancelled",run.cancelled).put("paused",run.paused).put("networkReady",BackupControl.connected(context,policy)).put("eligible",BackupControl.eligible(context,policy)));return;
                }
                if("update".equals(method)){run.publish(args,false);call.resolve();return;}
                if("cancel".equals(method)){video.cancel(call);return;}
                io.execute(()->dispatch(method,args,call));
            }catch(Exception e){worker.complete(new JSObject().put("retry",true));}
        });
        web.loadUrl("https://localhost/index.html");
    }
    private final class Call extends PluginCall {
        private final int id;
        private final JavaScriptReplyProxy reply;
        Call(String method,JSObject args,int key,JavaScriptReplyProxy proxy){
            super(null,"background",String.valueOf(key),method,args);
            id=key;reply=proxy;
        }
        private void send(JSObject result){
            main.post(()->{if(!closed&&reply!=null)reply.postMessage(result.put("id",id).toString());});
        }
        @Override public void resolve(JSObject data){send(new JSObject().put("result",data));}
        @Override public void resolve(){resolve(new JSObject());}
        @Override public void reject(String message,String code,Exception cause,JSObject data){
            send(new JSObject().put("error",message));
        }
    }
    private void dispatch(String method,JSObject args,Call call){
        if(closed)return;
        try{
            if(run.cancelled&&!"store".equals(method)&&!"remove".equals(method)&&!"finishReadFile".equals(method)&&!"journalFinish".equals(method)&&!"saveTransfer".equals(method)){
                call.reject("Cancelado");return;
            }
            switch(method){
                case "requestMediaReadPermissions":
                    boolean full=Build.VERSION.SDK_INT>=33?granted("READ_MEDIA_IMAGES")&&granted("READ_MEDIA_VIDEO"):granted("READ_EXTERNAL_STORAGE");
                    call.resolve(new JSObject().put("granted",full));break;
                case "requestMediaLocationPermission":
                    call.resolve(new JSObject().put("granted",Build.VERSION.SDK_INT<29||granted("ACCESS_MEDIA_LOCATION")));break;
                case "listFiles":files.listFiles(call);break;
                case "beginReadFile":files.beginReadFile(call);break;
                case "readFileChunk":files.readFileChunk(call);break;
                case "finishReadFile":files.finishReadFile(call);break;
                case "deleteUri":
                    if(run.paused||!BackupControl.eligible(context,policy))call.reject("Original mantido");
                    else files.deleteUri(call);
                    break;
                case "saveTransfer":journal.saveTransfer(call);break;
                case "store":journal.store(call);break;
                case "token":journal.token(call);break;
                case "catalog":journal.catalog(call);break;
                case "thumbnail":journal.thumbnail(call);break;
                case "batch":journal.batch(call);break;
                case "stage":journal.stage(call);break;
                case "journalFinish":journal.finish(call);break;
                case "motionInput":video.motionInput(call);break;
                case "compress":video.compress(call);break;
                case "audioDelay":video.audioDelay(call);break;
                case "connection":video.connection(call);break;
                case "read":video.read(call);break;
                case "remove":video.remove(call);break;
                case "refresh":call.resolve(refresh(args.getString("body")));break;
                default:call.reject("Operação indisponível");
            }
        }catch(Exception e){call.reject("Falha na operação "+method);}
    }
    private JSObject refresh(String body)throws Exception{
        HttpsURLConnection conn=(HttpsURLConnection)new URL("https://login.microsoftonline.com/common/oauth2/v2.0/token").openConnection();
        try{
            conn.setConnectTimeout(20000);conn.setReadTimeout(25000);conn.setInstanceFollowRedirects(false);
            conn.setRequestMethod("POST");conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type","application/x-www-form-urlencoded");
            try(OutputStream out=conn.getOutputStream()){out.write(body.getBytes("UTF-8"));}
            if(conn.getResponseCode()!=200)throw new IOException();
            try(BufferedReader in=new BufferedReader(new InputStreamReader(conn.getInputStream(),"UTF-8"))){
                StringBuilder result=new StringBuilder();
                for(String line;(line=in.readLine())!=null;)result.append(line);
                return new JSObject(result.toString());
            }
        }finally{conn.disconnect();}
    }
    void close(){
        closed=true;
        io.shutdownNow();
        video.cancel(new Call("cancel",new JSObject(),0,null));
        files.release();
        journal.release();
        if(web!=null)web.destroy();
    }
}
