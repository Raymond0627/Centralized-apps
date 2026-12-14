/* ==========================================================================
   LUMEED CONTROL PLANE — FIRESTORE REST HELPERS
   Shared by the public portal and the admin control page.

   Public reads:
     GET  .../documents/lumeed_app_control
   Admin writes:
     PATCH .../documents/lumeed_app_control/{appId}   (Firebase Auth ID token)

   No Firebase SDK is required; this file uses the REST endpoints directly so
   the portal stays dependency-free and works on Cloudflare Pages.
   ========================================================================== */
(function () {
  'use strict';

  var config = window.LUMEED_CONTROL || {};
  var projectId = config.projectId || '';
  var apiKey = config.apiKey || '';
  var collection = config.collection || 'lumeed_app_control';

  function isConfigured() {
    return !!(projectId && apiKey);
  }

  function configError() {
    return new Error('The Lumeed control plane is not configured.');
  }

  function baseUrl() {
    return 'https://firestore.googleapis.com/v1/projects/' +
      encodeURIComponent(projectId) +
      '/databases/(default)/documents/' +
      encodeURIComponent(collection);
  }

  function collectionUrl() {
    return baseUrl() + '?key=' + encodeURIComponent(apiKey);
  }

  function documentUrl(appId, extra) {
    var url = baseUrl() + '/' + encodeURIComponent(appId) +
      '?key=' + encodeURIComponent(apiKey);
    return extra ? url + '&' + extra : url;
  }

  function readString(fields, name) {
    return fields && fields[name] && typeof fields[name].stringValue === 'string'
      ? fields[name].stringValue
      : '';
  }

  function readTimestamp(fields, name) {
    if (!fields || !fields[name]) {
      return '';
    }
    if (typeof fields[name].timestampValue === 'string') {
      return fields[name].timestampValue;
    }
    if (typeof fields[name].stringValue === 'string') {
      return fields[name].stringValue;
    }
    return '';
  }

  function readBool(fields, name) {
    return !!(fields && fields[name] && fields[name].booleanValue);
  }

  function readInt(fields, name) {
    if (!fields || !fields[name]) {
      return null;
    }

    var raw = fields[name].integerValue;
    var value = typeof raw === 'number' ? raw : parseInt(raw, 10);
    return isNaN(value) ? null : value;
  }

  function parseDocument(doc) {
    var fields = doc && doc.fields ? doc.fields : {};
    var name = doc && doc.name ? doc.name : '';
    var id = name ? name.substring(name.lastIndexOf('/') + 1) : '';

    return {
      id: id,
      locked: readBool(fields, 'locked'),
      message: readString(fields, 'message'),
      pollSeconds: readInt(fields, 'pollSeconds'),
      updatedAt: readTimestamp(fields, 'updatedAt'),
      updatedBy: readString(fields, 'updatedBy')
    };
  }

  function parseJsonResponse(response) {
    return response.text().then(function (text) {
      var data = {};
      if (text) {
        try {
          data = JSON.parse(text);
        } catch (e) {
          data = {};
        }
      }

      if (!response.ok) {
        var message = 'Request failed (HTTP ' + response.status + ').';
        if (data && data.error) {
          message = data.error.message || data.error.status || message;
        }
        var error = new Error(message);
        error.status = response.status;
        return Promise.reject(error);
      }

      return data;
    });
  }

  function requestJson(url, options) {
    var controller = new AbortController();
    var timer = setTimeout(function () {
      controller.abort();
    }, 15000);

    var requestOptions = {};
    if (options) {
      Object.keys(options).forEach(function (key) {
        requestOptions[key] = options[key];
      });
    }
    requestOptions.signal = controller.signal;

    return fetch(url, requestOptions)
      .then(parseJsonResponse)
      .then(function (data) {
        clearTimeout(timer);
        return data;
      }, function (error) {
        clearTimeout(timer);
        throw error;
      });
  }

  function fetchStates() {
    if (!isConfigured()) {
      return Promise.reject(configError());
    }

    return requestJson(collectionUrl(), { cache: 'no-store' })
      .then(function (data) {
        var states = {};
        (data.documents || []).forEach(function (doc) {
          var state = parseDocument(doc);
          if (state.id) {
            states[state.id] = state;
          }
        });
        return states;
      });
  }

  function fetchState(appId) {
    if (!isConfigured()) {
      return Promise.reject(configError());
    }

    return requestJson(documentUrl(appId), { cache: 'no-store' })
      .then(parseDocument)
      .catch(function (error) {
        if (error && error.status === 404) {
          return null;
        }
        throw error;
      });
  }

  function makeSession(data) {
    return {
      idToken: data.idToken,
      refreshToken: data.refreshToken,
      email: data.email || '',
      localId: data.localId || '',
      expiresAt: Date.now() + (parseInt(data.expiresIn, 10) || 3600) * 1000
    };
  }

  function friendlyAuthError(message) {
    var code = String(message || '');

    if (code === 'EMAIL_NOT_FOUND' ||
        code === 'INVALID_PASSWORD' ||
        code === 'INVALID_LOGIN_CREDENTIALS') {
      return 'Invalid email or password.';
    }
    if (code === 'USER_DISABLED') {
      return 'This admin account has been disabled.';
    }
    if (code === 'TOO_MANY_ATTEMPTS_TRY_LATER') {
      return 'Too many attempts. Try again in a few minutes.';
    }
    if (code === 'OPERATION_NOT_ALLOWED') {
      return 'Email/password sign-in is not enabled for this Firebase project.';
    }
    if (code === 'AbortError' || code.indexOf('aborted') > -1) {
      return 'The sign-in request timed out. Check your connection and try again.';
    }
    if (code.indexOf('Failed to fetch') > -1 ||
        code.indexOf('NetworkError') > -1) {
      return 'Unable to reach the sign-in service. Check your connection and try again.';
    }

    return code || 'Sign-in failed.';
  }

  function signIn(email, password) {
    if (!isConfigured()) {
      return Promise.reject(configError());
    }

    return requestJson(
      'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' +
        encodeURIComponent(apiKey),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email,
          password: password,
          returnSecureToken: true
        })
      }
    ).then(makeSession).catch(function (error) {
      throw new Error(friendlyAuthError(error && error.message));
    });
  }

  function refreshSession(session) {
    if (!isConfigured()) {
      return Promise.reject(configError());
    }
    if (!session || !session.refreshToken) {
      return Promise.reject(new Error('Your session expired. Sign in again.'));
    }

    return requestJson(
      'https://securetoken.googleapis.com/v1/token?key=' + encodeURIComponent(apiKey),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'grant_type=refresh_token&refresh_token=' +
          encodeURIComponent(session.refreshToken)
      }
    ).then(function (data) {
      return {
        idToken: data.id_token,
        refreshToken: data.refresh_token,
        email: session.email,
        localId: data.user_id || session.localId,
        expiresAt: Date.now() + (parseInt(data.expires_in, 10) || 3600) * 1000
      };
    });
  }

  function updateControl(appId, changes, session) {
    if (!isConfigured()) {
      return Promise.reject(configError());
    }
    if (!session || !session.idToken) {
      return Promise.reject(new Error('Sign in to change the lock state.'));
    }

    var pollSeconds = parseInt(changes.pollSeconds, 10);
    if (isNaN(pollSeconds)) {
      pollSeconds = 15;
    }
    pollSeconds = Math.max(10, Math.min(300, pollSeconds));

    var fields = {
      locked: { booleanValue: !!changes.locked },
      message: { stringValue: changes.message || '' },
      pollSeconds: { integerValue: String(pollSeconds) },
      updatedAt: { timestampValue: new Date().toISOString() },
      updatedBy: { stringValue: session.email || '' }
    };

    var mask = [
      'updateMask.fieldPaths=locked',
      'updateMask.fieldPaths=message',
      'updateMask.fieldPaths=pollSeconds',
      'updateMask.fieldPaths=updatedAt',
      'updateMask.fieldPaths=updatedBy'
    ].join('&');

    return requestJson(documentUrl(appId, mask), {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + session.idToken
      },
      body: JSON.stringify({ fields: fields })
    }).then(parseDocument);
  }

  window.LumeedControl = {
    projectId: projectId,
    collection: collection,
    isConfigured: isConfigured,
    fetchStates: fetchStates,
    fetchState: fetchState,
    signIn: signIn,
    refreshSession: refreshSession,
    updateControl: updateControl,
    parseDocument: parseDocument
  };
})();
