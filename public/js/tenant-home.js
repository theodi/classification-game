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

function formatCreatedAt(value) {
  if (!value) {
    return '';
  }
  var date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return date.toISOString().slice(0, 10);
}

function resultScore(row) {
  if (typeof row.score === 'number') {
    return row.score;
  }
  return 0;
}

function resultLabel(row) {
  return row.playerName || row.team || row.id || 'Result';
}

function renderPending(rows) {
  var wrap = document.getElementById('home-pending');
  var body = document.querySelector('[data-home-pending-list]');
  var empty = document.querySelector('[data-home-users-empty]');
  body.innerHTML = '';
  if (!rows.length) {
    wrap.classList.add('hidden');
    empty.classList.remove('hidden');
    empty.textContent = 'No pending requests';
    return;
  }
  wrap.classList.remove('hidden');
  empty.classList.add('hidden');
  rows.slice(0, 5).forEach(function(row) {
    var tr = document.createElement('tr');
    tr.innerHTML =
      '<td>' + (row.email || '') + '</td>' +
      '<td>' + (row.requestedType || row.type || '') + '</td>' +
      '<td>' + (row.note || '') + '</td>' +
      '<td></td>';
    var cell = tr.lastChild;
    var approve = document.createElement('button');
    approve.type = 'button';
    approve.textContent = 'Approve';
    approve.addEventListener('click', function() {
      decideRequest(row.id, 'approve', row.requestedType === 'selfpaced' ? 'selfpaced' : 'teacher');
    });
    var reject = document.createElement('button');
    reject.type = 'button';
    reject.textContent = 'Reject';
    reject.addEventListener('click', function() {
      decideRequest(row.id, 'reject');
    });
    cell.appendChild(approve);
    cell.appendChild(document.createTextNode(' '));
    cell.appendChild(reject);
    body.appendChild(tr);
  });
}

function decideRequest(id, decision, type) {
  var body = { decision: decision };
  if (decision === 'approve') {
    body.type = type || 'teacher';
  }
  jsonFetch('/tenants/' + window.TENANT_ID + '/requests/' + id, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  }).then(function() {
    message('home-message', decision === 'approve' ? 'Request approved' : 'Request rejected');
    return loadDashboard();
  }).catch(function(error) {
    message('home-message', error.message);
  });
}

function renderSessions(rows, results) {
  var body = document.querySelector('[data-home-sessions-list]');
  var empty = document.querySelector('[data-home-sessions-empty]');
  var table = document.getElementById('home-sessions-table');
  body.innerHTML = '';
  var counts = {};
  (results || []).forEach(function(row) {
    var sid = String(row.sessionId || '');
    if (!sid) return;
    counts[sid] = (counts[sid] || 0) + 1;
  });
  var recent = rows.slice(0, 5);
  if (!recent.length) {
    empty.classList.remove('hidden');
    if (table) table.classList.add('hidden');
    return;
  }
  empty.classList.add('hidden');
  if (table) table.classList.remove('hidden');
  recent.forEach(function(session) {
    var tr = document.createElement('tr');
    tr.className = 'clickable-row';
    tr.dataset.href = '/tenants/' + window.TENANT_ID + '/sessions/' + session._id;
    tr.innerHTML =
      '<td><a href="/tenants/' + window.TENANT_ID + '/sessions/' + session._id + '">' +
        (session.name || 'Session') + '</a></td>' +
      '<td>' + formatCreatedAt(session.createdAt) + '</td>' +
      '<td>' + (counts[String(session._id)] || 0) + '</td>';
    body.appendChild(tr);
  });
}

function renderLeaderboard(rows) {
  var body = document.querySelector('[data-home-leaderboard-list]');
  var empty = document.querySelector('[data-home-leaderboard-empty]');
  var table = document.getElementById('home-leaderboard-table');
  body.innerHTML = '';
  var top = rows.slice(0, 5);
  if (!top.length) {
    empty.classList.remove('hidden');
    if (table) table.classList.add('hidden');
    return;
  }
  empty.classList.add('hidden');
  if (table) table.classList.remove('hidden');
  top.forEach(function(row, index) {
    var tr = document.createElement('tr');
    tr.innerHTML =
      '<td>' + (index + 1) + '</td>' +
      '<td>' + resultLabel(row) + '</td>' +
      '<td>' + resultScore(row) + '</td>' +
      '<td>' + (row.sessionName || row.sessionId || '') + '</td>';
    body.appendChild(tr);
  });
}

function loadDashboard() {
  return Promise.all([
    jsonFetch('/tenants/' + window.TENANT_ID),
    jsonFetch('/tenants/' + window.TENANT_ID + '/requests'),
    jsonFetch('/tenants/' + window.TENANT_ID + '/members'),
    jsonFetch('/tenants/' + window.TENANT_ID + '/sessions'),
    jsonFetch('/tenants/' + window.TENANT_ID + '/results')
  ]).then(function(parts) {
    var tenant = parts[0];
    var pending = parts[1];
    var members = parts[2];
    var sessions = parts[3];
    var results = parts[4];

    document.getElementById('tenant-heading').textContent = tenant.name;
    document.querySelector('[data-home-org-domain]').textContent = '@' + (tenant.domain || '');
    document.querySelector('[data-home-org-expires]').textContent = tenant.expiresOn
      ? (tenant.expiresOn + (tenant.expired ? ' (expired)' : ''))
      : '—';
    document.querySelector('[data-home-org-members]').textContent = String(members.length);

    renderPending(pending);
    renderSessions(sessions, results);
    renderLeaderboard(results);
  }).catch(function(error) {
    message('home-message', error.message);
  });
}

var userModal = document.getElementById('home-user-modal');
var sessionModal = document.getElementById('home-session-modal');

document.getElementById('home-open-user-modal').addEventListener('click', function() {
  message('home-user-modal-message', '');
  document.getElementById('home-user-email').value = '';
  openModal(userModal);
  document.getElementById('home-user-email').focus();
});

document.getElementById('home-open-session-modal').addEventListener('click', function() {
  message('home-session-modal-message', '');
  document.getElementById('home-create-session-form').reset();
  openModal(sessionModal);
  document.getElementById('home-session-name').focus();
});

document.getElementById('home-add-user-form').addEventListener('submit', function(event) {
  if (event.submitter && event.submitter.value === 'cancel') {
    return;
  }
  event.preventDefault();
  jsonFetch('/tenants/' + window.TENANT_ID + '/members', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: document.getElementById('home-user-email').value })
  }).then(function() {
    closeModal(userModal);
    message('home-message', 'User added');
    return loadDashboard();
  }).catch(function(error) {
    message('home-user-modal-message', error.message);
  });
});

document.getElementById('home-create-session-form').addEventListener('submit', function(event) {
  if (event.submitter && event.submitter.value === 'cancel') {
    return;
  }
  event.preventDefault();
  jsonFetch('/tenants/' + window.TENANT_ID + '/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: document.getElementById('home-session-name').value
    })
  }).then(function(session) {
    closeModal(sessionModal);
    if (session && session._id) {
      window.location = '/tenants/' + window.TENANT_ID + '/sessions/' + session._id;
      return;
    }
    message('home-message', 'Session created');
    return loadDashboard();
  }).catch(function(error) {
    message('home-session-modal-message', error.message);
  });
});

document.getElementById('home-sessions-table').addEventListener('click', function(event) {
  var tr = event.target.closest('tr.clickable-row');
  if (!tr || event.target.closest('a, button')) {
    return;
  }
  if (tr.dataset.href) {
    window.location = tr.dataset.href;
  }
});

loadDashboard();
