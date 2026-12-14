/* ==========================================================================
   LUMEED CONTROL CENTER — ADMIN PAGE CONTROLLER
   Firebase Auth (REST) + Firestore control documents for Pcount and QScan.
   ========================================================================== */
(function () {
  'use strict';

  var DEFAULT_MESSAGE = 'This application has been temporarily locked by Lumeed IT. ' +
    'Please contact the IT department for assistance.';

  var control = window.LumeedControl;

  var APPS = [
    {
      id: 'pcount',
      name: 'Pcount',
      subtitle: 'Lumeed Document Inventory · Windows x64',
      minVersion: '1.8.1',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect width="16" height="20" x="4" y="2" rx="2"/><line x1="8" x2="16" y1="6" y2="6"/><line x1="16" x2="16" y1="14" y2="18"/><path d="M16 10h.01"/><path d="M12 10h.01"/><path d="M8 10h.01"/><path d="M12 14h.01"/><path d="M8 14h.01"/><path d="M12 18h.01"/><path d="M8 18h.01"/></svg>'
    },
    {
      id: 'qscan',
      name: 'QScan',
      subtitle: 'Lumeed QScan · Windows x64',
      minVersion: '1.11.0',
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" x2="8" y1="13" y2="13"/><line x1="16" x2="8" y1="17" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>'
    }
  ];

  var session = null;
  var busy = false;
  var loading = false;
  var states = {};
  var dirty = {};
  var els = {};

  APPS.forEach(function (app) {
    states[app.id] = normalizeState(null);
    states[app.id].loaded = false;
    dirty[app.id] = { message: false, poll: false };
  });

  function $(id) {
    return document.getElementById(id);
  }

  function appById(appId) {
    for (var i = 0; i < APPS.length; i++) {
      if (APPS[i].id === appId) {
        return APPS[i];
      }
    }
    return null;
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

  function cardFor(appId) {
    return els.appCards
      ? els.appCards.querySelector('[data-app-id="' + appId + '"]')
      : null;
  }

  function roleEl(appId, role) {
    var card = cardFor(appId);
    return card ? card.querySelector('[data-role="' + role + '"]') : null;
  }

  function setStatus(appId, message, kind) {
    var status = roleEl(appId, 'status');
    if (!status) {
      return;
    }
    status.textContent = message || '';
    status.className = 'admin-alert' + (kind ? ' admin-alert-' + kind : '');
    status.hidden = !message;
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

  function cardHtml(app) {
    return '<article class="admin-app-card" data-app-id="' + app.id + '">' +
      '<div class="admin-app-head">' +
        '<div class="admin-app-icon" aria-hidden="true">' + app.icon + '</div>' +
        '<div class="admin-app-title">' +
          '<h2>' + app.name + '</h2>' +
          '<p>' + app.subtitle + '</p>' +
        '</div>' +
        '<span class="admin-badge is-loading" data-role="badge">Loading…</span>' +
      '</div>' +

      '<dl class="admin-meta">' +
        '<div><dt>Last changed</dt><dd data-role="updatedAt">—</dd></div>' +
        '<div><dt>Changed by</dt><dd data-role="updatedBy">—</dd></div>' +
        '<div><dt>Lock behaviour</dt><dd>Full block · internet required at launch</dd></div>' +
      '</dl>' +

      '<label class="admin-field admin-message-field">' +
        '<span>Message shown on locked computers</span>' +
        '<textarea data-role="message" rows="4" maxlength="500" spellcheck="true" ' +
          'placeholder="' + DEFAULT_MESSAGE + '"></textarea>' +
        '<small>Leave blank to use the default message.</small>' +
      '</label>' +

      '<label class="admin-field admin-poll-field">' +
        '<span>Running app check interval</span>' +
        '<select data-role="poll">' +
          '<option value="10">10 seconds — fastest</option>' +
          '<option value="15" selected>15 seconds — recommended</option>' +
          '<option value="30">30 seconds</option>' +
          '<option value="60">1 minute</option>' +
          '<option value="300">5 minutes — fewest reads</option>' +
        '</select>' +
        '<small>Lock takes effect within this interval. Lower is faster but uses more Firestore reads.</small>' +
      '</label>' +

      '<div class="admin-actions">' +
        '<button type="button" class="admin-lock-btn is-lock" data-role="lock">Lock ' + app.name + '</button>' +
        '<button type="button" class="action-btn-secondary" data-role="save">Save settings</button>' +
      '</div>' +

      '<div class="admin-alert" data-role="status" hidden></div>' +

      '<div class="admin-note">' +
        '<strong>Before locking:</strong> make sure the computers are running ' +
        app.name + ' ' + app.minVersion + ' or later.' +
      '</div>' +
    '</article>';
  }

  function renderCards() {
    if (!els.appCards) {
      return;
    }
    els.appCards.innerHTML = APPS.map(cardHtml).join('');
    renderAllStates();
  }

  function renderState(appId) {
    var state = states[appId];
    var app = appById(appId);
    var card = cardFor(appId);
    if (!state || !app || !card) {
      return;
    }

    var badge = roleEl(appId, 'badge');
    if (!state.loaded) {
      badge.textContent = loading ? 'Loading…' : 'Unavailable';
      badge.className = 'admin-badge is-loading';
    } else {
      badge.textContent = state.locked ? 'Locked' : 'Unlocked';
      badge.className = 'admin-badge ' + (state.locked ? 'is-locked' : 'is-unlocked');
    }

    roleEl(appId, 'updatedAt').textContent = formatDate(state.updatedAt);
    roleEl(appId, 'updatedBy').textContent = state.updatedBy || '—';

    var lockBtn = roleEl(appId, 'lock');
    lockBtn.textContent = state.locked
      ? 'Unlock ' + app.name
      : 'Lock ' + app.name;
    lockBtn.className = 'admin-lock-btn ' + (state.locked ? 'is-unlock' : 'is-lock');

    var messageInput = roleEl(appId, 'message');
    if (!dirty[appId].message) {
      messageInput.value = state.message || '';
    }
    messageInput.placeholder = DEFAULT_MESSAGE;

    var pollInput = roleEl(appId, 'poll');
    if (!dirty[appId].poll) {
      pollInput.value = String(state.pollSeconds || 15);
    }

    var disabled = busy || loading || !state.loaded;
    messageInput.disabled = disabled;
    pollInput.disabled = disabled;
    lockBtn.disabled = disabled;
    roleEl(appId, 'save').disabled = disabled;
  }

  function renderAllStates() {
    APPS.forEach(function (app) {
      renderState(app.id);
    });
  }

  function loadState(appId) {
    if (!control || typeof control.fetchState !== 'function') {
      return Promise.resolve();
    }

    return control.fetchState(appId).then(function (state) {
      states[appId] = normalizeState(state);
      states[appId].loaded = true;
      renderState(appId);
      setStatus(appId, '', '');
    }).catch(function (error) {
      states[appId].loaded = false;
      renderState(appId);
      setStatus(
        appId,
        'Could not load the control document: ' +
          (error && error.message ? error.message : error),
        'error'
      );
    });
  }

  function loadAllStates(showLoadingBadge) {
    if (busy || loading) {
      return Promise.resolve();
    }

    loading = true;
    if (showLoadingBadge) {
      APPS.forEach(function (app) {
        var badge = roleEl(app.id, 'badge');
        if (badge) {
          badge.textContent = 'Loading…';
          badge.className = 'admin-badge is-loading';
        }
      });
    }
    renderAllStates();

    return Promise.all(APPS.map(function (app) {
      return loadState(app.id);
    })).then(function () {
      loading = false;
      renderAllStates();
    });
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

  function save(appId, nextLocked) {
    if (busy || loading || !states[appId].loaded) {
      return;
    }

    var app = appById(appId);
    var message = roleEl(appId, 'message').value.trim();
    var pollSeconds = parseInt(roleEl(appId, 'poll').value, 10);
    if (isNaN(pollSeconds)) {
      pollSeconds = 15;
    }
    pollSeconds = Math.max(10, Math.min(300, pollSeconds));
    var intervalText = formatInterval(pollSeconds);
    var currentLocked = !!states[appId].locked;

    if (nextLocked !== currentLocked) {
      var prompt = nextLocked
        ? 'Lock ' + app.name + ' on ALL computers?\n\n' +
          'Running apps will lock within ' + intervalText + '. Apps that launch after ' +
          'the change will be blocked immediately.'
        : 'Unlock ' + app.name + ' on ALL computers?\n\n' +
          'Running apps will recover within ' + intervalText + '. Apps that launch after ' +
          'the change will work immediately.';

      if (!window.confirm(prompt)) {
        return;
      }
    }

    hideError(els.loginError);
    setStatus(appId, 'Saving…', 'info');
    busy = true;
    renderAllStates();

    ensureSession().then(function (activeSession) {
      return control.updateControl(appId, {
        locked: nextLocked,
        message: message,
        pollSeconds: pollSeconds
      }, activeSession);
    }).then(function (state) {
      states[appId] = normalizeState(state);
      states[appId].loaded = true;
      dirty[appId] = { message: false, poll: false };
      renderState(appId);
      setStatus(
        appId,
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
        setStatus(
          appId,
          'Save failed: this admin account is not allowed by the Firestore rules. ' +
          'Confirm its UID in firestore.control.rules.',
          'error'
        );
        return;
      }

      setStatus(
        appId,
        'Save failed: ' + (error && error.message ? error.message : error),
        'error'
      );
    }).then(function () {
      busy = false;
      renderAllStates();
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

    APPS.forEach(function (app) {
      states[app.id] = normalizeState(null);
      states[app.id].loaded = false;
      dirty[app.id] = { message: false, poll: false };
    });
    renderAllStates();
  }

  function showDashboard() {
    els.loginPanel.hidden = true;
    els.dashboardPanel.hidden = false;
    els.sessionEmail.textContent = session ? session.email : '';
    els.sessionEmail.title = session && session.localId
      ? 'Firebase UID: ' + session.localId
      : '';
    els.signOutBtn.hidden = !session;

    APPS.forEach(function (app) {
      states[app.id].loaded = false;
      dirty[app.id] = { message: false, poll: false };
    });
    renderAllStates();
    loadAllStates(true);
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
      showError(
        els.loginError,
        error && error.message ? error.message : 'Sign-in failed.'
      );
    }).then(function () {
      setLoginBusy(false);
    });
  }

  function setLoginBusy(value) {
    els.loginBtn.disabled = value;
    els.loginBtn.textContent = value ? 'Signing in…' : 'Sign in';
  }

  function handleSignOut() {
    session = null;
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
      appCards: $('appCards')
    };

    if (!control) {
      showError(els.loginError, 'The control plane script did not load.');
      return;
    }

    renderCards();

    try {
      var savedEmail = localStorage.getItem('lumeed-control-email');
      if (savedEmail) {
        els.emailInput.value = savedEmail;
      }
    } catch (e) {}

    els.loginForm.addEventListener('submit', handleLogin);
    els.signOutBtn.addEventListener('click', handleSignOut);
    els.refreshBtn.addEventListener('click', function () {
      loadAllStates(true);
    });

    els.appCards.addEventListener('click', function (event) {
      var button = event.target.closest('button[data-role]');
      if (!button) {
        return;
      }
      var card = button.closest('[data-app-id]');
      if (!card) {
        return;
      }
      var appId = card.getAttribute('data-app-id');
      var role = button.getAttribute('data-role');
      if (role === 'lock') {
        save(appId, !states[appId].locked);
      } else if (role === 'save') {
        save(appId, !!states[appId].locked);
      }
    });

    els.appCards.addEventListener('input', function (event) {
      var target = event.target;
      if (!target.matches('textarea[data-role="message"]')) {
        return;
      }
      var card = target.closest('[data-app-id]');
      if (card) {
        dirty[card.getAttribute('data-app-id')].message = true;
      }
    });

    els.appCards.addEventListener('change', function (event) {
      var target = event.target;
      if (!target.matches('select[data-role="poll"]')) {
        return;
      }
      var card = target.closest('[data-app-id]');
      if (card) {
        dirty[card.getAttribute('data-app-id')].poll = true;
      }
    });

    setInterval(function () {
      if (session && !busy && !loading && !document.hidden) {
        loadAllStates(false);
      }
    }, 60 * 1000);

    showLogin();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
