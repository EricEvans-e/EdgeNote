import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, ArrowRight, BookOpen, Check, ChevronRight, Clock3, FileText, FolderOpen, LayoutList, LoaderCircle, Menu, Plus, RefreshCw, Search, Settings2, X } from 'lucide-react';
import { api } from './api';
import type { Health, Job, Settings } from './types';
import { Alert, Badge, Button, dateLabel, depthLabels, EmptyState, errorMessage, isActive, isDemo, statusLabels } from './shared';
import { Mark } from './Artwork';
import { Library } from './Library';
import NewTask from './NewTask';
import SettingsPanel from './SettingsPanel';
import JobDetail from './JobDetail';

type View = 'library' | 'new' | 'jobs' | 'settings' | 'job';

type LibraryEntry = Awaited<ReturnType<typeof api.library>>[number];

function ArchiveLink({ entry, open }: { entry: LibraryEntry; open: (id: string) => void }) {
  return <button type="button" onClick={() => open(entry.id)}>
    <BookOpen size={19}/><strong>{entry.title}</strong>
    <span data-state="ready">已归档</span>
    <time>{entry.date.slice(5, 10).replace('-', '/')}</time><ChevronRight size={15}/>
  </button>;
}

function JobList({ jobs, entries, open, onSelect, onNew, loading, hasMore, loadingMore, onMore }: { jobs: Job[]; entries: LibraryEntry[]; open: (id: string) => void; onSelect: (job: Job) => void; onNew: () => void; loading: boolean; hasMore: boolean; loadingMore: boolean; onMore: () => void }) {
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const matches = (title: string, author?: string | null) =>
    [title, author].some(value => value?.toLowerCase().includes(query));
  const archived = filter === 'all' || filter === 'ready'
    ? entries.filter(item => matches(item.title, item.author)) : [];
  const visible = jobs.filter(job => (filter === 'all' || (filter === 'active' ? isActive(job) : filter === 'attention' ? ['waiting_input', 'failed', 'interrupted'].includes(job.status) : job.status === 'ready')) && matches(job.title, job.source?.author));
  const completed = jobs.filter(job => job.status === 'ready').length;
  const attention = jobs.filter(job => ['waiting_input', 'failed', 'interrupted'].includes(job.status)).length;
  return <div className="jobs-page page-enter"><div className="page-title"><div><p className="eyebrow">每次理解，都有记录</p><h1>知识任务</h1><p className="subtitle">继续未完成的整理，或回到已有笔记。</p></div><Button className="button-primary" onClick={onNew}><Plus size={17} />新建笔记</Button></div>
    <div className="stats-strip"><div><span className="stat-icon"><FolderOpen size={20} strokeWidth={1.5} /></span><strong>{jobs.length}<small>{hasMore ? '已载入任务' : '全部任务'}</small></strong></div><div><span className="stat-icon"><BookOpen size={20} strokeWidth={1.5} /></span><strong>{completed}<small>已完成整理</small></strong></div><div><span className="stat-icon"><Clock3 size={20} strokeWidth={1.5} /></span><strong>{jobs.filter(isActive).length}<small>正在处理</small></strong></div><div><span className={`stat-icon ${attention ? 'attention' : ''}`}><ArrowDownToLine size={20} strokeWidth={1.5} /></span><strong>{attention}<small>需要关注</small></strong></div></div>
    <div className="panel task-list-panel"><div className="list-toolbar"><div className="filter-tabs">{[{ id: 'all', label: '全部' }, { id: 'active', label: '处理中' }, { id: 'ready', label: '已完成' }, { id: 'attention', label: '待处理' }].map(f => <button className={filter === f.id ? 'selected' : ''} key={f.id} onClick={() => setFilter(f.id)}>{f.label}</button>)}</div><div className="search-field"><Search size={15} /><input aria-label="搜索知识任务" placeholder="搜索笔记标题或作者" value={search} onChange={e => setSearch(e.target.value)} /></div></div>
      {archived.length > 0 && <section className="archive-hits" aria-label="知识库笔记">
        <div className="section-row"><b>{query ? '知识库搜索结果' : '最近归档'}</b></div>
        <div className="recent-jobs">{(query ? archived : archived.slice(0, 3)).map(entry =>
          <ArchiveLink key={entry.id} entry={entry} open={open}/>
        )}</div>
      </section>}
      {loading ? <EmptyState title="正在读取任务记录" icon={<LoaderCircle className="spin" size={25} />} /> : visible.length ? <div className="task-list">{visible.map(job => <button className="task-row" key={job.id} onClick={() => onSelect(job)}><span className={`task-row-icon ${job.status === 'ready' ? 'ready' : ''}`}><FileText size={21} strokeWidth={1.4} /></span><div className="task-row-main"><strong>{job.title || job.source?.title || '未命名知识笔记'}{isDemo(job) && <span className="case-label">既有案例</span>}</strong><p><span>{job.source?.author || '作者未知'}</span><span>{depthLabels[job.options?.depth || 'standard'] || '标准'}笔记</span><span>{dateLabel(job.created_at)}</span></p></div><Badge status={job.status} /><ChevronRight size={17} className="row-chevron" /></button>)}</div> : archived.length ? null : <EmptyState title={search || filter !== 'all' ? '还没有符合条件的任务' : '从第一段视频开始'}>{search || filter !== 'all' ? '试试其他关键词或筛选条件。' : <><span>把感兴趣的视频变成自己的知识。</span><Button className="button-primary" onClick={onNew}><Plus size={16} />新建知识笔记</Button></>}</EmptyState>}
      {!loading && <div className="history-pagination"><span>{hasMore ? `已载入 ${jobs.length} 个任务；筛选与搜索适用于已载入记录。` : `已载入全部 ${jobs.length} 个任务。`}</span>{hasMore && <Button busy={loadingMore} onClick={onMore}>加载更多任务</Button>}</div>}
    </div><p className="workspace-footnote">“已完成”表示本次所选处理已结束；知识主张与生成图示仍需结合来源核对。</p>
  </div>;
}

export default function App() {
  const [view, setView] = useState<View>('new');
  const [jobs, setJobs] = useState<Job[]>([]);
  const [selected, setSelected] = useState<Job | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [offline, setOffline] = useState('');
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [mobileMenu, setMobileMenu] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const selectedRef = useRef<Job | null>(null);
  const jobsRef = useRef<Job[]>([]);
  const detailVersion = useRef(0);
  const listVersion = useRef(0);
  const refreshVersion = useRef(0);
  const hasMoreRef = useRef(true);
  const active = jobs.some(isActive);
  const [entries, setEntries] = useState<LibraryEntry[]>([]);
  // Archives have their own read-only IDs; keep them out of worker polling and paging.
  const recent = [
    ...jobs.filter(job => !isDemo(job)).map(job => ({ id: job.id, date: job.created_at, job })),
    ...entries.map(entry => ({ id: entry.id, date: entry.date, entry })),
  ].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6);
  const inLibrary = view==='library' || (view==='job' && selected?.id.startsWith('library-'));

  const putJobs = useCallback((next: Job[]) => { jobsRef.current = next; setJobs(next); }, []);
  const mergeJobs = useCallback((incoming: Job[]) => {
    const records = new Map(jobsRef.current.map(job => [job.id, job]));
    incoming.forEach(job => records.set(job.id, job));
    putJobs([...records.values()].sort((a, b) => b.created_at.localeCompare(a.created_at)));
  }, [putJobs]);
  const putSelected = useCallback((job: Job | null) => { selectedRef.current = job; setSelected(job); }, []);
  const updateJob = useCallback((job: Job) => {
    if (selectedRef.current?.id === job.id) { ++detailVersion.current; putSelected(job); }
    mergeJobs([job]);
  }, [mergeJobs, putSelected]);

  const readDetail = useCallback(async (id: string) => {
    const version = ++detailVersion.current;
    try {
      const full = await api.job(id);
      if (version !== detailVersion.current || selectedRef.current?.id !== id) return;
      putSelected(full); if(!id.startsWith('library-')) mergeJobs([full]);
    } catch (err) {
      if (version === detailVersion.current && selectedRef.current?.id === id) setError(`详情暂时未能更新，已保留当前内容。${errorMessage(err)}`);
    }
  }, [mergeJobs, putSelected]);

  const readLoadedPages = useCallback(async () => {
    const version = ++listVersion.current;
    const pageCount = Math.max(1, Math.ceil(jobsRef.current.length / 50));
    const pages = await Promise.all(Array.from({ length: pageCount }, (_, index) => api.jobs(50, index * 50)));
    if (version !== listVersion.current) return;
    putJobs(pages.flat());
    hasMoreRef.current = pages.at(-1)!.length === 50; setHasMore(hasMoreRef.current);
  }, [putJobs]);

  const refresh = useCallback(async () => {
    const version = ++refreshVersion.current;
    setRefreshing(true);
    const result = await Promise.allSettled([api.health(), api.settings(), readLoadedPages(), api.library('')]);
    if (version !== refreshVersion.current) return;
    if (result[0].status === 'fulfilled') { setHealth(result[0].value); setOffline(''); } else { setHealth(null); setOffline('无法连接本机服务。请确认服务已启动，再点击右上角刷新。'); }
    if (result[3].status === 'fulfilled') {
      setEntries([...result[3].value].sort((a, b) => b.date.localeCompare(a.date)));
    }
    if (result[1].status === 'fulfilled') setSettings(result[1].value); else setSettings(null);
    if (result[2].status === 'rejected') setError(`任务列表暂时未能更新，已保留当前记录。${errorMessage(result[2].reason)}`);
    const currentId = selectedRef.current?.id;
    if (currentId) await readDetail(currentId);
    setLoading(false); setRefreshing(false);
  }, [readDetail, readLoadedPages]);

  async function loadMore() {
    if (loadingMore || !hasMoreRef.current) return;
    setLoadingMore(true);
    const version = ++listVersion.current;
    try {
      const next = await api.jobs(50, jobsRef.current.length);
      if (version !== listVersion.current) return;
      mergeJobs(next);
      hasMoreRef.current = next.length === 50; setHasMore(hasMoreRef.current);
    } catch (err) { setError(`更多任务未能载入。${errorMessage(err)}`); }
    finally { setLoadingMore(false); }
  }

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => { if (toast) { const timer = window.setTimeout(() => setToast(''), 6500); return () => window.clearTimeout(timer); } }, [toast]);
  useEffect(() => { window.scrollTo({ top: 0, behavior: 'instant' }); }, [view, selected?.id]);
  useEffect(() => {
    if (!active && !(selected && isActive(selected))) return;
    let stopped = false;
    let timeout: number;
    async function tick() {
      try {
        const [, state] = await Promise.all([readLoadedPages(), api.health()]);
        if(!stopped) setHealth(state);
        if (stopped) return;
        const currentId = selectedRef.current?.id;
        if (currentId) await readDetail(currentId);
        setOffline('');
      } catch { if (!stopped) setOffline('任务状态暂时无法更新；请检查本机服务。'); }
      if (!stopped) timeout = window.setTimeout(tick, 2200);
    }
    timeout = window.setTimeout(tick, 1800);
    return () => { stopped = true; window.clearTimeout(timeout); };
  }, [active, selected?.id, selected?.status, readDetail, readLoadedPages]);

  function navigate(next: View) {
    if(next!=='job') ++detailVersion.current;
    const locationUrl = new URL(location.href);
    if(next!=='job'||locationUrl.searchParams.get('note')!==selectedRef.current?.id||!/^#(?:lab-|note-section-)/.test(locationUrl.hash))locationUrl.hash = '';
    if(next==='job' && selectedRef.current?.id) locationUrl.searchParams.set('note',selectedRef.current.id);
    else locationUrl.searchParams.delete('note');
    history.replaceState(null,'',locationUrl);
    setView(next); setMobileMenu(false); setError(''); }
  async function selectJob(job: Job) {
    ++detailVersion.current;
    if (selectedRef.current?.id !== job.id) putSelected(job);
    navigate('job');
    await readDetail(job.id);
  }
  function created(job: Job) { ++detailVersion.current; mergeJobs([job]); putSelected(job); navigate('job'); }
  async function openEntry(id:string) {
    const version = ++detailVersion.current;
    try {
      const data = await api.job(id);
      if (version !== detailVersion.current) return;
      putSelected(data); navigate('job');
    } catch(err){setError(errorMessage(err));}
  }
  useEffect(()=>{
    const id = new URLSearchParams(location.search).get('note');
    if (id && /^(library-[\w-]+|[a-f0-9]{32})$/.test(id)) void openEntry(id);
  },[]);
  const reading = view==='job' && Boolean(selected?.markdown);
  return <div className={'app-shell studio'+(reading?' studying':'')}>
    <button className={`sidebar-backdrop ${mobileMenu ? 'open' : ''}`} aria-label="关闭导航" onClick={() => setMobileMenu(false)} />
    <header className="mast">
      <button type="button" className="icon-button mobile-menu" onClick={()=>setMobileMenu(true)} aria-label="打开导航"><Menu size={20}/></button>
      <button className="wordmark" onClick={()=>navigate('new')} aria-label="EdgeNote 首页"><Mark/>EdgeNote</button>
      <nav className={'studio-nav'+(mobileMenu?' open':'')} aria-label="主导航">
        <button className={view==='new'?'active':''} onClick={()=>navigate('new')}><Plus size={18}/>新建笔记</button>
        <button className={inLibrary?'active':''} onClick={()=>navigate('library')}><BookOpen size={17}/>知识库</button>
        <button className={view==='jobs'||(view==='job'&&!inLibrary)?'active':''} onClick={()=>navigate('jobs')}><LayoutList size={18}/>知识任务{active && <i/>}</button>
        <button className={view==='settings'?'active':''} onClick={()=>navigate('settings')}><Settings2 size={17}/>连接与设置</button>
      </nav>
      <div className="mast-state"><span className={health?'online':''}>{health?'本机已连接':loading?'正在连接':'未连接'}</span>
        <button className="icon-button" aria-label="刷新服务与任务状态" onClick={()=>void refresh()} disabled={refreshing}><RefreshCw size={15} className={refreshing?'spin':''}/></button>
      </div>
    </header>
    <div className="main-shell">
      <main className="main-content" id="main-content">{offline && <Alert kind="error">{offline}</Alert>}{health?.worker_alive === false && <Alert kind="error">任务工作进程未运行。已有笔记可继续查看，新任务需要启动工作进程后才能处理。</Alert>}{error && <Alert kind="error" onClose={() => setError('')}>{error}</Alert>}
        {view === 'new' && <NewTask settings={settings} onCreated={created} onSettings={() => navigate('settings')} open={openEntry} />}
        {view === 'library' && <Library open={openEntry}/>}
        {view === 'jobs' && <JobList jobs={jobs} entries={entries} open={openEntry} onSelect={job => void selectJob(job)} onNew={() => navigate('new')} loading={loading} hasMore={hasMore} loadingMore={loadingMore} onMore={() => void loadMore()} />}
        {view === 'settings' && <SettingsPanel settings={settings} onSaved={setSettings} />}
        {view === 'job' && selected && <JobDetail key={selected.id} job={selected} onUpdated={updateJob} onBack={() => navigate(selected.id.startsWith('library-')?'library':'jobs')} onSettings={() => navigate('settings')} notify={setToast} />}
        {(view==='new'||(view==='job'&&!inLibrary)) && recent.length>0 && <section className="recent-section">
          <div className="section-row"><h2>最近的笔记</h2><button onClick={()=>navigate('jobs')}>全部任务 <ArrowRight size={16}/></button></div>
          <div className="recent-jobs">{recent.map(item => 'entry' in item
            ? <ArchiveLink key={item.id} entry={item.entry} open={openEntry}/>
            : <button key={item.id} onClick={() => void selectJob(item.job)}>
              <FileText size={19}/><strong>{item.job.title || item.job.source?.title || '未命名笔记'}</strong>
              <span data-state={item.job.status}>{statusLabels[item.job.status]}</span>
              <time>{dateLabel(item.date).slice(0,5)}</time><ChevronRight size={15}/>
            </button>)}</div>
        </section>}
      </main>
    </div>{toast && <div className="toast" role="status"><span className="toast-check"><Check size={15} /></span><span>{toast}</span><button className="icon-button" onClick={() => setToast('')} aria-label="关闭成功提示"><X size={15} /></button></div>}
  </div>;
}
