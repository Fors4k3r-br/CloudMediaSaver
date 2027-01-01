"""Local SQLite model of DocumentFile metadata reads. Does not measure Android IPC."""
from pathlib import Path
import sqlite3, statistics, tempfile, time, json, re
src = Path('src/android/BackupJournal.java').read_text()
def sql(prefix):
    return re.search('"(' + re.escape(prefix) + '[^"]*)"', src)[1]
with tempfile.TemporaryDirectory() as tmp:
    db = sqlite3.connect(tmp + '/documents.db')
    db.execute('create table docs (id integer primary key, name text, mime text, size integer, modified integer)')
    db.executemany('insert into docs values (?,?,?,?,?)', ((i, f'IMG_{i}.jpg', 'image/jpeg', 2048000+i, 1700000000+i) for i in range(5000)))
    db.execute(sql('CREATE TABLE IF NOT EXISTS media'))
    def old():
        def field(i, column):
            return db.execute('select '+column+' from docs where id=?',(i,)).fetchone()[0]
        return [(i,field(i,'name') if field(i,'name') else '',field(i,'mime') if field(i,'mime') else '',field(i,'size'),field(i,'modified'))
                for i, in db.execute('select id from docs') if field(i,'mime')!='dir' and field(i,'mime')!='dir']
    def new():
        return db.execute('select id,name,mime,size,modified from docs').fetchall()
    def refresh(rows):
        existing=dict(db.execute(sql('SELECT uri,data FROM media'),('a',)))
        with db:
            for row in rows:
                key=str(row[0])
                value=json.dumps(row)
                if existing.pop(key,None)!=value:
                    db.execute(sql('INSERT OR REPLACE INTO media'),('a',key,value))
            for key in existing:
                db.execute('delete from media where folder=? and uri=?',('a',key))
    def cached():
        return [json.loads(v) for _,v in db.execute(sql('SELECT uri,data FROM media'),('a',))]
    rows=new()
    assert old()==rows
    refresh(rows)
    for mode,callback in [('DocumentFile model',old),('Projection',new),('Cached',cached),('Scan + delta',lambda:refresh(new()))]:
        times=[]
        for _ in range(7):
            start=time.perf_counter()
            callback()
            times.append((time.perf_counter()-start)*1000)
        print(mode, round(statistics.median(times),2),'ms')
    before=db.total_changes
    refresh(rows)
    assert db.total_changes==before
    refresh(rows[2:]+[(1,'edit.jpg','image/jpeg',100,1),(5000,'new.jpg','image/jpeg',100,1)])
    assert db.total_changes-before==3 and len(cached())==5000
    print('Delta OK')
