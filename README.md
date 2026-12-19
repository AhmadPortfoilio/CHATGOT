# MotorInspect Assistant

A company-scoped chatbot for the MotorInspect website. It only answers
questions about MotorInspect (reports, pricing, coverage, process, contact
details) and politely declines anything else. It calls Gemini, Groq, and
OpenRouter with automatic fallback across providers, models, and multiple
API keys per provider, so a rate limit or outage on one model/provider just
moves on to the next.

## ⚠️ Rotate your keys first

The API keys you shared earlier were pasted in plaintext into a chat. Treat
them as compromised: rotate/regenerate them in the Gemini, Groq, and
OpenRouter dashboards before using this in production, then put the new
values only in your server's `.env` file — never in a file that gets
committed to git or sent anywhere else.

## Setup

```bash
cd motorinspect-chatbot
npm install
cp .env.example .env
# edit .env with your real keys and desired models
npm start
```

The server starts on `http://localhost:3000` (configurable via `PORT`).

- `GET /api/health` — shows which providers/models are configured (no keys
  are ever returned in the response).
- `POST /api/chat` — body `{ "message": "...", "history": [...] }`, returns
  `{ "reply": "...", "meta": { "provider": "...", "model": "..." } }`.

## How the fallback works

`AI_PROVIDER_PRIORITY` (default `gemini,groq,openrouter`) sets the provider
order. For each provider, every model in its `*_MODELS` list is tried, and
for each model every key in its `*_API_KEYS` list is tried, in order, until
one call succeeds. If everything fails, the widget shows a friendly error
and points the user to support@motorinspect.co.uk / 020 7946 0321 instead of
crashing or going silent.

Scaling this later (e.g. to retry on 429s with backoff, or to log which
provider actually answered) just means editing `getReply()` in `server.js`.

## Keeping it on-topic

All of the company facts the assistant is allowed to state live in
`knowledge/company.md` — it's the only source of truth injected into the
system prompt. If MotorInspect changes its price, turnaround time, or what's
included in a report, update that file and nothing else; you don't need to
touch the prompt logic. Anything not in that file, the assistant is
instructed to say it doesn't have confirmed, rather than guess.

## Embedding the widget on the live site

Serve `public/widget.js` and `public/widget.css` (already done automatically
by this server, or copy them onto your existing site/CDN), then add just
before `</body>` on every page you want the chat bubble on:

```html
<link rel="stylesheet" href="https://your-chatbot-domain.com/widget.css" />
<script src="https://your-chatbot-domain.com/widget.js" defer></script>
```

If the widget is hosted on a different domain/subdomain than the API, set
this *before* the widget script tag:

```html
<script>
  window.MOTORINSPECT_CHAT_API = "https://your-chatbot-domain.com/api/chat";
</script>
```

And make sure CORS allows your site's origin (the server currently allows
all origins via `cors()` — tighten this to your real domain before going
live, e.g. `app.use(cors({ origin: "https://motorinspect.co.uk" }))`).

## Files

```
motorinspect-chatbot/
├── server.js             # Express API + multi-provider fallback logic
├── knowledge/company.md  # The only facts the bot is allowed to state
├── public/
│   ├── index.html        # Demo page with the widget embedded
│   ├── widget.js          # Embeddable chat bubble (vanilla JS, no build step)
│   └── widget.css
├── .env.example
└── package.json
```
