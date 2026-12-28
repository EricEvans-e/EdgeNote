import { createRoot } from 'react-dom/client';
import { Reader } from './Reader';
import './styles.css';
import './reader.css';

const {job,images}=JSON.parse(document.getElementById('reading-data')!.textContent!);
createRoot(document.getElementById('root')!).render(
  <main className="standalone">
    <header className="folio"><b>EdgeNote<span>.</span></b><span>知识笔记　/　离线阅读</span><button onClick={()=>window.print()}>打印笔记</button></header>
    <Reader job={job} images={images}/>
  </main>
);
