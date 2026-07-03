(() => {
  // ─── State ────────────────────────────────────────────────────────────────────
  let fields = [];        // Array of { id, name, value }
  let editingId = null;   // null = adding new, string = editing existing
  let searchQuery = '';

  // ─── DOM References ───────────────────────────────────────────────────────────
  const btnShowAdd     = document.getElementById('btnShowAdd');
  const btnAutofill    = document.getElementById('btnAutofill');
  const autofillResult = document.getElementById('autofillResult');
  const btnCloseForm   = document.getElementById('btnCloseForm');
  const btnCancelForm  = document.getElementById('btnCancelForm');
  const btnSaveField   = document.getElementById('btnSaveField');
  const formPanel      = document.getElementById('formPanel');
  const formPanelTitle = document.getElementById('formPanelTitle');
  const fieldNameInput = document.getElementById('fieldName');
  const fieldValueInput= document.getElementById('fieldValue');
  const fieldsList     = document.getElementById('fieldsList');
  const emptyState     = document.getElementById('emptyState');
  const searchInput    = document.getElementById('searchInput');
  const toast          = document.getElementById('toast');

  // ─── Storage Helpers ──────────────────────────────────────────────────────────
  function loadFields() {
    return new Promise(resolve => {
      if (typeof chrome !== 'undefined' && chrome.storage) {
        chrome.storage.local.get(['formfill_fields'], result => {
          resolve(result.formfill_fields || []);
        });
      } else {
        // Fallback for testing outside Chrome
        const raw = localStorage.getItem('formfill_fields');
        resolve(raw ? JSON.parse(raw) : []);
      }
    });
  }

  function saveFields(data) {
    return new Promise(resolve => {
      if (typeof chrome !== 'undefined' && chrome.storage) {
        chrome.storage.local.set({ formfill_fields: data }, resolve);
      } else {
        localStorage.setItem('formfill_fields', JSON.stringify(data));
        resolve();
      }
    });
  }

  function generateId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  // ─── Toast ────────────────────────────────────────────────────────────────────
  let toastTimer;
  function showToast(msg) {
    clearTimeout(toastTimer);
    toast.textContent = msg;
    toast.classList.add('show');
    toastTimer = setTimeout(() => toast.classList.remove('show'), 2000);
  }

  // ─── Render ───────────────────────────────────────────────────────────────────
  function render() {
    const query = searchQuery.toLowerCase().trim();
    const visible = query
      ? fields.filter(f =>
          f.name.toLowerCase().includes(query) ||
          f.value.toLowerCase().includes(query)
        )
      : fields;

    fieldsList.innerHTML = '';

    if (fields.length === 0) {
      emptyState.style.display = 'flex';
      fieldsList.style.display = 'none';
      return;
    }

    emptyState.style.display = 'none';
    fieldsList.style.display = 'flex';

    if (visible.length === 0) {
      fieldsList.innerHTML = `<li class="no-results">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
          <circle cx="11" cy="11" r="7" stroke="#cbd5e1" stroke-width="1.5"/>
          <path d="M16.5 16.5l3.5 3.5" stroke="#cbd5e1" stroke-width="1.5" stroke-linecap="round"/>
        </svg>
        No results for "<strong>${escapeHtml(query)}</strong>"
      </li>`;
      return;
    }

    visible.forEach(field => {
      const li = document.createElement('li');
      li.className = 'field-item';
      li.dataset.id = field.id;
      li.innerHTML = `
        <div class="field-content">
          <div class="field-name">${escapeHtml(field.name)}</div>
          <div class="field-value">${escapeHtml(field.value)}</div>
        </div>
        <div class="field-actions">
          <button class="field-btn copy" title="Copy value" data-id="${field.id}">
            <svg viewBox="0 0 24 24" fill="none">
              <rect x="9" y="9" width="11" height="11" rx="2" stroke="currentColor" stroke-width="1.8"/>
              <path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" stroke="currentColor" stroke-width="1.8"/>
            </svg>
          </button>
          <button class="field-btn edit" title="Edit" data-id="${field.id}">
            <svg viewBox="0 0 24 24" fill="none">
              <path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
              <path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
            </svg>
          </button>
          <button class="field-btn delete" title="Delete" data-id="${field.id}">
            <svg viewBox="0 0 24 24" fill="none">
              <path d="M3 6h18M8 6V4h8v2M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
          </button>
        </div>
      `;
      fieldsList.appendChild(li);
    });
  }

  function escapeHtml(str) {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // ─── Form Panel ───────────────────────────────────────────────────────────────
  function openFormPanel(mode = 'add', field = null) {
    editingId = mode === 'edit' ? field.id : null;
    formPanelTitle.textContent = mode === 'edit' ? 'Edit Field' : 'Add New Field';
    fieldNameInput.value  = field ? field.name  : '';
    fieldValueInput.value = field ? field.value : '';
    formPanel.style.display = 'block';
    fieldNameInput.focus();
  }

  function closeFormPanel() {
    formPanel.style.display = 'none';
    editingId = null;
    fieldNameInput.value = '';
    fieldValueInput.value = '';
  }

  // ─── CRUD Actions ─────────────────────────────────────────────────────────────
  async function saveField() {
    const name  = fieldNameInput.value.trim();
    const value = fieldValueInput.value.trim();

    if (!name) {
      fieldNameInput.focus();
      fieldNameInput.style.borderColor = '#ef4444';
      setTimeout(() => fieldNameInput.style.borderColor = '', 1500);
      showToast('Please enter a field name');
      return;
    }
    if (!value) {
      fieldValueInput.focus();
      fieldValueInput.style.borderColor = '#ef4444';
      setTimeout(() => fieldValueInput.style.borderColor = '', 1500);
      showToast('Please enter a value');
      return;
    }

    if (editingId) {
      fields = fields.map(f =>
        f.id === editingId ? { ...f, name, value } : f
      );
      showToast('Field updated');
    } else {
      fields.push({ id: generateId(), name, value });
      showToast('Field saved');
    }

    await saveFields(fields);
    closeFormPanel();
    render();
  }

  async function deleteField(id) {
    fields = fields.filter(f => f.id !== id);
    await saveFields(fields);
    render();
    showToast('Field deleted');
  }

  async function copyValue(id) {
    const field = fields.find(f => f.id === id);
    if (!field) return;

    try {
      await navigator.clipboard.writeText(field.value);
      showToast(`Copied: ${field.name}`);
    } catch {
      // Fallback for environments where clipboard API isn't available
      const ta = document.createElement('textarea');
      ta.value = field.value;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      showToast(`Copied: ${field.name}`);
    }
  }

  // ─── Autofill ─────────────────────────────────────────────────────────────────
  btnAutofill.addEventListener('click', async () => {
    if (fields.length === 0) {
      showToast('No fields saved yet — add some first!');
      return;
    }

    btnAutofill.disabled = true;
    btnAutofill.classList.add('loading');

    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

      // Try sending message; content script may not be injected on special pages
      let response;
      try {
        response = await chrome.tabs.sendMessage(tab.id, { type: 'AUTOFILL', fields });
      } catch {
        // Content script not ready — inject it on demand and retry
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
        response = await chrome.tabs.sendMessage(tab.id, { type: 'AUTOFILL', fields });
      }

      showAutofillResult(response);
    } catch (err) {
      showToast('Cannot autofill this page (restricted URL)');
    } finally {
      btnAutofill.disabled = false;
      btnAutofill.classList.remove('loading');
    }
  });

  function showAutofillResult(response) {
    const { filled, matches } = response;

    if (filled === 0) {
      autofillResult.innerHTML = `
        <span class="result-icon result-warn">
          <svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2"/><path d="M12 8v4M12 16h.01" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
        </span>
        <span>No matching fields found on this page</span>
      `;
      autofillResult.className = 'autofill-result warn';
    } else {
      const names = matches.map(m => m.fieldName).join(', ');
      autofillResult.innerHTML = `
        <span class="result-icon result-ok">
          <svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2"/><path d="M8 12l3 3 5-5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </span>
        <span>Filled <strong>${filled}</strong> field${filled !== 1 ? 's' : ''}: ${names}</span>
      `;
      autofillResult.className = 'autofill-result ok';
    }

    autofillResult.style.display = 'flex';

    // Auto-hide after 5 seconds
    clearTimeout(autofillResult._timer);
    autofillResult._timer = setTimeout(() => {
      autofillResult.style.display = 'none';
    }, 5000);
  }

  // ─── Event Listeners ──────────────────────────────────────────────────────────
  btnShowAdd.addEventListener('click', () => {
    if (formPanel.style.display === 'block' && editingId === null) {
      closeFormPanel();
    } else {
      openFormPanel('add');
    }
  });

  btnCloseForm.addEventListener('click', closeFormPanel);
  btnCancelForm.addEventListener('click', closeFormPanel);
  btnSaveField.addEventListener('click', saveField);

  // Allow Ctrl+Enter / Cmd+Enter to save
  formPanel.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') saveField();
    if (e.key === 'Escape') closeFormPanel();
  });

  // Delegate clicks on field list buttons
  fieldsList.addEventListener('click', e => {
    const btn = e.target.closest('.field-btn');
    if (!btn) return;
    const id = btn.dataset.id;

    if (btn.classList.contains('copy')) {
      copyValue(id);
    } else if (btn.classList.contains('edit')) {
      const field = fields.find(f => f.id === id);
      if (field) openFormPanel('edit', field);
    } else if (btn.classList.contains('delete')) {
      deleteField(id);
    }
  });

  searchInput.addEventListener('input', () => {
    searchQuery = searchInput.value;
    render();
  });

  // ─── Init ─────────────────────────────────────────────────────────────────────
  (async () => {
    fields = await loadFields();
    render();
  })();
})();
