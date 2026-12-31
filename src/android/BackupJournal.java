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
        helper = new SQLiteOpenHelper(getContext(), "cloudmedia-backup.db", null, 1) {
            @Override public void onCreate(SQLiteDatabase db) {
                db.execSQL("CREATE TABLE jobs(account TEXT NOT NULL, signature TEXT NOT NULL, receipt TEXT, pending INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(account,signature))");
            }
            @Override public void onUpgrade(SQLiteDatabase db, int from, int to) {}
        };
    }

    // One transaction per batch. Only jobs still present in the active folder may run.
    @PluginMethod public void stage(PluginCall call) {
        try {
            SQLiteDatabase db = helper.getWritableDatabase();
            String account = call.getString("account");
            JSONArray keys = call.getArray("keys");
            JSArray rows = new JSArray();
            db.beginTransaction();
            try {
                for (int i=0; i<keys.length(); i++) {
                    String[] args = { account, keys.getString(i) };
                    try (Cursor c = db.rawQuery("SELECT receipt,pending FROM jobs WHERE account=? AND signature=?", args)) {
                        JSObject row = new JSObject();
                        if (c.moveToFirst()) {
                            if (!c.isNull(0)) row.put("receipt", c.getString(0));
                            row.put("resume", c.getInt(1)==1);
                        }
                        rows.put(row);
                    }
                    db.execSQL("INSERT OR IGNORE INTO jobs(account,signature) VALUES (?,?)", args);
                    db.execSQL("UPDATE jobs SET pending=1 WHERE account=? AND signature=? AND pending=0", args);
                }
                db.setTransactionSuccessful();
            } finally { db.endTransaction(); }
            call.resolve(new JSObject().put("rows", rows));
        } catch (Exception e) { call.reject("Falha na fila SQLite", e); }
    }

    @PluginMethod public void finish(PluginCall call) {
        try {
            helper.getWritableDatabase().execSQL("UPDATE jobs SET receipt=?,pending=0 WHERE account=? AND signature=?",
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
}
