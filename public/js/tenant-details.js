function jsonFetch(url, options) {
  options = options || {};
  options.headers = Object.assign({ 'Accept': 'application/json' }, options.headers || {});
  return fetch(url, options).then(function(response) {
    if (response.status === 204) {
      return null;
    }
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

function formatCreatedAt(value) {
  if (!value) {
    return '—';
  }
  var date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return date.toISOString().slice(0, 10);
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


function loadDetails() {
  return jsonFetch('/tenants/' + window.TENANT_ID).then(function(tenant) {
    document.getElementById('tenant-heading').textContent = tenant.name;
    var current = document.querySelector('.breadcrumbs [aria-current="page"]');
    if (current && current.textContent === 'Details') {
      // keep crumb
    }
    if (window.IS_ADMIN) {
      document.getElementById('name').value = tenant.name || '';
      document.getElementById('domain').value = tenant.domain || '';
      document.getElementById('expiresAt').value = tenant.expiresOn || '';
      message('expiry-status', tenant.expired ? 'This organisation is expired. Users cannot access it until you extend the date.' : '');
      var domainInput = document.getElementById('domain');
      if (tenant.isOdi) {
        domainInput.readOnly = true;
        domainInput.title = 'ODI domain is fixed';
      }
      var danger = document.getElementById('danger-section');
      if (danger) {
        danger.classList.toggle('hidden', tenant.deletable === false || tenant.isOdi);
      }
    } else {
      document.getElementById('detail-name').textContent = tenant.name || '';
      document.getElementById('detail-domain').textContent = '@' + (tenant.domain || '');
      document.getElementById('detail-expires').textContent = tenant.expiresOn
        ? (tenant.expiresOn + (tenant.expired ? ' (expired)' : ''))
        : '—';
    }
    return tenant;
  }).catch(function(error) {
    message('details-message', error.message);
  });
}

if (window.IS_ADMIN) {
  document.getElementById('tenant-form').addEventListener('submit', function(event) {
    event.preventDefault();
    jsonFetch('/tenants/' + window.TENANT_ID, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: document.getElementById('name').value,
        domain: document.getElementById('domain').value,
        expiresAt: document.getElementById('expiresAt').value
      })
    }).then(function(tenant) {
      message('details-message', 'Saved');
      document.getElementById('tenant-heading').textContent = tenant.name;
      document.getElementById('expiresAt').value = tenant.expiresOn || '';
      message('expiry-status', tenant.expired ? 'This organisation is expired. Users cannot access it until you extend the date.' : '');
    }).catch(function(error) {
      message('details-message', error.message);
    });
  });

  var deleteBtn = document.getElementById('delete-tenant');
  if (deleteBtn) {
    deleteBtn.addEventListener('click', function() {
      if (!confirm('Delete this organisation?')) {
        return;
      }
      fetch('/tenants/' + window.TENANT_ID, {
        method: 'DELETE',
        headers: { 'Accept': 'application/json' }
      }).then(function(response) {
        if (response.status === 204) {
          window.location = '/tenants';
          return null;
        }
        return response.json().then(function(body) {
          throw new Error(body.error || 'Could not delete');
        });
      }).catch(function(error) {
        message('details-message', error.message);
      });
    });
  }
}

loadDetails();
