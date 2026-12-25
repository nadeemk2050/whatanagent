/* Barbie Doll AI Beauty Assistant Widget for brandloversofficialpk.com
 * Drop into Shopify theme.liquid before </body>:
 *   <script src="https://YOUR_HOST/barbie-doll-widget.js" data-api="https://YOUR_VPS_API" data-avatar="https://YOUR_HOST/barbie-doll-avatar.jpg" defer></script>
 */
(function () {
  if (window.__BARBIE_DOLL_LOADED__) return;
  window.__BARBIE_DOLL_LOADED__ = true;

  var scriptEl = document.currentScript || document.querySelector('script[src*="barbie-doll-widget.js"]');
  var API_BASE = (scriptEl && scriptEl.getAttribute('data-api')) || window.BARBIE_API_BASE || '';
  var AVATAR_URL = (scriptEl && scriptEl.getAttribute('data-avatar')) || window.BARBIE_AVATAR_URL || '/barbie-doll-avatar.jpg';
  var WHATSAPP_URL = (scriptEl && scriptEl.getAttribute('data-whatsapp')) || 'https://wa.me/923152504604';

  var GREETINGS = {
    en: 'Respected dear, we are at your service. Please tell us what you want from our best beauty products shop.',
    ur: 'محترم، ہم آپ کی خدمت میں حاضر ہیں۔ براہ کرم بتائیں کہ آپ کو ہماری بہترین بیوٹی پروڈکٹس شاپ سے کیا چاہیے؟',
    roman_ur: 'Mohtaram, hum aap ki khidmat mein hazir hain. Meherbani farma kar batayein ke aap ko hamari behtareen beauty products shop se kya chahiye?'
  };

  var PLACEHOLDERS = {
    en: 'Ask about skin care, makeup, hair care...',
    ur: 'اسکن کیئر، میک اپ یا ہیئر کیئر کے بارے میں پوچھیں...',
    roman_ur: 'Skin care, makeup ya hair care ke bare mein poochein...'
  };

  var GUEST_LIMIT = 5;
  var STORAGE_KEY = 'barbie_doll_customer_v1';

  function loadCustomer() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      var parsed = raw ? JSON.parse(raw) : null;
      return parsed && parsed.whatsapp ? parsed : null;
    } catch (_) {
      return null;
    }
  }

  function saveCustomer(customer) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(customer));
    } catch (_) {}
  }

  var state = {
    open: false,
    lang: null,
    history: [],
    loading: false,
    guestReplies: 0,
    customer: loadCustomer(),
    signupShown: false
  };

  // Inject scoped CSS
  var style = document.createElement('style');
  style.textContent = [
    '#barbie-doll-root{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;z-index:2147483000;}',
    '#barbie-doll-fab{position:fixed;right:18px;bottom:158px;z-index:2147483000;display:flex;align-items:center;gap:10px;background:linear-gradient(135deg,#e91e8c 0%,#ff5ca8 60%,#c2185b 100%);color:#fff;border:2px solid #fff;border-radius:999px;padding:6px 14px 6px 6px;box-shadow:0 10px 28px rgba(233,30,140,.42);cursor:pointer;transition:transform .2s ease,box-shadow .2s ease;}',
    '@media(max-width:767px){#barbie-doll-fab{right:10px;bottom:176px;padding:4px 10px 4px 4px;gap:7px;}#barbie-doll-fab img{width:38px;height:38px;}#barbie-doll-fab span{font-size:12px;}#barbie-doll-fab small{font-size:9.5px;}}',
    '#barbie-doll-fab:hover{transform:translateY(-2px) scale(1.02);box-shadow:0 14px 34px rgba(233,30,140,.52);}',
    '#barbie-doll-fab img{width:44px;height:44px;border-radius:50%;object-fit:cover;border:2px solid rgba(255,255,255,.9);background:#ffd6e7;}',
    '#barbie-doll-fab span{font-weight:700;font-size:13px;letter-spacing:.3px;line-height:1.15;text-align:left;}',
    '#barbie-doll-fab small{display:block;font-weight:500;font-size:10px;opacity:.92;}',
    '#barbie-doll-backdrop{position:fixed;inset:0;background:rgba(20,8,16,.48);backdrop-filter:blur(2px);z-index:2147483001;display:none;}',
    '#barbie-doll-backdrop.open{display:block;}',
    '#barbie-doll-panel{position:fixed;top:0;right:0;bottom:0;width:440px;max-width:100vw;background:#fff7fb;z-index:2147483002;display:flex;flex-direction:column;transform:translateX(100%);transition:transform .28s cubic-bezier(.22,1,.36,1);box-shadow:-12px 0 40px rgba(0,0,0,.22);}',
    '#barbie-doll-panel.open{transform:translateX(0);}',
    '@media(max-width:767px){#barbie-doll-panel{width:100vw;height:100dvh;left:0;right:0;top:0;bottom:0;border-radius:0;}}',
    '.bd-header{display:flex;align-items:center;gap:12px;padding:14px 16px;background:linear-gradient(135deg,#c2185b,#e91e8c);color:#fff;}',
    '.bd-header img{width:44px;height:44px;border-radius:50%;object-fit:cover;border:2px solid #fff;}',
    '.bd-header-info{flex:1;min-width:0;}',
    '.bd-header-info h3{margin:0;font-size:16px;font-weight:700;}',
    '.bd-header-info p{margin:2px 0 0;font-size:11.5px;opacity:.9;}',
    '.bd-btn-icon{background:rgba(255,255,255,.18);border:none;color:#fff;width:34px;height:34px;border-radius:50%;font-size:18px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;}',
    '.bd-btn-icon:hover{background:rgba(255,255,255,.3);}',
    '.bd-body{flex:1;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:12px;}',
    '.bd-lang-screen{margin:auto 0;text-align:center;padding:12px 6px;}',
    '.bd-lang-screen img{width:96px;height:96px;border-radius:50%;object-fit:cover;border:4px solid #fff;box-shadow:0 8px 24px rgba(233,30,140,.28);margin-bottom:12px;}',
    '.bd-lang-screen h4{margin:0 0 6px;color:#880e4f;font-size:18px;}',
    '.bd-lang-screen p{margin:0 0 18px;color:#6d4c5b;font-size:13px;}',
    '.bd-lang-btn{display:block;width:100%;margin:0 0 10px;padding:14px 16px;border-radius:14px;border:1.5px solid #f48fb1;background:#fff;color:#880e4f;font-size:15px;font-weight:700;cursor:pointer;transition:all .15s ease;box-shadow:0 4px 12px rgba(233,30,140,.08);}',
    '.bd-lang-btn:hover{background:#fce4ec;border-color:#e91e8c;transform:translateY(-1px);}',
    '.bd-msg{max-width:86%;padding:11px 14px;border-radius:16px;font-size:14px;line-height:1.5;white-space:pre-wrap;word-wrap:break-word;}',
    '.bd-msg.bot{align-self:flex-start;background:#fff;color:#2b1620;border:1px solid #f8bbd0;border-bottom-left-radius:4px;box-shadow:0 2px 8px rgba(0,0,0,.04);}',
    '.bd-msg.user{align-self:flex-end;background:linear-gradient(135deg,#e91e8c,#c2185b);color:#fff;border-bottom-right-radius:4px;}',
    '.bd-msg.rtl{direction:rtl;text-align:right;font-family:"Noto Nastaliq Urdu","Segoe UI",sans-serif;line-height:1.85;}',
    '.bd-products{display:grid;grid-template-columns:repeat(2,1fr);gap:10px;width:100%;margin-top:2px;}',
    '.bd-card{display:flex;flex-direction:column;background:#fff;border:1px solid #f8bbd0;border-radius:12px;overflow:hidden;text-decoration:none;color:#2b1620;box-shadow:0 2px 8px rgba(0,0,0,.05);}',
    '.bd-card img{width:100%;height:120px;object-fit:cover;background:#fce4ec;}',
    '.bd-card-body{padding:8px;display:flex;flex-direction:column;gap:4px;flex:1;}',
    '.bd-card-title{font-size:12px;font-weight:600;line-height:1.3;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;}',
    '.bd-card-price{font-size:12.5px;font-weight:700;color:#c2185b;margin-top:auto;}',
    '.bd-card-cta{font-size:11px;font-weight:700;color:#fff;background:#e91e8c;text-align:center;padding:5px;border-radius:6px;margin-top:4px;}',
    '.bd-footer{padding:10px 12px;background:#fff;border-top:1px solid #f8bbd0;display:flex;gap:8px;align-items:center;}',
    '.bd-input{flex:1;border:1.5px solid #f48fb1;border-radius:999px;padding:10px 14px;font-size:14px;outline:none;background:#fff9fc;color:#2b1620;}',
    '.bd-input:focus{border-color:#e91e8c;}',
    '.bd-send{background:#e91e8c;color:#fff;border:none;border-radius:999px;padding:10px 16px;font-size:13.5px;font-weight:700;cursor:pointer;}',
    '.bd-send:disabled{opacity:.55;cursor:not-allowed;}',
    '.bd-mic{flex:0 0 auto;width:40px;height:40px;border-radius:50%;border:1.5px solid #f48fb1;background:#fff0f6;color:#c2185b;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;font-size:18px;transition:all .15s ease;}',
    '.bd-mic:hover{background:#fce4ec;border-color:#e91e8c;}',
    '.bd-mic.recording{background:#e11d48;border-color:#e11d48;color:#fff;animation:bdPulse 1.1s infinite;}',
    '@keyframes bdPulse{0%{box-shadow:0 0 0 0 rgba(225,29,72,.55);}70%{box-shadow:0 0 0 10px rgba(225,29,72,0);}100%{box-shadow:0 0 0 0 rgba(225,29,72,0);}}',
    '.bd-voice-hint{padding:5px 14px;background:#ffe4ec;color:#9f1239;font-size:12px;font-weight:600;text-align:center;border-top:1px solid #fecdd3;display:none;}',
    '.bd-voice-hint.show{display:block;}',
    '.bd-signup-card{background:#fff;border:2px solid #f48fb1;border-radius:16px;padding:16px;box-shadow:0 6px 20px rgba(233,30,140,.12);display:flex;flex-direction:column;gap:10px;}',
    '.bd-signup-card h5{margin:0;color:#880e4f;font-size:15px;font-weight:700;}',
    '.bd-signup-card p{margin:0;color:#5a3a4a;font-size:12.5px;line-height:1.45;}',
    '.bd-signup-card input[type="text"],.bd-signup-card input[type="tel"],.bd-signup-card input[type="email"]{width:100%;box-sizing:border-box;border:1.5px solid #f48fb1;border-radius:10px;padding:10px 12px;font-size:13.5px;outline:none;background:#fff9fc;color:#2b1620;}',
    '.bd-signup-card input:focus{border-color:#e91e8c;}',
    '.bd-consent{display:flex;align-items:flex-start;gap:8px;font-size:12px;color:#4a2b3a;line-height:1.35;cursor:pointer;}',
    '.bd-consent input{margin-top:2px;accent-color:#e91e8c;}',
    '.bd-signup-submit{background:linear-gradient(135deg,#e91e8c,#c2185b);color:#fff;border:none;border-radius:10px;padding:11px;font-size:14px;font-weight:700;cursor:pointer;}',
    '.bd-signup-submit:disabled{opacity:.6;cursor:not-allowed;}',
    '.bd-signup-err{color:#be123c;font-size:12px;font-weight:600;display:none;}',
    '.bd-topbar{display:flex;justify-content:space-between;align-items:center;padding:6px 14px;background:#fce4ec;border-bottom:1px solid #f8bbd0;font-size:11.5px;color:#880e4f;}',
    '.bd-topbar button,.bd-topbar a{background:none;border:none;color:#c2185b;font-weight:700;cursor:pointer;text-decoration:none;font-size:11.5px;padding:0;}'
  ].join('');
  document.head.appendChild(style);

  // Build DOM
  var root = document.createElement('div');
  root.id = 'barbie-doll-root';
  root.innerHTML = [
    '<button id="barbie-doll-fab" type="button" aria-label="Open Barbie Doll AI Beauty Support">',
    '  <img src="' + AVATAR_URL + '" alt="Barbie Doll AI Bot">',
    '  <span>Barbie Doll<small>AI Beauty Support</small></span>',
    '</button>',
    '<div id="barbie-doll-backdrop"></div>',
    '<aside id="barbie-doll-panel" role="dialog" aria-modal="true" aria-label="Barbie Doll AI Beauty Assistant">',
    '  <div class="bd-header">',
    '    <img src="' + AVATAR_URL + '" alt="Barbie Doll">',
    '    <div class="bd-header-info">',
    '      <h3>Barbie Doll AI</h3>',
    '      <p>Beautician &amp; Skin Specialist • Instant Support</p>',
    '    </div>',
    '    <button class="bd-btn-icon" id="bd-close" type="button" aria-label="Close">×</button>',
    '  </div>',
    '  <div class="bd-topbar" id="bd-topbar" style="display:none;">',
    '    <button type="button" id="bd-change-lang">Change Language</button>',
    '    <a href="' + WHATSAPP_URL + '" target="_blank" rel="noopener">WhatsApp Support ↗</a>',
    '  </div>',
    '  <div class="bd-body" id="bd-body"></div>',
    '  <div class="bd-voice-hint" id="bd-voice-hint"></div>',
    '  <form class="bd-footer" id="bd-form" style="display:none;">',
    '    <button class="bd-mic" id="bd-mic" type="button" aria-label="Voice message" title="Tap to speak">🎤</button>',
    '    <input class="bd-input" id="bd-input" type="text" autocomplete="off" />',
    '    <button class="bd-send" id="bd-send" type="submit">Send</button>',
    '  </form>',
    '</aside>'
  ].join('');
  document.body.appendChild(root);

  var fab = document.getElementById('barbie-doll-fab');
  var backdrop = document.getElementById('barbie-doll-backdrop');
  var panel = document.getElementById('barbie-doll-panel');
  var closeBtn = document.getElementById('bd-close');
  var bodyEl = document.getElementById('bd-body');
  var formEl = document.getElementById('bd-form');
  var inputEl = document.getElementById('bd-input');
  var sendBtn = document.getElementById('bd-send');
  var micBtn = document.getElementById('bd-mic');
  var voiceHintEl = document.getElementById('bd-voice-hint');
  var topbarEl = document.getElementById('bd-topbar');
  var changeLangBtn = document.getElementById('bd-change-lang');

  var mediaRecorder = null;
  var audioChunks = [];
  var isRecording = false;
  var activeStream = null;

  function setVoiceHint(text) {
    if (!text) {
      voiceHintEl.classList.remove('show');
      voiceHintEl.textContent = '';
    } else {
      voiceHintEl.textContent = text;
      voiceHintEl.classList.add('show');
    }
  }

  function stopStream() {
    if (activeStream) {
      activeStream.getTracks().forEach(function (t) { try { t.stop(); } catch (_) {} });
      activeStream = null;
    }
  }

  function pickMimeType() {
    if (!window.MediaRecorder || !MediaRecorder.isTypeSupported) return '';
    var candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
    for (var i = 0; i < candidates.length; i++) {
      if (MediaRecorder.isTypeSupported(candidates[i])) return candidates[i];
    }
    return '';
  }

  function sendVoiceBlob(blob, mimeType) {
    if (!blob || !blob.size) return;
    state.loading = true;
    sendBtn.disabled = true;
    micBtn.disabled = true;
    var typing = appendMessage(
      'bot',
      state.lang === 'ur' ? 'آواز سن کر جواب تیار کر رہی ہوں...' : 'Listening & preparing reply...',
      state.lang === 'ur'
    );
    var reader = new FileReader();
    reader.onloadend = function () {
      var dataUrl = String(reader.result || '');
      var base64 = dataUrl.split(',')[1] || '';
      var endpoint = (API_BASE ? API_BASE.replace(/\/+$/, '') : '') + '/api/barbie/voice';
      fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          language: state.lang,
          audioBase64: base64,
          mimeType: (mimeType || blob.type || 'audio/webm').split(';')[0],
          history: state.history.slice(-6)
        })
      })
        .then(function (r) { return r.json(); })
        .then(function (data) {
          typing.remove();
          if (data && data.transcript) {
            appendMessage('user', '🎤 ' + data.transcript, state.lang === 'ur');
            state.history.push({ role: 'user', content: data.transcript });
          }
          var reply = data && data.reply ? data.reply : 'Sorry, please try again.';
          appendMessage('bot', reply, state.lang === 'ur');
          state.history.push({ role: 'assistant', content: reply });
          if (data && Array.isArray(data.products) && data.products.length) {
            appendProducts(data.products);
          }
          recordBotReply();
        })
        .catch(function () {
          typing.textContent = state.lang === 'ur'
            ? 'معذرت، آواز ابھی نہیں بھیجی جا سکی۔ براہ کرم دوبارہ کوشش کریں۔'
            : 'Sorry, could not process your voice message right now. Please try again.';
        })
        .finally(function () {
          state.loading = false;
          if (!isGuestLimitReached()) {
            sendBtn.disabled = false;
            micBtn.disabled = false;
          }
        });
    };
    reader.readAsDataURL(blob);
  }

  micBtn.addEventListener('click', function () {
    if (state.loading || !state.lang) return;
    if (isGuestLimitReached()) { showSignupCard(); return; }
    if (isRecording && mediaRecorder) {
      try { mediaRecorder.stop(); } catch (_) {}
      isRecording = false;
      micBtn.classList.remove('recording');
      setVoiceHint('');
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
      appendMessage(
        'bot',
        state.lang === 'ur'
          ? 'آپ کا براؤزر وائس ریکارڈنگ کو سپورٹ نہیں کرتا۔ براہ کرم ٹائپ کر کے پوچھیں۔'
          : 'Your browser does not support voice recording. Please type your message instead.',
        state.lang === 'ur'
      );
      return;
    }
    navigator.mediaDevices.getUserMedia({ audio: true })
      .then(function (stream) {
        activeStream = stream;
        audioChunks = [];
        var chosenMime = pickMimeType();
        mediaRecorder = chosenMime ? new MediaRecorder(stream, { mimeType: chosenMime }) : new MediaRecorder(stream);
        mediaRecorder.ondataavailable = function (ev) {
          if (ev.data && ev.data.size > 0) audioChunks.push(ev.data);
        };
        mediaRecorder.onstop = function () {
          var finalMime = mediaRecorder.mimeType || chosenMime || 'audio/webm';
          var blob = new Blob(audioChunks, { type: finalMime });
          stopStream();
          sendVoiceBlob(blob, finalMime);
        };
        mediaRecorder.start();
        isRecording = true;
        micBtn.classList.add('recording');
        setVoiceHint(
          state.lang === 'ur'
            ? '🔴 سن رہی ہوں... بھیجنے کے لیے مائیک دوبارہ دبائیں'
            : state.lang === 'roman_ur'
              ? '🔴 Sun rahi hoon... bhejne ke liye mic dobara dabayein'
              : '🔴 Listening... tap mic again to send'
        );
      })
      .catch(function () {
        appendMessage(
          'bot',
          state.lang === 'ur'
            ? 'مائیک کی اجازت نہیں ملی۔ براہ کرم براؤزر میں مائیکروفون کی اجازت دیں۔'
            : 'Microphone permission was denied. Please allow mic access or type your message.',
          state.lang === 'ur'
        );
      });
  });

  function esc(str) {
    return String(str || '').replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  function renderLanguageScreen() {
    state.lang = null;
    state.history = [];
    topbarEl.style.display = 'none';
    formEl.style.display = 'none';
    bodyEl.innerHTML = [
      '<div class="bd-lang-screen">',
      '  <img src="' + AVATAR_URL + '" alt="Barbie Doll AI Bot">',
      '  <h4>Choose Language to Chat</h4>',
      '  <p>بات چیت کے لیے اپنی زبان منتخب کریں</p>',
      '  <button class="bd-lang-btn" data-lang="en">1. English</button>',
      '  <button class="bd-lang-btn" data-lang="ur">2. اردو (Urdu)</button>',
      '  <button class="bd-lang-btn" data-lang="roman_ur">3. Roman Urdu</button>',
      '</div>'
    ].join('');
    Array.prototype.forEach.call(bodyEl.querySelectorAll('.bd-lang-btn'), function (btn) {
      btn.addEventListener('click', function () {
        selectLanguage(btn.getAttribute('data-lang'));
      });
    });
  }

  function selectLanguage(lang) {
    state.lang = lang;
    state.history = [];
    state.guestReplies = 0;
    state.signupShown = false;
    bodyEl.innerHTML = '';
    topbarEl.style.display = 'flex';
    formEl.style.display = 'flex';
    inputEl.disabled = false;
    sendBtn.disabled = false;
    micBtn.disabled = false;
    inputEl.placeholder = PLACEHOLDERS[lang] || PLACEHOLDERS.en;
    inputEl.dir = lang === 'ur' ? 'rtl' : 'ltr';
    appendMessage('bot', GREETINGS[lang] || GREETINGS.en, lang === 'ur');
    state.history.push({ role: 'assistant', content: GREETINGS[lang] || GREETINGS.en });
    inputEl.focus();
  }

  function isGuestLimitReached() {
    return !state.customer && state.guestReplies >= GUEST_LIMIT;
  }

  function recordBotReply() {
    if (!state.customer) {
      state.guestReplies += 1;
      if (state.guestReplies >= GUEST_LIMIT && !state.signupShown) {
        showSignupCard();
      }
    }
  }

  function showSignupCard() {
    if (state.signupShown || state.customer) return;
    state.signupShown = true;
    inputEl.disabled = true;
    sendBtn.disabled = true;
    micBtn.disabled = true;

    var isUr = state.lang === 'ur';
    var isRom = state.lang === 'roman_ur';
    var title = isUr
      ? 'مزید بات چیت جاری رکھنے کے لیے سائن اپ کریں'
      : isRom
        ? 'Mazeed chat jari rakhne ke liye Sign Up karein'
        : 'Sign up to continue unlimited chatting';
    var desc = isUr
      ? 'آپ نے 5 مفت جوابات استعمال کر لیے ہیں۔ لامحدود چیٹنگ کے لیے اپنا واٹس ایپ نمبر درج کریں۔ پروموشنز کی اجازت اختیاری ہے۔'
      : isRom
        ? 'Aap ne 5 free answers istemal kar liye hain. Unlimited chatting ke liye apna WhatsApp number darj karein. Promotions ki ijazat optional hai.'
        : 'You have used your 5 free answers for this session. Enter your WhatsApp number to unlock unlimited chat sessions. Promotional messages are completely optional.';
    var waLabel = isUr ? 'واٹس ایپ پر پروموشنز بھیجنے کی اجازت دیں (اختیاری)' : isRom ? 'WhatsApp par promotions bhejne ki ijazat dein (optional)' : 'Allow us to send promotions on WhatsApp (optional)';
    var emLabel = isUr ? 'ای میل پر پروموشنز بھیجنے کی اجازت دیں (اختیاری)' : isRom ? 'Email par promotions bhejne ki ijazat dein (optional)' : 'Allow us to send promotions on Email (optional)';
    var btnText = isUr ? 'سائن اپ کریں اور چیٹ جاری رکھیں' : isRom ? 'Sign Up karein aur Chat jari rakhein' : 'Sign Up & Continue Chat';

    var card = document.createElement('form');
    card.className = 'bd-signup-card';
    if (isUr) card.dir = 'rtl';
    card.innerHTML = [
      '<h5>' + title + '</h5>',
      '<p>' + desc + '</p>',
      '<input type="tel" name="whatsapp" placeholder="WhatsApp Number (e.g. 03001234567) *" required />',
      '<input type="text" name="name" placeholder="Name (optional)" />',
      '<input type="email" name="email" placeholder="Email (optional)" />',
      '<label class="bd-consent"><input type="checkbox" name="allowWhatsappPromo" checked /><span>' + waLabel + '</span></label>',
      '<label class="bd-consent"><input type="checkbox" name="allowEmailPromo" checked /><span>' + emLabel + '</span></label>',
      '<div class="bd-signup-err"></div>',
      '<button type="submit" class="bd-signup-submit">' + btnText + '</button>'
    ].join('');

    var errEl = card.querySelector('.bd-signup-err');
    var submitBtn = card.querySelector('.bd-signup-submit');
    var waCb = card.elements.allowWhatsappPromo;
    var emCb = card.elements.allowEmailPromo;
    var bothUncheckedAlert = isUr
      ? 'آپ ہمارے خاص کسٹمرز کے لیے بہت اچھی پرسنل آفرز مس کرنے جا رہے ہیں۔'
      : isRom
        ? 'Aap hamare special customers ke liye bohat achi personal offers miss karne ja rahe hain!'
        : 'You are going to miss very good personal offers from us to our special customers!';

    function handlePromoToggle() {
      if (!waCb.checked && !emCb.checked) {
        window.alert(bothUncheckedAlert);
      }
    }
    waCb.addEventListener('change', handlePromoToggle);
    emCb.addEventListener('change', handlePromoToggle);

    card.addEventListener('submit', function (e) {
      e.preventDefault();
      var wa = card.elements.whatsapp.value.trim();
      var digits = wa.replace(/\D/g, '');
      if (digits.length < 7) {
        errEl.textContent = isUr ? 'براہ کرم درست واٹس ایپ نمبر درج کریں۔' : 'Please enter a valid WhatsApp number.';
        errEl.style.display = 'block';
        return;
      }
      errEl.style.display = 'none';
      submitBtn.disabled = true;
      var endpoint = (API_BASE ? API_BASE.replace(/\/+$/, '') : '') + '/api/barbie/signup';
      fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          whatsapp: wa,
          name: card.elements.name.value.trim(),
          email: card.elements.email.value.trim(),
          allowWhatsappPromo: !!card.elements.allowWhatsappPromo.checked,
          allowEmailPromo: !!card.elements.allowEmailPromo.checked,
          language: state.lang
        })
      })
        .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
        .then(function (res) {
          if (!res.ok || !res.data || !res.data.ok) {
            errEl.textContent = (res.data && res.data.error) || 'Could not save sign up. Please try again.';
            errEl.style.display = 'block';
            submitBtn.disabled = false;
            return;
          }
          state.customer = res.data.customer;
          saveCustomer(state.customer);
          card.remove();
          inputEl.disabled = false;
          sendBtn.disabled = false;
          micBtn.disabled = false;
          appendMessage(
            'bot',
            isUr
              ? 'شکریہ محترم! آپ سائن ان ہو چکے ہیں، اب آپ لامحدود سوالات پوچھ سکتے ہیں۔'
              : isRom
                ? 'Shukriya mohtaram! Aap sign in ho chuke hain, ab aap unlimited sawalat pooch sakte hain.'
                : 'Thank you! You are now signed in and can enjoy unlimited chat sessions with Barbie Doll.',
            isUr
          );
          inputEl.focus();
        })
        .catch(function () {
          errEl.textContent = 'Connection error. Please try again.';
          errEl.style.display = 'block';
          submitBtn.disabled = false;
        });
    });

    bodyEl.appendChild(card);
    bodyEl.scrollTop = bodyEl.scrollHeight;
  }

  function appendMessage(role, text, isRtl) {
    var div = document.createElement('div');
    div.className = 'bd-msg ' + role + (isRtl ? ' rtl' : '');
    div.textContent = text;
    bodyEl.appendChild(div);
    bodyEl.scrollTop = bodyEl.scrollHeight;
    return div;
  }

  function appendProducts(products) {
    if (!Array.isArray(products) || !products.length) return;
    var grid = document.createElement('div');
    grid.className = 'bd-products';
    grid.innerHTML = products.map(function (p) {
      return [
        '<a class="bd-card" href="' + esc(p.url) + '" target="_blank" rel="noopener">',
        p.image ? '<img src="' + esc(p.image) + '" alt="' + esc(p.title) + '" loading="lazy">' : '',
        '  <div class="bd-card-body">',
        '    <div class="bd-card-title">' + esc(p.title) + '</div>',
        '    <div class="bd-card-price">' + esc(p.price || 'View Price') + '</div>',
        '    <div class="bd-card-cta">View Product</div>',
        '  </div>',
        '</a>'
      ].join('');
    }).join('');
    bodyEl.appendChild(grid);
    bodyEl.scrollTop = bodyEl.scrollHeight;
  }

  function openChat() {
    state.open = true;
    panel.classList.add('open');
    backdrop.classList.add('open');
    if (!state.lang) renderLanguageScreen();
  }

  function closeChat() {
    state.open = false;
    panel.classList.remove('open');
    backdrop.classList.remove('open');
  }

  fab.addEventListener('click', openChat);
  backdrop.addEventListener('click', closeChat);
  closeBtn.addEventListener('click', closeChat);
  changeLangBtn.addEventListener('click', renderLanguageScreen);

  formEl.addEventListener('submit', function (e) {
    e.preventDefault();
    var text = inputEl.value.trim();
    if (!text || state.loading || !state.lang) return;
    if (isGuestLimitReached()) { showSignupCard(); return; }
    inputEl.value = '';
    appendMessage('user', text, state.lang === 'ur');
    state.history.push({ role: 'user', content: text });
    state.loading = true;
    sendBtn.disabled = true;

    var typing = appendMessage('bot', state.lang === 'ur' ? 'لکھ رہی ہوں...' : 'Typing...', state.lang === 'ur');
    var endpoint = (API_BASE ? API_BASE.replace(/\/+$/, '') : '') + '/api/barbie/chat';

    fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        language: state.lang,
        message: text,
        history: state.history.slice(-6)
      })
    })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        typing.remove();
        var reply = data && data.reply ? data.reply : 'Sorry, please try again.';
        appendMessage('bot', reply, state.lang === 'ur');
        state.history.push({ role: 'assistant', content: reply });
        if (data && Array.isArray(data.products) && data.products.length) {
          appendProducts(data.products);
        }
        recordBotReply();
      })
      .catch(function () {
        typing.textContent = state.lang === 'ur'
          ? 'معذرت، ابھی رابطہ نہیں ہو سکا۔ براہ کرم تھوڑی دیر بعد کوشش کریں۔'
          : 'Sorry, I could not connect right now. Please try again in a moment.';
      })
      .finally(function () {
        state.loading = false;
        if (!isGuestLimitReached()) {
          sendBtn.disabled = false;
          inputEl.focus();
        }
      });
  });
})();
