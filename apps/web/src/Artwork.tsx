import { useId } from 'react';

export function Mark() {
  return <svg viewBox="0 0 40 40" width="36" height="36" aria-hidden="true">
    <rect width="40" height="40" rx="12" fill="#5247e6"/>
    <path d="M10 12 22 7 31 12 19 17Z" fill="#fff"/>
    <path d="m10 19 9 5 12-5v-5l-12 5-9-5z" fill="#b8b6ff"/>
    <path d="m10 26 9 5 12-5v-5l-12 5-9-5z" fill="#fff"/>
  </svg>
}

export function Artwork({kind}:{kind:'flash'|'cpu'|'notes'|'bridge'|'matrix'}) {
  const uid=useId().replace(/:/g,'');
  const colors=kind==='cpu'?['#1570ba','#559ced','#b7dcff']:['#4134c7','#756bfa','#b1adff'];
  return <svg viewBox="0 0 360 206" className="artwork" aria-hidden="true">
    <defs>
      <linearGradient id={uid} x2="1" y2="1"><stop stopColor={colors[2]}/><stop offset="1" stopColor={colors[0]}/></linearGradient>
      <pattern id={uid+'p'} width="16" height="16" patternUnits="userSpaceOnUse"><circle cx="4" cy="4" r=".85" fill={colors[0]} opacity=".25"/></pattern>
      <marker id={uid+'arrow'} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0 10 5 0 10Z" fill="#3286a0"/></marker>
    </defs>
    <rect width="360" height="206" fill={'url(#'+uid+'p)'}/>
    <g stroke={colors[1]} strokeWidth="1" fill="none" opacity=".62">
      <path d="M8 82h62l24 24h57M224 90h43l30-30h49M30 176h32l32-32h180l21 21h54" strokeDasharray="4 4"/>
      {[ [66,82],[297,60],[94,144],[295,165] ].map(([x,y])=><circle key={x} cx={x} cy={y} r="4" fill="#fff"/>)}
    </g>
    {kind==='matrix'?<g transform="translate(184 37)">
      <g transform="translate(-115 14)">
        {[0,1,2,3].map(i=><g key={i}><rect x="0" y={i*28} width="112" height="24" rx="5" fill={i<2?'#e8f3fb':'#eef1fc'} stroke="#c9d9ee"/><rect x={i%2*28} y={Math.floor(i/2)*56} width="24" height="24" rx="4" fill={i<2?'#ffbd76':'#91d5c7'}/></g>)}
        <text x="56" y="134" textAnchor="middle" fill="#536587" fontSize="11">HBM · 矩阵输入</text>
      </g>
      <path d="M11 86h38" stroke="#3286a0" strokeWidth="3" markerEnd={'url(#'+uid+'arrow)'}/>
      <g transform="translate(63 48)"><rect width="94" height="82" rx="12" fill="#e3f6ef" stroke="#83cbb9" strokeWidth="2"/>
        {[0,1,2,3].map(i=><rect key={i} x={10+i%2*37} y={10+Math.floor(i/2)*30} width="32" height="24" rx="5" fill={i===0?'#ffb66e':'#a9e0d2'}/>)}
        <text x="47" y="101" textAnchor="middle" fill="#286b63" fontSize="11">Registers · Ctile</text></g>
      <path d="M163 86h35" stroke="#168b79" strokeWidth="3" markerEnd={'url(#'+uid+'arrow)'}/>
      <g transform="translate(208 45)"><rect width="78" height="78" rx="13" fill="#20345f"/>
        {[0,1,2,3].map(i=><rect key={i} x={8+i%2*30} y={8+Math.floor(i/2)*30} width="25" height="25" rx="5" fill={i===0?'#ffb46e':'#b9e9db'}/>)}
        <text x="39" y="100" textAnchor="middle" fill="#536587" fontSize="11">2×2 Tile 写回 Y</text></g>
      <text x="125" y="174" textAnchor="middle" fill="#52648a" fontSize="11">load once · reuse · accumulate</text>
    </g>:kind==='bridge'?<g transform="translate(176 101) rotate(-9)">
      <rect x="-94" y="-74" width="188" height="164" rx="22" fill="#243a73"/>
      <rect x="-94" y="-83" width="188" height="164" rx="22" fill="#fff" stroke="#5872bb" strokeWidth="2"/>
      {[2.6,2,4,3].map((v,i)=><g key={i} transform={'translate('+(-81+i%2*85)+' '+(-69+71*Math.floor(i/2))+')'}>
        <rect width="77" height="64" rx="13" fill={['#ffbe83','#e4ebff','#b6e7df','#e4ebff'][i]}/>
        <text x="38" y="42" textAnchor="middle" fontSize="27" fontWeight="700" fill="#25365f">{v}</text>
      </g>)}
      <path d="M-88 37H-102Q-121 37-121 17V-19Q-121-37-102-37H-93M-101-45l9 8-9 8" fill="none" stroke="#4761b2" strokeWidth="5" strokeLinecap="round"/>
    </g>:kind==='cpu'?<g transform="translate(178 38) scale(1 .52) rotate(45)">
      {Array.from({length:13},(_,i)=><path key={i} d={'M'+(8+10*i)+' -20v200 M-20 '+(8+10*i)+'h200'} stroke="#3470b4" strokeWidth="3"/>)}
      <rect x="2" y="2" width="144" height="144" fill="#193b7b" rx="12"/>
      <rect x="-6" y="-6" width="144" height="144" fill={'url(#'+uid+')'} rx="12" stroke="white" strokeWidth="2"/>
      <rect x="6" y="6" width="120" height="120" fill="#174d99" rx="6" stroke="white"/>
      {Array.from({length:25},(_,i)=><rect key={i} x={12+i%5*22} y={12+Math.floor(i/5)*22} width="19" height="19" rx="3" fill={[8,13,18].includes(i)?'#ffb873':i%3===0?'#f6fbff':'#89cbff'}/>)}
    </g>:kind==='flash'?<g transform="translate(178 8)">
      {[2,1,0].map((z)=><g transform={'translate(0 '+(40*z)+')'} key={z}>
        <path d="M-103 53 0 107 103 53v7L0 115-103 60Z" fill={colors[0]}/>
        <g transform="scale(1 .52) rotate(45)">
          <rect width="146" height="146" fill={'url(#'+uid+')'} stroke="white" strokeWidth="2"/>
          {Array.from({length:64},(_,i)=><rect key={i} x={i%8*18+2} y={Math.floor(i/8)*18+2} width="16" height="16" rx="1.4" fill={i>=32&&i<48?'#ffb55c':z===0?'#eeecff':'#b3c5ff'} opacity={z===0?1:.75}/>)}
        </g>
      </g>)}
    </g>:<g>
      {[2,1,0].map(i=><g key={i} transform={'translate('+(95+i*21)+' '+(35-i*9)+') rotate('+(-10+i*12)+' 64 74)'}>
        <rect width="128" height="151" rx="13" stroke={colors[1]} strokeWidth="1.4" fill={i===0?'white':i===1?colors[2]:colors[1]}/>
        {i===0&&<><rect x="15" y="15" width="69" height="8" rx="4" fill={colors[0]}/>
          {[34,43,52].map((y,k)=><rect key={y} x="15" y={y} height="4" width={k===2?65:97} rx="2" fill="#c6cbf7"/>)}
          <rect x="15" y="69" width="98" height="66" rx="7" fill="#eeefff"/>
          <path d="M43 102H61V87H87M61 102v16H87" fill="none" stroke={colors[0]} strokeWidth="2"/>
          <circle cx="41" cy="102" r="10" fill={colors[1]}/><rect x="79" y="81" width="24" height="12" rx="4" fill="#789afa"/><rect x="79" y="112" width="24" height="12" rx="4" fill="#ff9f53"/></>}
      </g>)}
      <g transform="translate(205 109) rotate(9)"><rect width="74" height="52" rx="14" fill="#ff9859" stroke="#fff" strokeWidth="3"/><path d="M31 15v22l18-11z" fill="#fff"/></g>
    </g>}
    <g fill="#ff9042"><path d="M66 24q0 14 14 14-14 0-14 14 0-14-14-14 14 0 14-14"/><circle cx="278" cy="130" r="4"/></g>
  </svg>
}
