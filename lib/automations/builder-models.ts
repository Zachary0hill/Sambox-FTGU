// Order also defines the fallback when a provider is disconnected or rejects its key.
export const BUILDER_MODELS = [
  { provider: 'anthropic', model: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
  { provider: 'gemini', model: 'gemini-pro-latest', label: 'Gemini Pro' },
  { provider: 'openai', model: 'gpt-5.4', label: 'GPT-5.4' },
  { provider: 'gemini', model: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', note: 'Fastest, but misreads multi-step requests' },
] as const;

// What a model picker shows for a builder model.
export const builderModelLabel = (m: (typeof BUILDER_MODELS)[number]) => m.label + ('note' in m ? ' · ' + m.note : '');
