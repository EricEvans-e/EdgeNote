"""The model-independent instructions, schema and revision for each request."""
import hashlib

from .notes_schema import schema_for
from .notes_support import DIAGRAM_SYSTEM_PROMPT, EDITORIAL_PROMPT, SYSTEM_PROMPT, compact_json


VERSION = '2.3'
INSTRUCTIONS = {
    'body': (
        '生成{depth}深度完整知识详解，这是连续字幕第{index}/{count}批。只处理已给片段。'
        '按材料选择讲解路线，保留实质概念、论证、条件、反例和分歧。'
        '同一个原例跨批出现时，保留本批有依据的阶段、对象和中间值。'
        '先识别能跟随的对象，再说明读入、变化原因、写回和可观测差异。一个可复算的动作尽量在同一条主张中保留全部输入、单位、前提和结果。'
        '同一个实例固定对象名和符号。精确数值、几何关系、系统读写用可验证的数据表达；真实画面与教学假设分开。'
        '优先保留能改变一个条件的对照。没有数值就用具体状态，不猜数；独立性、终止条件、并列规则等前提必须可追溯。'
        '不要把本批尚未涉及的内容写成全片缺陷。'
        'quick保留核心因果或论证、原例关键一步与边界，standard展开关键变化，deep保留各步依据、对照和反例。'
        '有结论时写入conclusion节。自测2—5题，首题优先检查本段最容易出错的一步。diagram_specs必须为空。'
    ),
    'editorial': (
        '依据已校验章节与主张组织阅读顺序。每条claim_id恰好一次，同一主题的解释与实例相邻。'
        '把贯穿实例的相邻状态按真实依赖排序。问题引出机制，机制落在实例，反例与适用边界紧跟其后。保持分支相互独立。'
        '按输入提供的摘要候选与首尾批次要求选取开篇主张。只返回分组、顺序和引用。'
    ),
    'mindmap': '生成一张全篇知识总览。根写简短主题，分支写关键问题，叶子给出有依据的例子、条件或结论。分支首个引用指向最适合开始阅读的章节，避免重复父节点。',
    'structure': '画出组成、组内关系与跨组接口，沿一条明确的数据或控制通路核对方向。标明对象从哪里读、写到哪里、什么状态被复用。仅有名称时声明证据不足。',
    'process': (
        '追踪同一实例。每步data按“输入：旧状态 运算：规则或动作 输出：新状态”填写。'
        '保留单位及对照条件，注意区分先后、互斥、并行、回流。若为操作决策，沿实际记录走一条路径，'
        '图中保留有证据的其他出口。不得把不同记录拼成一个执行序列。'
        '相邻两步传递相同状态时，输出与下步输入逐字对齐。节点名写对象，边写条件或传递的数据。'
        '将 steps 设计成可单独暂停的分镜：每步只改变一个关键状态，action 用简短动词，data 标明读写对象、保持量和变化量。'
        '保留有根据的分叉和汇合，先交代对象起点，最后一镜回到结论或边界。仅提交数据，画面样式、节奏与几何由本机组件实现。'
        '另交 experiments 数组，缺少适配的完整例子时填 []。每个运算最多一项，格式为 '
        '{"op":"运算名","claim_id":"支持所有输入的单条正文主张ID","inputs":["原值"],"expected":"校验值"}。'
        '只用有片段的 source_claim、explanation、inference。所有输入逐字取自该条 text，不得补数。'
        'pair_merge.v1：BPE 初始小写字母串 2–16 字符，输入 [原串]，最高频同票选最左，expected 为第一轮非重叠替换后长度。'
        'threshold_ge.v1：仅限明确的非负整数大于等于判断，输入 [读数,阈值]，expected 为满足时 "1"、否则 "0"。'
        'independent_trials.v1：仅限独立且同概率尝试，输入 [单次概率p,次数a,次数b]，1≤a<b≤12，expected 为 1−(1−p)^b。'
        'q_update.v1：仅限单次 Q 更新，输入 [原值,奖励,下一状态最大值,学习率,折扣]，终止时未来项须有明确的零值。'
        'expected 为 原值+学习率×(奖励+折扣×下一状态最大值−原值)。'
        'rope_shift.v1：RoPE 同移对照，输入 [原键位置i,原查询位置j,新键位置k,新查询位置l]，0至32整数，i≠k，expected 为相同正间隔 j−i=l−k。'
        'gated_width.v1：等参数门控前馈，输入 [普通矩阵数2,门控矩阵数3,原中间宽度倍数r]，1≤r≤8，expected 为 2r/3。'
        'kv_groups.v1：同条件的 GQA 缓存，输入 [查询头数H,键值组数G]，整数1≤G≤H≤32，H能整除分成G组，expected 为相对MHA缓存比例G/H。'
        '所有运算只用同一条带有明确主题、条件和输入的主张。最多3个实验；数值用十进制字符串，概率取0到1，最多8位小数，误差≤0.0000001。'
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
