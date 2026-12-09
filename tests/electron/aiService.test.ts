import { describe, expect, it, vi } from 'vitest';
import { AiService } from '../../electron/aiService';

describe('AiService', () => {
  it('returns missing_config without calling fetch when baseUrl or model is empty', async () => {
    const fetchMock = vi.fn();
    const service = new AiService({ fetchFn: fetchMock as unknown as typeof fetch });

    const res = await service.generateTasks(
      { baseUrl: '', apiKey: 'sk-test', model: 'deepseek-chat' },
      { prompt: '准备一场分享' }
    );

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe('missing_config');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('calls OpenAI-compatible endpoint with Bearer auth and parses generated tasks', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content:
                '```json\n{"majorTasks":[{"title":"前期调研","subtasks":["访谈用户","整理需求"]}]}\n```'
            }
          }
        ]
      })
    });

    const service = new AiService({ fetchFn: fetchMock as unknown as typeof fetch });
    const res = await service.generateTasks(
      { baseUrl: 'https://api.example.com/v1/', apiKey: 'sk-123', model: 'gpt-4o-mini' },
      { prompt: '上线新功能' }
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = fetchMock.mock.calls[0];
    expect(calledUrl).toBe('https://api.example.com/v1/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-123');
    expect(res).toEqual({
      ok: true,
      data: [{ title: '前期调研', subtasks: ['访谈用户', '整理需求'] }]
    });
  });

  it('omits Authorization header for local endpoints when apiKey is empty and breaks down subtasks', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({ subtasks: ['已有项', '配置监控', '演练回滚'] })
            }
          }
        ]
      })
    });

    const service = new AiService({ fetchFn: fetchMock as unknown as typeof fetch });
    const res = await service.breakdownMajorTask(
      { baseUrl: 'http://localhost:11434/v1', apiKey: '', model: 'qwen2.5' },
      { majorTaskTitle: '发布准备', existingSubtasks: ['已有项'] }
    );

    const [, init] = fetchMock.mock.calls[0];
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
    expect(res).toEqual({
      ok: true,
      data: ['配置监控', '演练回滚']
    });
  });

  it('maps HTTP errors and network timeouts to typed AI error codes', async () => {
    const authFailFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      text: async () => JSON.stringify({ error: { message: 'Invalid API key' } })
    });
    const service1 = new AiService({ fetchFn: authFailFetch as unknown as typeof fetch });
    const authRes = await service1.generateTasks(
      { baseUrl: 'https://api.example.com/v1', apiKey: 'bad', model: 'm' },
      { prompt: 'test' }
    );
    expect(authRes.ok).toBe(false);
    if (!authRes.ok) {
      expect(authRes.code).toBe('http_error');
      expect(authRes.status).toBe(401);
      expect(authRes.message).toContain('Invalid API key');
    }

    const abortError = new Error('The operation was aborted');
    abortError.name = 'AbortError';
    const timeoutFetch = vi.fn().mockRejectedValue(abortError);
    const service2 = new AiService({
      fetchFn: timeoutFetch as unknown as typeof fetch,
      timeoutMs: 5000
    });
    const netRes = await service2.generateTasks(
      { baseUrl: 'https://api.example.com/v1', apiKey: 'k', model: 'm' },
      { prompt: 'test' }
    );
    expect(netRes.ok).toBe(false);
    if (!netRes.ok) {
      expect(netRes.code).toBe('network_error');
      expect(netRes.message).toContain('超时');
    }
  });
});
