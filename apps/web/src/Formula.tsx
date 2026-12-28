import katex from 'katex';

// Only exact transcriptions are typeset. A changed equation stays visible as written.
const equations = new Map<string,string>([
  ['d_head = 4096 / 32 = 128',String.raw`d_{\text{head}}=\frac{4096}{32}=128`],
  ['S = QK^T / sqrt(d) + M',String.raw`S=\frac{QK^\top}{\sqrt{d}}+M`],
  ['P = Softmax(S, 按行)',String.raw`P=\operatorname{softmax}_{\text{按行}}(S)`],
  ['O = P x V','O=PV'],
  ['s_ij = dot(q_i, k_j) / sqrt(d) + M_ij',String.raw`s_{ij}=\frac{q_i\cdot k_j}{\sqrt d}+M_{ij}`],
  ['o_i = sum_j(p_ij x v_j)',String.raw`o_i=\sum_j p_{ij}v_j`],
  ['p_ij = exp(s_ij) / sum_t exp(s_it)',String.raw`p_{ij}=\frac{e^{s_{ij}}}{\sum_t e^{s_{it}}}`],
  ['o_i = [sum_j exp(s_ij) x v_j] / [sum_j exp(s_ij)]',String.raw`o_i=\frac{\sum_j e^{s_{ij}}v_j}{\sum_j e^{s_{ij}}}`],
  ['exp(s_ij-m) / sum_t exp(s_it-m) = exp(s_ij) / sum_t exp(s_it)',String.raw`\frac{e^{s_{ij}-m}}{\sum_t e^{s_{it}-m}}=\frac{e^{s_{ij}}}{\sum_t e^{s_{it}}}`],
  ['m_B = max_j(x_j)',String.raw`m_B=\max_j x_j`],
  ['l_B = sum_j exp(x_j-m_B)',String.raw`\ell_B=\sum_j e^{x_j-m_B}`],
  ['u_B = sum_j exp(x_j-m_B) x v_j',String.raw`u_B=\sum_j e^{x_j-m_B}v_j`],
  ['m_new = max(m, m_B)',String.raw`m_{\rm new}=\max(m,m_B)`],
  ['alpha = exp(m-m_new)',String.raw`\alpha=e^{m-m_{\rm new}}`],
  ['beta = exp(m_B-m_new)',String.raw`\beta=e^{m_B-m_{\rm new}}`],
  ['l_new = alpha*l + beta*l_B',String.raw`\ell_{\rm new}=\alpha\ell+\beta\ell_B`],
  ['u_new = alpha*u + beta*u_B',String.raw`u_{\rm new}=\alpha u+\beta u_B`],
  ['After all blocks: o_i = u_new/l_new',String.raw`\text{全部块完成后}\quad o_i=\frac{u_{\rm new}}{\ell_{\rm new}}`],
  ['o = u/l = 10.375/1.875 = 83/15 ~= 5.5333',String.raw`o=\frac{u}{\ell}=\frac{10.375}{1.875}=\frac{83}{15}\approx5.5333`],
]);

export function displayFormula(text:string,transcribed=false) {
  const lines=transcribed ? text.split(/\r?\n/).map(s=>equations.get(s.trim())) : [text];
  if (text.length>3000 || lines.some(line=>!line)) return null;
  try {
    const markup=lines.map(line=>katex.renderToString(line!,{
      trust:false, maxSize:15, maxExpand:500, displayMode:true, output:'mathml',
    })).join('');
    return <div className="math-display" title={text} dangerouslySetInnerHTML={{__html:markup}}/>;
  } catch { return null; }
}
