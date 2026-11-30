function jsonFetch(url, options) {
  options = options || {};
  options.headers = Object.assign({ 'Accept': 'application/json' }, options.headers || {});
  return fetch(url, options).then(function(response) {
    return response.json().then(function(body) {
      if (!response.ok) {
        throw new Error(body.error || 'Request failed');
      }
      return body;
    });
  });
}

function message(id, text) {
  var el = document.getElementById(id);
  if (el) {
    el.textContent = text || '';
  }
}

function openModal(dialog) {
  if (dialog && typeof dialog.showModal === 'function') {
    dialog.showModal();
  }
}

function closeModal(dialog) {
  if (dialog && dialog.open) {
    dialog.close();
  }
}

function loadTenants() {
  return jsonFetch('/tenants').then(function(rows) {
    var body = document.querySelector('#tenants-table tbody');
    body.innerHTML = '';
    rows.forEach(function(row) {
      var tr = document.createElement('tr');
      tr.className = 'clickable-row';
      tr.dataset.href = '/tenants/' + row.id;
      var expiryLabel = row.expiresOn || '—';
      if (row.expired) {
        expiryLabel = (row.expiresOn || 'Unset') + ' (expired)';
      }
      var pending = row.pendingRequestCount || 0;
      var esc = typeof escapeHtml === 'function' ? escapeHtml : function(v) { return String(v == null ? '' : v); };
      tr.innerHTML =
        '<td>' + esc(row.name) + '</td>' +
        '<td>@' + esc(row.domain) + '</td>' +
        '<td>' + esc(expiryLabel) + '</td>' +
        '<td>' + (row.memberCount || row.teacherCount || 0) + '</td>' +
        '<td>' + (pending ? pending : '—') + '</td>' +
        '<td>' + (row.sessionCount || 0) + '</td>';
      body.appendChild(tr);
    });
    initAdminTable('#tenants-table', { order: [[4, 'desc'], [0, 'asc']] });
    $('#tenants-table tbody').off('click').on('click', 'tr.clickable-row', function() {
      var href = $(this).data('href');
      if (href) {
        window.location = href;
      }
    });
  }).catch(function(error) {
    message('tenants-message', error.message);
  });
}

var tenantModal = document.getElementById('tenant-modal');

document.getElementById('open-tenant-modal').addEventListener('click', function() {
  message('tenant-modal-message', '');
  document.getElementById('create-tenant-form').reset();
  openModal(tenantModal);
  document.getElementById('tenant-name').focus();
});

document.getElementById('create-tenant-form').addEventListener('submit', function(event) {
  if (event.submitter && event.submitter.value === 'cancel') {
    return;
  }
  event.preventDefault();
  jsonFetch('/tenants', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: document.getElementById('tenant-name').value,
      domain: document.getElementById('tenant-domain').value,
      expiresAt: document.getElementById('tenant-expiresAt').value
    })
  }).then(function(tenant) {
    closeModal(tenantModal);
    window.location = '/tenants/' + tenant.id;
  }).catch(function(error) {
    message('tenant-modal-message', error.message);
  });
});

function loadUnassignedRequests() {
  if (!window.IS_ADMIN) {
    return Promise.resolve();
  }
  return jsonFetch('/account-requests').then(function(rows) {
    var el = document.getElementById('unassigned-requests');
    if (!el) {
      return;
    }
    if (!rows.length) {
      el.hidden = true;
      el.textContent = '';
      return;
    }
    el.hidden = false;
    el.textContent = rows.length + ' pending request' + (rows.length === 1 ? '' : 's') +
      ' with no matching tenant domain: ' +
      rows.map(function(row) { return row.email; }).join(', ');
  }).catch(function() {
    // Non-admins or missing endpoint — ignore
  });
}

loadTenants().then(loadUnassignedRequests);
