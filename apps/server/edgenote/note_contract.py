"""The model-independent instructions, schema and revision for each request."""
import hashlib

from .notes_schema import schema_for
from .notes_support import DIAGRAM_SYSTEM_PROMPT, EDITORIAL_PROMPT, SYSTEM_PROMPT, compact_json


VERSION = '2.1'
INSTRUCTIONS = {
    'body': (
        '生成{depth}深度完整知识详解，这是连续字幕第{index}/{count}批。只处理已给片段。'
        '按材料选择讲解路线，保留实质概念、论证、条件、反例和分歧。'
        '同一个原例跨批出现时，保留本批有依据的阶段、对象和中间值。'
        '不要把本批尚未涉及的内容写成全片缺陷。'
        'quick保留核心因果或论证、原例关键一步与边界，standard展开关键变化，deep保留各步依据、对照和反例。'
        '有结论时写入conclusion节。自测2—5题，首题优先检查本段最容易出错的一步。diagram_specs必须为空。'
    ),
    'editorial': (
        '依据已校验章节与主张组织阅读顺序。每条claim_id恰好一次，同一主题的解释与实例相邻。'
        '按输入提供的摘要候选与首尾批次要求选取开篇主张。只返回分组、顺序和引用。'
    ),
    'mindmap': '生成一张全篇知识总览。根写简短主题，分支写关键问题，叶子给出有依据的例子、条件或结论。避免重复父节点。',
    'structure': '画出组成、组内关系与跨组接口，沿一条明确的数据或控制通路核对方向。仅有名称时声明证据不足。',
    'process': (
        '追踪同一实例。每步data按“输入：旧状态 运算：规则或动作 输出：新状态”填写。'
        '保留单位及对照条件，注意区分先后、互斥、并行、回流。若为操作决策，沿实际记录走一条路径，'
        '图中保留有证据的其他出口。不得把不同记录拼成一个执行序列。'
    ),
}


def stage_contract(stage):
    """No settings, source data or secrets belong in the portable contract."""
    prompt = {'body': SYSTEM_PROMPT, 'editorial': EDITORIAL_PROMPT}.get(stage, DIAGRAM_SYSTEM_PROMPT)
    return dict(version=VERSION, stage=stage, system=prompt, instruction=INSTRUCTIONS[stage],
                schema=schema_for(stage))


def revision(stage):
    raw = compact_json(stage_contract(stage)).encode('utf-8')
    return hashlib.sha256(raw).hexdigest()[:16]
