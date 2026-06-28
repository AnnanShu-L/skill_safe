// ===== 配置文件的 Zod schema（加载时校验，失败即拒）=====
import { z } from 'zod';

export const conduitSchema = z.object({
  from: z.string(),
  to: z.string(),
  port: z.number().optional(),
  ports: z.array(z.number()).optional(),
  note: z.string(),
});
export const redlineSchema = z.object({
  id: z.string(),
  match: z.object({ from: z.string().optional(), to: z.string().optional() }),
  action: z.string(),
  note: z.string(),
});
export const zonesSchema = z
  .object({
    zones: z.record(z.string(), z.record(z.string(), z.unknown())),
    conduits: z.object({ allow: z.array(conduitSchema), redlines: z.array(redlineSchema) }),
    ot_ports: z.record(z.string(), z.string()),
  })
  .passthrough();

export const limitSchema = z.object({
  min: z.number(),
  max: z.number(),
  tol: z.number(),
  unit: z.string(),
  label: z.string(),
});
export const safetyLimitsSchema = z
  .object({
    lines: z.record(z.string(), z.record(z.string(), limitSchema)),
  })
  .passthrough();

export const policyRuleSchema = z.object({
  id: z.string(),
  desc: z.string(),
  when: z.record(z.string(), z.unknown()),
  effect: z.object({
    allow: z.boolean().optional(),
    require_approval: z.boolean().optional(),
    deny_reason: z.string().optional(),
  }),
});
export const policySchema = z
  .object({
    default: z.object({ allow: z.boolean(), require_approval: z.boolean() }),
    rules: z.array(policyRuleSchema),
    approver_roles: z.array(z.string()),
    maintenance_window: z.object({ always_open: z.boolean() }).passthrough(),
  })
  .passthrough();

export type ZonesConfig = z.infer<typeof zonesSchema>;
export type SafetyLimitsConfig = z.infer<typeof safetyLimitsSchema>;
export type PolicyConfig = z.infer<typeof policySchema>;
export type Limit = z.infer<typeof limitSchema>;
