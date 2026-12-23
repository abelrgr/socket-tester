import { z } from 'zod';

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
    name: 'Claude',
    company: 'Anthropic',
    api: 'https://api.anthropic.com',
    keys: 'https://platform.claude.com/settings/keys',
  },
  openai: {
    name: 'GPT',
    company: 'OpenAI',
    api: 'https://api.openai.com/v1',
    keys: 'https://platform.openai.com/api-keys',
  },
  gemini: {
    name: 'Gemini',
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
    name: 'Grok',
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

/** On the answers that our server passed on, to tell them apart from its own. */
export const AI_RELAYED = 'x-ai-relayed';

/** The name in the address bar when the server runs on the same computer as the browser. */
export const isThisComputer = (hostname: string) =>
  /^(localhost|.+\.localhost|127(\.\d{1,3}){3}|\[::1\])$/.test(hostname);

/** One question to the AI and what it answered, as it is kept with a recording. */
export const exchangeSchema = z.object({
  at: z.number(),
  /** The name of the model that answered. */
  model: z.string().max(200),
  question: z.string().max(50_000),
  answer: z.object({
    title: z.string().max(10_000),
    answer: z.string().max(200_000),
    basedOn: z.array(z.number()).max(1_000),
    kind: z.enum(['none', 'report', 'scenario', 'mock', 'message']),
    name: z.string().max(10_000),
    content: z.string().max(500_000),
  }),
});
export type Exchange = z.output<typeof exchangeSchema>;
