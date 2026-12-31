"""Small, closed set of teaching operations. No model-provided code or expressions."""
import math
import re
from collections import Counter

OPERATORS = ('pair_merge.v1', 'independent_trials.v1', 'q_update.v1', 'threshold_ge.v1',
             'rope_shift.v1', 'kv_groups.v1', 'gated_width.v1')
_SUBJECT = {
    'independent_trials.v1': r'独立|independent',
    'threshold_ge.v1': r'≥|>=|大于等于|至少|at least',
    'rope_shift.v1': r'\bRoPE\b|旋转位置',
    'kv_groups.v1': r'GQA|分组查询|键值头',
    'gated_width.v1': r'(?:Swi|Ge|Re)?GLU|门控前馈',
}
_NUMBER = re.compile(r'-?(?:0|[1-9]\d{0,3})(?:\.\d{1,8})?', re.ASCII)


def _check(op, values, expected):
    if not _NUMBER.fullmatch(expected):
        return False
    if op == 'pair_merge.v1':
        if len(values) != 1 or not re.fullmatch('[a-z]{2,16}', values[0]):
            return False
        seq = values[0]
        pairs = Counter(seq[i:i+2] for i in range(len(seq)-1))
        pair = pairs.most_common(1)[0][0]  # First occurrence breaks ties.
        return len(seq) - seq.count(pair) == float(expected)
    if not all(_NUMBER.fullmatch(x) for x in values):
        return False
    if op == 'threshold_ge.v1' and len(values) == 2:
        return all(v.isdigit() for v in values) and expected == str(int(int(values[0]) >= int(values[1])))
    if op == 'rope_shift.v1' and len(values) == 4:
        i, j, k, l = map(float, values)
        return (all(v.isdigit() for v in values) and 0 <= i < j <= 32 and 0 <= k < l <= 32
                and i != k and j-i == l-k == float(expected))
    if op == 'kv_groups.v1' and len(values) == 2:
        heads, groups = map(float, values)
        if not all(v.isdigit() for v in values) or not (1 <= groups <= heads <= 32 and heads % groups == 0):
            return False
        result = groups / heads
    elif op == 'gated_width.v1' and len(values) == 3:
        if values[:2] != ['2', '3'] or not 1 <= float(values[2]) <= 8:
            return False
        result = 2 * float(values[2]) / 3
    elif op == 'independent_trials.v1' and len(values) == 3:
        p, a, b = map(float, values)
        if not (0 <= p <= 1 and a.is_integer() and b.is_integer() and 1 <= a < b <= 12):
            return False
        result = 1 - (1 - p) ** int(b)
    elif op == 'q_update.v1' and len(values) == 5:
        old, reward, future, alpha, gamma = map(float, values)
        if not (0 <= alpha <= 1 and 0 <= gamma <= 1):
            return False
        result = old + alpha * (reward + gamma * future - old)
    else:
        return False
    return math.isclose(result, float(expected), rel_tol=0, abs_tol=1e-7)


def verified_experiments(items, sections):
    """Keep the first supported experiment per operator. A bad extra never costs a figure."""
    if not isinstance(items, list):
        return []
    claims = {c['claim_id']: c for s in sections for c in s.get('claims', [])}
    approved = {}
    for item in items[:3]:
        if not isinstance(item, dict) or set(item) != {'op', 'inputs', 'expected', 'claim_id'}:
            continue
        op, values, expected, ref = (item[k] for k in ('op', 'inputs', 'expected', 'claim_id'))
        if op not in OPERATORS or op in approved or not isinstance(ref, str):
            continue
        claim = claims.get(ref)
        if not claim or claim.get('kind') not in ('source_claim', 'explanation', 'inference') or not claim.get('segment_ids'):
            continue
        if not isinstance(values, list) or len(values) > 5 or not all(isinstance(v, str) and 0 < len(v) <= 16 for v in [*values, expected]):
            continue
        text = claim['text'].replace('−', '-')
        if any(not re.search(r'(?<![a-zA-Z0-9.\-])' + re.escape(v) + r'(?![a-zA-Z0-9%％]|\.\d)', text) for v in values):
            continue
        if op in _SUBJECT and not re.search(_SUBJECT[op], text, re.I):
            continue
        if _check(op, values, expected):
            approved[op] = item
    return list(approved.values())
