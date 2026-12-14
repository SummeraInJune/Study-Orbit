// Stable provider boundary for daily suggestions. Version 1 registers only the
// deterministic local provider. A future model provider would need separate
// authorisation and must pass through the pending-review gate below.

import { buildDailySuggestions } from "./daily-suggestions.mjs";

export class LocalRuleProvider {
  constructor() {
    this.id = "local-rule";
    this.kind = "local";
  }

  generate(context) {
    return buildDailySuggestions(context);
  }}

export function createProviderRegistry(providers = []) {
  const map = new Map();
  for (const provider of providers) {
    if (!provider || typeof provider.id !== "string" || !provider.id) {
      throw new Error("建议 provider 缺少稳定 ID");
    }
    if (typeof provider.generate !== "function") throw new Error(`建议 provider ${provider.id} 缺少 generate`);
    if (map.has(provider.id)) throw new Error(`建议 provider ID 重复：${provider.id}`);
    map.set(provider.id, provider);
  }
  return {
    list() {
      return [...map.values()];
    },
    get(id) {
      return map.get(id) || null;
    },
    generate(id, context) {
      const provider = map.get(id);
      if (!provider) throw new Error(`未知建议 provider：${id}`);
      return provider.generate(context);
    },
  };
}

export const defaultProviderRegistry = createProviderRegistry([new LocalRuleProvider()]);

export function toPendingReview(candidate, providerId, now = new Date()) {
  if (!candidate || typeof candidate !== "object" || !candidate.text) {
    throw new Error("建议候选缺少文本");
  }
  return {
    ...candidate,
    id: candidate.id || `provider:${providerId}:${String(now.getTime())}`,
    source: "provider",
    providerId,
    status: "pending-review",
    generatedAt: now.toISOString(),
    reviewedAt: null,
    reviewVersion: 0,
  };
}

export function approveCandidate(candidate, editedText = null, now = new Date()) {
  if (!candidate || candidate.status === "approved") {
    throw new Error("只有待审核候选可以批准");
  }
  const text = String(editedText ?? candidate.text ?? "").trim();
  if (!text) throw new Error("批准的建议文本不能为空");
  return {
    ...candidate,
    text,
    status: "approved",
    reviewedAt: now.toISOString(),
    reviewVersion: Number(candidate.reviewVersion || 0) + 1,
  };
}

export function editApprovedCandidate(candidate, editedText, now = new Date()) {
  if (!candidate || candidate.status !== "approved") throw new Error("只有已批准建议可以编辑");
  const text = String(editedText ?? "").trim();
  if (!text) throw new Error("建议文本不能为空");
  return {
    ...candidate,
    text,
    status: "pending-review",
    editedAt: now.toISOString(),
    reviewedAt: null,
  };
}

export function approvedForCarousel(items) {
  return (Array.isArray(items) ? items : []).filter((item) => {
    if (!item || item.status !== "approved") return false;
    if (item.source === "local-rule") return true;
    return item.source === "provider" && Boolean(item.reviewedAt);
  });
}
