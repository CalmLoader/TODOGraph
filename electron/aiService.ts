import {
  parseBreakdownSubtasksResponse,
  parseGeneratedTasksResponse
} from '../src/domain/aiParser';
import type {
  AiResult,
  AiSettings,
  BreakdownMajorTaskRequest,
  GeneratedMajorTaskProposal,
  GenerateTasksRequest
} from '../src/domain/types';

export interface AiServiceOptions {
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

function buildChatCompletionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (trimmed.endsWith('/chat/completions')) {
    return trimmed;
  }
  return `${trimmed}/chat/completions`;
}

function extractMessageContent(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return null;
  const first = choices[0] as { message?: { content?: unknown } };
  const content = first?.message?.content;

  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    const joined = content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (typeof part === 'object' && part !== null && 'text' in part) {
          const text = (part as { text?: unknown }).text;
          return typeof text === 'string' ? text : '';
        }
        return '';
      })
      .join('\n')
      .trim();
    return joined || null;
  }
  return null;
}

function extractHttpErrorDetail(bodyText: string): string {
  try {
    const parsed = JSON.parse(bodyText) as { error?: { message?: string }; message?: string };
    const msg = parsed?.error?.message || parsed?.message;
    if (typeof msg === 'string' && msg.trim()) {
      return msg.trim().slice(0, 180);
    }
  } catch {
    // Plain text fallback
  }
  return bodyText.trim().slice(0, 180);
}

export class AiService {
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: AiServiceOptions = {}) {
    this.fetchFn = options.fetchFn ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 45_000;
  }

  private async requestCompletion(
    settings: AiSettings,
    systemPrompt: string,
    userPrompt: string
  ): Promise<AiResult<string>> {
    const baseUrl = settings.baseUrl.trim();
    const model = settings.model.trim();
    const apiKey = settings.apiKey.trim();

    if (!baseUrl || !model) {
      return {
        ok: false,
        code: 'missing_config',
        message: '请先在 AI 设置中配置 API Base URL 和模型名称。'
      };
    }

    const url = buildChatCompletionsUrl(baseUrl);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json'
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.fetchFn(url, {
        method: 'POST',
        headers,
        signal: controller.signal,
        body: JSON.stringify({
          model,
          temperature: 0.4,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt }
          ]
        })
      });

      if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        const detail = extractHttpErrorDetail(errorText);
        const hint =
          response.status === 401 || response.status === 403
            ? '认证失败，请检查 API Key 权限'
            : response.status === 429
              ? '请求频率受限或额度不足'
              : `接口返回 HTTP ${response.status}`;

        return {
          ok: false,
          code: 'http_error',
          status: response.status,
          message: detail ? `${hint}：${detail}` : hint
        };
      }

      const json: unknown = await response.json();
      const content = extractMessageContent(json);
      if (!content) {
        return {
          ok: false,
          code: 'invalid_response',
          message: 'AI 接口返回了空内容或缺少 choices[0].message.content。'
        };
      }

      return { ok: true, data: content };
    } catch (error) {
      const isAbort = error instanceof Error && error.name === 'AbortError';
      return {
        ok: false,
        code: 'network_error',
        message: isAbort
          ? `AI 请求超时（>${Math.round(this.timeoutMs / 1000)}秒），请检查网络或模型响应速度。`
          : `无法连接到 AI 接口：${error instanceof Error ? error.message : String(error)}`
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async generateTasks(
    settings: AiSettings,
    request: GenerateTasksRequest
  ): Promise<AiResult<GeneratedMajorTaskProposal[]>> {
    const prompt = request.prompt.trim();
    if (!prompt) {
      return {
        ok: false,
        code: 'invalid_response',
        message: '请输入任务目标描述。'
      };
    }

    const systemPrompt = [
      '你是 TODOGraph 的任务规划助手。',
      '请把用户的目标拆解为严格两层结构：大任务（majorTasks）以及每个大任务下可执行的小任务（subtasks，字符串数组）。',
      '要求：',
      '1. 仅返回合法的 JSON 对象，不要包含额外解释文本。',
      '2. 严格遵守格式：{"majorTasks":[{"title":"大任务名称","subtasks":["小任务1","小任务2"]}]}',
      '3. 生成 2~5 个大任务，每个大任务下 2~6 个具体、简短、可直接勾选完成的小任务。',
      '4. 使用与用户输入相同的语言。'
    ].join('\n');

    const contextLines: string[] = [`用户目标：${prompt}`];
    if (request.boardName?.trim()) {
      contextLines.push(`当前看板：${request.boardName.trim()}`);
    }
    if (request.existingMajorTasks && request.existingMajorTasks.length > 0) {
      contextLines.push(`看板已有大任务（尽量避免重复）：${request.existingMajorTasks.join('、')}`);
    }

    const completion = await this.requestCompletion(settings, systemPrompt, contextLines.join('\n'));
    if (!completion.ok) return completion;

    return parseGeneratedTasksResponse(completion.data);
  }

  async breakdownMajorTask(
    settings: AiSettings,
    request: BreakdownMajorTaskRequest
  ): Promise<AiResult<string[]>> {
    const title = request.majorTaskTitle.trim();
    if (!title) {
      return {
        ok: false,
        code: 'invalid_response',
        message: '大任务标题不能为空。'
      };
    }

    const systemPrompt = [
      '你是 TODOGraph 的任务拆解助手。',
      '请为指定大任务拆解出具体、可执行、简短的小任务清单。',
      '要求：',
      '1. 仅返回合法的 JSON 对象，不要包含额外解释文本。',
      '2. 严格遵守格式：{"subtasks":["小任务1","小任务2","小任务3"]}',
      '3. 生成 3~6 个新的小任务，不要与已有小任务重复。',
      '4. 使用与大任务标题相同的语言。'
    ].join('\n');

    const userLines = [`大任务标题：${title}`];
    if (request.existingSubtasks.length > 0) {
      userLines.push(`已有小任务（请勿重复）：${request.existingSubtasks.join('、')}`);
    }

    const completion = await this.requestCompletion(settings, systemPrompt, userLines.join('\n'));
    if (!completion.ok) return completion;

    return parseBreakdownSubtasksResponse(completion.data, request.existingSubtasks);
  }
}
