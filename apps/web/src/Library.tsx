import { useEffect, useState } from 'react';
import { ArrowUpRight, BookOpen, Search } from 'lucide-react';
import { api } from './api';
import { Artwork } from './Artwork';
import { Alert } from './shared';

export function Library({open}:{open:(id:string)=>void}) {
  const [entries,setEntries]=useState<Awaited<ReturnType<typeof api.library>>>([]);
  const [query,setQuery]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(true);
  useEffect(()=>{
    let stale = false;
    const timer = setTimeout(()=>{
      setBusy(true);
      api.library(query).then(items=>{ if(!stale){ setEntries(items); setError(''); } })
        .catch(()=>{ if(!stale)setError('无法读取知识库，请检查归档目录。'); })
        .finally(()=>{if(!stale)setBusy(false);});
    },150);
    return ()=>{ stale=true; clearTimeout(timer); };
  },[query]);
  return <div className="library page-enter"><div className="page-title">
    <div><p className="eyebrow">我的归档</p><h1>知识库</h1></div>
    <div className="search-field"><Search size={16}/><input aria-label="搜索已归档笔记" value={query} maxLength={200} onChange={e=>setQuery(e.target.value)} placeholder="搜索正文、标题或作者"/></div>
  </div>
    {error && <Alert kind="error">{error}</Alert>}
    {!error && !busy && !entries.length && <p>{query?'没有匹配的笔记':'将笔记归档后，可以在这里查阅。'}</p>}
    {entries.map(item=><button className="library-entry" key={item.id} onClick={()=>open(item.id)}>
      <div className="library-art">{item.id==="library-flash"||item.id==="library-cpu"?<Artwork kind={item.id==="library-flash"?"flash":"cpu"}/>:<BookOpen size={24}/>}</div><div><small>{item.date}　/　{item.author}</small><h2>{item.title}</h2><p>{item.excerpt}</p></div><ArrowUpRight size={18}/>
    </button>)}
  </div>;
}


const showcases = [
  { id: 'flash', subject:'深度学习', title:'FlashAttention', minutes:'33 分钟', topic:'在线 Softmax 如何分块计算' },
  { id: 'cpu', subject:'计算机体系结构', title:'CPU、GPU 与 NPU', minutes:'7 分钟', topic:'从条件分支看处理器分工' },
] as const;

export function Covers({open}:{open:(id:string)=>void}) {
  return <section className="examples">
    <div className="section-row"><h2>精选图解</h2><span>打开即可交互</span></div>
    <div className="covers">{showcases.map(item=>
      <button type="button" key={item.id} className={'cover '+item.id} onClick={()=>open('library-'+item.id)}>
        <div className="cover-info"><small>{item.subject}　·　{item.minutes}</small>
          <strong>{item.title}</strong><span>{item.topic}</span>
          <b>阅读笔记 <ArrowUpRight size={15}/></b>
        </div>
        <Artwork kind={item.id}/>
      </button>
    )}</div>
  </section>;
}
