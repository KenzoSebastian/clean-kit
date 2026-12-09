import { createAiAgentRules } from './ai-agents.mjs';
import { createAiEcosystemRules } from './ai-ecosystem.mjs';
import { createBrowserRules } from './browsers.mjs';
import { createDevCacheRules } from './dev-caches.mjs';
import { createMessagingRules } from './messaging.mjs';
import { createProjectReportRules } from './projects-report.mjs';

export function getAllRules() {
  return [
    ...createDevCacheRules(),
    ...createBrowserRules(),
    ...createAiAgentRules(),
    ...createAiEcosystemRules(),
    ...createMessagingRules(),
    ...createProjectReportRules(),
  ];
}

export function getRulesForOs(osId) {
  return getAllRules().filter((rule) => rule.os.includes(osId));
}

export function getDefaultRuleIds(osId) {
  return getRulesForOs(osId)
    .filter((rule) => rule.tier <= 2 && rule.defaultEnabled)
    .map((rule) => rule.id);
}
