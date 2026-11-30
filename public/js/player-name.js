(function(global) {
  var MAX_PLAYER_NAME = 80;
  // Keep in sync with lib/results.js sanitizePlayerName
  var SAFE_NAME_RE = /^[^\u0000-\u001F\u007F<>`\\&"]+$/;
  var FORBIDDEN_MESSAGE =
    'Invalid characters in team name. Permitted characters include A–Z, numbers, and spaces.';

  function validatePlayerName(raw) {
    var name = String(raw == null ? '' : raw).trim();
    if (!name) {
      return { ok: false, error: 'Enter a team name', name: '' };
    }
    if (name.length > MAX_PLAYER_NAME) {
      return { ok: false, error: 'Team name is too long (max 80 characters)', name: '' };
    }
    if (!SAFE_NAME_RE.test(name) || /javascript:|data:|vbscript:/i.test(name)) {
      return { ok: false, error: FORBIDDEN_MESSAGE, name: '' };
    }
    return { ok: true, error: '', name: name };
  }

  function applyPlayerNameValidity(input, errorEl) {
    if (!input) {
      return { ok: false, error: 'Enter a team name', name: '' };
    }
    var result = validatePlayerName(input.value);
    if (typeof input.setCustomValidity === 'function') {
      input.setCustomValidity(result.ok ? '' : result.error);
    }
    if (errorEl) {
      if (result.ok) {
        errorEl.classList.add('hidden');
        if (!errorEl.dataset.defaultText) {
          errorEl.dataset.defaultText = errorEl.textContent || '';
        }
      } else {
        errorEl.textContent = result.error;
        errorEl.classList.remove('hidden');
      }
    }
    return result;
  }

  function bindPlayerNameInput(input, errorEl) {
    if (!input || input.dataset.playerNameBound === '1') {
      return;
    }
    input.dataset.playerNameBound = '1';
    input.addEventListener('input', function() {
      applyPlayerNameValidity(input, errorEl);
    });
    input.addEventListener('blur', function() {
      applyPlayerNameValidity(input, errorEl);
    });
  }

  global.validatePlayerName = validatePlayerName;
  global.applyPlayerNameValidity = applyPlayerNameValidity;
  global.bindPlayerNameInput = bindPlayerNameInput;
  global.PLAYER_NAME_FORBIDDEN_MESSAGE = FORBIDDEN_MESSAGE;
})(typeof window !== 'undefined' ? window : global);
