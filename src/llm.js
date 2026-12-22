// LLM factory — OpenAI / Anthropic / Gemini behind one streaming interface.
// stream({ system, turns:[{role,text}], imageDataUrl, maxTokens, onToken }) -> Promise<fullText>

function normalizeProviderName(provider) {
  if (!provider) return 'provider';
  return provider.charAt(0).toUpperCase() + provider.slice(1);
}

function formatProviderErrorMessage(error, provider) {
  const status = error && (error.status || error.statusCode || error.response?.status);
  const code = error && (error.code || error.error?.code);
  const rawMessage = (error && (error.message || String(error))) || '';
  const text = `${rawMessage} ${status || ''} ${code || ''}`.toLowerCase();
  const isQuota = status === 429 || code === 'insufficient_quota' || code === 'rate_limit_exceeded' || /quota|billing|rate limit|exceeded your current quota/i.test(text);
  if (isQuota) {
    const label = normalizeProviderName(provider);
    return `${label} quota or rate-limit hit. Check your plan/billing for the API key, wait a moment, or switch to another provider in Settings.`;
  }
  return rawMessage || 'Unknown LLM error.';
}

function sanitizeTurns(turns) {
  const valid = new Set(['user', 'assistant']);
  return (turns || []).filter(t => valid.has(t.role)).map(t => ({ role: t.role, text: String(t.text || '') }));
}

function stripDataUrl(dataUrl) {
  const m = /^data:(.+?);base64,(.*)$/s.exec(dataUrl || '');
  return m ? { mime: m[1], b64: m[2] } : null;
}

async function streamOpenAI({ apiKey, model, system, turns, imageDataUrl, maxTokens, onToken }) {
  const OpenAI = require('openai');
  const client = new OpenAI({ apiKey });
  const messages = [{ role: 'system', content: system }];
  turns.forEach((t, i) => {
    const last = i === turns.length - 1;
    if (last && imageDataUrl && t.role === 'user') {
      messages.push({ role: 'user', content: [
        { type: 'text', text: t.text },
        { type: 'image_url', image_url: { url: imageDataUrl } }
      ] });
    } else {
      messages.push({ role: t.role, content: t.text });
    }
  });
  const stream = await client.chat.completions.create({ model, messages, stream: true, max_tokens: maxTokens });
  let full = '';
  for await (const part of stream) {
    const d = part.choices && part.choices[0] && part.choices[0].delta && part.choices[0].delta.content;
    if (d) { full += d; onToken(d); }
  }
  return full;
}

// Claude 5 models think by default, and thinking counts toward max_tokens. Low effort
// keeps the overlay fast; the headroom stops a reply from ending before any text.
// Older models reject `effort` or do not think by default, so they keep the plain cap.
function anthropicLimits(model, maxTokens) {
  if (!/^claude-[a-z]+-5\b/.test(model || '')) return { max_tokens: maxTokens };
  return { max_tokens: maxTokens + 2048, output_config: { effort: 'low' } };
}

// Safety classifiers can decline a harmless request. These models can retry it on another
// Claude model on the server; Haiku and older models cannot, so they send nothing extra.
function anthropicFallback(model) {
  if (!/^claude-(opus-5|sonnet-5-[56])\b/.test(model || '')) return { body: {}, options: {} };
  return { body: { fallbacks: 'default' }, options: { headers: { 'anthropic-beta': 'server-side-fallback-2026-07-01' } } };
}

async function streamAnthropic({ apiKey, model, system, turns, imageDataUrl, maxTokens, onToken }) {
  const Anthropic = require('@anthropic-ai/sdk');
  const client = new Anthropic({ apiKey });
  const messages = turns.map((t, i) => {
    const last = i === turns.length - 1;
    if (last && imageDataUrl && t.role === 'user') {
      const img = stripDataUrl(imageDataUrl);
      const content = [];
      if (img) content.push({ type: 'image', source: { type: 'base64', media_type: img.mime, data: img.b64 } });
      content.push({ type: 'text', text: t.text });
      return { role: 'user', content };
    }
    return { role: t.role, content: t.text };
  });
  const fallback = anthropicFallback(model);
  const stream = await client.messages.create({ model, ...anthropicLimits(model, maxTokens), ...fallback.body, system, messages, stream: true }, fallback.options);
  let full = '';
  let stop = null;
  for await (const ev of stream) {
    if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') { full += ev.delta.text; onToken(ev.delta.text); }
    else if (ev.type === 'message_delta' && ev.delta && ev.delta.stop_reason) stop = ev.delta.stop_reason;
  }
  if (stop === 'refusal') throw new Error('Claude declined this request. Rephrase it, or switch provider in Settings.');
  if (!full && stop === 'max_tokens') throw new Error('Claude ran out of tokens before it wrote a reply. Try again.');
  return full;
}

async function streamGemini({ apiKey, model, system, turns, imageDataUrl, maxTokens, onToken }) {
  const { GoogleGenAI } = require('@google/genai');
  const ai = new GoogleGenAI({ apiKey });
  const contents = turns.map((t, i) => {
    const last = i === turns.length - 1;
    const parts = [{ text: t.text }];
    if (last && imageDataUrl && t.role === 'user') {
      const img = stripDataUrl(imageDataUrl);
      if (img) parts.push({ inlineData: { mimeType: img.mime, data: img.b64 } });
    }
    return { role: t.role === 'assistant' ? 'model' : 'user', parts };
  });
  const stream = await ai.models.generateContentStream({
    model, contents, config: { systemInstruction: system, maxOutputTokens: maxTokens }
  });
  let full = '';
  for await (const chunk of stream) {
    const t = chunk && chunk.text;
    if (t) { full += t; onToken(t); }
  }
  return full;
}

function createLLM(settings) {
  const provider = settings.provider;
  const keys = settings.apiKeys || {};
  const apiKey = keys[provider];
  const tier = settings.smart ? 'smart' : 'fast';
  let model = (settings.models[provider] || {})[tier];
  if (provider === 'gemini' && /^gemini-1\.5\-/.test(model || '')) {
    model = 'gemini-2.0-flash';
  }
  // Saved settings can still hold the retired Claude 3.5 defaults, which now return 404.
  if (provider === 'anthropic' && /^claude-3-5-(haiku|sonnet)/.test(model || '')) {
    model = /haiku/.test(model) ? 'claude-haiku-5-5' : 'claude-opus-5-6';
  }
  if (!model) model = provider === 'gemini' ? 'gemini-2.0-flash' : (provider === 'openai' ? 'gpt-4o-mini' : 'claude-haiku-5-5');
  const maxTokens = settings.smart ? 1400 : 700;

  return {
    provider, model, apiKey,
    ready: !!apiKey && !!model,
    async stream(params) {
      const args = { apiKey, model, maxTokens, ...params, turns: sanitizeTurns(params.turns) };
      try {
        if (provider === 'openai') return await streamOpenAI(args);
        if (provider === 'anthropic') return await streamAnthropic(args);
        if (provider === 'gemini') return await streamGemini(args);
        throw new Error('unknown provider: ' + provider);
      } catch (error) {
        throw new Error(formatProviderErrorMessage(error, provider));
      }
    }
  };
}

module.exports = { createLLM, formatProviderErrorMessage, anthropicLimits, anthropicFallback };
