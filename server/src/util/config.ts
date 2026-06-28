// 读取并用 Zod 校验配置文件（失败即抛，启动期暴露问题）。
import { readFileSync } from 'node:fs';
import {
  type PolicyConfig,
  type SafetyLimitsConfig,
  type ZonesConfig,
  policySchema,
  safetyLimitsSchema,
  zonesSchema,
} from '@las/shared';
import type { z } from 'zod';
import { configPath } from './paths.ts';

function loadValidated<T>(rel: string, schema: z.ZodType<T>): T {
  const raw = JSON.parse(readFileSync(configPath(rel), 'utf8'));
  const r = schema.safeParse(raw);
  if (!r.success)
    throw new Error(
      `配置 ${rel} 校验失败：${r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
    );
  return r.data;
}

export const zonesConfig: ZonesConfig = loadValidated('zones.json', zonesSchema);
export const safetyLimits: SafetyLimitsConfig = loadValidated('safety_limits.json', safetyLimitsSchema);
export const policyConfigData: PolicyConfig = loadValidated('policy.json', policySchema);

// Agent 规范配置（结构各异，按需在适配器里解析，这里只读原始 JSON）
export function readAgentConfig<T = any>(rel: string): T {
  return JSON.parse(readFileSync(configPath(`agents/${rel}`), 'utf8')) as T;
}
