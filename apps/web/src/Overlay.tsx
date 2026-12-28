import {useRef,useState,useEffect,type ReactNode} from 'react';
import { Maximize2, Minus, Plus, RotateCcw, X } from 'lucide-react';

export function Overlay({ children, label, kind, close }: {children: ReactNode; label: string; kind: string; close: () => void}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { el.close(); document.body.style.overflow = previous; };
  }, []);
  return <dialog ref={ref} className={'read-dialog '+kind} aria-label={label}
    onCancel={event => {
      if (event.target !== ref.current || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    }} onClick={e => { if (e.target === ref.current) close(); }}>
    <div className="dialog-shell">{children}</div>
  </dialog>;
}

export function ZoomImage({src, title}: {src:string; title:string}) {
  const [open, setOpen] = useState(false);
  const [zoom, setZoom] = useState(1);
  const drag = useRef<number[]>([]);
  const change = (d:number) => setZoom(z => Math.min(6, Math.max(1,z+d)));
  return <>
    <button type="button" className="zoom-image" aria-label={'放大查看：'+title} onClick={()=>{ setZoom(1); setOpen(true); }}>
      <img src={src} alt={title} loading="lazy" /><span><Maximize2 size={14}/> 放大</span>
    </button>
    {open && <Overlay kind="zoom-dialog" label={title} close={()=>setOpen(false)}>
      <div className="dialog-heading"><strong>{title}</strong>
        <button aria-label="缩小" onClick={()=>change(-0.5)}><Minus size={17}/></button>
        <output>{Math.round(zoom*100)}%</output>
        <button aria-label="放大" onClick={()=>change(0.5)}><Plus size={17}/></button>
        <button aria-label="恢复大小" onClick={()=>setZoom(1)}><RotateCcw size={17}/></button>
        <button aria-label="关闭大图" onClick={()=>setOpen(false)}><X size={19}/></button>
      </div>
      <div className="zoom-stage" tabIndex={0}
        onKeyDown={e=>{ if (e.key === '+' || e.key === '=') change(.5); if (e.key === '-') change(-.5); }}
        onPointerDown={e=>{ if(e.pointerType!=='mouse')return; e.currentTarget.setPointerCapture(e.pointerId); drag.current=[e.clientX+e.currentTarget.scrollLeft,e.clientY+e.currentTarget.scrollTop]; }}
        onPointerMove={e=>{ if(e.pointerType==='mouse' && e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.scrollTo(drag.current[0]-e.clientX,drag.current[1]-e.clientY); }}>
        <div style={{width:zoom*100+'%',height:zoom*100+'%'}}><img draggable={false} src={src} alt={title}/></div>
      </div>
    </Overlay>}
  </>;
}
