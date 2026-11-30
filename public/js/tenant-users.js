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


function loadRequests() {

  return jsonFetch('/tenants/' + window.TENANT_ID + '/requests').then(function(rows) {
    var body = document.querySelector('#requests-table tbody');
    body.innerHTML = '';
    if (!rows.length) {
      var empty = document.createElement('tr');
      empty.innerHTML = '<td colspan="4">No pending requests</td>';
      body.appendChild(empty);
      return;
    }
    rows.forEach(function(row) {
      var tr = document.createElement('tr');
      var esc = typeof escapeHtml === 'function' ? escapeHtml : function(v) { return String(v == null ? '' : v); };
      tr.innerHTML =
        '<td>' + esc(row.email) + '</td>' +
        '<td>' + esc(row.requestedType || row.type || '') + '</td>' +
        '<td>' + esc(row.note || '') + '</td>' +
        '<td></td>';
      var cell = tr.lastChild;
      var approveTeacher = document.createElement('button');
      approveTeacher.textContent = 'Approve teacher';
      approveTeacher.addEventListener('click', function() {
        decideRequest(row.id, 'approve', 'teacher');
      });
      var approveSelf = document.createElement('button');
      approveSelf.textContent = 'Approve self-paced';
      approveSelf.addEventListener('click', function() {
        decideRequest(row.id, 'approve', 'selfpaced');
      });
      var reject = document.createElement('button');
      reject.textContent = 'Reject';
      reject.addEventListener('click', function() {
        decideRequest(row.id, 'reject');
      });
      cell.appendChild(approveTeacher);
      cell.appendChild(approveSelf);
      cell.appendChild(reject);
      body.appendChild(tr);
    });
  }).catch(function(error) {
    message('users-message', error.message);
  });
}

function decideRequest(id, decision, type) {
  var body = { decision: decision };
  if (type) {
    body.type = type;
  }
  jsonFetch('/tenants/' + window.TENANT_ID + '/requests/' + id, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  }).then(function() {
    message('users-message', decision === 'approve' ? 'Request approved' : 'Request rejected');
    return Promise.all([loadRequests(), loadUsers()]);
  }).catch(function(error) {
    message('users-message', error.message);
  });
}

function loadUsers() {
  return jsonFetch('/tenants/' + window.TENANT_ID + '/members').then(function(rows) {
    var body = document.querySelector('#users-table tbody');
    body.innerHTML = '';
    rows.forEach(function(row) {
      var tr = document.createElement('tr');
      var esc = typeof escapeHtml === 'function' ? escapeHtml : function(v) { return String(v == null ? '' : v); };
      tr.innerHTML =
        '<td>' + esc(row.email) + '</td>' +
        '<td><select class="type"></select></td>' +
        '<td><select class="status"></select></td>' +
        '<td></td>';
      var type = tr.querySelector('.type');
      ['teacher', 'selfpaced'].forEach(function(value) {
        var option = document.createElement('option');
        option.value = value;
        option.textContent = value;
        if (value === row.type) {
          option.selected = true;
        }
        type.appendChild(option);
      });
      if (row.type === 'admin') {
        var adminOption = document.createElement('option');
        adminOption.value = 'admin';
        adminOption.textContent = 'admin';
        adminOption.selected = true;
        type.appendChild(adminOption);
        type.disabled = true;
      }
      var status = tr.querySelector('.status');
      ['active', 'disabled'].forEach(function(value) {
        var option = document.createElement('option');
        option.value = value;
        option.textContent = value;
        if (value === row.status) {
          option.selected = true;
        }
        status.appendChild(option);
      });
      var cell = tr.lastChild;
      if (row.type !== 'admin') {
        var save = document.createElement('button');
        save.textContent = 'Save';
        save.addEventListener('click', function() {
          jsonFetch('/tenants/' + window.TENANT_ID + '/members/' + row.id, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ type: type.value, status: status.value })
          }).then(function() {
            message('users-message', 'Saved ' + row.email);
          }).catch(function(error) {
            message('users-message', error.message);
          });
        });
        var remove = document.createElement('button');
        remove.textContent = 'Remove';
        remove.addEventListener('click', function() {
          jsonFetch('/tenants/' + window.TENANT_ID + '/members/' + row.id, { method: 'DELETE' })
            .then(loadUsers)
            .catch(function(error) { message('users-message', error.message); });
        });
        cell.appendChild(save);
        cell.appendChild(remove);
      }
      body.appendChild(tr);
    });
    initAdminTable('#users-table', {
      order: [[0, 'asc']],
      columnDefs: [{ orderable: false, targets: [1, 2, 3] }]
    });
  }).catch(function(error) {
    message('users-message', error.message);
  });
}


var userModal = document.getElementById('user-modal');

document.getElementById('open-user-modal').addEventListener('click', function() {
  message('user-modal-message', '');
  document.getElementById('user-email').value = '';
  openModal(userModal);
  document.getElementById('user-email').focus();
});

document.getElementById('add-user-form').addEventListener('submit', function(event) {
  if (event.submitter && event.submitter.value === 'cancel') {
    return;
  }
  event.preventDefault();
  jsonFetch('/tenants/' + window.TENANT_ID + '/members', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: document.getElementById('user-email').value })
  }).then(function() {
    closeModal(userModal);
    message('users-message', 'User added');
    return loadUsers();
  }).catch(function(error) {
    message('user-modal-message', error.message);
  });
});

Promise.all([loadRequests(), loadUsers()]);
