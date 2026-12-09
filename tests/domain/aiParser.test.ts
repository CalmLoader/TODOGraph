import { describe, expect, it } from 'vitest';
import {
  parseBreakdownSubtasksResponse,
  parseGeneratedTasksResponse
} from '../../src/domain/aiParser';

describe('AI response parser', () => {
  it('parses plain JSON major tasks and filters blank or duplicate entries', () => {
    const raw = JSON.stringify({
      majorTasks: [
        {
          title: '  准备发布会  ',
          subtasks: ['预订场地', '  ', '预订场地', '确认嘉宾名单']
        },
        {
          title: '   ',
          subtasks: ['should drop']
        },
        {
          title: '物料设计',
          subtasks: [{ title: '制作海报', subtasks: ['ignored 3rd level'] }]
        }
      ]
    });

    const result = parseGeneratedTasksResponse(raw);
    expect(result).toEqual({
      ok: true,
      data: [
        { title: '准备发布会', subtasks: ['预订场地', '确认嘉宾名单'] },
        { title: '物料设计', subtasks: ['制作海报'] }
      ]
    });
  });

  it('extracts JSON wrapped inside markdown code fences', () => {
    const raw = [
      '以下是拆解结果：',
      '```json',
      '{"majorTasks":[{"title":"上线准备","subtasks":["压测","灰度发布"]}]}',
      '```'
    ].join('\n');

    const result = parseGeneratedTasksResponse(raw);
    expect(result).toEqual({
      ok: true,
      data: [{ title: '上线准备', subtasks: ['压测', '灰度发布'] }]
    });
  });

  it('returns invalid_response error on malformed or non-task output', () => {
    const badJson = parseGeneratedTasksResponse('not json at all');
    expect(badJson.ok).toBe(false);
    if (!badJson.ok) expect(badJson.code).toBe('invalid_response');

    const emptyTasks = parseGeneratedTasksResponse('{"majorTasks": []}');
    expect(emptyTasks.ok).toBe(false);
    if (!emptyTasks.ok) expect(emptyTasks.code).toBe('invalid_response');
  });

  it('parses breakdown subtasks and filters duplicates against existing subtasks', () => {
    const raw = '```json\n{"subtasks": ["编写单元测试", "补充文档", "  ", "补充文档"]}\n```';
    const result = parseBreakdownSubtasksResponse(raw, ['编写单元测试']);
    expect(result).toEqual({
      ok: true,
      data: ['补充文档']
    });
  });
});
