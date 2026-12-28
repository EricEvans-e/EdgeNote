from edgenote.classification import suggest_topic


def test_suggests_knowledge_topic_from_specific_terms():
    assert suggest_topic('CPU、GPU、NPU 的任务分工', ['并行计算', '处理器']) == '技术与工具'
    assert suggest_topic('检索练习与间隔复习', ['学习方法']) == '思维与学习'
    assert suggest_topic('牛顿力学', ['物理']) == '科学与科普'


def test_insufficient_content_remains_unclassified():
    assert suggest_topic('视频笔记', []) == '待分类'
