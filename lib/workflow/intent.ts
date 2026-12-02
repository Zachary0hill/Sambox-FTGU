// A direct first-turn creation request can go straight to the workflow specialist.
// Conversational follow-ups and less explicit requests use the assistant's normal tool routing.
export function requestsWorkflow(text: string) {
  return /^(?:(?:hey[, ]+)?studio assistant[, ]+)?(?:please\s+)?(?:(?:can|could|would) you\s+(?:please\s+)?)?(?:build|create|make|design|set up|draft)\s+(?:me\s+)?(?:an?\s+|the\s+|new\s+)*(?:automation|workflow|automated workflow)s?\b/i.test(text.trim());
}
