import type { AiResult, GeneratedMajorTaskProposal } from './types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function extractJsonCandidate(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  // Match fenced markdown code blocks like ```json ... ``` or ``` ... ```
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]?.trim()) {
    return fenceMatch[1].trim();
  }

  // Direct JSON object or array
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    return trimmed;
  }

  // Fallback: locate outermost JSON object or array within surrounding prose
  const firstObj = trimmed.indexOf('{');
  const lastObj = trimmed.lastIndexOf('}');
  const firstArr = trimmed.indexOf('[');
  const lastArr = trimmed.lastIndexOf(']');

  if (firstObj !== -1 && lastObj > firstObj) {
    if (firstArr === -1 || firstObj < firstArr) {
      return trimmed.slice(firstObj, lastObj + 1);
    }
  }
  if (firstArr !== -1 && lastArr > firstArr) {
    return trimmed.slice(firstArr, lastArr + 1);
  }

  return null;
}

function extractSubtaskTitle(item: unknown): string | null {
  if (typeof item === 'string') {
    const cleaned = item.trim();
    return cleaned.length > 0 ? cleaned : null;
  }
  if (isRecord(item) && typeof item.title === 'string') {
    const cleaned = item.title.trim();
    return cleaned.length > 0 ? cleaned : null;
  }
  return null;
}

function dedupeStrings(items: string[], exclude: string[] = []): string[] {
  const seen = new Set(exclude.map((s) => s.trim().toLowerCase()).filter(Boolean));
  const result: string[] = [];
  for (const item of items) {
    const trimmed = item.trim();
    const key = trimmed.toLowerCase();
    if (!trimmed || seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

export function parseGeneratedTasksResponse(
  rawText: string
): AiResult<GeneratedMajorTaskProposal[]> {
  const candidate = extractJsonCandidate(rawText);
  if (!candidate) {
    return {
      ok: false,
      code: 'invalid_response',
      message: 'AI 返回内容中未找到合法的 JSON 任务数据。'
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    return {
      ok: false,
      code: 'invalid_response',
      message: 'AI 返回的 JSON 格式有误，无法解析。'
    };
  }

  let rawList: unknown[] | null = null;
  if (Array.isArray(parsed)) {
    rawList = parsed;
  } else if (isRecord(parsed)) {
    if (Array.isArray(parsed.majorTasks)) {
      rawList = parsed.majorTasks;
    } else if (Array.isArray(parsed.tasks)) {
      rawList = parsed.tasks;
    }
  }

  if (!rawList) {
    return {
      ok: false,
      code: 'invalid_response',
      message: 'AI 返回结构缺少 majorTasks 列表。'
    };
  }

  const proposals: GeneratedMajorTaskProposal[] = [];
  for (const entry of rawList) {
    if (!isRecord(entry) || typeof entry.title !== 'string') continue;
    const title = entry.title.trim();
    if (!title) continue;

    const rawSubtasks = Array.isArray(entry.subtasks) ? entry.subtasks : [];
    const extractedSubtasks = rawSubtasks
      .map(extractSubtaskTitle)
      .filter((s): s is string => s !== null);

    proposals.push({
      title,
      subtasks: dedupeStrings(extractedSubtasks)
    });
  }

  if (proposals.length === 0) {
    return {
      ok: false,
      code: 'invalid_response',
      message: 'AI 未生成任何有效的大任务条目，请尝试补充更具体的描述。'
    };
  }

  return { ok: true, data: proposals };
}

export function parseBreakdownSubtasksResponse(
  rawText: string,
  existingSubtasks: string[] = []
): AiResult<string[]> {
  const candidate = extractJsonCandidate(rawText);
  if (!candidate) {
    return {
      ok: false,
      code: 'invalid_response',
      message: 'AI 返回内容中未找到合法的 JSON 子任务数据。'
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    return {
      ok: false,
      code: 'invalid_response',
      message: 'AI 返回的 JSON 格式有误，无法解析。'
    };
  }

  let rawList: unknown[] | null = null;
  if (Array.isArray(parsed)) {
    rawList = parsed;
  } else if (isRecord(parsed) && Array.isArray(parsed.subtasks)) {
    rawList = parsed.subtasks;
  }

  if (!rawList) {
    return {
      ok: false,
      code: 'invalid_response',
      message: 'AI 返回结构缺少 subtasks 列表。'
    };
  }

  const extracted = rawList
    .map(extractSubtaskTitle)
    .filter((s): s is string => s !== null);
  const unique = dedupeStrings(extracted, existingSubtasks);

  if (unique.length === 0) {
    return {
      ok: false,
      code: 'invalid_response',
      message: 'AI 未生成新的不重复小任务，请重试。'
    };
  }

  return { ok: true, data: unique };
}
