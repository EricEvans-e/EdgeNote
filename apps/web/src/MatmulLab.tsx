import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Pause, Play, RotateCcw } from 'lucide-react';
import type { Job } from './types';
import './MatmulLab.css';

// Values checked against the source video's 4×4 teaching animation.
export const matrixA = [
  [3, 7, 2, 5],
  [8, 1, 6, 4],
  [2, 9, 4, 3],
  [6, 5, 1, 8],
];
export const matrixX = [
  [4, 2, 9, 3],
  [6, 8, 1, 5],
  [9, 3, 7, 2],
  [1, 5, 4, 6],
];
export const matrixBias = [2, 5, 3, 7];
export const matrixY = matrixA.map((row, i) => matrixX[0].map((_, j) =>
  row.reduce((sum, a, k) => sum + a * matrixX[k][j], matrixBias[i]),
));

type Cell = [number, number];
type VisibleMatrix = (number | null)[][];

// A second extraction of the same video can have a different timeline or example.
export function hasMatmul(job: Job) {
  if (job.status !== 'ready' || job.source?.bvid !== 'BV1kRUFzLEqH') return false;
  const body = job.markdown.split(/\n## 字幕定位/, 1)[0];
  return body.includes('2×2') && body.includes('160') && body.includes('88')
    && body.includes('79') && body.includes('95') && body.includes('101')
    && [['s0190', 483690], ['s0218', 589460], ['s0245', 673540]].every(([id, ms]) =>
      body.includes('(#' + id + ')') && job.segments.some(s => s.segment_id === id && s.start_ms === ms));
}

export function tilePartial(tile: number, kEnd: number) {
  const rowStart = Math.floor(tile / 2) * 2;
  const columnStart = (tile % 2) * 2;
  return Array.from({ length: 2 }, (_, i) => Array.from({ length: 2 }, (_, j) => {
    let value = 0;
    for (let k = 0; k < kEnd; k += 1) {
      value += matrixA[rowStart + i][k] * matrixX[k][columnStart + j];
    }
    return value;
  }));
}

export function tileCounts(step: number) {
  const tile = Math.min(Math.floor(step / 5), 3);
  const phase = step % 5;
  const completedK = Math.min(phase + 1, 4);
  const operands = tile * 16 + (phase < 4 ? completedK * 4 : 16);
  const bias = tile * 2 + (phase === 4 ? 2 : 0);
  const writes = tile * 4 + (phase === 4 ? 4 : 0);
  const flops = tile * 32 + (phase < 4 ? completedK * 8 : 32);
  return { operands, bias, writes, total: operands + bias + writes, flops };
}

export function scalarCounts(output: number) {
  const completedOutputs = output + 1;
  const operands = completedOutputs * 8;
  const bias = completedOutputs;
  const writes = completedOutputs;
  return { operands, bias, writes, total: operands + bias + writes, flops: completedOutputs * 8 };
}

export function scalarOutput(output: number): VisibleMatrix {
  return matrixY.map((row, i) => row.map((value, j) => i * 4 + j <= output ? value : null));
}

export function tileOutput(step: number): VisibleMatrix {
  const tile = Math.min(Math.floor(step / 5), 3);
  const phase = step % 5;
  const writtenTileCount = tile + (phase === 4 ? 1 : 0);
  return matrixY.map((row, i) => row.map((value, j) => {
    const cellTile = Math.floor(i / 2) * 2 + Math.floor(j / 2);
    return cellTile < writtenTileCount ? value : null;
  }));
}

function cellsFor(rowStart: number, columnStart: number, rows: number[], columns: number[]): Cell[] {
  return rows.flatMap(i => columns.map(j => [rowStart + i, columnStart + j] as Cell));
}

function Matrix({
  values,
  label,
  activeCells = [],
  doneCells = [],
  markCells = [],
}: {
  values: VisibleMatrix;
  label: string;
  activeCells?: Cell[];
  doneCells?: Cell[];
  markCells?: Cell[];
}) {
  const active = new Set(activeCells.map(([i, j]) => `${i}:${j}`));
  const done = new Set(doneCells.map(([i, j]) => `${i}:${j}`));
  const marked = new Set(markCells.map(([i, j]) => `${i}:${j}`));

  return (
    <table className="ml-matrix" aria-label={label}>
      <tbody>
        {values.map((row, i) => (
          <tr key={i}>
            {row.map((value, j) => {
              const key = `${i}:${j}`;
              const className = [
                active.has(key) ? 'cell-loaded' : '',
                value === null ? 'cell-pending' : done.has(key) ? 'cell-done' : '',
                marked.has(key) ? 'cell-output' : '',
              ].filter(Boolean).join(' ');
              return (
                <td key={key} className={className} aria-label={value === null ? '尚未写回' : String(value)}>
                  {value === null ? '—' : value}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function MatmulLab({ onSegment }: { onSegment?: (id: string) => void }) {
  const [mode, setMode] = useState<'scalar' | 'tile'>('tile');
  const [output, setOutput] = useState(0);
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [hierarchy, setHierarchy] = useState(false);

  const tile = Math.floor(step / 5);
  const phase = step % 5;
  const rowStart = Math.floor(tile / 2) * 2;
  const columnStart = (tile % 2) * 2;
  const k = phase < 4 ? phase : -1;
  const before = tilePartial(tile, Math.max(k, 0));
  const partial = tilePartial(tile, phase < 4 ? phase + 1 : 4);
  const resultTile = partial.map((row, i) => row.map(value => value + matrixBias[rowStart + i]));
  const visibleTileOutput = tileOutput(step);
  const visibleScalarOutput = scalarOutput(output);
  const counts = mode === 'tile' ? tileCounts(step) : scalarCounts(output);
  const scalarRow = Math.floor(output / 4);
  const scalarColumn = output % 4;
  const scalarFormula = `${matrixA[scalarRow].map((value, index) =>
    `${value}×${matrixX[index][scalarColumn]}`,
  ).join(' + ')} + ${matrixBias[scalarRow]} = ${matrixY[scalarRow][scalarColumn]}`;

  const aSlice = k < 0 ? [] : [matrixA[rowStart][k], matrixA[rowStart + 1][k]];
  const xSlice = k < 0 ? [] : [matrixX[k][columnStart], matrixX[k][columnStart + 1]];
  const products = k < 0 ? [] : [
    [aSlice[0] * xSlice[0], aSlice[0] * xSlice[1]],
    [aSlice[1] * xSlice[0], aSlice[1] * xSlice[1]],
  ];

  const aCells = cellsFor(rowStart, 0, [0, 1], phase < 4 ? [k] : [0, 1, 2, 3]);
  const xCells = cellsFor(0, columnStart, phase < 4 ? [k] : [0, 1, 2, 3], [0, 1]);
  const writtenCells = visibleTileOutput.flatMap((row, i) => row.flatMap((value, j) =>
    value === null ? [] : [[i, j] as Cell],
  ));
  const currentTile = cellsFor(rowStart, columnStart, [0, 1], [0, 1]);
  const currentOutputCells = mode === 'tile' && phase === 4 ? currentTile : [];
  const priorWrittenCells = writtenCells.filter(([i, j]) => !currentOutputCells.some(([r, c]) => r === i && c === j));
  const stage = mode === 'tile'
    ? `${['左上', '右上', '左下', '右下'][tile]} tile · ${phase < 4 ? `K=${k + 1} / 4` : '加偏置并写回'}`
    : `逐格计算 Y${scalarRow + 1}${scalarColumn + 1} · ${output + 1} / 16`;
  const explanation = phase < 4
    ? `K=${k + 1}：A 的两个行值分别供两个列输出复用，X 的两个列值分别供两个行输出复用。形成四个乘积，分别加进四个寄存器累加器。`
    : `四个点积已经完成。按输出行加入偏置 [${matrixBias[rowStart]}, ${matrixBias[rowStart + 1]}]，再把 2×2 结果写回 Y。`;

  useEffect(() => {
    if (!playing) return undefined;
    const timer = window.setTimeout(() => {
      if (mode === 'tile') {
        if (step >= 19) setPlaying(false);
        else setStep(step + 1);
      } else if (output >= 15) {
        setPlaying(false);
      } else {
        setOutput(output + 1);
      }
    }, 1450);
    return () => window.clearTimeout(timer);
  }, [playing, mode, step, output]);

  const reset = () => {
    setPlaying(false);
    setStep(0);
    setOutput(0);
  };
  const selectMode = (value: 'scalar' | 'tile') => {
    setPlaying(false);
    setMode(value);
  };
  const source = (id: string, label: string) => onSegment && (
    <button className="ml-cite" onClick={() => onSegment(id)}>{label} ↗</button>
  );

  return (
    <section className="matmul-lab" aria-label="4×4 矩阵乘法分块交互实验">
      <header className="ml-head">
        <div>
          <small>原片 4×4 示例 · 数据经画面抽查</small>
          <h3>相同的乘加，为什么 2×2 分块少搬数据？</h3>
        </div>
        <button
          className="ml-play"
          aria-pressed={playing}
          onClick={() => {
            if (!playing && ((mode === 'tile' && step === 19) || (mode === 'scalar' && output === 15))) reset();
            setPlaying(value => !value);
          }}
        >
          {playing ? <Pause size={15} /> : <Play size={15} />}
          <span>{playing ? '暂停' : '自动播放'}</span>
        </button>
      </header>

      <div className="ml-modes">
        <button aria-pressed={mode === 'scalar'} onClick={() => selectMode('scalar')}>逐格计算</button>
        <button aria-pressed={mode === 'tile'} onClick={() => selectMode('tile')}>2×2 分块复用</button>
        <span>两种方式使用同一组输入并得到同一输出</span>
      </div>

      {mode === 'scalar' ? (
        <>
          <div className="ml-scalar-stage">
            <div className="ml-source ml-scalar-a">
              <h4>A · 读取一整行</h4>
              <Matrix
                values={matrixA}
                label="矩阵 A；高亮当前输出读取的一行"
                activeCells={matrixA[scalarRow].map((_, j) => [scalarRow, j] as Cell)}
              />
            </div>
            <div className="ml-source ml-scalar-x">
              <h4>X · 读取一整列</h4>
              <Matrix
                values={matrixX}
                label="矩阵 X；高亮当前输出读取的一列"
                activeCells={matrixX.map((_, i) => [i, scalarColumn] as Cell)}
              />
            </div>
            <div className="ml-vector ml-scalar-b">
              <h4>b · 行偏置</h4>
              {matrixBias.map((value, i) => <b className={i === scalarRow ? 'selected' : ''} key={i}>{value}</b>)}
            </div>
            <div className="ml-source ml-scalar-y">
              <h4>Y · 已写回结果</h4>
              <Matrix
                values={visibleScalarOutput}
                label="矩阵 Y；只显示已计算并写回的结果"
                doneCells={visibleScalarOutput.flatMap((row, i) => row.flatMap((value, j) =>
                  value !== null && i * 4 + j < output ? [[i, j] as Cell] : [],
                ))}
                markCells={[[scalarRow, scalarColumn]]}
              />
            </div>
          </div>
          <div className="ml-stage-label">
            <strong aria-live="polite">{stage}</strong>
            <code>{scalarFormula}</code>
            <span>每个输出读取 A 的一行、X 的一列和一个偏置，然后写回一个结果。</span>
          </div>
          <label className="ml-range">
            计算进度 {output + 1} / 16
            <input
              aria-label="选择逐格计算进度"
              type="range"
              min="0"
              max="15"
              value={output}
              onChange={event => { setPlaying(false); setOutput(Number(event.target.value)); }}
            />
          </label>
          <div className="ml-counters" aria-live="polite">
            <b>乘加 FLOPs<i>{counts.flops} / 128</i></b>
            <b>输入操作数<i>{counts.operands} / 128</i></b>
            <b>偏置读取<i>{counts.bias} / 16</i></b>
            <b>输出写回<i>{counts.writes} / 16</i></b>
            <strong>累计搬运 {counts.total} / 160 words</strong>
          </div>
        </>
      ) : (
        <>
          <div className="ml-steps" aria-label="选择输出 tile 和计算步骤">
            <div className="ml-tile-picks" aria-label="输出 tile">
              {['左上', '右上', '左下', '右下'].map((name, i) => (
                <button key={name} aria-pressed={tile === i} onClick={() => { setPlaying(false); setStep(i * 5 + phase); }}>
                  <b>{name}</b><small>输出 tile</small>
                </button>
              ))}
            </div>
            <div className="ml-k-picks" aria-label="K 累加与写回">
              {['K=1', 'K=2', 'K=3', 'K=4', '加偏置并写回'].map((name, i) => (
                <button key={name} aria-pressed={phase === i} onClick={() => { setPlaying(false); setStep(tile * 5 + i); }}>
                  <b>{name}</b><small>{i < 4 ? '形成 4 个乘积并累加' : '写回 4 个结果'}</small>
                </button>
              ))}
            </div>
          </div>

          <div className="ml-teaching-note">
            便于逐项观察，本演示把原片的 K=1–2 与 K=3–4 两次 2×2 子块计算拆成单个 K 切片。累计搬运仍按原片口径记账。
          </div>

          <div className="ml-tile-stage">
            <div className="ml-source ml-tile-a">
              <h4>A · HBM</h4>
              <Matrix values={matrixA} label="矩阵 A；高亮本步读取的两个元素" activeCells={aCells} />
              <small>{phase < 4 ? `读取 A[${rowStart + 1}:${rowStart + 2}, ${k + 1}] = [${aSlice.join(', ')}]ᵀ` : '本 tile 已依次读取的 A 元素'}</small>
            </div>
            <div className="ml-source ml-tile-x">
              <h4>X · HBM</h4>
              <Matrix values={matrixX} label="矩阵 X；高亮本步读取的两个元素" activeCells={xCells} />
              <small>{phase < 4 ? `读取 X[${k + 1}, ${columnStart + 1}:${columnStart + 2}] = [${xSlice.join(', ')}]` : '本 tile 已依次读取的 X 元素'}</small>
            </div>
            <div className="ml-register ml-tile-register">
              <h4>寄存器 · 部分和</h4>
              <Matrix values={partial} label="当前 2×2 tile 的寄存器部分和" />
            </div>
            <div className="ml-source ml-tile-y">
              <h4>Y · 写回结果</h4>
              <Matrix
                values={visibleTileOutput}
                label="矩阵 Y；当前 tile 仅在写回步骤显示结果"
                doneCells={priorWrittenCells}
                markCells={currentOutputCells}
              />
            </div>
            <div className="ml-dataflow" aria-live="polite">
              {phase < 4 ? (
                <>
                  <div className="ml-vector-chip ml-a-slice"><b>A 切片</b><span>[{aSlice.join(', ')}]ᵀ</span></div>
                  <b className="ml-op ml-multiply" aria-hidden="true">×</b>
                  <div className="ml-vector-chip ml-x-slice"><b>X 切片</b><span>[{xSlice.join(', ')}]</span></div>
                  <b className="ml-op ml-transfer" aria-hidden="true">→</b>
                  <div className="ml-product">
                    <b>本步四个乘积 · K={k + 1}</b>
                    <div>{products.map((row, i) => row.map((value, j) => (
                      <span key={`${i}:${j}`}>{aSlice[i]}×{xSlice[j]} = {value}</span>
                    )))}</div>
                  </div>
                  <b className="ml-op ml-accum-arrow" aria-hidden="true">+</b>
                  <div className="ml-accum">
                    <b>寄存器累加</b>
                    <code>[{before.flat().join(', ')}] + [{products.flat().join(', ')}] → [{partial.flat().join(', ')}]</code>
                  </div>
                </>
              ) : (
                <>
                  <div className="ml-vector-chip ml-a-slice"><b>点积部分和</b><span>[{partial.flat().join(', ')}]</span></div>
                  <b className="ml-op ml-multiply" aria-hidden="true">+</b>
                  <div className="ml-vector-chip ml-x-slice"><b>行偏置 b</b><span>[{matrixBias[rowStart]}, {matrixBias[rowStart + 1]}]ᵀ</span></div>
                  <b className="ml-op ml-transfer" aria-hidden="true">→</b>
                  <div className="ml-product">
                    <b>加偏置后的四个输出</b>
                    <div>{resultTile.map((row, i) => row.map((value, j) => (
                      <span key={`${i}:${j}`}>{partial[i][j]} + {matrixBias[rowStart + i]} = {value}</span>
                    )))}</div>
                  </div>
                  <b className="ml-op ml-accum-arrow" aria-hidden="true">→</b>
                  <div className="ml-accum"><b>写回 Y 的 2×2 区域</b><code>[{resultTile.flat().join(', ')}]</code></div>
                </>
              )}
            </div>
          </div>

          <div className="ml-stage-label">
            <strong aria-live="polite">{stage}</strong>
            <span>{explanation}</span>
            <code>{phase < 4
              ? `旧部分和 [${before.flat().join(', ')}] + 本步乘积 [${products.flat().join(', ')}] = 新部分和 [${partial.flat().join(', ')}]`
              : `按输出行加偏置后：[${resultTile.flat().join(', ')}]`}</code>
          </div>

          <div className="ml-controls">
            <button aria-label="重置矩阵演示" onClick={reset}><RotateCcw size={15} />重置</button>
            <button aria-label="矩阵演示上一步" disabled={step === 0} onClick={() => { setPlaying(false); setStep(value => value - 1); }}>
              <ArrowLeft size={15} />上一步
            </button>
            <button aria-label="矩阵演示下一步" disabled={step === 19} onClick={() => { setPlaying(false); setStep(value => value + 1); }}>
              下一步<ArrowRight size={15} />
            </button>
          </div>

          <div className="ml-counters" aria-live="polite">
            <b>乘加 FLOPs<i>{counts.flops} / 128</i></b>
            <b>输入操作数<i>{counts.operands} / 64</i></b>
            <b>偏置读取<i>{counts.bias} / 8</i></b>
            <b>输出写回<i>{counts.writes} / 16</i></b>
            <strong>累计搬运 {counts.total} / 88 words</strong>
          </div>
        </>
      )}

      <div className="ml-compare">
        <div><b>逐格计算</b><span>128 输入读取 + 16 偏置读取 + 16 次写回 = <strong>160 words</strong></span></div>
        <div><b>2×2 tile 复用</b><span>64 输入读取 + 8 偏置读取 + 16 次写回 = <strong>88 words</strong></span></div>
      </div>

      <div className="ml-memory">
        <button aria-expanded={hierarchy} onClick={() => setHierarchy(value => !value)}>
          {hierarchy ? '收起' : '展开'}：真实 GPU 还会经过哪些存储层级？
        </button>
        {hierarchy && (
          <div className="ml-memory-detail">
            <div><b>本例</b><span>HBM 读取 A、X 和偏置 → 寄存器暂存部分和</span></div>
            <div><b>真实 GPU</b><span>L2、Shared Memory、寄存器等层级按架构和内核参与搬运与复用</span></div>
          </div>
        )}
        <small>4×4 算例只演示 HBM 取数与寄存器累加，不模拟特定 GPU 的布局、调度或性能。</small>
      </div>

      <footer className="ml-foot">
        <p>矩阵、偏置和 160→88 words 账本沿用原片。逐 K 步骤是为教学展开的演算，不代表 GPU 实测。</p>
        <p>{source('s0190', '08:03 逐格算出 79')}　{source('s0218', '09:49 搬入子块')}　{source('s0245', '11:13 160 → 88')}</p>
      </footer>
    </section>
  );
}
