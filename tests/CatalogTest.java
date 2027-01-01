package br.com.cloudmediasaver;

import android.content.*;
import android.database.*;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import androidx.documentfile.provider.DocumentFile;
import br.com.cloudmediasaver.saf.CloudMediaSaverSAFPlugin;
import br.com.cloudmediasaver.backup.BackupJournal;
import com.getcapacitor.*;
import java.util.concurrent.*;
import java.util.Arrays;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;
import org.robolectric.*;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowContentResolver;

@RunWith(RobolectricTestRunner.class)
@Config(sdk=35,manifest=Config.NONE)
public class CatalogTest {
    static final int COUNT=5000;
    static final Uri TREE=DocumentsContract.buildTreeDocumentUri("example.documents","folder");
    static class Call extends PluginCall {
        final CompletableFuture<JSObject> future=new CompletableFuture<>();
        Call(JSObject args){super(null,"test","1","test",args);}
        @Override public void resolve(JSObject result){future.complete(result);}
        @Override public void resolve(){resolve(new JSObject());}
        @Override public void reject(String msg,String code,Exception cause,JSObject data){
            future.completeExceptionally(new Exception(msg,cause));
        }
        JSObject result()throws Exception{return future.get(40,TimeUnit.SECONDS);}
    }
    @Test public void temporaryMotionEdits() throws Exception {
        Context c=RuntimeEnvironment.getApplication();
        Uri uri=Uri.parse("content://example.motion/photo.jpg");
        byte[] data=new byte[100];
        data[35]=7;
        byte[] source=data.clone();
        org.robolectric.Shadows.shadowOf(c.getContentResolver()).registerInputStream(
            uri,new java.io.ByteArrayInputStream(data));
        String hash=android.util.Base64.encodeToString(java.security.MessageDigest.getInstance("SHA-256")
            .digest(Arrays.copyOfRange(data,24,88)),android.util.Base64.NO_WRAP);
        br.com.cloudmediasaver.video.VideoPlugin plugin=new br.com.cloudmediasaver.video.VideoPlugin(){
            @Override public Context getContext(){return c;}
        };
        JSArray edits=new JSArray();
        edits.put(new JSObject().put("at",8).put("expected",7).put("value",42));
        JSObject options=new JSObject().put("uri",uri.toString()).put("offset",24)
            .put("length",64).put("digest",hash).put("patches",edits);
        Call call=new Call(options);
        plugin.motionInput(call);
        java.io.File copy=new java.io.File(Uri.parse(call.result().getString("uri")).getPath());
        try {
            byte[] expected=Arrays.copyOfRange(data,24,88);
            expected[11]=42;
            assertArrayEquals(expected, java.nio.file.Files.readAllBytes(copy.toPath()));
            assertArrayEquals(source,data);
        } finally {copy.delete();}
    }
    static class Provider extends ContentProvider {
        int queries;
        public boolean onCreate(){return true;}
        public String getType(Uri uri){return "image/jpeg";}
        public int delete(Uri uri,String where,String[] args){throw new AssertionError();}
        public int update(Uri uri,ContentValues v,String w,String[] a){throw new AssertionError();}
        public Uri insert(Uri uri,ContentValues v){throw new AssertionError();}
        public Cursor query(Uri uri,String[] cols,String sel,String[] args,String order){
            queries++;
            boolean all=uri.getLastPathSegment().equals("children");
            MatrixCursor c=new MatrixCursor(cols,all?COUNT:1);
            for(int i=0;i<(all?COUNT:1);i++){
                String id=all?String.valueOf(i):uri.getLastPathSegment();
                MatrixCursor.RowBuilder row=c.newRow();
                for(String k:cols)switch(k){
                    case Document.COLUMN_DISPLAY_NAME:row.add(id+".jpg");break;
                    case Document.COLUMN_DOCUMENT_ID:row.add(id);break;
                    case Document.COLUMN_MIME_TYPE:row.add("image/jpeg");break;
                    case Document.COLUMN_LAST_MODIFIED:row.add(10000L);break;
                    case Document.COLUMN_SIZE:row.add(1000L);break;
                    default:row.add(null);
                }
            }
            return c;
        }
    }
    // v0.4.25 DocumentFile traversal for a flat JPEG folder.
    JSArray baseline(Context c){
        JSArray output=new JSArray();
        for(DocumentFile child:DocumentFile.fromTreeUri(c,TREE).listFiles()){
            String name=child.getName()!=null?child.getName():"";
            if(child.isDirectory()||!child.isFile()||!name.endsWith(".jpg"))continue;
            output.put(new JSObject().put("uri",child.getUri().toString()).put("name",name)
                .put("relativePath",name).put("size",child.length()).put("lastModified",child.lastModified())
                .put("mimeType",child.getType()!=null?child.getType():"application/octet-stream"));
        }
        return output;
    }
    @Test public void scan()throws Exception{
        Context c=RuntimeEnvironment.getApplication();
        Provider provider=new Provider();
        ShadowContentResolver.registerProviderInternal(TREE.getAuthority(),provider);
        CloudMediaSaverSAFPlugin plugin=new CloudMediaSaverSAFPlugin(){
            @Override public Context getContext(){return c;}
        };
        long[] old=new long[5],fresh=new long[5];
        for(int i=0;i<5;i++){
            provider.queries=0;
            long start=System.nanoTime();
            JSArray expected=baseline(c);
            old[i]=System.nanoTime()-start;
            int queries=provider.queries;
            provider.queries=0;
            Call call=new Call(new JSObject().put("treeUri",TREE.toString()));
            start=System.nanoTime();
            plugin.listFiles(call);
            org.json.JSONArray actual=call.result().getJSONArray("files");
            fresh[i]=System.nanoTime()-start;
            assertEquals(COUNT,actual.length());
            assertEquals(expected.toString(),actual.toString());
            assertEquals(1,provider.queries);
            System.out.println("Queries: "+queries+" -> "+provider.queries);
        }
        Arrays.sort(old);Arrays.sort(fresh);
        System.out.println("Median ms: "+old[2]/1e6+" -> "+fresh[2]/1e6);
    }
    @Test public void reopenBatch() throws Exception{
        Context c=RuntimeEnvironment.getApplication();
        BackupJournal j=new BackupJournal(){@Override public Context getContext(){return c;}};
        j.load();
        JSObject args=new JSObject().put("scope","manual").put("run","abc");
        for(int i=0;i<55;i++){
            Call save=new Call(args.put("action","save").put("key","file"+i).put("result","{}"));
            j.batch(save);save.result();
        }
        j.release();j.load();
        Call read=new Call(args.put("action","open"));
        j.batch(read);assertEquals(55,read.result().getJSONArray("rows").length());
        Call other=new Call(args.put("run","xyz"));
        j.batch(other);assertEquals(0,other.result().getJSONArray("rows").length());
        j.release();
    }
    @Test public void upgrade()throws Exception{
        Context c=RuntimeEnvironment.getApplication();
        String name="cloudmedia-backup.db";
        c.deleteDatabase(name);
        android.database.sqlite.SQLiteDatabase db=c.openOrCreateDatabase(name,0,null);
        db.execSQL("CREATE TABLE jobs(account TEXT,signature TEXT,receipt TEXT,upload TEXT,pending INTEGER,PRIMARY KEY(account,signature))");
        db.execSQL("INSERT INTO jobs VALUES ('a','k','preserved',NULL,0)");
        db.setVersion(2);db.close();
        BackupJournal j=new BackupJournal(){@Override public Context getContext(){return c;}};
        j.load();
        Call stage=new Call(new JSObject().put("account","a").put("keys",new JSArray("[\"k\"]")));
        j.stage(stage);
        assertEquals("preserved",stage.result().getJSONArray("rows").getJSONObject(0).getString("receipt"));
        String key="cmsChanges1:a", value=new String(new char[2300000]).replace('\0','A');
        Call put=new Call(new JSObject().put("key",key).put("write",true).put("value",value));
        j.store(put);assertTrue(put.result().getBoolean("ok"));
        Call get=new Call(new JSObject().put("key",key));
        j.store(get);assertEquals(value,get.result().getString("value"));
        JSArray rows=new JSArray("[{\"uri\":\"a\"},{\"uri\":\"b\"}]");
        for(int n=0;n<2;n++){
            Call write=new Call(new JSObject().put("folder","a").put("files",rows));
            j.catalog(write);write.result();
            Call read=new Call(new JSObject().put("folder","a"));
            j.catalog(read);assertEquals(rows.toString(),read.result().getJSONArray("files").toString());
            rows=new JSArray("[{\"uri\":\"a\",\"size\":2},{\"uri\":\"c\"}]");
        }
        // Simulate a storage error after DELETE. The old data must still be readable.
        db=c.openOrCreateDatabase(name,0,null);
        db.execSQL("CREATE TRIGGER fail_write BEFORE INSERT ON vault BEGIN SELECT RAISE(ABORT,'disk full'); END");
        db.close();
        Call failed=new Call(new JSObject().put("key",key).put("write",true).put("value","replacement"));
        j.store(failed);
        assertTrue(failed.future.isCompletedExceptionally());
        Call after=new Call(new JSObject().put("key",key));
        j.store(after);assertEquals(value,after.result().getString("value"));
        j.release();
    }
}
