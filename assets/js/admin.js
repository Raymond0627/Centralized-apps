/* ==========================================================================
   LUMEED CONTROL CENTER — ADMIN PAGE CONTROLLER
   Firebase Auth (REST) + Firestore control document updates.
   ========================================================================== */
(function () {
  'use strict';

  var APP_ID = 'pcount';
  var DEFAULT_MESSAGE = 'This application has been temporarily locked by Lumeed IT. ' +
    'Please contact the IT department for assistance.';

  var control = window.LumeedControl;

  var session = null;
  var current = { locked: false, message: '', updatedAt: '', updatedBy: '' };
  var busy = false;
  var loading = false;
  var stateLoaded = false;
  var messageDirty = false;
  var pollDirty = false;

  var els = {};

  function $(id) {
    return document.getElementById(id);
  }

  function normalizeState(state) {
    var message = state && typeof state.message === 'string' ? state.message : '';
    if (message === '""') {
      message = '';
    }

    var pollSeconds = state && typeof state.pollSeconds === 'number'
      ? state.pollSeconds
      : 15;
    if (pollSeconds < 10 || pollSeconds > 300) {
      pollSeconds = 15;
    }

    return {
      locked: !!(state && state.locked),
      message: message,
      pollSeconds: pollSeconds,
      updatedAt: state && state.updatedAt ? state.updatedAt : '',
      updatedBy: state && state.updatedBy ? state.updatedBy : ''
    };
  }

  function formatInterval(seconds) {
    if (seconds >= 60) {
      var minutes = seconds / 60;
      return minutes === 1 ? '1 minute' : minutes + ' minutes';
    }
    return seconds + ' seconds';
  }

  function formatDate(value) {
    if (!value) {
      return '—';
    }

    var date = new Date(value);
    return isNaN(date.getTime()) ? value : date.toLocaleString();
  }

  function setActionStatus(message, kind) {
    if (!els.actionStatus) {
      return;
    }
    els.actionStatus.textContent = message || '';
    els.actionStatus.className = 'admin-alert' + (kind ? ' admin-alert-' + kind : '');
    els.actionStatus.hidden = !message;
  }

  function showError(element, message) {
    if (!element) {
      return;
    }
    element.textContent = message || 'Something went wrong.';
    element.hidden = false;
  }

  function hideError(element) {
    if (!element) {
      return;
    }
    element.textContent = '';
    element.hidden = true;
  }

  function renderState() {
    var locked = !!current.locked;

    els.lockBadge.textContent = locked ? 'Locked' : 'Unlocked';
    els.lockBadge.className = 'admin-badge ' + (locked ? 'is-locked' : 'is-unlocked');

    els.updatedAt.textContent = formatDate(current.updatedAt);
    els.updatedBy.textContent = current.updatedBy || '—';

    els.lockBtn.textContent = locked ? 'Unlock Pcount' : 'Lock Pcount';
    els.lockBtn.className = 'admin-lock-btn ' + (locked ? 'is-unlock' : 'is-lock');

    if (!messageDirty) {
      els.messageInput.value = current.message || '';
    }
    els.messageInput.placeholder = DEFAULT_MESSAGE;

    var pollSeconds = current.pollSeconds || 15;
    if (!pollDirty) {
      els.pollSecondsInput.value = String(pollSeconds);
    }
  }

  function setBusy(value) {
    busy = value;
    updateActionAvailability();
  }

  function updateActionAvailability() {
    var disabled = busy || loading || !stateLoaded;
    els.lockBtn.disabled = disabled;
    els.saveMessageBtn.disabled = disabled;
    els.pollSecondsInput.disabled = disabled;
    els.refreshBtn.disabled = busy;
  }

  function setLoginBusy(value) {
    els.loginBtn.disabled = value;
    els.loginBtn.textContent = value ? 'Signing in…' : 'Sign in';
  }

  function loadState(showLoadingBadge) {
    if (busy || loading) {
      return Promise.resolve();
    }

    if (!control || typeof control.fetchState !== 'function') {
      setActionStatus('The control plane script did not load.', 'error');
      return Promise.resolve();
    }

    loading = true;
    if (showLoadingBadge) {
      els.lockBadge.textContent = 'Loading…';
      els.lockBadge.className = 'admin-badge is-loading';
    }
    updateActionAvailability();

    return control.fetchState(APP_ID).then(function (state) {
      current = normalizeState(state);
      stateLoaded = true;
      renderState();
      setActionStatus('', '');
    }).catch(function (error) {
      stateLoaded = false;
      els.lockBadge.textContent = 'Unavailable';
      els.lockBadge.className = 'admin-badge is-loading';
      setActionStatus('Could not load the control document: ' +
        (error && error.message ? error.message : error), 'error');
    }).then(function () {
      loading = false;
      updateActionAvailability();
    });
  }

  function showLogin() {
    if (els.dashboardPanel) {
      els.dashboardPanel.hidden = true;
    }
    if (els.loginPanel) {
      els.loginPanel.hidden = false;
    }
    hideError(els.loginError);
    if (els.sessionEmail) {
      els.sessionEmail.textContent = '';
      els.sessionEmail.title = '';
    }
    if (els.signOutBtn) {
      els.signOutBtn.hidden = true;
    }
    if (els.passwordInput) {
      els.passwordInput.value = '';
    }
    messageDirty = false;
    stateLoaded = false;
    setActionStatus('', '');
  }

  function showDashboard() {
    els.loginPanel.hidden = true;
    els.dashboardPanel.hidden = false;
    els.sessionEmail.textContent = session ? session.email : '';
    els.sessionEmail.title = session && session.localId
      ? 'Firebase UID: ' + session.localId
      : '';
    els.signOutBtn.hidden = !session;
    messageDirty = false;
    pollDirty = false;
    loadState(true);
  }

  function ensureSession() {
    if (!session) {
      return Promise.reject(new Error('Your session expired. Sign in again.'));
    }

    if (session.expiresAt - Date.now() > 60 * 1000) {
      return Promise.resolve(session);
    }

    return control.refreshSession(session).then(function (refreshed) {
      session = refreshed;
      return session;
    }).catch(function () {
      session = null;
      showLogin();
      showError(els.loginError, 'Your session expired. Sign in again.');
      throw new Error('Your session expired. Sign in again.');
    });
  }

  function save(nextLocked) {
    if (busy || loading || !stateLoaded) {
      return;
    }

    var message = els.messageInput.value.trim();
    var currentLocked = !!current.locked;
    var pollSeconds = parseInt(els.pollSecondsInput.value, 10);
    if (isNaN(pollSeconds)) {
      pollSeconds = 15;
    }
    pollSeconds = Math.max(10, Math.min(300, pollSeconds));
    var intervalText = formatInterval(pollSeconds);

    if (nextLocked !== currentLocked) {
      var prompt = nextLocked
        ? 'Lock Pcount on ALL computers?\n\n' +
          'Running apps will lock within ' + intervalText + '. Apps that launch after ' +
          'the change will be blocked immediately.'
        : 'Unlock Pcount on ALL computers?\n\n' +
          'Running apps will recover within ' + intervalText + '. Apps that launch after ' +
          'the change will work immediately.';

      if (!window.confirm(prompt)) {
        return;
      }
    }

    hideError(els.loginError);
    setActionStatus('Saving…', 'info');
    setBusy(true);

    ensureSession().then(function (activeSession) {
      return control.updateControl(APP_ID, {
        locked: nextLocked,
        message: message,
        pollSeconds: pollSeconds
      }, activeSession);
    }).then(function (state) {
      current = normalizeState(state);
      messageDirty = false;
      pollDirty = false;
      renderState();
      setActionStatus(
        nextLocked
          ? 'Locked. Running apps will lock within ' + intervalText + '; new launches are blocked immediately.'
          : 'Unlocked. Running apps will recover within ' + intervalText + '; new launches work immediately.',
        'success'
      );
    }).catch(function (error) {
      if (error && error.status === 401) {
        session = null;
        showLogin();
        showError(els.loginError, 'Your session expired. Sign in again.');
        return;
      }

      if (error && error.status === 403) {
        setActionStatus(
          'Save failed: this admin account is not allowed by the Firestore rules. ' +
          'Confirm its UID in firestore.control.rules.',
          'error'
        );
        return;
      }

      setActionStatus('Save failed: ' +
        (error && error.message ? error.message : error), 'error');
    }).then(function () {
      setBusy(false);
    });
  }

  function handleLogin(event) {
    event.preventDefault();
    hideError(els.loginError);

    var email = els.emailInput.value.trim();
    var password = els.passwordInput.value;

    if (!email || email.indexOf('@') < 0) {
      showError(els.loginError, 'Enter the admin email address.');
      return;
    }
    if (!password) {
      showError(els.loginError, 'Enter the admin password.');
      return;
    }

    setLoginBusy(true);
    control.signIn(email, password).then(function (newSession) {
      session = newSession;
      try {
        localStorage.setItem('lumeed-control-email', email);
      } catch (e) {}
      els.passwordInput.value = '';
      showDashboard();
    }).catch(function (error) {
      showError(els.loginError,
        error && error.message ? error.message : 'Sign-in failed.');
    }).then(function () {
      setLoginBusy(false);
    });
  }

  function handleSignOut() {
    session = null;
    current = normalizeState(null);
    messageDirty = false;
    pollDirty = false;
    els.messageInput.value = '';
    els.pollSecondsInput.value = '15';
    renderState();
    showLogin();
  }

  function init() {
    els = {
      loginPanel: $('loginPanel'),
      dashboardPanel: $('dashboardPanel'),
      loginForm: $('loginForm'),
      emailInput: $('emailInput'),
      passwordInput: $('passwordInput'),
      loginBtn: $('loginBtn'),
      loginError: $('loginError'),
      sessionEmail: $('sessionEmail'),
      signOutBtn: $('signOutBtn'),
      refreshBtn: $('refreshBtn'),
      lockBadge: $('lockBadge'),
      updatedAt: $('updatedAt'),
      updatedBy: $('updatedBy'),
      messageInput: $('messageInput'),
      pollSecondsInput: $('pollSecondsInput'),
      lockBtn: $('lockBtn'),
      saveMessageBtn: $('saveMessageBtn'),
      actionStatus: $('actionStatus')
    };

    if (!control) {
      showError(els.loginError, 'The control plane script did not load.');
      return;
    }

    try {
      var savedEmail = localStorage.getItem('lumeed-control-email');
      if (savedEmail) {
        els.emailInput.value = savedEmail;
      }
    } catch (e) {}

    els.loginForm.addEventListener('submit', handleLogin);
    els.signOutBtn.addEventListener('click', handleSignOut);
    els.refreshBtn.addEventListener('click', function () {
      setActionStatus('Refreshing…', 'info');
      loadState(true);
    });
    els.lockBtn.addEventListener('click', function () {
      save(!current.locked);
    });
    els.saveMessageBtn.addEventListener('click', function () {
      save(!!current.locked);
    });
    els.messageInput.addEventListener('input', function () {
      messageDirty = true;
    });
    els.pollSecondsInput.addEventListener('change', function () {
      pollDirty = true;
    });

    setInterval(function () {
      if (session && !busy && !document.hidden) {
        loadState();
      }
    }, 60 * 1000);

    showLogin();
    renderState();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
