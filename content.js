// content.js — injected into every page to handle autofill

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === 'AUTOFILL') {
    const result = autofill(msg.fields);
    sendResponse(result);
  }
  if (msg.type === 'PING') {
    sendResponse({ alive: true });
  }
  return true;
});

// ─── Main Autofill ────────────────────────────────────────────────────────────

function autofill(fields) {
  const inputs = getVisibleInputs();
  let filled = 0;
  const matches = [];
  const usedFields = new Set(); // prevent same stored field filling multiple inputs

  for (const input of inputs) {
    const signals = getSignals(input);
    if (signals.length === 0) continue;

    const best = findBestMatch(fields, signals, usedFields);
    if (best && best.score >= 0.4) {
      fillInput(input, best.field.value);
      filled++;
      usedFields.add(best.field.id);
      matches.push({ fieldName: best.field.name, score: Math.round(best.score * 100) });
    }
  }

  return { filled, total: inputs.length, matches };
}

// ─── DOM Helpers ──────────────────────────────────────────────────────────────

function getVisibleInputs() {
  const selector = [
    'input:not([type=hidden]):not([type=submit]):not([type=button])',
    ':not([type=reset]):not([type=checkbox]):not([type=radio])',
    ':not([type=file]):not([type=image]):not([type=color])',
    'textarea',
    'select',
  ].join('');

  return Array.from(document.querySelectorAll(selector)).filter(el => {
    if (el.disabled || el.readOnly) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });
}

function getSignals(input) {
  const signals = [];

  const push = (...values) => {
    for (const v of values) {
      const s = (v || '').trim();
      if (s) signals.push(s);
    }
  };

  // Direct attributes
  push(
    input.name,
    input.id,
    input.placeholder,
    input.getAttribute('aria-label'),
    input.title,
    input.autocomplete !== 'off' ? input.autocomplete : '',
  );

  // <label for="id">
  if (input.id) {
    try {
      const label = document.querySelector(`label[for="${CSS.escape(input.id)}"]`);
      if (label) push(label.textContent);
    } catch (_) {}
  }

  // Ancestor <label>
  const parentLabel = input.closest('label');
  if (parentLabel) push(parentLabel.textContent);

  // aria-labelledby
  const labelledBy = input.getAttribute('aria-labelledby');
  if (labelledBy) {
    for (const refId of labelledBy.split(/\s+/)) {
      const el = document.getElementById(refId);
      if (el) push(el.textContent);
    }
  }

  // aria-describedby
  const describedBy = input.getAttribute('aria-describedby');
  if (describedBy) {
    const el = document.getElementById(describedBy);
    if (el) push(el.textContent);
  }

  // Nearby visible text (previous sibling, parent's preceding text)
  const prev = input.previousElementSibling;
  if (prev) push(prev.textContent);

  const parent = input.parentElement;
  if (parent) {
    // Sibling label/span in parent
    const sibLabel = parent.querySelector('label, .label, [class*="label"]');
    if (sibLabel && sibLabel !== input) push(sibLabel.textContent);

    // Grandparent label scanning
    const gp = parent.parentElement;
    if (gp) {
      const gpLabel = gp.querySelector('label');
      if (gpLabel && gpLabel !== input) push(gpLabel.textContent);

      const gpPrev = parent.previousElementSibling;
      if (gpPrev && gpPrev.tagName !== 'INPUT' && gpPrev.tagName !== 'TEXTAREA') {
        push(gpPrev.textContent);
      }
    }
  }

  // data-testid, data-field, data-name as last resort
  push(
    input.dataset.testid,
    input.dataset.field,
    input.dataset.name,
    input.dataset.label,
  );

  return [...new Set(signals.map(s => s.trim()).filter(s => s.length > 0 && s.length < 200))];
}

// ─── Matching ─────────────────────────────────────────────────────────────────

const ALIASES = {
  name:         ['fullname', 'full name', 'your name', 'username', 'user name', 'contact name'],
  'first name': ['firstname', 'fname', 'given name', 'first'],
  'last name':  ['lastname', 'lname', 'surname', 'family name', 'last'],
  email:        ['email address', 'e-mail', 'emailaddress', 'mail'],
  phone:        ['telephone', 'mobile', 'cell', 'phonenumber', 'phone number', 'contact number', 'tel'],
  address:      ['street address', 'street', 'addr', 'address line', 'street address line'],
  city:         ['town', 'locality'],
  state:        ['province', 'region'],
  zip:          ['zipcode', 'zip code', 'postal', 'postal code', 'postcode', 'pin code', 'pincode'],
  country:      ['nation', 'country name'],
  company:      ['organization', 'organisation', 'employer', 'firm', 'business', 'company name'],
  website:      ['url', 'site', 'web', 'homepage', 'link'],
  dob:          ['date of birth', 'birthday', 'birth date', 'dateofbirth'],
  age:          ['years old'],
  gender:       ['sex'],
  username:     ['user name', 'login', 'handle'],
  password:     ['pass', 'passphrase', 'secret'],
  linkedin:     ['linkedin url', 'linkedin profile'],
  twitter:      ['twitter handle', 'x handle'],
  github:       ['github url', 'github profile'],
};

function normalize(str) {
  return str.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

function tokenize(str) {
  return normalize(str).split(' ').filter(w => w.length > 1);
}

function scoreMatch(fieldName, signals) {
  const fn = normalize(fieldName);
  const ftokens = tokenize(fieldName);
  let best = 0;

  for (const signal of signals) {
    const sn = normalize(signal);
    const stokens = tokenize(signal);

    // Exact match
    if (fn === sn) return 1.0;

    // One fully contains the other
    if (sn.includes(fn) || fn.includes(sn)) {
      best = Math.max(best, 0.88);
      continue;
    }

    // Token Jaccard overlap
    if (ftokens.length && stokens.length) {
      const common = ftokens.filter(t => stokens.includes(t)).length;
      if (common > 0) {
        const jaccard = common / (ftokens.length + stokens.length - common);
        best = Math.max(best, jaccard * 0.9);
      }

      // Partial token containment
      for (const ft of ftokens) {
        for (const st of stokens) {
          if (ft.length >= 3 && (st.includes(ft) || ft.includes(st))) {
            best = Math.max(best, 0.55);
          }
        }
      }
    }
  }

  // Alias boost — check if stored field name or signal matches known aliases
  for (const [key, alts] of Object.entries(ALIASES)) {
    const allVariants = [key, ...alts];
    const fieldMatchesKey = allVariants.some(v => fn.includes(v) || v.includes(fn));

    if (fieldMatchesKey) {
      for (const signal of signals) {
        const sn = normalize(signal);
        const signalMatchesKey = allVariants.some(v => sn.includes(v) || v.includes(sn));
        if (signalMatchesKey) best = Math.max(best, 0.78);
      }
    }
  }

  return best;
}

function findBestMatch(fields, signals, usedFields) {
  let best = null;
  let bestScore = 0;

  for (const field of fields) {
    if (usedFields.has(field.id)) continue;
    const score = scoreMatch(field.name, signals);
    if (score > bestScore) {
      bestScore = score;
      best = { field, score };
    }
  }

  return best;
}

// ─── Fill ─────────────────────────────────────────────────────────────────────

function fillInput(input, value) {
  if (input.tagName === 'SELECT') {
    fillSelect(input, value);
    return;
  }

  // Use native setter for React/Vue/Angular controlled inputs
  const proto = input.tagName === 'TEXTAREA'
    ? window.HTMLTextAreaElement.prototype
    : window.HTMLInputElement.prototype;

  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  if (descriptor && descriptor.set) {
    descriptor.set.call(input, value);
  } else {
    input.value = value;
  }

  // Fire events that frameworks listen to
  input.dispatchEvent(new Event('focus',  { bubbles: true }));
  input.dispatchEvent(new Event('input',  { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  input.dispatchEvent(new Event('blur',   { bubbles: true }));

  // Brief visual highlight so the user can see what was filled
  const prev = { bg: input.style.backgroundColor, outline: input.style.outline, transition: input.style.transition };
  input.style.transition = 'background-color 0.25s, outline 0.25s';
  input.style.backgroundColor = 'rgba(99, 102, 241, 0.18)';
  input.style.outline = '2px solid rgba(99, 102, 241, 0.5)';
  setTimeout(() => {
    input.style.backgroundColor = prev.bg;
    input.style.outline = prev.outline;
    setTimeout(() => { input.style.transition = prev.transition; }, 350);
  }, 1400);
}

function fillSelect(select, value) {
  const norm = normalize(value);
  const options = Array.from(select.options);
  const match = options.find(o =>
    normalize(o.text) === norm ||
    normalize(o.value) === norm ||
    normalize(o.text).includes(norm) ||
    norm.includes(normalize(o.text))
  );
  if (match) {
    select.value = match.value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }
}
