/**
 * Brain providers — OpenAI-compatible where possible.
 * Keys live on the user's machine only (server/.wsai-settings.json).
 */

export const PROVIDERS = [
  {
    id: 'openai',
    label: 'OpenAI',
    kind: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4.1-mini',
    validatePath: '/models',
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    kind: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    defaultModel: 'claude-sonnet-4-20250514',
    validatePath: null,
  },
  {
    id: 'google',
    label: 'Google Gemini',
    kind: 'google',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.0-flash',
    validatePath: null,
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    kind: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4.1-mini',
    validatePath: '/models',
  },
  {
    id: 'mistral',
    label: 'Mistral',
    kind: 'openai',
    baseUrl: 'https://api.mistral.ai/v1',
    defaultModel: 'mistral-small-latest',
    validatePath: '/models',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    kind: 'openai',
    baseUrl: 'https://api.deepseek.com',
    defaultModel: 'deepseek-chat',
    validatePath: '/models',
  },
  {
    id: 'groq',
    label: 'Groq',
    kind: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    validatePath: '/models',
  },
  {
    id: 'xai',
    label: 'xAI',
    kind: 'openai',
    baseUrl: 'https://api.x.ai/v1',
    defaultModel: 'grok-2-latest',
    validatePath: '/models',
  },
  {
    id: 'local',
    label: 'Local (OpenAI-compatible)',
    kind: 'openai',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'llama3.2',
    validatePath: '/models',
    allowCustomBase: true,
  },
];

export function getProvider(id) {
  return PROVIDERS.find((p) => p.id === id) || null;
}

export function listProvidersPublic() {
  return PROVIDERS.map(({ id, label, defaultModel, allowCustomBase, kind }) => ({
    id,
    label,
    defaultModel,
    allowCustomBase: !!allowCustomBase,
    kind,
  }));
}

export async function validateKey(providerId, apiKey, baseUrlOverride) {
  const provider = getProvider(providerId);
  if (!provider) {
    const err = new Error(`Provider inconnu: ${providerId}`);
    err.code = 'invalid_args';
    throw err;
  }
  const key = String(apiKey || '').trim();
  if (!key) {
    const err = new Error('Clé API vide');
    err.code = 'invalid_args';
    throw err;
  }

  const baseUrl = (baseUrlOverride || provider.baseUrl).replace(/\/$/, '');

  if (provider.kind === 'anthropic') {
    const res = await fetch(`${baseUrl}/v1/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: provider.defaultModel,
        max_tokens: 16,
        messages: [{ role: 'user', content: 'ping' }],
      }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const err = new Error(`Anthropic: ${res.status} ${text.slice(0, 200)}`);
      err.code = 'invalid_key';
      throw err;
    }
    return { ok: true, providerId, model: provider.defaultModel };
  }

  if (provider.kind === 'google') {
    const url = `${baseUrl}/models/${provider.defaultModel}:generateContent?key=${encodeURIComponent(key)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'ping' }] }],
        generationConfig: { maxOutputTokens: 8 },
      }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const err = new Error(`Google: ${res.status} ${text.slice(0, 200)}`);
      err.code = 'invalid_key';
      throw err;
    }
    return { ok: true, providerId, model: provider.defaultModel };
  }

  // OpenAI-compatible
  const path = provider.validatePath || '/models';
  const res = await fetch(`${baseUrl}${path}`, {
    headers: { Authorization: `Bearer ${key}` },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    const err = new Error(`${provider.label}: ${res.status} ${text.slice(0, 200)}`);
    err.code = 'invalid_key';
    throw err;
  }
  return { ok: true, providerId, model: provider.defaultModel, baseUrl };
}

export async function chatCompletion({
  providerId,
  apiKey,
  baseUrlOverride,
  model,
  messages,
  temperature = 0.3,
  jsonMode = false,
}) {
  const provider = getProvider(providerId);
  if (!provider) throw Object.assign(new Error('Provider inconnu'), { code: 'invalid_args' });
  const key = String(apiKey || '').trim();
  if (!key) throw Object.assign(new Error('Clé API manquante'), { code: 'unauthorized' });
  const baseUrl = (baseUrlOverride || provider.baseUrl).replace(/\/$/, '');
  const useModel = model || provider.defaultModel;

  if (provider.kind === 'anthropic') {
    const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
    const rest = messages.filter((m) => m.role !== 'system');
    const res = await fetch(`${baseUrl}/v1/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: useModel,
        max_tokens: 4096,
        system: system || undefined,
        messages: rest.map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content })),
        temperature,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw Object.assign(new Error(data?.error?.message || `Anthropic ${res.status}`), {
        code: 'llm_error',
      });
    }
    const text = (data.content || []).map((c) => c.text || '').join('');
    return { text, raw: data, model: useModel };
  }

  if (provider.kind === 'google') {
    const url = `${baseUrl}/models/${useModel}:generateContent?key=${encodeURIComponent(key)}`;
    const contents = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }));
    const system = messages.find((m) => m.role === 'system')?.content;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        contents,
        systemInstruction: system ? { parts: [{ text: system }] } : undefined,
        generationConfig: {
          temperature,
          maxOutputTokens: 4096,
          responseMimeType: jsonMode ? 'application/json' : undefined,
        },
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw Object.assign(new Error(data?.error?.message || `Google ${res.status}`), {
        code: 'llm_error',
      });
    }
    const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
    return { text, raw: data, model: useModel };
  }

  const body = {
    model: useModel,
    messages,
    temperature,
  };
  if (jsonMode) body.response_format = { type: 'json_object' };

  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw Object.assign(new Error(data?.error?.message || `${provider.label} ${res.status}`), {
      code: 'llm_error',
    });
  }
  const text = data.choices?.[0]?.message?.content || '';
  return { text, raw: data, model: useModel };
}
