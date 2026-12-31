"""Strict provider schemas and a small local validator for their exact subset.

Every object forbids extra fields and requires every declared property. Evidence
identity and verbatim quotes are checked in notes_support before timestamps are
looked up from source segments. A schema alone cannot establish factual support.
"""
from copy import deepcopy

from .notes_support import CLAIM_KINDS, SECTION_KINDS
from .experiments import OPERATORS


def _object(properties):
    return {'type': 'object', 'properties': properties, 'required': list(properties), 'additionalProperties': False}


def _array(items, minimum=0, maximum=None):
    value = {'type': 'array', 'items': items, 'minItems': minimum}
    if maximum is not None:
        value['maxItems'] = maximum
    return value


_STRING = {'type': 'string'}
_GRAPH_LABEL = {'type': 'string', 'maxLength': 80}
_EDGE_LABEL = {'type': 'string', 'maxLength': 70}
_CLAIM_KIND = {'type': 'string', 'enum': sorted(CLAIM_KINDS)}
_NODE_SHAPE = {'type': 'string', 'enum': ['process', 'decision', 'start_end', 'end']}
_EVIDENCE = _object({'segment_id': _STRING, 'quote': _STRING})
_CLAIM = _object({'claim_id': _STRING, 'text': _STRING, 'kind': _CLAIM_KIND, 'segment_ids': _array(_STRING), 'evidence': _array(_EVIDENCE)})
_SECTION = _object({'heading': _STRING, 'kind': {'type': 'string', 'enum': sorted(SECTION_KINDS)}, 'claims': _array(_CLAIM, 1, 150)})
_QUESTION = _object({'question': _STRING, 'answer': _STRING, 'segment_ids': _array(_STRING)})
BODY_SCHEMA = _object({'title': _STRING, 'summary': _STRING, 'sections': _array(_SECTION, 1, 30), 'questions': _array(_QUESTION, 2, 5), 'limitations': _array(_STRING, 1, 50), 'tags': _array(_STRING, 0, 30), 'diagram_specs': _array(_object({}), 0, 0)})

_EDITORIAL_SECTION = _object({
    'heading': _STRING,
    'kind': {'type': 'string', 'enum': sorted(SECTION_KINDS)},
    'claim_ids': _array(_STRING, 1, 150),
})
EDITORIAL_SCHEMA = _object({
    'sections': _array(_EDITORIAL_SECTION, 1, 2000),
    'summary_claim_ids': _array(_STRING, 1, 4),
})

_NODE = _object({'id': _STRING, 'label': _GRAPH_LABEL, 'kind': _CLAIM_KIND, 'claim_refs': _array(_STRING, 1), 'shape': _NODE_SHAPE})
_EDGE = _object({'from': _STRING, 'to': _STRING, 'label': _EDGE_LABEL})
_GROUP = _object({'id': _STRING, 'label': _GRAPH_LABEL, 'node_ids': _array(_STRING, 2)})
_STEP = _object({'node_id': _STRING, 'action': _STRING, 'data': _STRING})
_LAB = _object({'op': {'type': 'string', 'enum': list(OPERATORS)}, 'claim_id': _STRING,
                'inputs': _array({'type': 'string', 'maxLength': 16}, 1, 5),
                'expected': {'type': 'string', 'maxLength': 16}})


def schema_for(kind='body'):
    if kind == 'body':
        return deepcopy(BODY_SCHEMA)
    if kind == 'editorial':
        return deepcopy(EDITORIAL_SCHEMA)
    if kind not in ('mindmap', 'structure', 'process'):
        raise ValueError('Unsupported generation schema')
    node_limit = 40 if kind == 'mindmap' else 16
    edge_limit = 39 if kind == 'mindmap' else 32
    properties = {
        'kind': {'type': 'string', 'enum': [kind]},
        'title': _STRING,
        'nodes': _array(_NODE, 2, node_limit),
        'edges': _array(_EDGE, 1, edge_limit),
    }
    if kind in ('structure', 'process'):
        properties['groups'] = _array(_GROUP, 1 if kind == 'structure' else 0)
    if kind == 'process':
        properties.update(example=_STRING, steps=_array(_STEP, 2, 10), experiments=_array(_LAB, 0, 3))
    # reason is empty on success. Empty specs plus a reason is a transparent
    # missing-evidence outcome, handled without discarding the body.
    return deepcopy(_object({'diagram_specs': _array(_object(properties), 0, 1), 'reason': _STRING}))


def output_format(kind='body'):
    return {'type': 'json_schema', 'name': 'edgenote_' + kind, 'strict': True, 'schema': schema_for(kind)}


def validate_structured_output(value, kind='body'):
    """Validate only the schema subset we generate; never coerce any value."""
    schema_value = value
    if kind == 'process' and isinstance(value, dict) and isinstance(value.get('diagram_specs'), list):
        # Older providers omit this optional enrichment. Validate the graph independently.
        schema_value = deepcopy(value)
        for spec in schema_value['diagram_specs']:
            if isinstance(spec, dict):
                spec.setdefault('experiments', [])
    # Older checkpoints and compatible providers may still return timestamps.
    # Treat them as legacy metadata. The source segment remains authoritative.
    if kind == 'body' and isinstance(value, dict):
        sections = value.get('sections', []) if isinstance(value.get('sections'), list) else []
        has_legacy_times = False
        for section in sections:
            if not isinstance(section, dict) or not isinstance(section.get('claims'), list):
                continue
            for claim in section['claims']:
                if not isinstance(claim, dict) or not isinstance(claim.get('evidence'), list):
                    continue
                for evidence in claim['evidence']:
                    if isinstance(evidence, dict) and ('start_ms' in evidence or 'end_ms' in evidence):
                        has_legacy_times = True
        if has_legacy_times:
            schema_value = deepcopy(value)
        for section in schema_value.get('sections', []) if isinstance(schema_value.get('sections'), list) else []:
            for claim in section.get('claims', []) if isinstance(section, dict) and isinstance(section.get('claims'), list) else []:
                for evidence in claim.get('evidence', []) if isinstance(claim, dict) and isinstance(claim.get('evidence'), list) else []:
                    if isinstance(evidence, dict):
                        evidence.pop('start_ms', None)
                        evidence.pop('end_ms', None)
    def visit(item, schema, path):
        expected = schema['type']
        valid = {'object': isinstance(item, dict), 'array': isinstance(item, list), 'string': isinstance(item, str), 'integer': type(item) is int}[expected]
        if not valid:
            raise ValueError(f'{path} 必须符合 JSON Schema 的 {expected} 类型')
        if 'enum' in schema and item not in schema['enum']:
            raise ValueError(f'{path} 必须使用 JSON Schema 中的一个实际枚举值，不能使用枚举列表或组合字符串')
        if expected == 'object':
            properties = schema['properties']
            missing = [key for key in schema['required'] if key not in item]
            if missing:
                if kind == 'body' and 'kind' in missing and path.startswith('output.sections[') and '.claims' not in path:
                    raise ValueError(f'{path} 缺少 JSON Schema 必填字段 section.kind，请使用本节真实的语义类型')
                raise ValueError(f'{path} 缺少 JSON Schema 必填字段：{", ".join(missing)}')
            if any(key not in properties for key in item):
                raise ValueError(f'{path} 包含 JSON Schema 不允许的额外字段')
            for key, child in properties.items():
                visit(item[key], child, path + '.' + key)
        elif expected == 'array':
            if len(item) < schema.get('minItems', 0) or len(item) > schema.get('maxItems', 1_000_000):
                raise ValueError(f'{path} 数量超出 JSON Schema 范围')
            for index, child in enumerate(item):
                visit(child, schema['items'], f'{path}[{index}]')
    visit(schema_value, schema_for(kind), 'output')
    return value
