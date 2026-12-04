(function () {
  'use strict';

  const config = window.VEXA_CONFIG;

  if (!config) {
    throw new Error('sys-check-c.js must be loaded before auth-guard.js');
  }

  const DAY_MS = 24 * 60 * 60 * 1000;
  const MAX_AGE_MS = config.app.sessionDays * DAY_MS;
  const RECHECK_INTERVAL_MS = 60 * 1000;
  const FORCED_REFRESH_MS = 15 * 60 * 1000;
  const LOCK_AFTER_FAILURES = 5;
  const LOCK_DURATION_MS = 60 * 1000;
  const HINT_KEY = 'vexa_auth_hint';
  const NEXT_KEY = 'vexa_next';
  const FAILURE_KEY = 'vexa_login_failures';
  const SDK_BASE = 'https://www.gstatic.com/firebasejs/' + config.firebase.sdkVersion + '/';
  const pages = config.pages;

  const REVOKED_CODES = [
    'auth/user-token-expired',
    'auth/user-disabled',
    'auth/user-not-found',
    'auth/invalid-user-token'
  ];

  const ERROR_MESSAGES = {
    'auth/invalid-credential': 'Email or password is incorrect.',
    'auth/wrong-password': 'Email or password is incorrect.',
    'auth/user-not-found': 'Email or password is incorrect.',
    'auth/invalid-email': 'Enter a valid email address.',
    'auth/email-already-in-use': 'An account with this email already exists. Try signing in.',
    'auth/weak-password': 'Use at least 8 characters for your password.',
    'auth/too-many-requests': 'Too many attempts. Wait a few minutes and try again.',
    'auth/popup-closed-by-user': 'The Google window was closed before sign-in finished.',
    'auth/cancelled-popup-request': 'The Google window was closed before sign-in finished.',
    'auth/account-exists-with-different-credential': 'This email is already registered with a different sign-in method.',
    'auth/user-disabled': 'This account has been disabled.',
    'auth/network-request-failed': 'No connection. Check your internet and try again.'
  };

  function resolvePageName() {
    let name = location.pathname.split('/').pop() || 'index.html';

    if (!name.includes('.')) {
      name += '.html';
    }

    return name.toLowerCase();
  }

  const currentPage = resolvePageName();

  function resolveAccess(page) {
    if (pages.public.includes(page)) {
      return 'public';
    }

    if (pages.guestOnly.includes(page)) {
      return 'guest';
    }

    return 'private';
  }

  const access = resolveAccess(currentPage);

  function installStub() {
    window.VexaAuth = {
      redirecting: true,
      ready: new Promise(function () {})
    };
  }

  function redirect(url) {
    location.replace(url);
  }

  function loginUrl(reason) {
    return reason ? pages.login + '?reason=' + reason : pages.login;
  }

  function readHintFrom(storage) {
    try {
      const hint = JSON.parse(storage.getItem(HINT_KEY));

      if (hint && typeof hint.authTime === 'number') {
        return hint;
      }

      return null;
    } catch (error) {
      return null;
    }
  }

  function readHint() {
    return readHintFrom(localStorage) || readHintFrom(sessionStorage);
  }

  function isRemembered() {
    return Boolean(readHintFrom(localStorage));
  }

  function writeHint(authTime, remember) {
    const target = remember ? localStorage : sessionStorage;
    const other = remember ? sessionStorage : localStorage;

    try {
      other.removeItem(HINT_KEY);
      target.setItem(HINT_KEY, JSON.stringify({ authTime: authTime, savedAt: Date.now() }));
    } catch (error) {
      return;
    }
  }

  function clearHint() {
    try {
      localStorage.removeItem(HINT_KEY);
      sessionStorage.removeItem(HINT_KEY);
    } catch (error) {
      return;
    }
  }

  function rememberNext() {
    if (access !== 'private') {
      return;
    }

    try {
      sessionStorage.setItem(NEXT_KEY, currentPage);
    } catch (error) {
      return;
    }
  }

  function consumeNext() {
    let next = null;

    try {
      next = sessionStorage.getItem(NEXT_KEY);
      sessionStorage.removeItem(NEXT_KEY);
    } catch (error) {
      next = null;
    }

    const safe = typeof next === 'string' && /^[a-z0-9_-]+\.html$/i.test(next);
    const allowed = safe && !pages.public.includes(next) && !pages.guestOnly.includes(next);

    return allowed ? next : pages.dashboard;
  }

  const hint = readHint();
  const hintIsValid = Boolean(hint) && Date.now() - hint.authTime < MAX_AGE_MS;
  const hintExpired = Boolean(hint) && !hintIsValid;

  if (hintExpired) {
    clearHint();
  }

  if (access === 'private' && !hintIsValid) {
    rememberNext();
    installStub();
    redirect(loginUrl(hintExpired ? 'expired' : ''));
    return;
  }

  if (access === 'guest' && hintIsValid) {
    installStub();
    redirect(pages.dashboard);
    return;
  }

  const veil = {
    style: null,
    overlay: null,

    show() {
      this.style = document.createElement('style');
      this.style.textContent = 'html{visibility:hidden}';
      document.documentElement.appendChild(this.style);

      this.overlay = document.createElement('div');
      this.overlay.style.cssText =
        'position:fixed;inset:0;z-index:2147483647;visibility:visible;background:#090b12;display:grid;place-items:center';
      this.overlay.innerHTML =
        '<div style="width:34px;height:34px;border:3px solid #242b3a;border-top-color:#8b5cf6;' +
        'border-radius:50%;animation:vexaspin .8s linear infinite"></div>' +
        '<style>@keyframes vexaspin{to{transform:rotate(360deg)}}</style>';
      document.documentElement.appendChild(this.overlay);
    },

    hide() {
      [this.style, this.overlay].forEach(function (node) {
        if (node && node.parentNode) {
          node.parentNode.removeChild(node);
        }
      });

      this.style = null;
      this.overlay = null;
    }
  };

  if (access === 'private') {
    veil.show();
  }

  function showRetryCard() {
    veil.hide();

    const wrapper = document.createElement('div');
    wrapper.style.cssText =
      'min-height:100vh;display:grid;place-items:center;background:#090b12;color:#f3f5fb;' +
      'font:15px system-ui,sans-serif;text-align:center;padding:24px';

    const box = document.createElement('div');
    const text = document.createElement('p');
    const button = document.createElement('button');

    text.textContent = navigator.onLine === false
      ? 'You are offline. Reconnect to the internet and try again.'
      : 'We could not verify your session. Check your connection and try again.';

    button.textContent = 'Retry';
    button.style.cssText =
      'margin-top:14px;padding:10px 18px;border:0;border-radius:10px;background:#8b5cf6;' +
      'color:#fff;font-weight:700;cursor:pointer';
    button.addEventListener('click', function () {
      location.reload();
    });

    box.appendChild(text);
    box.appendChild(button);
    wrapper.appendChild(box);
    document.body.innerHTML = '';
    document.body.appendChild(wrapper);
  }

  let firebase = null;
  let currentState = 'loading';
  let operationInProgress = false;
  let noticeReason = new URLSearchParams(location.search).get('reason');
  let redirectError = null;
  let lastForcedRefresh = Date.now();

  function isPasswordUser(user) {
    return user.providerData.some(function (provider) {
      return provider.providerId === 'password';
    });
  }

  async function evaluate(user, forceRefresh) {
    if (!user) {
      return { state: 'guest' };
    }

    let tokenResult;

    try {
      tokenResult = await user.getIdTokenResult(forceRefresh === true);
    } catch (error) {
      if (REVOKED_CODES.includes(error && error.code)) {
        return { state: 'guest' };
      }

      return { state: 'error' };
    }

    const authTime = Date.parse(tokenResult.authTime);

    if (Number.isFinite(authTime) && Date.now() - authTime > MAX_AGE_MS) {
      return { state: 'expired' };
    }

    if (isPasswordUser(user) && !user.emailVerified) {
      return { state: 'unverified', authTime: authTime };
    }

    return { state: 'active', authTime: authTime };
  }

  async function applyResult(result) {
    currentState = result.state;

    if (result.state === 'expired') {
      try {
        await firebase.sdk.signOut(firebase.auth);
      } catch (error) {
        currentState = 'guest';
      }

      clearHint();
      noticeReason = 'expired';
      currentState = 'guest';
    } else if (result.state === 'active') {
      writeHint(result.authTime, isRemembered() || !readHint());
    } else if (result.state !== 'error') {
      clearHint();
    }

    if (access === 'private') {
      if (currentState === 'active') {
        veil.hide();
      } else if (currentState === 'error') {
        showRetryCard();
      } else if (currentState === 'unverified') {
        redirect(pages.login + '?verify=1');
      } else {
        rememberNext();
        redirect(loginUrl(noticeReason));
      }

      return currentState;
    }

    if ((access === 'guest' || (access === 'public' && currentPage === 'index.html')) && currentState === 'active') {
      redirect(pages.dashboard);
      return currentState;
    }

    if (access === 'public' && currentPage === 'index.html') {
      veil.hide();
    }

    return currentState;
  }

  function recheck() {
    if (!firebase || operationInProgress) {
      return;
    }

    const force = Date.now() - lastForcedRefresh > FORCED_REFRESH_MS;

    if (force) {
      lastForcedRefresh = Date.now();
    }

    evaluate(firebase.auth.currentUser, force).then(applyResult);
  }

  async function initialize() {
    const modules = await Promise.all([
      import(SDK_BASE + 'firebase-app.js'),
      import(SDK_BASE + 'firebase-auth.js')
    ]);

    const app = modules[0].initializeApp(config.firebase.options);
    const auth = modules[1].getAuth(app);

    firebase = { auth: auth, sdk: modules[1] };

    try {
      await modules[1].getRedirectResult(auth);
    } catch (error) {
      redirectError = error;
    }

    await new Promise(function (resolve) {
      let first = true;

      modules[1].onAuthStateChanged(auth, function (user) {
        if (first) {
          first = false;
          resolve();
          return;
        }

        if (!operationInProgress) {
          evaluate(user, false).then(applyResult);
        }
      });
    });

    await applyResult(await evaluate(auth.currentUser, false));

    setInterval(recheck, RECHECK_INTERVAL_MS);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') {
        recheck();
      }
    });
  }

  function readFailures() {
    try {
      return JSON.parse(sessionStorage.getItem(FAILURE_KEY)) || {};
    } catch (error) {
      return {};
    }
  }

  function writeFailures(data) {
    try {
      sessionStorage.setItem(FAILURE_KEY, JSON.stringify(data));
    } catch (error) {
      return;
    }
  }

  function assertNotLocked() {
    const data = readFailures();

    if (data.until && Date.now() < data.until) {
      const error = new Error('locked');
      error.code = 'vexa/locked';
      error.wait = Math.ceil((data.until - Date.now()) / 1000);
      throw error;
    }
  }

  function recordFailure(error) {
    const credentialErrors = ['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found'];

    if (!credentialErrors.includes(error && error.code)) {
      return;
    }

    const data = readFailures();
    data.count = (data.count || 0) + 1;

    if (data.count >= LOCK_AFTER_FAILURES) {
      data.until = Date.now() + LOCK_DURATION_MS;
      data.count = 0;
    }

    writeFailures(data);
  }

  async function perform(task) {
    operationInProgress = true;

    try {
      return await task();
    } finally {
      operationInProgress = false;
    }
  }

  async function setPersistence(remember) {
    const sdk = firebase.sdk;
    const persistence = remember ? sdk.browserLocalPersistence : sdk.browserSessionPersistence;
    await sdk.setPersistence(firebase.auth, persistence);
  }

  async function finishSignIn(remember) {
    const result = await evaluate(firebase.auth.currentUser, true);
    currentState = result.state;

    if (result.state === 'active') {
      writeHint(result.authTime, remember);
    }

    return result.state;
  }

  const api = {
    ready: null,
    failed: false,
    access: access,

    get state() {
      return currentState;
    },

    get user() {
      return firebase ? firebase.auth.currentUser : null;
    },

    get notice() {
      return noticeReason;
    },

    get redirectError() {
      return redirectError;
    },

    message(error) {
      if (error && error.code === 'vexa/locked') {
        return 'Too many failed attempts. Try again in ' + error.wait + ' seconds.';
      }

      return ERROR_MESSAGES[error && error.code] || 'Something went wrong. Please try again.';
    },

    signIn(email, password, remember) {
      return perform(async function () {
        assertNotLocked();
        await setPersistence(remember);

        try {
          await firebase.sdk.signInWithEmailAndPassword(firebase.auth, email, password);
        } catch (error) {
          recordFailure(error);
          throw error;
        }

        writeFailures({});
        return finishSignIn(remember);
      });
    },

    signUp(name, email, password) {
      return perform(async function () {
        await setPersistence(true);

        const credential = await firebase.sdk.createUserWithEmailAndPassword(firebase.auth, email, password);
        await firebase.sdk.updateProfile(credential.user, { displayName: name });
        await firebase.sdk.sendEmailVerification(credential.user);

        return finishSignIn(true);
      });
    },

    signInWithGoogle(remember) {
      return perform(async function () {
        await setPersistence(remember);

        const provider = new firebase.sdk.GoogleAuthProvider();

        try {
          await firebase.sdk.signInWithPopup(firebase.auth, provider);
        } catch (error) {
          if (error && error.code === 'auth/popup-blocked') {
            await firebase.sdk.signInWithRedirect(firebase.auth, provider);
            return new Promise(function () {});
          }

          throw error;
        }

        return finishSignIn(remember);
      });
    },

    sendPasswordReset(email) {
      return firebase.sdk.sendPasswordResetEmail(firebase.auth, email);
    },

    resendVerification() {
      return firebase.sdk.sendEmailVerification(firebase.auth.currentUser);
    },

    async refreshVerification() {
      const user = firebase.auth.currentUser;

      if (!user) {
        return 'guest';
      }

      await user.reload();

      const result = await evaluate(user, true);
      currentState = result.state;

      if (result.state === 'active') {
        writeHint(result.authTime, isRemembered() || !readHint());
      }

      return result.state;
    },

    route() {
      if (currentState === 'active') {
        redirect(consumeNext());
        return;
      }

      if (currentState === 'unverified' && access !== 'guest') {
        redirect(pages.login + '?verify=1');
      }
    },

    async logout() {
      clearHint();

      try {
        await firebase.sdk.signOut(firebase.auth);
      } finally {
        redirect(pages.login);
      }
    },

    async signOut() {
      clearHint();
      await firebase.sdk.signOut(firebase.auth);
      currentState = 'guest';
    }
  };

  api.ready = initialize().then(
    function () {
      return api;
    },
    function () {
      api.failed = true;

      if (access === 'private') {
        showRetryCard();
      }

      return api;
    }
  );

  window.addEventListener('pageshow', function (event) {
    if (event.persisted) {
      location.reload();
    }
  });

  window.VexaAuth = api;
})();
