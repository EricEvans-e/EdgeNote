import {useState} from 'react';

export function Predict({question,choices,answer,why}:{question:string;choices:string[];answer:number;why:string}){
  const [pick,select]=useState<number>();
  return <div className="try-check">
    <b>{question}</b>
    <div>{choices.map((option,i)=><button type="button" key={option} aria-pressed={pick===i}
      className={pick===i?(i===answer?'right':'retry'):''} onClick={()=>select(i)}>{option}</button>)}</div>
    <span role="status">{pick!==undefined&&((pick===answer?'判断正确。':'再推一步。')+why)}</span>
  </div>;
}
