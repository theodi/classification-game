/**
 * Helpers for a session's self submission window, shared by the create modal, the sessions
 * table and the session pages. The server (lib/sessions.js) is authoritative; these mirror
 * the rules so people get feedback before saving.
 */
var SessionWindow = (function() {
  var HOUR = 60 * 60 * 1000;
  var DEFAULT_MS = 24 * HOUR;
  var MAX_MS = 72 * HOUR;

  function pad(n) {
    return String(n).padStart(2, '0');
  }

  /** Date -> value for <input type="datetime-local"> in the viewer's timezone. */
  function toLocalInput(value) {
    if (!value) {
      return '';
    }
    var d = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(d.getTime())) {
      return '';
    }
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  /** datetime-local value (viewer's timezone) -> ISO string in UTC, or '' when blank. */
  function fromLocalInput(value) {
    if (!value) {
      return '';
    }
    var d = new Date(value);
    return Number.isNaN(d.getTime()) ? '' : d.toISOString();
  }

  /** Default window for a new session: now to 24 hours from now. */
  function defaults() {
    var now = new Date();
    now.setSeconds(0, 0);
    return {
      start: toLocalInput(now),
      end: toLocalInput(new Date(now.getTime() + DEFAULT_MS))
    };
  }

  /** Set the end input to 72 hours after the start input. */
  function maxEnd(startValue) {
    var start = new Date(startValue);
    if (Number.isNaN(start.getTime())) {
      return '';
    }
    return toLocalInput(new Date(start.getTime() + MAX_MS));
  }

  /** Client side check of the same rules as the server. Returns an error message or ''. */
  function validate(startValue, endValue, isOdi) {
    var start = new Date(startValue);
    if (!startValue || Number.isNaN(start.getTime())) {
      return 'Enter a start time';
    }
    if (!endValue) {
      return isOdi ? '' : 'Sessions open for self submission need an end time';
    }
    var end = new Date(endValue);
    if (Number.isNaN(end.getTime())) {
      return 'Enter a valid end time';
    }
    if (end.getTime() <= start.getTime()) {
      return 'The end time must be after the start time';
    }
    if (!isOdi && end.getTime() - start.getTime() > MAX_MS) {
      return 'Sessions open for self submission can run for at most 72 hours';
    }
    return '';
  }

  function formatDateTime(value) {
    if (!value) {
      return '';
    }
    var d = new Date(value);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  }

  /** Short human label for the sessions table and session pages. */
  function summary(session) {
    var state = session && session.state ? session.state : (session && session.openSubmission ? 'open_window' : 'not_open');
    var start = formatDateTime(session && session.startTime);
    var end = formatDateTime(session && session.endTime);
    if (state === 'not_open') {
      return 'Not open (sign-in required)';
    }
    if (state === 'not_started') {
      return 'Opens ' + start;
    }
    if (state === 'ended') {
      return 'Closed ' + end;
    }
    return end ? 'Open until ' + end : 'Open (no end)';
  }

  return {
    HOUR: HOUR,
    toLocalInput: toLocalInput,
    fromLocalInput: fromLocalInput,
    defaults: defaults,
    maxEnd: maxEnd,
    validate: validate,
    formatDateTime: formatDateTime,
    summary: summary
  };
})();
