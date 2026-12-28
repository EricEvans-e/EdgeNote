"""Small durable job store. Each mutation owns one SQLite transaction."""
import json
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path


def now():
    return datetime.now(timezone(timedelta(hours=8))).isoformat(timespec='seconds')


def body_was_edited(job):
    # Legacy jobs do not distinguish prose edits from diagram edits. Treat
    # them conservatively rather than silently generating from stale claims.
    return bool(job.get('body_edited', job.get('manual_edited', False)))


class Store:
    def __init__(self, directory: Path):
        self.directory = Path(directory)
        self.directory.mkdir(parents=True, exist_ok=True)
        self.path = self.directory / 'tasks.sqlite3'
        with self.connect() as db:
            db.execute('PRAGMA journal_mode=WAL')
            db.execute('CREATE TABLE IF NOT EXISTS jobs '
                       '(id TEXT PRIMARY KEY, status TEXT NOT NULL, created TEXT NOT NULL, data TEXT NOT NULL)')
            db.execute('CREATE INDEX IF NOT EXISTS jobs_status ON jobs(status,created)')
            db.execute('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)')

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.path, timeout=30)
        try:
            yield db
            db.commit()
        except BaseException:
            db.rollback()
            raise
        finally:
            db.close()

    def create(self, values):
        stamp = now()
        job = dict(id=uuid.uuid4().hex, title='未命名视频', status='queued', stage='queued',
                   progress=0, message='等待处理', created_at=stamp, updated_at=stamp, source={},
                   options={}, segments=[], note=None, markdown='', diagrams=[], revision=1,
                   manual_edited=False, error_code=None, archived_path=None, assets=[], input='')
        job.update(values)
        with self.connect() as db:
            db.execute('INSERT INTO jobs VALUES(?,?,?,?)',
                       (job['id'], job['status'], job['created_at'], json.dumps(job, ensure_ascii=False)))
        return job

    def get(self, job_id):
        with self.connect() as db:
            row = db.execute('SELECT data FROM jobs WHERE id=?', (job_id,)).fetchone()
        if not row:
            raise KeyError(job_id)
        return json.loads(row[0])

    def list(self, limit=200, offset=0):
        with self.connect() as db:
            rows = db.execute('SELECT data FROM jobs ORDER BY created DESC,rowid DESC LIMIT ? OFFSET ?',
                              (max(1, min(int(limit), 10000)), max(0, int(offset)))).fetchall()
        return [json.loads(r[0]) for r in rows]

    def update(self, job_id, **values):
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            row = db.execute('SELECT data FROM jobs WHERE id=?', (job_id,)).fetchone()
            if not row:
                raise KeyError(job_id)
            job = json.loads(row[0])
            job.update(values, updated_at=now())
            db.execute('UPDATE jobs SET status=?,data=? WHERE id=?',
                       (job['status'], json.dumps(job, ensure_ascii=False), job_id))
        return job

    def update_run(self, job_id, run_id, **values):
        """A cancelled or superseded worker can never mutate a newer run."""
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            row = db.execute('SELECT data FROM jobs WHERE id=?', (job_id,)).fetchone()
            if not row:
                return None
            job = json.loads(row[0])
            if job['status'] != 'running' or job.get('run_id') != run_id:
                return None
            job.update(values, updated_at=now())
            db.execute('UPDATE jobs SET status=?,data=? WHERE id=?',
                       (job['status'], json.dumps(job, ensure_ascii=False), job_id))
            return job

    def claim(self):
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            row = db.execute("SELECT id,data FROM jobs WHERE status='queued' ORDER BY created,rowid LIMIT 1").fetchone()
            if not row:
                return None
            job = json.loads(row[1])
            job.update(status='running', run_id=uuid.uuid4().hex, updated_at=now(), message='开始处理')
            db.execute('UPDATE jobs SET status=?,data=? WHERE id=?',
                       ('running', json.dumps(job, ensure_ascii=False), row[0]))
        return job

    def recover(self):
        with self.connect() as db:
            rows = db.execute("SELECT id,data FROM jobs WHERE status='running'").fetchall()
        for job_id, raw in rows:
            job = json.loads(raw)
            job.update(status='interrupted', message='上次运行已中断，可从已完成阶段恢复', updated_at=now())
            with self.connect() as db:
                db.execute("UPDATE jobs SET status=?,data=? WHERE id=? AND status='running'",
                           ('interrupted', json.dumps(job, ensure_ascii=False), job_id))

    def heartbeat(self):
        with self.connect() as db:
            db.execute("INSERT OR REPLACE INTO meta VALUES('heartbeat',?)", (now(),))

    def last_heartbeat(self):
        with self.connect() as db:
            row = db.execute("SELECT value FROM meta WHERE key='heartbeat'").fetchone()
        return row[0] if row else None
