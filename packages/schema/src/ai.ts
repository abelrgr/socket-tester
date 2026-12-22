export interface AiProviderInfo {
  /** For the list. */
  name: string;
  /** Who gets the text and sends the bill. */
  company: string;
  /** The page may only talk to these addresses, so the server lists them too. */
  api: string;
  /** Where a person makes a key. */
  keys: string;
}

/** Who can answer with the key of the person. All of them accept calls that come straight from a page. */
export const AI_PROVIDERS = {
  claude: {
    name: 'Claude (Anthropic)',
    company: 'Anthropic',
    api: 'https://api.anthropic.com',
    keys: 'https://platform.claude.com/settings/keys',
  },
  openai: {
    name: 'GPT (OpenAI)',
    company: 'OpenAI',
    api: 'https://api.openai.com/v1',
    keys: 'https://platform.openai.com/api-keys',
  },
  gemini: {
    name: 'Gemini (Google)',
    company: 'Google',
    api: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keys: 'https://aistudio.google.com/apikey',
  },
  mistral: {
    name: 'Mistral',
    company: 'Mistral',
    api: 'https://api.mistral.ai/v1',
    keys: 'https://console.mistral.ai/api-keys',
  },
  deepseek: {
    name: 'DeepSeek',
    company: 'DeepSeek',
    api: 'https://api.deepseek.com',
    keys: 'https://platform.deepseek.com/api_keys',
  },
  xai: {
    name: 'Grok (xAI)',
    company: 'xAI',
    api: 'https://api.x.ai/v1',
    keys: 'https://console.x.ai',
  },
  groq: {
    name: 'Groq',
    company: 'Groq',
    api: 'https://api.groq.com/openai/v1',
    keys: 'https://console.groq.com/keys',
  },
  openrouter: {
    name: 'OpenRouter',
    company: 'OpenRouter',
    api: 'https://openrouter.ai/api/v1',
    keys: 'https://openrouter.ai/settings/keys',
  },
} as const satisfies Record<string, AiProviderInfo>;

export type AiProvider = keyof typeof AI_PROVIDERS;
