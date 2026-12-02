/**
 * Self submission fields (partials/sessionAccessForm.ejs), placed inside the session details form.
 * Needs window.TENANT_ID and session-window.js.
 *   SessionAccessForm.init()          learn whether the organisation is ODI (blank end allowed)
 *   SessionAccessForm.load(session)   fill the fields from the session JSON
 *   SessionAccessForm.collect()       { error, payload } to merge into the PUT body
 */
var SessionAccessForm = (function() {
  var tenantIsOdi = false;

  function $(id) {
    return document.getElementById(id);
  }

  function syncFields() {
    var open = $('access-open').checked;
    $('access-window-fields').classList.toggle('hidden', !open);
    $('access-start').required = open;
    $('access-end').required = open && !tenantIsOdi;
    if (open && !$('access-start').value) {
      var fresh = SessionWindow.defaults();
      $('access-start').value = fresh.start;
      $('access-end').value = fresh.end;
    }
  }

  function load(session) {
    $('access-open').checked = !!session.openSubmission;
    $('access-start').value = SessionWindow.toLocalInput(session.startTime);
    $('access-end').value = SessionWindow.toLocalInput(session.endTime);
    syncFields();
  }

  function init() {
    fetch('/tenants/' + window.TENANT_ID, { headers: { 'Accept': 'application/json' } })
      .then(function(response) { return response.json(); })
      .then(function(tenant) {
        tenantIsOdi = !!tenant.isOdi;
        syncFields();
      })
      .catch(function() {});
  }

  function collect() {
    var open = $('access-open').checked;
    var payload = { openSubmission: open };
    if (open) {
      var error = SessionWindow.validate($('access-start').value, $('access-end').value, tenantIsOdi);
      if (error) {
        return { error: error };
      }
      payload.startTime = SessionWindow.fromLocalInput($('access-start').value);
      payload.endTime = SessionWindow.fromLocalInput($('access-end').value);
    }
    return { payload: payload };
  }

  $('access-open').addEventListener('change', syncFields);

  return { init: init, load: load, collect: collect };
})();
