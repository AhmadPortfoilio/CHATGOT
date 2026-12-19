(function () {
  // ---- Configuration -------------------------------------------------
  // If you serve this file from the same origin as the API, leave as-is.
  // If the widget script is embedded on a different site, set:
  //   window.MOTORINSPECT_CHAT_API = "https://your-chatbot-domain.com/api/chat";
  var API_URL = window.MOTORINSPECT_CHAT_API || '/api/chat';

  var STORAGE_KEY = 'mi_chat_history_v1';
  var MAX_HISTORY = 10;

  // ---- State -----------------------------------------------------------
  var history = loadHistory();
  var open = false;
  var sending = false;

  // ---- Build DOM ---------------------------------------------------------
  var root = document.createElement('div');
  root.id = 'mi-chat-root';
  root.innerHTML =
    '<button id="mi-chat-toggle" aria-label="Open chat" aria-expanded="false">' +
    '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>' +
    '</button>' +
    '<div id="mi-chat-panel" hidden>' +
    '  <div id="mi-chat-header">' +
    '    <div>' +
    '      <strong>MotorInspect Assistant</strong>' +
    '      <div id="mi-chat-subtitle">Ask about reports, pricing &amp; coverage</div>' +
    '    </div>' +
    '    <button id="mi-chat-close" aria-label="Close chat">&times;</button>' +
    '  </div>' +
    '  <div id="mi-chat-messages"></div>' +
    '  <form id="mi-chat-form">' +
    '    <input id="mi-chat-input" type="text" autocomplete="off" placeholder="e.g. What does the report include?" maxlength="500" />' +
    '    <button type="submit" id="mi-chat-send" aria-label="Send">' +
    '      <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M2 21l21-9L2 3v7l15 2-15 2z"/></svg>' +
    '    </button>' +
    '  </form>' +
    '</div>';
  document.body.appendChild(root);

  var panel = root.querySelector('#mi-chat-panel');
  var toggleBtn = root.querySelector('#mi-chat-toggle');
  var closeBtn = root.querySelector('#mi-chat-close');
  var messagesEl = root.querySelector('#mi-chat-messages');
  var form = root.querySelector('#mi-chat-form');
  var input = root.querySelector('#mi-chat-input');

  // ---- Render existing history (or a greeting) --------------------------
  if (history.length === 0) {
    addMessage(
      'assistant',
      "Hi! I'm the MotorInspect assistant. Ask me anything about our vehicle history reports — pricing, what's covered, how long it takes, or how to get started."
    );
  } else {
    history.forEach(function (m) {
      renderMessage(m.role, m.content);
    });
  }

  // ---- Event wiring -------------------------------------------------------
  toggleBtn.addEventListener('click', function () {
    setOpen(!open);
  });
  closeBtn.addEventListener('click', function () {
    setOpen(false);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && open) setOpen(false);
  });

  function setOpen(next) {
    open = next;
    panel.hidden = !open;
    toggleBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    toggleBtn.setAttribute('aria-label', open ? 'Close chat' : 'Open chat');
    if (open) {
      input.focus();
      scrollToBottom();
    }
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var text = input.value.trim();
    if (!text || sending) return;
    input.value = '';
    sendMessage(text);
  });

  // ---- Core logic -----------------------------------------------------------
  function sendMessage(text) {
    addMessage('user', text);
    var typingEl = addMessage('assistant', '…', true);
    sending = true;
    setFormDisabled(true);

    fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: text,
        history: history.slice(-MAX_HISTORY),
      }),
    })
      .then(function (res) {
        return res.json().then(function (data) {
          return { ok: res.ok, data: data };
        });
      })
      .then(function (result) {
        typingEl.remove();
        if (result.ok && result.data.reply) {
          addMessage('assistant', result.data.reply);
        } else {
          addMessage(
            'assistant',
            result.data.error ||
              'Sorry, something went wrong. Please try again or contact support@motorinspect.co.uk.'
          );
        }
      })
      .catch(function () {
        typingEl.remove();
        addMessage(
          'assistant',
          "Sorry, I couldn't reach the assistant. Please check your connection and try again."
        );
      })
      .finally(function () {
        sending = false;
        setFormDisabled(false);
        input.focus();
      });
  }

  function setFormDisabled(disabled) {
    input.disabled = disabled;
    form.querySelector('#mi-chat-send').disabled = disabled;
  }

  function addMessage(role, content, ephemeral) {
    var el = renderMessage(role, content);
    if (!ephemeral) {
      history.push({ role: role, content: content });
      history = history.slice(-MAX_HISTORY);
      saveHistory(history);
    }
    return el;
  }

  function renderMessage(role, content) {
    var bubble = document.createElement('div');
    bubble.className = 'mi-msg mi-msg-' + role;
    bubble.textContent = content;
    messagesEl.appendChild(bubble);
    scrollToBottom();
    return bubble;
  }

  function scrollToBottom() {
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function loadHistory() {
    try {
      var raw = sessionStorage.getItem(STORAGE_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  function saveHistory(h) {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(h));
    } catch (e) {
      /* ignore quota errors */
    }
  }
})();
