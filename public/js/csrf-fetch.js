(function(global) {
  function readCsrfToken() {
    if (global.CSRF_TOKEN) {
      return String(global.CSRF_TOKEN);
    }
    var match = typeof document !== 'undefined' && document.cookie
      ? document.cookie.match(/(?:^|;\s*)csrfToken=([^;]*)/)
      : null;
    return match ? decodeURIComponent(match[1]) : '';
  }

  function shouldAttach(method) {
    var verb = String(method || 'GET').toUpperCase();
    return verb !== 'GET' && verb !== 'HEAD' && verb !== 'OPTIONS';
  }

  function withCsrfHeaders(headers, method) {
    var next = new Headers(headers || {});
    if (shouldAttach(method) && !next.has('X-CSRF-Token')) {
      var token = readCsrfToken();
      if (token) {
        next.set('X-CSRF-Token', token);
      }
    }
    return next;
  }

  var originalFetch = global.fetch;
  if (typeof originalFetch === 'function') {
    global.fetch = function(input, init) {
      init = init ? Object.assign({}, init) : {};
      var method = init.method;
      if (!method && typeof input === 'object' && input && input.method) {
        method = input.method;
      }
      init.headers = withCsrfHeaders(init.headers, method);
      return originalFetch.call(this, input, init);
    };
  }

  if (global.jQuery && global.jQuery.ajaxSetup) {
    global.jQuery.ajaxSetup({
      beforeSend: function(xhr, settings) {
        if (!shouldAttach(settings.type)) {
          return;
        }
        var token = readCsrfToken();
        if (token) {
          xhr.setRequestHeader('X-CSRF-Token', token);
        }
      }
    });
  }

  global.readCsrfToken = readCsrfToken;
})(typeof window !== 'undefined' ? window : global);
