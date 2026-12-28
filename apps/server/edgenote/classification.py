"""Conservative local topic suggestions; labels are editable knowledge metadata."""

_TOPICS = {
    '技术与工具': ('cpu', 'gpu', 'npu', 'cuda', '程序', '编程', '计算机', '处理器', '软件', '代码', '机器学习', '神经网络', '数据库', '并行计算'),
    '思维与学习': ('学习方法', '检索练习', '间隔复习', '记忆', '学习策略', '思维', '复盘', '认知'),
    '运动与健康': ('训练', '健身', '营养', '健康', '医学', '肌肉', '睡眠', '运动'),
    '科学与科普': ('物理', '化学', '生物', '天文', '力学', '量子', '数学', '科学', '实验'),
    '书籍与人文': ('历史', '哲学', '文学', '读书', '人文', '考古', '艺术'),
    '生活与实践': ('烹饪', '做饭', '收纳', '生活技巧', '家务', '种植'),
}


def suggest_topic(title, tags):
    content = (str(title) + ' ' + ' '.join(map(str, tags or []))).casefold()
    scores = {topic: sum(term.casefold() in content for term in terms) for topic, terms in _TOPICS.items()}
    maximum = max(scores.values(), default=0)
    winners = [topic for topic, score in scores.items() if score == maximum]
    return winners[0] if maximum and len(winners) == 1 else '待分类'
