const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');

function extractScriptFromHtml(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const match = raw.match(/<script[\s\S]*?>([\s\S]*?)<\/script>/i);
  assert.ok(match, `Expected <script> tag in ${path.basename(filePath)}`);
  return match[1];
}

function createClassList(initial = []) {
  const classes = new Set(initial);
  return {
    add(...items) { items.forEach(c => classes.add(c)); },
    remove(...items) { items.forEach(c => classes.delete(c)); },
    contains(c) { return classes.has(c); },
    toggle(c, force) {
      if (force === true) { classes.add(c); return true; }
      if (force === false) { classes.delete(c); return false; }
      if (classes.has(c)) { classes.delete(c); return false; }
      classes.add(c);
      return true;
    }
  };
}

function createStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    getItem(k) { return store.has(k) ? store.get(k) : null; },
    setItem(k, v) { store.set(k, String(v)); },
    removeItem(k) { store.delete(k); },
    clear() { store.clear(); },
    key(i) { return Array.from(store.keys())[i] || null; },
    get length() { return store.size; }
  };
}

function createStyle() {
  const props = {};
  return {
    display: '',
    overflow: '',
    zIndex: '',
    setProperty(k, v) { props[k] = v; if (k === 'display') this.display = v; },
    removeProperty(k) { delete props[k]; if (k === 'display') this.display = ''; }
  };
}

function createElement(id, extra = {}) {
  return {
    id,
    value: '',
    type: 'text',
    disabled: false,
    innerHTML: '',
    innerText: '',
    textContent: '',
    hidden: false,
    attributes: {},
    style: createStyle(),
    classList: createClassList(extra.classes || []),
    addEventListener() {},
    removeEventListener() {},
    focus() { this._focused = true; },
    setAttribute(k, v) { this.attributes[k] = String(v); },
    hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attributes, k); },
    querySelector(sel) {
      if (extra.children && extra.children[sel]) return extra.children[sel];
      return null;
    },
    ...extra
  };
}

function createAuthHarness(options = {}) {
  const { tenantMode = false, accountsSequence = null } = options;
  let accountsCallIdx = 0;
  let rpcLoginCalls = 0;

  const btnLoginLabel = {
    attributes: {},
    textContent: 'Truy cập hệ thống',
    setAttribute(k, v) { this.attributes[k] = String(v); }
  };
  const btnVerifyIcon = { className: 'fa-solid fa-shield-halved mr-2' };
  const btnVerifyLabel = { textContent: 'Xác minh mã' };

  const loginUser = createElement('loginUser', {
    disabled: true,
    options: [],
    replaceChildren(...opts) {
      this.options = opts;
      this.value = opts[0] ? opts[0].value : '';
    },
    add(opt) {
      this.options.push(opt);
    }
  });

  const modalOverlay = createElement('someModal', {
    classes: ['modal-overlay'],
    style: Object.assign(createStyle(), { display: 'flex' })
  });

  const elements = {
    loginLayer: createElement('loginLayer', { style: Object.assign(createStyle(), { display: 'flex' }) }),
    loginDrawerCard: createElement('loginDrawerCard'),
    loginCredentialsStep: createElement('loginCredentialsStep', { style: Object.assign(createStyle(), { display: 'flex' }) }),
    loginOtpStep: createElement('loginOtpStep', { style: Object.assign(createStyle(), { display: 'none' }) }),
    tenantSetupStep: createElement('tenantSetupStep', { style: Object.assign(createStyle(), { display: 'none' }) }),
    loginUser,
    loginUserStatus: createElement('loginUserStatus'),
    loginPass: createElement('loginPass', { type: 'password' }),
    desktopLoginEyeIcon: createElement('desktopLoginEyeIcon'),
    loginOtpCode: createElement('loginOtpCode'),
    loginOtpStatus: createElement('loginOtpStatus', { classes: ['sr-only'] }),
    tenantOrganizationField: createElement('tenantOrganizationField'),
    tenantOrganizationEmail: createElement('tenantOrganizationEmail'),
    tenantOrganizationStatus: createElement('tenantOrganizationStatus'),
    showTenantSetupButton: createElement('showTenantSetupButton'),
    btnStartJourney: createElement('btnStartJourney'),
    btnLogin: createElement('btnLogin', { children: { '[data-i18n]': btnLoginLabel } }),
    btnVerifyLoginOtp: createElement('btnVerifyLoginOtp', { children: { i: btnVerifyIcon, span: btnVerifyLabel } }),
    mandatoryPasswordChange: createElement('mandatoryPasswordChange', { classes: ['hidden'] }),
    dashboardHubLayer: createElement('dashboardHubLayer', { style: Object.assign(createStyle(), { display: 'none' }) }),
    retailPosLayer: createElement('retailPosLayer', { style: Object.assign(createStyle(), { display: 'none' }) }),
    posMainWorkspace: createElement('posMainWorkspace', { style: Object.assign(createStyle(), { display: 'none' }) }),
    festiveWarehouseWorkspace: createElement('festiveWarehouseWorkspace', { style: Object.assign(createStyle(), { display: 'none' }) }),
    movementMainWorkspace: createElement('movementMainWorkspace', { style: Object.assign(createStyle(), { display: 'none' }) }),
    expiryMainWorkspace: createElement('expiryMainWorkspace', { style: Object.assign(createStyle(), { display: 'none' }) }),
    loungeWorkspaceLayer: createElement('loungeWorkspaceLayer', { style: Object.assign(createStyle(), { display: 'none' }) }),
    hubLogoutConfirmModal: createElement('hubLogoutConfirmModal', { classes: ['modal-overlay'], style: Object.assign(createStyle(), { display: 'none' }) }),
    btnSettings: createElement('btnSettings', { style: Object.assign(createStyle(), { display: 'none' }) }),
    agAiLauncher: createElement('agAiLauncher', { style: createStyle() }),
    agAiPanel: createElement('agAiPanel', { style: createStyle() }),
    toast: createElement('toast', { className: '' }),
    tableBody: createElement('tableBody')
  };

  const localStorage = createStorage(options.initialLocalStorage || {});
  const sessionStorage = createStorage(options.initialSessionStorage || {});
  const body = { classList: createClassList(['in-login']), style: createStyle() };

  const google = {
    script: {
      run: {
        withSuccessHandler(fn) {
          return {
            _ok: fn,
            withFailureHandler(fail) {
              this._fail = fail;
              return this;
            },
            getQuickappTenantModeStatus() { this._ok(tenantMode); },
            getLoginUserOptions(tenantEmail) {
              const handler = accountsSequence
                ? accountsSequence[Math.min(accountsCallIdx, accountsSequence.length - 1)]
                : null;
              accountsCallIdx += 1;
              if (handler && handler.error) {
                if (this._fail) this._fail(handler.error);
              } else if (handler && handler.accounts) {
                this._ok(handler.accounts);
              } else {
                this._ok([{ username: 'admin', fullName: 'Quản trị viên' }, { username: 'cashier1', fullName: 'Thu ngân 1' }]);
              }
              this._lastTenantEmail = tenantEmail;
            },
            loginUser(u, p, deviceId, tenantEmail) {
              rpcLoginCalls += 1;
              this._ok({
                success: true,
                username: u,
                fullName: u === 'admin' ? 'Quản trị viên' : 'Thu ngân 1',
                role: u === 'admin' ? 'admin' : 'staff',
                store: 'RGSTBP',
                storeName: 'Trần Bình Trọng',
                purchaseSession: 'deadbeef'.repeat(8),
                deviceId,
                tenantEmail
              });
            },
            getUserModulePermissions(_token, _user) {
              this._ok({ success: true, data: { permissions: {} } });
            },
            logoutPurchaseSession() {
              if (this._ok) this._ok({ success: true });
            }
          };
        },
        withFailureHandler(fail) {
          return {
            logoutPurchaseSession() { if (fail) fail(new Error('network blip')); }
          };
        }
      }
    }
  };

  const toasts = [];
  const context = {
    window: {
      addEventListener() {},
      quickappDeviceWebId: options.initialWebId !== undefined ? options.initialWebId : 'WEB-0123456789abcdef',
      syncRposUserDropdownUI() {},
      clearAllPosOldData() { context.window._clearedPosData = (context.window._clearedPosData || 0) + 1; }
    },
    document: {
      readyState: 'complete',
      title: '',
      body,
      getElementById(id) { return elements[id] || null; },
      querySelectorAll(sel) {
        if (sel.includes('modal-overlay')) return [modalOverlay, elements.hubLogoutConfirmModal];
        return [];
      },
      addEventListener() {},
      createElement: () => createElement('dyn')
    },
    localStorage,
    sessionStorage,
    google,
    Option: class Option {
      constructor(text, value) { this.text = text; this.value = value; }
    },
    currentUser: null,
    currentRole: null,
    tableData: [],
    currentActiveHubModule: 'overview',
    showToast(msg, type) { toasts.push({ msg, type }); },
    loadStoreConfigJS() {},
    updateHubBusinessGreeting() {},
    initHubVisibilityGreetingObserver() {},
    loadDashboardKpis() {},
    renderHubAssignments() {},
    renderHubCalendar() {},
    renderHubTasks() {},
    updateHubThemeIndicators() {},
    renderSubModulesGrid() {},
    getAccountDashboardWidgets() { return ['Overview']; },
    DASHBOARD_PRESETS: { default: ['Overview'] },
    STORE_NAMES_MAP: { RGSTBP: 'Trần Bình Trọng' },
    setTimeout: (fn) => { fn(); return 0; },
    clearTimeout() {},
    console
  };
  context.window.localStorage = localStorage;
  context.window.sessionStorage = sessionStorage;

  vm.createContext(context);
  vm.runInContext(extractScriptFromHtml(path.join(root, 'js_module_auth.html')), context);

  return {
    context,
    elements,
    body,
    modalOverlay,
    localStorage,
    sessionStorage,
    toasts,
    getRpcLoginCalls: () => rpcLoginCalls,
    getAccountsCallCount: () => accountsCallIdx
  };
}

test('user can cleanly logout and log back in even when modals/layers are open and account refresh fails', () => {
  const harness = createAuthHarness({
    tenantMode: false,
    accountsSequence: [
      { accounts: [{ username: 'admin', fullName: 'Quản trị viên' }, { username: 'cashier1', fullName: 'Thu ngân 1' }] },
      { error: new Error('Temporary GAS failure after logout') }
    ]
  });
  const { context, elements, body, modalOverlay } = harness;

  // 1. Initial load & first login
  context.loadLoginUserOptions();
  assert.equal(elements.loginUser.disabled, false);
  elements.loginUser.value = 'admin';
  elements.loginPass.value = 'Secret123';
  context.window.doLogin();

  assert.equal(harness.getRpcLoginCalls(), 1);
  assert.equal(elements.dashboardHubLayer.style.display, 'flex');
  assert.equal(elements.loginLayer.style.display, 'none');
  assert.equal(elements.btnLogin.disabled, false);

  // Simulate user opened Retail POS, an overlay modal, and leftover OTP/mandatory-password UI
  elements.retailPosLayer.style.display = 'flex';
  body.classList.add('in-retail-pos');
  body.classList.add('in-fullscreen-erp-modal');
  modalOverlay.style.display = 'flex';
  elements.hubLogoutConfirmModal.style.display = 'flex';
  elements.mandatoryPasswordChange.classList.remove('hidden');
  elements.mandatoryPasswordChange.classList.add('flex');
  elements.loginOtpStep.style.display = 'flex';
  elements.loginCredentialsStep.style.display = 'none';

  // 2. Logout via confirm modal executeLogout()
  context.window.executeLogout();

  assert.equal(elements.loginLayer.style.display, 'flex');
  assert.equal(elements.dashboardHubLayer.style.display, 'none');
  assert.equal(elements.retailPosLayer.style.display, 'none');
  assert.equal(modalOverlay.style.display, 'none');
  assert.equal(elements.hubLogoutConfirmModal.style.display, 'none');
  assert.equal(elements.mandatoryPasswordChange.classList.contains('hidden'), true);
  assert.equal(elements.mandatoryPasswordChange.classList.contains('flex'), false);
  assert.equal(body.classList.contains('in-retail-pos'), false);
  assert.equal(body.classList.contains('in-fullscreen-erp-modal'), false);
  assert.equal(elements.loginCredentialsStep.style.display, 'flex');
  assert.equal(elements.loginOtpStep.style.display, 'none');
  assert.equal(elements.btnLogin.disabled, false);
  assert.equal(elements.loginPass.value, '');

  // Despite the 2nd getLoginUserOptions RPC failing, existing accounts must stay selectable!
  assert.equal(harness.getAccountsCallCount(), 2);
  assert.equal(elements.loginUser.disabled, false);
  assert.ok(elements.loginUser.options.some(o => o.value === 'cashier1'));

  // 3. Second login after logout
  context.window.openDesktopLoginDrawer();
  assert.equal(elements.loginLayer.classList.contains('is-auth-open'), true);
  elements.loginUser.value = 'cashier1';
  elements.loginPass.value = 'CashierPass9';
  context.window.doLogin();

  assert.equal(harness.getRpcLoginCalls(), 2);
  assert.equal(elements.dashboardHubLayer.style.display, 'flex');
  assert.equal(elements.loginLayer.style.display, 'none');
  assert.equal(harness.localStorage.getItem('currentUser'), 'cashier1');
});

test('refreshing the same login accounts keeps the selected option in the DOM', () => {
  const { context, elements } = createAuthHarness();
  context.loadLoginUserOptions();
  const select = elements.loginUser;
  const cashier = select.options.find(option => option.value === 'cashier1');
  select.value = cashier.value;
  context.loadLoginUserOptions();
  context.renderLoginUserOptionsLanguage();
  assert.equal(select.value, cashier.value);
  assert.equal(select.options.find(option => option.value === cashier.value), cashier);
});

test('tenant mode logout restores tenantEmail and WebID from localStorage for re-login', () => {
  const harness = createAuthHarness({
    tenantMode: true,
    initialWebId: '',
    initialLocalStorage: {
      quickapp_tenant_email: 'owner@company.vn',
      quickapp_web_id: 'WEB-fedcba9876543210'
    }
  });
  const { context, elements } = harness;

  let capturedLoginArgs = null;
  const origRun = context.google.script.run;
  context.google.script.run = {
    withSuccessHandler(fn) {
      const inner = origRun.withSuccessHandler(fn);
      const origLoginUser = inner.loginUser.bind(inner);
      inner.loginUser = function (u, p, deviceId, tenantEmail) {
        capturedLoginArgs = { u, p, deviceId, tenantEmail };
        return origLoginUser(u, p, deviceId, tenantEmail);
      };
      return inner;
    },
    withFailureHandler: origRun.withFailureHandler
  };

  context.loadLoginUserOptions();
  // Even if the email input was cleared somehow, re-login restores from quickapp_tenant_email & quickapp_web_id
  elements.tenantOrganizationEmail.value = '';
  context.window.doLogout();

  assert.equal(elements.tenantOrganizationEmail.value, 'owner@company.vn');
  assert.equal(elements.loginUser.disabled, false);

  elements.loginUser.value = 'admin';
  elements.loginPass.value = 'TenantPass1';
  context.window.doLogin();

  assert.deepEqual(capturedLoginArgs, {
    u: 'admin',
    p: 'TenantPass1',
    deviceId: 'WEB-fedcba9876543210',
    tenantEmail: 'owner@company.vn'
  });
});

test('switching WebID clears the previous account list when the new request fails', () => {
  const { context, elements } = createAuthHarness({
    tenantMode: false,
    accountsSequence: [
      { accounts: [{ username: 'cashier-a', fullName: 'cashier-a' }] },
      { error: new Error('Store B is offline') }
    ]
  });
  context.loadLoginUserOptions();
  assert.equal(elements.loginUser.options[1].value, 'cashier-a');
  context.window.quickappDeviceWebId = 'WEB-0000000000000002';
  context.loadLoginUserOptions();
  assert.equal(elements.loginUser.disabled, true);
  assert.equal(elements.loginUser.options.length, 1);
});

test('dist-gas bundle inlines static assets without relative 404 paths', () => {
  const distDir = path.join(root, 'dist-gas');
  const htmlFilesToCheck = [
    'view_auth.html',
    'view_dashboard_hub.html',
    'view_retail_pos.html',
    'layout_mobile.html',
    'modal_ai_assistant.html',
    'js_module_ai_assistant.html',
    'css_base.html',
    'css_mobile.html'
  ];

  for (const file of htmlFilesToCheck) {
    const content = fs.readFileSync(path.join(distDir, file), 'utf8');
    assert.equal(content.includes('assets/podsman-logo.svg'), false, `${file} in dist-gas must not reference assets/podsman-logo.svg`);
    assert.equal(content.includes('assets/login-hero-bg.jpg'), false, `${file} in dist-gas must not reference assets/login-hero-bg.jpg`);
  }

  const slideshow = fs.readFileSync(path.join(distDir, 'js_login_background.html'), 'utf8');
  const frames = [...slideshow.replaceAll('\\x2f', '/').matchAll(/data:image\/webp;base64,([A-Za-z0-9+/=]+)/g)];
  assert.equal(frames.length, 9);
  frames.forEach((frame, index) => {
    const original = fs.readFileSync(path.join(root, 'desktop', 'assets', 'login-background', `${index + 1}.webp`));
    assert.ok(Buffer.from(frame[1], 'base64').equals(original), `Embedded frame ${index + 1} differs from its source`);
  });
});
