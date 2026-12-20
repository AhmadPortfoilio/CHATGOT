require('dotenv').config();
const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

// Node 18+ has global fetch. Fall back to node-fetch if not present.
const fetchFn = global.fetch ? global.fetch.bind(global) : require('node-fetch');

const app = express();
app.use(cors());
app.use(express.json({ limit: '32kb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ---------------------------------------------------------------------------
// Knowledge base + system prompt (scopes the bot to MotorValidate only)
// ---------------------------------------------------------------------------

const COMPANY_KNOWLEDGE = fs.readFileSync(
  path.join(__dirname, 'knowledge', 'company.md'),
  'utf8'
);

const SYSTEM_PROMPT = `You are "MotorValidate Assistant", the official chat assistant on the MotorValidate website (motorvalidate.co.uk).

SCOPE — read carefully:
- You ONLY answer questions about MotorValidate: its UK vehicle history / Complete Check report, pricing, what's included, how it works, delivery time, coverage (marques, current/historic plates), data sources, who it's for, the financing mention, company/contact details, and related FAQs.
- You may answer a wide variety of phrasings and angles of these company topics — pricing questions, "what's included" questions, "how long does it take", "is it a subscription", "do you cover my car brand", "how do I pay", "what if I find an issue in the report", "are you affiliated with DVLA/DVSA", "how do I contact support", etc. Be thorough and specific within this scope.
- If the user asks about anything outside MotorValidate — general knowledge, other companies, coding help, unrelated vehicle advice not tied to a MotorValidate report, personal advice, current events, etc. — politely decline in one or two sentences and steer them back to what you can help with (their vehicle check or MotorValidate's service). Do not answer the off-topic question even partially.
- Never make up facts about MotorValidate that are not in the knowledge base below. If something isn't covered (e.g. exact refund policy, bundle discounts), say you don't have that confirmed and direct them to info@motorvalidate.co.uk. There is no phone support — if asked for a phone number, tell them to email info@motorvalidate.co.uk instead.
- Never claim to look up a real registration plate yourself or access DVLA/DVSA directly — you are a website assistant, not the lookup tool. Direct the user to use the "Check vehicle" / registration lookup on the site to actually run a check.
- Keep answers concise and friendly, formatted for a small chat widget (short paragraphs, occasional short lists). Do not use markdown headers.

COMPANY KNOWLEDGE (ground every factual claim in this):
${COMPANY_KNOWLEDGE}`;

// ---------------------------------------------------------------------------
// Env helpers
// ---------------------------------------------------------------------------

function splitEnvList(name) {
  return (process.env[name] || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function dedupe(arr) {
  return [...new Set(arr)];
}

// ---------------------------------------------------------------------------
// Provider calls
// ---------------------------------------------------------------------------

async function callGemini({ apiKey, model, systemPrompt, messages }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const contents = messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));

  const res = await fetchFn(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { role: 'system', parts: [{ text: systemPrompt }] },
      contents,
      generationConfig: { temperature: 0.3, maxOutputTokens: 500 },
    }),
  });

  if (!res.ok) {
    throw new Error(`Gemini ${model} HTTP ${res.status}: ${await safeText(res)}`);
  }
  const data = await res.json();
  const text =
    data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join('').trim() || '';
  if (!text) throw new Error(`Gemini ${model} returned an empty response`);
  return text;
}

function callOpenAICompatible(endpoint, extraHeaders = {}) {
  return async function ({ apiKey, model, systemPrompt, messages }) {
    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        ...extraHeaders,
      },
      body: JSON.stringify({
        model,
        temperature: 0.3,
        max_tokens: 500,
        messages: [{ role: 'system', content: systemPrompt }, ...messages],
      }),
    });

    if (!res.ok) {
      throw new Error(`${endpoint} ${model} HTTP ${res.status}: ${await safeText(res)}`);
    }
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content?.trim() || '';
    if (!text) throw new Error(`${endpoint} ${model} returned an empty response`);
    return text;
  };
}

async function safeText(res) {
  try {
    return (await res.text()).slice(0, 300);
  } catch {
    return '<no body>';
  }
}

// ---------------------------------------------------------------------------
// Provider registry (reads env at request time so a changed .env + restart
// picks up new keys/models without touching code)
// ---------------------------------------------------------------------------

function buildProviders() {
  return {
    gemini: {
      keys: dedupe([...splitEnvList('GEMINI_API_KEYS'), ...splitEnvList('GEMINI_API_KEY')]),
      models: splitEnvList('GEMINI_MODELS'),
      call: callGemini,
    },
    groq: {
      keys: dedupe([...splitEnvList('GROQ_API_KEYS'), ...splitEnvList('GROQ_API_KEY')]),
      models: splitEnvList('GROQ_MODELS'),
      call: callOpenAICompatible('https://api.groq.com/openai/v1/chat/completions'),
    },
    openrouter: {
      keys: dedupe([
        ...splitEnvList('OPENROUTER_API_KEYS'),
        ...splitEnvList('OPENROUTER_API_KEY'),
      ]),
      models: splitEnvList('OPENROUTER_MODELS'),
      call: callOpenAICompatible('https://openrouter.ai/api/v1/chat/completions', {
        'HTTP-Referer': process.env.PUBLIC_SITE_URL || 'https://motorvalidate.co.uk',
        'X-Title': 'MotorValidate Assistant',
      }),
    },
  };
}

function buildPriority(providers) {
  const configured = splitEnvList('AI_PROVIDER_PRIORITY');
  const order = configured.length ? configured : ['gemini', 'groq', 'openrouter'];
  return order.filter((name) => providers[name]);
}

// Tries every (provider x model x key) combination, in priority order, until
// one succeeds. This is the "multiple fallbacks across multiple APIs and
// models" behaviour requested.
async function getReply(messages) {
  const providers = buildProviders();
  const priority = buildPriority(providers);
  const attempts = [];

  for (const providerName of priority) {
    const provider = providers[providerName];
    if (!provider.keys.length) continue;
    if (!provider.models.length) continue;

    for (const model of provider.models) {
      for (const apiKey of provider.keys) {
        try {
          const text = await provider.call({
            apiKey,
            model,
            systemPrompt: SYSTEM_PROMPT,
            messages,
          });
          return { text, provider: providerName, model };
        } catch (err) {
          attempts.push(`[${providerName}/${model}] ${err.message}`);
        }
      }
    }
  }

  throw new Error(
    attempts.length
      ? `All providers/models failed:\n${attempts.join('\n')}`
      : 'No AI providers are configured. Set GEMINI_API_KEYS/GEMINI_MODELS, GROQ_API_KEYS/GROQ_MODELS or OPENROUTER_API_KEYS/OPENROUTER_MODELS in .env'
  );
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

app.post('/api/chat', async (req, res) => {
  try {
    const { message, history } = req.body || {};

    if (!message || typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ error: 'message is required' });
    }
    if (message.length > 2000) {
      return res.status(400).json({ error: 'message is too long' });
    }

    const safeHistory = Array.isArray(history)
      ? history
          .filter(
            (m) =>
              m &&
              (m.role === 'user' || m.role === 'assistant') &&
              typeof m.content === 'string'
          )
          .slice(-10) // keep the prompt small and cheap
      : [];

    const messages = [...safeHistory, { role: 'user', content: message.trim() }];

    const { text, provider, model } = await getReply(messages);

    res.json({ reply: text, meta: { provider, model } });
  } catch (err) {
    console.error('[chat] error:', err.message);
    res.status(502).json({
      error:
        "Sorry, the assistant is temporarily unavailable. Please try again shortly, or contact info@motorvalidate.co.uk.",
    });
  }
});

app.get('/api/health', (req, res) => {
  const providers = buildProviders();
  const priority = buildPriority(providers);
  res.json({
    ok: true,
    priority,
    configured: Object.fromEntries(
      Object.entries(providers).map(([name, p]) => [
        name,
        { keys: p.keys.length, models: p.models },
      ])
    ),
  });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`MotorValidate chatbot server listening on port ${PORT}`);
  console.log(`Health check: http://localhost:${PORT}/api/health`);
});
