import { getModel, getApiProvider, registerBuiltInApiProviders, Context, SimpleStreamOptions, Model, Api } from '@earendil-works/pi-ai';

registerBuiltInApiProviders();

export async function generateText(prompt: string, systemPrompt?: string): Promise<string> {
  const model: Model<Api> = {
    id: 'claude-sonnet-4-6',
    api: 'openai-completions',
    provider: 'openai',
    name: 'Claude Sonnet 4.6',
    baseUrl: process.env.OPENAI_BASE_URL || '',
    reasoning: false,
    input: ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128000,
    maxTokens: 4096
  };
  
  const provider = getApiProvider(model.api);
  
  if (!provider) {
    throw new Error('Provider not found for model');
  }

  const context: Context = {
    systemPrompt: systemPrompt,
    messages: [
      {
        role: 'user',
        content: prompt,
        timestamp: Date.now()
      }
    ],
    tools: []
  };

  const options: SimpleStreamOptions = {
    apiKey: process.env.OPENAI_API_KEY,
  };

  const stream = provider.streamSimple(model, context, options);
  
  let fullText = '';
  for await (const event of stream) {
    if (event.type === 'text_delta') {
      fullText += event.delta;
    }
  }

  return fullText;
}
