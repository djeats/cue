const test = require('node:test');
const assert = require('node:assert/strict');
const { createLLM, anthropicLimits, anthropicFallback } = require('../src/llm');

const settings = (models, smart = false) => ({ provider: 'anthropic', smart, apiKeys: { anthropic: 'k' }, models: { anthropic: models } });

test('retired Claude 3.5 defaults in saved settings map to current models', () => {
  const saved = { fast: 'claude-3-5-haiku-latest', smart: 'claude-3-5-sonnet-20241022' };
  assert.equal(createLLM(settings(saved)).model, 'claude-haiku-5-5');
  assert.equal(createLLM(settings(saved, true)).model, 'claude-opus-5-6');
  assert.equal(createLLM(settings({})).model, 'claude-haiku-5-5');
});

test('a custom Claude model is left alone', () => {
  assert.equal(createLLM(settings({ fast: 'claude-haiku-4-5' })).model, 'claude-haiku-4-5');
});

test('Claude 5 models get low effort and room to think; older models keep the plain cap', () => {
  for (const m of ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-sonnet-5', 'claude-opus-5-5', 'claude-opus-5-6']) {
    assert.deepEqual(anthropicLimits(m, 700), { max_tokens: 2748, output_config: { effort: 'low' } });
  }
  for (const m of ['claude-haiku-4-5', 'claude-opus-4-5', 'claude-opus-4-8', 'claude-3-5-haiku-latest']) {
    assert.deepEqual(anthropicLimits(m, 700), { max_tokens: 700 });
  }
});

test('only models with a server-side fallback opt in to it', () => {
  for (const m of ['claude-opus-5-6', 'claude-opus-5-5', 'claude-sonnet-5-5']) {
    assert.equal(anthropicFallback(m).body.fallbacks, 'default');
    assert.equal(anthropicFallback(m).options.headers['anthropic-beta'], 'server-side-fallback-2026-07-01');
  }
  for (const m of ['claude-haiku-5-5', 'claude-opus-4-8', 'claude-sonnet-5', undefined]) {
    assert.deepEqual(anthropicFallback(m), { body: {}, options: {} });
  }
});
