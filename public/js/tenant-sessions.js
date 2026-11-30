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


function loadSessions() {

  return jsonFetch('/tenants/' + window.TENANT_ID + '/sessions').then(function(rows) {
    return Promise.all(rows.map(function(session) {
      return jsonFetch('/tenants/' + window.TENANT_ID + '/sessions/' + session._id + '/results')
        .then(function(results) {
          session._resultCount = results.length;
          return session;
        });
    }));
  }).then(function(rows) {
    var body = document.querySelector('#sessions-table tbody');
    body.innerHTML = '';
    rows.forEach(function(session) {
      var tr = document.createElement('tr');
      tr.className = 'clickable-row';
      tr.dataset.href = '/tenants/' + window.TENANT_ID + '/sessions/' + session._id;
      tr.innerHTML =
        '<td>' + (session.name || '') + '</td>' +
        '<td>' + formatCreatedAt(session.createdAt) + '</td>' +
        '<td>' + session._resultCount + '</td>';
      body.appendChild(tr);
    });
    initAdminTable('#sessions-table', {
      order: [[1, 'desc']]
    });
    $('#sessions-table tbody').off('click').on('click', 'tr.clickable-row', function() {
      var href = $(this).data('href');
      if (href) {
        window.location = href;
      }
    });
  }).catch(function(error) {
    message('sessions-message', error.message);
  });
}

var sessionModal = document.getElementById('session-modal');

document.getElementById('open-session-modal').addEventListener('click', function() {
  message('session-modal-message', '');
  document.getElementById('create-session-form').reset();
  openModal(sessionModal);
  document.getElementById('session-name').focus();
});

document.getElementById('create-session-form').addEventListener('submit', function(event) {
  if (event.submitter && event.submitter.value === 'cancel') {
    return;
  }
  event.preventDefault();
  jsonFetch('/tenants/' + window.TENANT_ID + '/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: document.getElementById('session-name').value
    })
  }).then(function(session) {
    closeModal(sessionModal);
    if (session && session._id) {
      window.location = '/tenants/' + window.TENANT_ID + '/sessions/' + session._id;
      return;
    }
    message('sessions-message', 'Session created');
    return loadSessions();
  }).catch(function(error) {
    message('session-modal-message', error.message);
  });
});

loadSessions();
