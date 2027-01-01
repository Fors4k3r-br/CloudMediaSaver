package br.com.cloudmediasaver.backup;

import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;

@CapacitorPlugin(name = "BackupJournal")
public class BackupJournal extends Plugin {
    private SQLiteOpenHelper helper;
    public void release() { if (helper != null) helper.close(); }

    @Override public void load() {
        helper = new SQLiteOpenHelper(getContext(), "cloudmedia-backup.db", null, 4) {
            @Override public void onCreate(SQLiteDatabase db) {
                schema(db);
                db.execSQL("CREATE TABLE jobs(account TEXT NOT NULL, signature TEXT NOT NULL, receipt TEXT, upload TEXT, pending INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(account,signature))");
            }
            @Override public void onUpgrade(SQLiteDatabase db, int from, int to) { if(from<2)db.execSQL("ALTER TABLE jobs ADD COLUMN upload TEXT"); schema(db); }
        };
    }

    // One transaction per batch. Only jobs still present in the active folder may run.
    @PluginMethod public void stage(PluginCall call) {
        try {
            SQLiteDatabase db = helper.getWritableDatabase();
            String account = call.getString("account");
            JSONArray keys = call.getArray("keys"), cached=call.getArray("cached");
            JSArray rows = new JSArray();
            db.beginTransaction();
            try {
                for (int i=0; i<keys.length(); i++) {
                    String[] args = { account, keys.getString(i) };
                    try (Cursor c = db.rawQuery("SELECT receipt,pending,upload FROM jobs WHERE account=? AND signature=?", args)) {
                        JSObject row = new JSObject();
                        if (c.moveToFirst()) {
                            if(cached!=null && cached.optBoolean(i) && c.isNull(2)
                                    && (c.isNull(0) || !c.getString(0).contains("\"pendingDelete\":{"))){
                                rows.put(row);
                                continue;
                            }
                            if (!c.isNull(0)) row.put("receipt", c.getString(0));
                            if(!c.isNull(2)) {
                                JSObject upload=new JSObject(c.getString(2));
                                org.json.JSONObject temp=upload.optJSONObject("temp");
                                if(temp!=null){
                                    java.io.File file=new java.io.File(android.net.Uri.parse(temp.getString("uri")).getPath()).getCanonicalFile();
                                    if(!file.getParentFile().equals(getContext().getCacheDir().getCanonicalFile()) ||
                                       !file.getName().startsWith("cps_") || !file.isFile() || file.length()!=temp.optLong("size"))
                                        upload.remove("temp");
                                }
                                row.put("upload",upload.toString());
                            }
                            row.put("resume", c.getInt(1)==1);
                        }
                        rows.put(row);
                    }
                    if (call.getBoolean("inspectOnly", false)) continue;
                    db.execSQL("INSERT OR IGNORE INTO jobs(account,signature) VALUES (?,?)", args);
                    db.execSQL("UPDATE jobs SET pending=1 WHERE account=? AND signature=? AND pending=0", args);
                }
                db.setTransactionSuccessful();
            } finally { db.endTransaction(); }
            call.resolve(new JSObject().put("rows", rows));
        } catch (Exception e) { call.reject("Falha na fila SQLite", e); }
    }

    @PluginMethod public void saveTransfer(PluginCall call) {
        try {
            android.content.ContentValues values=new android.content.ContentValues();
            if(call.getData().isNull("upload"))values.putNull("upload");
            else values.put("upload",call.getString("upload"));
            int count=helper.getWritableDatabase().update("jobs",values,"account=? AND signature=?",
                    new String[]{call.getString("account"),call.getString("key")});
            if(count!=1)throw new IllegalStateException();
            call.resolve();
        }catch(Exception e){call.reject("Erro ao salvar o progresso do envio.",e);}
    }

    @PluginMethod public void finish(PluginCall call) {
        try {
            helper.getWritableDatabase().execSQL("UPDATE jobs SET receipt=?,upload=NULL,pending=0 WHERE account=? AND signature=?",
                new Object[]{call.getString("receipt"),call.getString("account"),call.getString("key")});
            call.resolve();
        } catch (Exception e) { call.reject("Falha ao confirmar o item no SQLite", e); }
    }

    // Range lookup on the existing composite key. Never mark a gallery item as pending.
    @PluginMethod public void lookup(PluginCall call) {
        String prefix = call.getString("prefix");
        if (prefix == null || !prefix.endsWith(",")) {
            call.reject("Identificador inválido");
            return;
        }
        String end = prefix.substring(0,prefix.length()-1) + "-";
        String sql = "SELECT signature,receipt FROM jobs WHERE account=? AND signature>=? AND signature<? AND receipt IS NOT NULL";
        try (Cursor c = helper.getReadableDatabase().rawQuery(sql,new String[]{call.getString("account"),prefix,end})) {
            JSArray rows = new JSArray();
            while (c.moveToNext()) {
                rows.put(new JSObject().put("key",c.getString(0)).put("receipt",c.getString(1)));
            }
            call.resolve(new JSObject().put("rows",rows));
        } catch (Exception e) { call.reject("Falha ao consultar o backup",e); }
    }

    @PluginMethod public void clear(PluginCall call) {
        try {
            helper.getWritableDatabase().delete("jobs","account=?",new String[]{call.getString("account")});
            call.resolve();
        } catch (Exception e) { call.reject("Falha ao limpar o histórico local", e); }
    }
    private static void schema(SQLiteDatabase db){
        db.execSQL("CREATE TABLE IF NOT EXISTS batch(scope TEXT NOT NULL,run TEXT NOT NULL,signature TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY(scope,run,signature))");
        db.execSQL("CREATE TABLE IF NOT EXISTS vault(k TEXT NOT NULL,n INTEGER NOT NULL,v TEXT NOT NULL,PRIMARY KEY(k,n))");
        db.execSQL("CREATE TABLE IF NOT EXISTS thumbs(k TEXT PRIMARY KEY,v TEXT NOT NULL)");
        db.execSQL("CREATE TABLE IF NOT EXISTS media(folder TEXT NOT NULL,uri TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(folder,uri))");
    }
    private String read(SQLiteDatabase db,String key){
        StringBuilder result=new StringBuilder();
        try(Cursor c=db.rawQuery("SELECT v FROM vault WHERE k=? ORDER BY n",new String[]{key})){
            while(c.moveToNext())result.append(c.getString(0));
        }
        return result.length()==0?null:result.toString();
    }
    // Keep each row well below the CursorWindow limit, including UTF-8 text.
    @PluginMethod public void store(PluginCall call){
        try{
            SQLiteDatabase db=helper.getWritableDatabase();
            String key=call.getString("key"),value=call.getString("value");
            if(key==null || !(key.startsWith("cmsChanges1:") || key.equals("cloudMediaSaver_runs_v1") || key.equals("cloudMediaSaver_dedupIndex_v1")))throw new IllegalArgumentException();
            if(call.getBoolean("write",false)){
                db.beginTransaction();
                try{
                    db.delete("vault","k=?",new String[]{key});
                    for(int i=0,n=0;value!=null && i<value.length();n++){
                        int end=Math.min(i+65536,value.length());
                        if(end<value.length() && Character.isHighSurrogate(value.charAt(end-1)))end--;
                        db.execSQL("INSERT INTO vault VALUES(?,?,?)",new Object[]{key,n,value.substring(i,end)});
                        i=end;
                    }
                    if(!java.util.Objects.equals(read(db,key),value))throw new IllegalStateException();
                    db.setTransactionSuccessful();
                }finally{db.endTransaction();}
                call.resolve(new JSObject().put("ok",true));
            }else call.resolve(new JSObject().put("value",read(db,key)));
        }catch(Exception e){call.reject("Falha no armazenamento do backup.",e);}
    }
    @PluginMethod public void thumbnail(PluginCall call){
        try{
            SQLiteDatabase db=helper.getWritableDatabase();
            String key=call.getString("key"),value=call.getString("value");
            if(value!=null && value.length()<=131072){
                db.beginTransaction();
                try{
                    db.execSQL("INSERT OR REPLACE INTO thumbs VALUES(?,?)",new Object[]{key,value});
                    db.execSQL("DELETE FROM thumbs WHERE rowid IN (SELECT rowid FROM thumbs ORDER BY rowid DESC LIMIT -1 OFFSET 256)");
                    db.setTransactionSuccessful();
                }finally{db.endTransaction();}
                call.resolve();return;
            }
            try(Cursor c=db.rawQuery("SELECT v FROM thumbs WHERE k=?",new String[]{key})){
                JSObject result=new JSObject();
                if(c.moveToFirst())result.put("value",c.getString(0));
                call.resolve(result);
            }
        }catch(Exception e){call.reject("Miniatura indisponível");}
    }
    @PluginMethod public void catalog(PluginCall call){
        try{
            String folder=call.getString("folder");
            SQLiteDatabase db=helper.getWritableDatabase();
            JSONArray files=call.getArray("files");
            JSArray result=new JSArray();
            if(files!=null)db.beginTransaction();
            try{
                java.util.Map<String,String> old=new java.util.HashMap<>();
                try(Cursor c=db.rawQuery("SELECT uri,data FROM media WHERE folder=?",new String[]{folder})){
                    while(c.moveToNext()){
                        if(files==null)result.put(new JSObject(c.getString(1)));
                        else old.put(c.getString(0),c.getString(1));
                    }
                }
                if(files!=null){
                    for(int i=0;i<files.length();i++){
                        org.json.JSONObject file=files.getJSONObject(i);
                        String uri=file.getString("uri"),data=file.toString();
                        if(!data.equals(old.remove(uri)))db.execSQL("INSERT OR REPLACE INTO media VALUES(?,?,?)",new Object[]{folder,uri,data});
                    }
                    for(String uri:old.keySet())db.delete("media","folder=? AND uri=?",new String[]{folder,uri});
                    db.setTransactionSuccessful();
                }
            }finally{if(files!=null)db.endTransaction();}
            call.resolve(new JSObject().put("files",result));
        }catch(Exception e){call.reject("Erro no catálogo de fotos.",e);}
    }
    private static synchronized javax.crypto.SecretKey secret(boolean create) throws Exception{
        final String alias="cms.onedrive.refresh.v1";
        java.security.KeyStore store=java.security.KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if(store.containsAlias(alias))return (javax.crypto.SecretKey)store.getKey(alias,null);
        if(!create)throw new java.security.KeyStoreException();
        javax.crypto.KeyGenerator gen=javax.crypto.KeyGenerator.getInstance("AES","AndroidKeyStore");
        gen.init(new android.security.keystore.KeyGenParameterSpec.Builder(alias,
            android.security.keystore.KeyProperties.PURPOSE_ENCRYPT|android.security.keystore.KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes("GCM").setEncryptionPaddings("NoPadding").build());
        return gen.generateKey();
    }
    @PluginMethod public void token(PluginCall call){
        try{
            String account=call.getString("account"),value=call.getString("value");
            boolean seal=call.getBoolean("seal",false);
            javax.crypto.Cipher cipher=javax.crypto.Cipher.getInstance("AES/GCM/NoPadding");
            byte[] bytes=seal?value.getBytes("UTF-8"):android.util.Base64.decode(value,2);
            if(seal)cipher.init(javax.crypto.Cipher.ENCRYPT_MODE,secret(true));
            else cipher.init(javax.crypto.Cipher.DECRYPT_MODE,secret(false),new javax.crypto.spec.GCMParameterSpec(128,bytes,0,12));
            cipher.updateAAD(account.getBytes("UTF-8"));
            String output;
            if(seal){
                byte[] encoded=cipher.doFinal(bytes), iv=cipher.getIV();
                if(iv.length!=12)throw new IllegalStateException();
                output=android.util.Base64.encodeToString(java.nio.ByteBuffer.allocate(12+encoded.length).put(iv).put(encoded).array(),2);
            }else output=new String(cipher.doFinal(bytes,12,bytes.length-12),"UTF-8");
            call.resolve(new JSObject().put("value",output));
        }catch(Exception e){call.reject("A chave da conta não está disponível. Reconecte o OneDrive.");}
    }
    // One row per completed item, independent of the upload receipt and its pending deletion.
    @PluginMethod public void batch(PluginCall call){
        try{
            SQLiteDatabase db=helper.getWritableDatabase();
            String scope=call.getString("scope"),run=call.getString("run");
            if(run==null||run.isEmpty()||!("manual".equals(scope)||"automatic".equals(scope)))
                throw new IllegalArgumentException();
            JSArray rows=new JSArray();
            String action=call.getString("action");
            if("save".equals(action)){
                db.execSQL("INSERT OR REPLACE INTO batch VALUES(?,?,?,?)",new Object[]{
                    scope,run,call.getString("key"),call.getString("result")});
            }else if("clear".equals(action)){
                db.delete("batch","scope=? AND run=?",new String[]{scope,run});
            }else if("open".equals(action)){
                db.beginTransaction();
                try{
                    db.delete("batch","scope=? AND run<>?",new String[]{scope,run});
                    try(Cursor c=db.rawQuery("SELECT signature,result FROM batch WHERE scope=? AND run=?",new String[]{scope,run})){
                        while(c.moveToNext())rows.put(new JSObject().put("key",c.getString(0)).put("result",c.getString(1)));
                    }
                    db.setTransactionSuccessful();
                }finally{db.endTransaction();}
            }else throw new IllegalArgumentException();
            call.resolve(new JSObject().put("rows",rows));
        }catch(Exception e){call.reject("Falha ao gravar ou recuperar a fila do backup.",e);}
    }
}
