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

function groupIdOf(group) {
  return String((group && (group.id || group._id)) || '');
}

function queryGroupId() {
  try {
    return new URLSearchParams(window.location.search).get('groupId') || '';
  } catch (err) {
    return '';
  }
}

function fillGroupSelect(select, groups, selectedId, includeAllLabel, allowCreate) {
  if (!select) {
    return;
  }
  var current = selectedId !== undefined && selectedId !== null ? selectedId : select.value;
  select.innerHTML = '';
  var first = document.createElement('option');
  first.value = '';
  first.textContent = includeAllLabel || 'No group';
  select.appendChild(first);
  (groups || []).forEach(function(group) {
    var id = groupIdOf(group);
    var opt = document.createElement('option');
    opt.value = id;
    opt.textContent = group.name || id;
    if (id === current) {
      opt.selected = true;
    }
    select.appendChild(opt);
  });
  if (allowCreate) {
    var createOpt = document.createElement('option');
    createOpt.value = '__new__';
    createOpt.textContent = 'Create new group…';
    if (current === '__new__') {
      createOpt.selected = true;
    }
    select.appendChild(createOpt);
  }
}

function syncSessionNewGroupField() {
  var select = document.getElementById('session-group');
  var wrap = document.getElementById('session-group-name-wrap');
  var input = document.getElementById('session-group-name');
  var show = select && select.value === '__new__';
  if (wrap) {
    wrap.classList.toggle('hidden', !show);
  }
  if (input) {
    input.required = !!show;
    if (!show) {
      input.value = '';
    }
  }
}

var allSessions = [];
var allGroups = [];
var groupNames = {};

function renderSessionsTable(rows) {
  var filterId = document.getElementById('sessions-group-filter').value;
  var filtered = rows;
  if (filterId) {
    filtered = rows.filter(function(session) {
      return String(session.groupId || '') === filterId;
    });
  }

  if ($.fn.DataTable.isDataTable('#sessions-table')) {
    $('#sessions-table').DataTable().clear().destroy();
  }

  var body = document.querySelector('#sessions-table tbody');
  body.innerHTML = '';
  filtered.forEach(function(session) {
    var gid = String(session.groupId || '');
    var tr = document.createElement('tr');
    tr.className = 'clickable-row';
    tr.dataset.href = '/tenants/' + window.TENANT_ID + '/sessions/' + session._id;
    var esc = typeof escapeHtml === 'function' ? escapeHtml : function(v) { return String(v == null ? '' : v); };
    tr.innerHTML =
      '<td>' + esc(session.name || '') + '</td>' +
      '<td>' + esc(groupNames[gid] || '—') + '</td>' +
      '<td>' + esc(formatCreatedAt(session.createdAt)) + '</td>' +
      '<td>' + esc(SessionWindow.summary(session)) + '</td>' +
      '<td>' + esc(session._resultCount) + '</td>';
    body.appendChild(tr);
  });
  initAdminTable('#sessions-table', {
    order: [[2, 'desc']]
  });
  $('#sessions-table tbody').off('click').on('click', 'tr.clickable-row', function() {
    var href = $(this).data('href');
    if (href) {
      window.location = href;
    }
  });
}

function loadSessions() {
  return Promise.all([
    jsonFetch('/tenants/' + window.TENANT_ID + '/sessions'),
    jsonFetch('/tenants/' + window.TENANT_ID + '/groups'),
    jsonFetch('/tenants/' + window.TENANT_ID)
  ]).then(function(parts) {
    var rows = parts[0];
    allGroups = parts[1] || [];
    groupNames = {};
    allGroups.forEach(function(group) {
      groupNames[groupIdOf(group)] = group.name || groupIdOf(group);
    });

    fillGroupSelect(
      document.getElementById('sessions-group-filter'),
      allGroups,
      queryGroupId(),
      'All groups',
      false
    );
    fillGroupSelect(
      document.getElementById('session-group'),
      allGroups,
      queryGroupId(),
      'No group',
      true
    );
    syncSessionNewGroupField();

    return Promise.all(rows.map(function(session) {
      return jsonFetch('/tenants/' + window.TENANT_ID + '/sessions/' + session._id + '/results')
        .then(function(results) {
          session._resultCount = results.length;
          return session;
        });
    }));
  }).then(function(rows) {
    allSessions = rows;
    renderSessionsTable(allSessions);
  }).catch(function(error) {
    message('sessions-message', error.message);
  });
}

var sessionModal = document.getElementById('session-modal');

document.getElementById('sessions-group-filter').addEventListener('change', function() {
  var gid = this.value;
  var url = new URL(window.location.href);
  if (gid) {
    url.searchParams.set('groupId', gid);
  } else {
    url.searchParams.delete('groupId');
  }
  window.history.replaceState({}, '', url.pathname + url.search);
  renderSessionsTable(allSessions);
});

document.getElementById('open-session-modal').addEventListener('click', function() {
  message('session-modal-message', '');
  document.getElementById('create-session-form').reset();
  fillGroupSelect(
    document.getElementById('session-group'),
    allGroups,
    document.getElementById('sessions-group-filter').value || queryGroupId(),
    'No group',
    true
  );
  syncSessionNewGroupField();
  SessionAccessForm.load({});
  openModal(sessionModal);
  document.getElementById('session-name').focus();
});

document.getElementById('session-group').addEventListener('change', syncSessionNewGroupField);

document.getElementById('create-session-form').addEventListener('submit', function(event) {
  if (event.submitter && event.submitter.value === 'cancel') {
    return;
  }
  event.preventDefault();
  var payload = {
    name: document.getElementById('session-name').value
  };
  var access = SessionAccessForm.collect();
  if (access.error) {
    message('session-modal-message', access.error);
    return;
  }
  Object.assign(payload, access.payload);
  var groupId = document.getElementById('session-group').value;
  if (groupId === '__new__') {
    var groupName = document.getElementById('session-group-name').value.trim();
    if (!groupName) {
      message('session-modal-message', 'Enter a name for the new group');
      return;
    }
    payload.groupName = groupName;
  } else if (groupId) {
    payload.groupId = groupId;
  }
  jsonFetch('/tenants/' + window.TENANT_ID + '/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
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

SessionAccessForm.init();
loadSessions();
