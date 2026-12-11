const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const baseDir = path.resolve(__dirname, '..');

test('AI Assistant files exist and contain required components', () => {
  const cssPath = path.join(baseDir, 'css_ai_assistant.html');
  const modalPath = path.join(baseDir, 'modal_ai_assistant.html');
  const jsPath = path.join(baseDir, 'js_module_ai_assistant.html');

  assert.ok(fs.existsSync(cssPath), 'css_ai_assistant.html must exist');
  assert.ok(fs.existsSync(modalPath), 'modal_ai_assistant.html must exist');
  assert.ok(fs.existsSync(jsPath), 'js_module_ai_assistant.html must exist');

  const css = fs.readFileSync(cssPath, 'utf8');
  assert.ok(css.includes('#agAiLauncher'), 'CSS must define #agAiLauncher');
  assert.ok(css.includes('#agAiPanel'), 'CSS must define #agAiPanel');
  assert.ok(css.includes('.ag-ai-diamond-btn'), 'CSS must define .ag-ai-diamond-btn for Annam logo');
  assert.match(css, /#agAiLauncher\s*\{[^}]*z-index:\s*999999\s*!important;/);
  assert.match(css, /#agAiPanel\s*\{[^}]*z-index:\s*999999\s*!important;/);
  assert.match(css, /body\.in-fullscreen-erp-modal\s+#agAiLauncher/);
  assert.match(css, /body\.in-fullscreen-erp-modal\s+#agAiPanel/);

  const modal = fs.readFileSync(modalPath, 'utf8');
  assert.ok(modal.includes('id="agAiLauncher"'), 'Modal must have launcher button');
  assert.ok(modal.includes('id="agAiPanel"'), 'Modal must have panel');
  assert.ok(modal.includes('Annam Gourmet Distribution System AI'), 'Modal must include Annam Gourmet Distribution System AI header');
  assert.ok(modal.includes('agAiInput'), 'Modal must include input textarea');
  assert.ok(modal.includes('data-i18n-placeholder="hoi_ve_san_pham_gia_ban_kho_date_workflow"'), 'Chat input placeholder must use a translation key');
  assert.ok(modal.includes('agAiMicBtn'), 'Modal must include mic button');
  assert.ok(modal.includes('agAiSendBtn'), 'Modal must include send button');
  assert.ok(modal.includes('id="agAiExpandBtn"'), 'Modal must have expand button in header');
  assert.ok(!modal.includes('id="agAiSettingsModal"'), 'Modal must NOT have settings modal inside chat panel (migrated to system admin)');

  // CSS validations for Light Mode and Expanded View
  assert.ok(css.includes('#agAiPanel.is-expanded'), 'CSS must define #agAiPanel.is-expanded');
  assert.ok(css.includes('body.light-mode #agAiPanel'), 'CSS must define light mode for AI panel');
  assert.ok(css.includes('body.light-mode .ag-ai-bubble'), 'CSS must define light mode for chat bubbles');
  assert.match(css, /@media \(max-width: 540px\)\s*\{[\s\S]*?#agAiPanel\s*\{[^}]*height: min\(74dvh, 640px\)/);
  assert.match(css, /#agAiPanel\.is-expanded\s*\{[^}]*height: calc\(100dvh/);
  assert.match(modal, /aria-label="Thu nhỏ trợ lý"/);

  // Admin Settings validation
  const settingsModalPath = path.join(baseDir, 'modal_settings.html');
  const settingsModal = fs.readFileSync(settingsModalPath, 'utf8');
  assert.ok(settingsModal.includes('tabBtn-ai_assistant'), 'Settings modal must have AI Assistant tab button');
  assert.ok(settingsModal.includes('cfgAiAgentName'), 'Settings modal must have AI agent name setting');
  assert.ok(settingsModal.includes('cfgAiEngineMode'), 'Settings modal must have AI engine mode setting');

  // Retail POS topbar brand logo button validation (synced with company branding)
  const posViewPath = path.join(baseDir, 'view_retail_pos.html');
  const posView = fs.readFileSync(posViewPath, 'utf8');
  assert.ok(posView.includes('toggleRposRibbonRail'), 'Retail POS must have toggleRposRibbonRail');
  assert.ok(posView.includes('id="rposTopbarBrandLogo"'), 'Retail POS toggle button must render synced brand logo image');
  assert.ok(posView.includes('js-app-brand-logo'), 'Retail POS brand logo must subscribe to js-app-brand-logo updates');
  assert.equal(posView.includes('viewBox="0 0 160 161"'), false, 'Retail POS must not keep hardcoded legacy Annam SVG');
  assert.equal(posView.includes('M51.1377 74.576H53.0539'), false, 'Retail POS must not keep hardcoded ANNAM letters path');
});

test('AI Assistant JS module executes and initializes correctly in VM', async () => {
  const jsContent = fs.readFileSync(path.join(baseDir, 'js_module_ai_assistant.html'), 'utf8');
  const match = jsContent.match(/<script[\s\S]*?>([\s\S]*?)<\/script>/i);
  assert.ok(match, 'Must find script tag in js_module_ai_assistant.html');
  const scriptContent = match[1];

  // Mock DOM & Browser Environment
  const domElements = {
    agAiLauncher: { classList: { toggle: () => {}, add: () => {}, remove: () => {} }, style: { setProperty: () => {}, removeProperty: () => {} } },
    agAiPanel: { classList: { toggle: () => {}, add: () => {}, remove: () => {} }, style: { setProperty: () => {}, removeProperty: () => {} } },
    agAiMessages: {
      innerHTML: '',
      appendChild: (child) => {
        if (!child || typeof child !== 'object' || typeof child.nodeType !== 'number') {
          throw new TypeError("Failed to execute 'appendChild' on 'Node': parameter 1 is not of type 'Node'.");
        }
      },
      scrollTop: 0,
      scrollHeight: 100
    },
    agAiHeaderEngineBadge: { innerText: '' },
    agAiFooterServerTag: { innerText: '' },
    agAiInput: { value: '', focus: () => {}, style: {} },
    agAiSendBtn: { disabled: false },
    agAiMicBtn: { classList: { add: () => {}, remove: () => {} } },
    agAiSpeechToggle: { classList: { toggle: () => {} }, innerHTML: '' },
    agAiExpandBtn: { title: '', attributes: {}, setAttribute(name, value) { this.attributes[name] = value; }, classList: { toggle: () => {} } },
    agAiExpandIcon: { className: '' },
    agAiSettingsModal: { classList: { add: () => {}, remove: () => {} } },
    agAiEngineMode: { value: 'smart_local' },
    agAiModelVersion: { value: 'gemini-3.0-flash' },
    agAiGeminiKey: { value: '' },
    agAiBackendUrl: { value: 'http://localhost:3000' },
    agAiEnableSheetsRag: { value: 'true' },
    agAiEnableSupabaseRag: { value: 'true' },
    agAiPriceLocation: { value: 'auto' },
    agAiVoiceAutoPlay: { value: 'false' },
    agAiSearchLimit: { value: '10' },
    agAiGeminiKeyGroup: { style: {} },
    agAiBackendUrlGroup: { style: {} },
    retailPosLayer: { style: { display: 'none', setProperty: () => {} }, hidden: false },
    loginLayer: { style: { display: 'none', setProperty: () => {} }, hidden: true }
  };

  const mockLocalStorage = {
    _data: { currentUser: 'Phú Nguyễn', currentRole: 'admin', currentStore: 'RGSTBP' },
    getItem(k) { return this._data[k] || null; },
    setItem(k, v) { this._data[k] = String(v); },
    removeItem(k) { delete this._data[k]; }
  };

  // Sample catalog mimicking sheet "Query result"
  const sampleProducts = [
    {
      i: 'F160001',
      b: '8930001',
      rawId: 'MS D365 FO F160001',
      v: 'Bánh Mì Baguette Artisane Nửa Ổ (Pcs)',
      e: 'Artisanal Half Baguette Bread',
      u: 'Pcs',
      t: 'VATIT8',
      pHN: 25000,
      wHN: 23148,
      pHCM: 27000,
      wHCM: 25000,
      c2: '102 - FRESH FOOD',
      c3: '10205 - BAKERY',
      br: 'Montclair',
      or: 'VNM'
    },
    {
      i: '398389',
      b: '8936037',
      rawId: '398389',
      v: 'Gạo ST 25 hữu cơ MM Bio, 5kg',
      e: 'MM Bio Organic ST25 Rice 5kg',
      u: 'PAC',
      t: 'VATIT0',
      pHN: 265000,
      wHN: 265000,
      pHCM: 265000,
      wHCM: 265000,
      c2: '101 - DRY FOOD',
      c3: '10102 - SALTY GROCERY',
      br: 'Mega Market',
      or: 'VNM'
    }
  ];

  const bodyClasses = new Set();
  const bodyElement = {
    classList: {
      contains: (c) => bodyClasses.has(c),
      add: (c) => bodyClasses.add(c),
      remove: (c) => bodyClasses.delete(c),
      toggle: (c, force) => {
        if (force === true) { bodyClasses.add(c); return true; }
        if (force === false) { bodyClasses.delete(c); return false; }
        if (bodyClasses.has(c)) { bodyClasses.delete(c); return false; }
        bodyClasses.add(c); return true;
      }
    }
  };

  const windowMock = {
    addEventListener: (eventName, listener) => {
      if (eventName === 'i18n:changed') windowMock._onI18nChanged = listener;
    },
    localStorage: mockLocalStorage,
    document: {
      readyState: 'complete',
      body: bodyElement,
      getElementById: (id) => domElements[id] || null,
      createElement: (tag) => ({
        nodeType: 1,
        tagName: String(tag || 'DIV').toUpperCase(),
        className: '',
        innerHTML: '',
        appendChild: (child) => {
          if (!child || typeof child !== 'object' || typeof child.nodeType !== 'number') {
            throw new TypeError("Failed to execute 'appendChild' on 'Node': parameter 1 is not of type 'Node'.");
          }
          return child;
        },
        style: {}
      })
    },
    localProductCache: sampleProducts,
    productCache: sampleProducts,
    allProducts: sampleProducts,
    storeConfig: { BranchName: 'Store Hanoi Centre' },
    console: console,
    openModule: (m) => { windowMock._lastOpenedModule = m; },
    openExpiryControlView: () => { windowMock._openedExpiry = true; },
    openMovementWorkspace: () => { windowMock._openedMovement = true; }
  };

  const sandbox = {
    window: windowMock,
    document: windowMock.document,
    i18n: {
      currentLang: 'vi',
      t(key) {
        return {
          vi: {
            ai_engine_enterprise: 'Doanh nghiệp',
            ai_engine_direct: 'AI trực tiếp',
            ai_engine_local_eva: 'Backend EVA cục bộ',
            ai_engine_master_data: 'Master Data RAG'
          },
          fr: {
            ai_engine_enterprise: 'Entreprise',
            ai_engine_direct: 'IA directe',
            ai_engine_local_eva: 'Backend EVA local',
            ai_engine_master_data: 'Master Data RAG'
          }
        }[this.currentLang]?.[key] || key;
      }
    },
    localStorage: mockLocalStorage,
    console: console,
    localProductCache: sampleProducts,
    setTimeout: (fn) => fn(),
    clearTimeout: () => {}
  };

  vm.createContext(sandbox);
  vm.runInContext(scriptContent, sandbox);

  assert.ok(windowMock.AnnamAi, 'window.AnnamAi API must be defined');
  assert.equal(typeof windowMock.AnnamAi.search, 'function', 'AnnamAi.search must be a function');
  assert.equal(typeof windowMock.AnnamAi.toggle, 'function', 'AnnamAi.toggle must be a function');
  assert.equal(typeof windowMock.AnnamAi.ask, 'function', 'AnnamAi.ask must be a function');

  // Test Search on Catalog (Sheet 'Query result')
  const baguetteResults = windowMock.AnnamAi.search('baguette');
  assert.equal(baguetteResults.length, 1, 'Should find 1 baguette product');
  assert.equal(baguetteResults[0].i, 'F160001', 'Should match product ID F160001');

  // Test Diacritics Unaccent Match
  const riceResults = windowMock.AnnamAi.search('gao st 25');
  assert.equal(riceResults.length, 1, 'Should find 1 rice product even with unaccented query');
  assert.equal(riceResults[0].i, '398389');

  // Test Exact SKU Match
  const skuResults = windowMock.AnnamAi.search('F160001');
  assert.equal(skuResults.length, 1);
  assert.equal(skuResults[0].v, 'Bánh Mì Baguette Artisane Nửa Ổ (Pcs)');

  // Test Actions Dispatcher
  windowMock.executeAgAiAction('openExpiryControlView');
  assert.equal(windowMock._openedExpiry, true, 'Action dispatcher should trigger openExpiryControlView');

  windowMock.executeAgAiAction('openMovementWorkspace');
  assert.equal(windowMock._openedMovement, true, 'Action dispatcher should trigger openMovementWorkspace');

  // Test Enterprise Cloud & Gemini 3 / 4 & Master Data Sheets RAG configuration
  assert.equal(windowMock.AnnamAi.state.settings.agentName, '', 'Default agentName must start clean without legacy Annam Gourmet fallback');
  assert.equal(windowMock.AnnamAi.state.settings.engine, 'enterprise_cloud', 'Default engine must be enterprise_cloud');
  assert.equal(windowMock.AnnamAi.state.settings.modelVersion, 'gemini-3.0-flash', 'Default model must be gemini-3.0-flash');
  assert.equal(domElements.agAiHeaderEngineBadge.innerText, 'Doanh nghiệp');
  assert.equal(domElements.agAiHeaderEngineBadge.innerText.includes('gemini-3.0-flash'), false);
  assert.equal(domElements.agAiFooterServerTag.innerText, 'Master Data RAG');
  assert.equal(windowMock.AnnamAi.state.settings.backendUrl, 'https://adam-brain-theta.vercel.app', 'Backend URL must point to Vercel');
  assert.equal(windowMock.AnnamAi.state.settings.enableSheetsRag, true, 'enableSheetsRag must be true by default');
  assert.equal(typeof windowMock.AnnamAi.queryRag, 'function', 'AnnamAi.queryRag must be a function');
  assert.equal(typeof windowMock.AnnamAi.queryMasterDataRag, 'function', 'AnnamAi.queryMasterDataRag must be a function');

  // Test Expand Chat Toggle
  assert.equal(windowMock.AnnamAi.state.isExpanded, false, 'isExpanded initially false');
  windowMock.toggleAgAiExpand();
  assert.equal(windowMock.AnnamAi.state.isExpanded, true, 'isExpanded should be true after toggle');
  assert.equal(domElements.agAiExpandBtn.attributes['aria-label'], domElements.agAiExpandBtn.title);
  windowMock.toggleAgAiExpand();
  assert.equal(windowMock.AnnamAi.state.isExpanded, false, 'isExpanded should be false after toggle');
  assert.equal(domElements.agAiExpandBtn.attributes['aria-label'], domElements.agAiExpandBtn.title);

  // Test syncSettings from Admin Configuration
  windowMock.AnnamAi.syncSettings({ agentName: 'xPods ERP Assistant' });
  assert.equal(windowMock.AnnamAi.state.settings.agentName, 'xPods ERP Assistant', 'syncSettings should update agentName');
  windowMock.AnnamAi.syncSettings({ engine: 'gemini_direct' });
  assert.equal(domElements.agAiHeaderEngineBadge.innerText, 'AI trực tiếp');
  assert.equal(domElements.agAiHeaderEngineBadge.innerText.includes('gemini-3.0-flash'), false);
  sandbox.i18n.currentLang = 'fr';
  windowMock._onI18nChanged();
  assert.equal(domElements.agAiHeaderEngineBadge.innerText, 'IA directe');


  // Test Guard: Ẩn và không cho mở icon/panel trợ lý AI khi ở trong Retail POS
  bodyElement.classList.add('in-retail-pos');
  windowMock.toggleAgAiPanel();
  assert.equal(windowMock.AnnamAi.state.isOpen, false, 'AI panel must NOT open when inside Retail POS');

  windowMock.AnnamAi.open();
  assert.equal(windowMock.AnnamAi.state.isOpen, false, 'AnnamAi.open() must NOT open when inside Retail POS');

  // Khôi phục lại trạng thái bình thường ngoài Retail POS
  bodyElement.classList.remove('in-retail-pos');
  windowMock.toggleAgAiPanel();
  assert.equal(windowMock.AnnamAi.state.isOpen, true, 'AI panel opens normally outside Retail POS');
  windowMock.toggleAgAiPanel();
  assert.equal(windowMock.AnnamAi.state.isOpen, false);

  // Test Guard: Ẩn và không cho mở icon/panel trợ lý AI khi chưa đăng nhập hoặc đã đăng xuất (màn hình login)
  bodyElement.classList.add('in-login');
  windowMock.toggleAgAiPanel();
  assert.equal(windowMock.AnnamAi.state.isOpen, false, 'AI panel must NOT open when in-login');
  windowMock.AnnamAi.open();
  assert.equal(windowMock.AnnamAi.state.isOpen, false, 'AnnamAi.open() must NOT open when in-login');
  bodyElement.classList.remove('in-login');

  // Test RAG trực tiếp từ Google Sheets Master Data (Sheet 'FoodSafetyLog', 'Query result', 'BOM_Config', 'Config_Warehouse')
  // 1. Sheet FoodSafetyLog
  const safetyRagDocs = await windowMock.AnnamAi.queryMasterDataRag('foodsafetylog kiểm thực 3 bước lưu mẫu');
  assert.ok(safetyRagDocs.length > 0, 'Must return Master Data RAG docs for FoodSafetyLog');
  const foundSafetySheet = safetyRagDocs.some(d => d.sheet_source.includes('FoodSafetyLog'));
  assert.ok(foundSafetySheet, 'Must return sheet_source FoodSafetyLog');
  const safetyDoc = safetyRagDocs.find(d => d.sheet_source.includes('FoodSafetyLog'));
  assert.ok(safetyDoc.domain_knowledge.includes('Bước 1.1') || safetyDoc.domain_knowledge.includes('12 cột'), 'Must contain 3-step food safety knowledge');

  // 2. Sheet Query result
  const productRagDocs = await windowMock.AnnamAi.queryMasterDataRag('baguette');
  assert.ok(productRagDocs.length > 0, 'Must return Master Data RAG docs for Query result product');
  const foundProductSheet = productRagDocs.some(d => d.sheet_source.includes('Query result'));
  assert.ok(foundProductSheet, 'Must return sheet_source Query result');

  // 3. Sheet BOM_Config
  const bomRagDocs = await windowMock.AnnamAi.queryMasterDataRag('lounge bom định lượng F167398');
  assert.ok(bomRagDocs.length > 0, 'Must return Master Data RAG docs for BOM_Config');
  const foundBomSheet = bomRagDocs.some(d => d.sheet_source.includes('BOM_Config'));
  assert.ok(foundBomSheet, 'Must return sheet_source BOM_Config');

  // 4. Sheet Config_Warehouse
  const whRagDocs = await windowMock.AnnamAi.queryMasterDataRag('luân chuyển kho movement reason CO01');
  assert.ok(whRagDocs.length > 0, 'Must return Master Data RAG docs for Config_Warehouse');
  const foundWhSheet = whRagDocs.some(d => d.sheet_source.includes('Config_Warehouse'));
  assert.ok(foundWhSheet, 'Must return sheet_source Config_Warehouse');
});

test('AI Agent Workflow Automation Engine parses and executes multi-module playbooks', async () => {
  const css = fs.readFileSync(path.join(baseDir, 'css_ai_assistant.html'), 'utf8');
  const modal = fs.readFileSync(path.join(baseDir, 'modal_ai_assistant.html'), 'utf8');
  const jsContent = fs.readFileSync(path.join(baseDir, 'js_module_ai_assistant.html'), 'utf8');

  assert.ok(css.includes('.ag-ai-wf-stepper-card'), 'CSS must define .ag-ai-wf-stepper-card');
  assert.ok(css.includes('.ag-ai-dom-highlight'), 'CSS must define .ag-ai-dom-highlight');
  assert.ok(css.includes('#agAiWorkflowHud'), 'CSS must define #agAiWorkflowHud');
  assert.ok(modal.includes('id="agAiWorkflowHud"'), 'Modal must include #agAiWorkflowHud');

  const match = jsContent.match(/<script[\s\S]*?>([\s\S]*?)<\/script>/i);
  assert.ok(match, 'Must find script tag in js_module_ai_assistant.html');
  const scriptContent = match[1];

  function makeMockInput(initial = '') {
    return {
      value: initial,
      checked: false,
      style: {},
      classList: { add: () => {}, remove: () => {}, toggle: () => {} },
      focus: () => {},
      scrollIntoView: () => {},
      dispatchEvent: () => {}
    };
  }

  const domElements = {
    agAiLauncher: { classList: { toggle: () => {}, add: () => {}, remove: () => {} }, style: { setProperty: () => {}, removeProperty: () => {} } },
    agAiPanel: { classList: { toggle: () => {}, add: () => {}, remove: () => {} }, style: { setProperty: () => {}, removeProperty: () => {} } },
    agAiMessages: {
      innerHTML: '',
      appendChild: (child) => {
        if (!child || typeof child !== 'object' || typeof child.nodeType !== 'number') {
          throw new TypeError("Failed to execute 'appendChild' on 'Node': parameter 1 is not of type 'Node'.");
        }
      },
      scrollTop: 0,
      scrollHeight: 100
    },
    agAiHeaderEngineBadge: { innerText: '' },
    agAiFooterServerTag: { innerText: '' },
    agAiInput: { value: '', focus: () => {}, style: {} },
    agAiSendBtn: { disabled: false },
    agAiMicBtn: { classList: { add: () => {}, remove: () => {} } },
    agAiSpeechToggle: { classList: { toggle: () => {} }, innerHTML: '' },
    agAiExpandBtn: { title: '', attributes: {}, setAttribute(n, v) { this.attributes[n] = v; }, classList: { toggle: () => {} } },
    agAiExpandIcon: { className: '' },
    agAiWorkflowHud: { classList: { toggle: () => {}, add: () => {}, remove: () => {} } },
    agAiHudTitleText: { innerText: '' },
    agAiHudProgressFill: { style: {} },
    agAiHudStepText: { innerText: '' },
    agAiHudDot: { style: {} },
    agAiHudSpeedLabel: { innerText: '' },
    retailPosLayer: { style: { display: 'none' }, hidden: false },
    loginLayer: { style: { display: 'none' }, hidden: true },
    moveWorkDate: makeMockInput(),
    moveWorkWarehouse: makeMockInput(),
    moveWorkDim7: makeMockInput(),
    moveWorkReceiver: makeMockInput(),
    moveWorkNotes: makeMockInput(),
    entrySku: makeMockInput(),
    entryName: makeMockInput(),
    entryUnit: makeMockInput(),
    entryPrice: makeMockInput(),
    entryBranch: makeMockInput(),
    entryLot: makeMockInput(),
    entryLocation: makeMockInput(),
    entryMfgDate: makeMockInput(),
    entryExpDate: makeMockInput(),
    entryQuantity: makeMockInput(),
    entryNotes: makeMockInput(),
    btnSaveExpirySingle: makeMockInput(),
    expiryFilterBranch: makeMockInput('ALL'),
    customerNameInput: makeMockInput(),
    discountInput: makeMockInput('0'),
    sopShiftDate: makeMockInput(),
    sopShiftName: makeMockInput('Ca Sáng'),
    sopShiftChecker: makeMockInput(),
    poNote: makeMockInput(),
    voucherDate: makeMockInput(),
    voucherWarehouseSelect: makeMockInput(),
    voucherPartnerName: makeMockInput(),
    voucherDeliverer: makeMockInput(),
    voucherReason: makeMockInput(),
    soFormCustomer: makeMockInput(),
    soFormBranch: makeMockInput(),
    soFormDeliveryDate: makeMockInput(),
    soFormNote: makeMockInput(),
    receiptFormPayer: makeMockInput(),
    receiptFormReason: makeMockInput(),
    receiptFormAmount: makeMockInput(),
    flashSaleSku: makeMockInput(),
    flashSaleName: makeMockInput(),
    flashSaleOrigPrice: makeMockInput(),
    flashSalePrice: makeMockInput()
  };

  const mockLocalStorage = {
    _data: { currentUser: 'Phú Nguyễn', currentRole: 'admin', currentStore: 'RGSTBP' },
    getItem(k) { return this._data[k] || null; },
    setItem(k, v) { this._data[k] = String(v); },
    removeItem(k) { delete this._data[k]; }
  };

  const sampleProducts = [
    {
      i: 'F160001',
      b: '8930001',
      rawId: 'F160001',
      v: 'Bánh Mì Baguette Artisane Nửa Ổ (Pcs)',
      e: 'Artisanal Half Baguette Bread',
      u: 'Pcs',
      t: 'VATIT8',
      pHN: 25000,
      pHCM: 27000
    },
    {
      i: '398389',
      b: '8936037',
      rawId: '398389',
      v: 'Gạo ST 25 hữu cơ MM Bio, 5kg',
      e: 'MM Bio Organic ST25 Rice 5kg',
      u: 'PAC',
      t: 'VATIT0',
      pHN: 265000,
      pHCM: 265000
    }
  ];

  const trace = {
    movementAdded: [],
    movementCsvExported: false,
    expirySelectedSku: null,
    expiryStatusFilter: null,
    cartAdded: [],
    totalCalculated: false,
    sopToggled: [],
    sopInputs: {},
    sopSaved: false,
    mrpMode: null,
    poPushed: false,
    poTotalRecalculated: false,
    voucherOpened: null,
    voucherRows: [],
    voucherTotalsRecalc: false,
    soCreated: false,
    soLines: [],
    soTotalsRecalc: false,
    receiptOpened: false,
    receiptPreset: null,
    receiptAmountVal: 0,
    vatOpened: false,
    vatXmlExported: false,
    flashSaleOpened: false,
    flashSaleCalc: false,
    printLabelArgs: null,
    shiftsScheduled: false,
    shiftsSaved: false,
    hotSnapshotCreated: false
  };

  const bodyClasses = new Set();
  const bodyElement = {
    classList: {
      contains: (c) => bodyClasses.has(c),
      add: (c) => bodyClasses.add(c),
      remove: (c) => bodyClasses.delete(c),
      toggle: (c, f) => (typeof f === 'boolean' ? (f ? bodyClasses.add(c) : bodyClasses.delete(c), f) : true)
    }
  };

  const windowMock = {
    addEventListener: () => {},
    localStorage: mockLocalStorage,
    document: {
      readyState: 'complete',
      body: bodyElement,
      getElementById: (id) => domElements[id] || null,
      createElement: (tag) => ({
        nodeType: 1,
        tagName: String(tag || 'DIV').toUpperCase(),
        className: '',
        innerHTML: '',
        innerText: '',
        appendChild: (child) => {
          if (!child || typeof child !== 'object' || typeof child.nodeType !== 'number') {
            throw new TypeError("Failed to execute 'appendChild' on 'Node': parameter 1 is not of type 'Node'.");
          }
          return child;
        },
        style: {}
      })
    },
    localProductCache: sampleProducts,
    productCache: sampleProducts,
    allProducts: sampleProducts,
    storeConfig: { BranchName: 'Store Hanoi Centre' },
    console: console,
    movementTableData: [],
    expiryBatches: [
      { id: 'B1', sku: 'F160001', name: 'Bánh Mì Baguette', branch: 'RGSTBP', expDate: '2020-01-01', quantity: 6, lot: 'LOT-OLD' }
    ],
    minMaxAggregatedList: [],
    openMovementWorkspace: (opts) => { trace.lastMovementOpts = opts; },
    updateMovementWhPreview: () => { trace.whPreviewUpdated = true; },
    updateMovementReasonPreview: () => { trace.reasonPreviewUpdated = true; },
    processMovementAddCode: (sku, qty) => { trace.movementAdded.push({ sku, qty }); },
    exportMovementCsv: () => { trace.movementCsvExported = true; },
    openExpiryWorkspace: () => { trace.openedExpiryWs = true; },
    openExpiryEntryModal: () => { trace.openedExpiryEntry = true; },
    selectProductForExpiry: (sku) => { trace.expirySelectedSku = sku; },
    updateEntryLivePreview: () => { trace.entryPreviewUpdated = true; },
    filterExpiryByStatus: (st) => { trace.expiryStatusFilter = st; },
    openModule: (m) => { trace.lastModule = m; },
    addToCartProcess: (prod, qty) => { trace.cartAdded.push({ sku: prod.i, qty }); },
    calculateTotal: () => { trace.totalCalculated = true; },
    openLoungeWorkspace: (scr) => { trace.loungeScreen = scr; },
    initLoungeSOPScreen: () => { trace.sopInited = true; },
    onSopShiftMetaChange: () => {},
    updateSopInput: (k, v) => { trace.sopInputs[k] = v; },
    toggleSopCheckItem: (k) => { trace.sopToggled.push(k); },
    saveLoungeSOPChecklistRecord: () => { trace.sopSaved = true; },
    openMinMaxOrderModal: () => { trace.openedMinMax = true; },
    loadSampleMinMaxSalesData: () => { windowMock.minMaxAggregatedList = [{ code: 'F160001', suggestedOrder: 12 }]; },
    syncMinMaxCutOffInventory: () => { trace.syncedCutOff = true; },
    runMasterPlanningMRP: (mode) => { trace.mrpMode = mode; },
    recalculateMinMaxTable: () => { trace.recalcMinMax = true; },
    pushMinMaxToPurchaseOrder: () => { trace.poPushed = true; },
    recalculatePoTotals: () => { trace.poTotalRecalculated = true; },
    openWarehouseVoucherModal: (mode, store) => { trace.voucherOpened = { mode, store }; },
    switchVoucherTab: () => {},
    addVoucherItemRow: (row) => { trace.voucherRows.push(row); },
    recalculateVoucherTotals: () => { trace.voucherTotalsRecalc = true; },
    openSalesOrdersModal: () => {},
    openCreateSalesOrderModal: () => { trace.soCreated = true; },
    onSoCustomerChange: () => {},
    switchSoTab: () => {},
    addSalesOrderLine: (line) => { trace.soLines.push(line); },
    recalcSalesOrderTotals: () => { trace.soTotalsRecalc = true; },
    openAccountingReceiptsModal: () => {},
    openCreateReceiptModal: () => { trace.receiptOpened = true; },
    applyReceiptPreset: (p) => { trace.receiptPreset = p; },
    onReceiptAmountChange: (v) => { trace.receiptAmountVal = v; },
    openTaxVatDeclarationModal: () => { trace.vatOpened = true; },
    loadVatDeclarationData: () => {},
    exportVatXmlFile: () => { trace.vatXmlExported = true; },
    openPromotionsFlashSaleModal: () => {},
    openFlashSaleEditorModal: () => { trace.flashSaleOpened = true; },
    autoCalcFlashDiscount: () => { trace.flashSaleCalc = true; },
    openPrintLabelModal: (prod, size) => { trace.printLabelArgs = { sku: prod.i, size }; },
    openEmployeeShiftModal: () => {},
    autoScheduleWeeklyShifts: () => { trace.shiftsScheduled = true; },
    renderShiftScheduleMatrix: () => {},
    saveShiftScheduleToStorage: () => { trace.shiftsSaved = true; },
    openBackupRestoreModal: () => {},
    createHotSnapshot: () => { trace.hotSnapshotCreated = true; }
  };

  const sandbox = {
    window: windowMock,
    document: windowMock.document,
    i18n: { currentLang: 'vi', t: (k) => k },
    localStorage: mockLocalStorage,
    console: console,
    localProductCache: sampleProducts,
    setTimeout: (fn) => fn(),
    clearTimeout: () => {}
  };

  vm.createContext(sandbox);
  vm.runInContext(scriptContent, sandbox);

  const ai = windowMock.AnnamAi;
  assert.equal(typeof ai.parseWorkflow, 'function');
  assert.equal(typeof ai.runWorkflow, 'function');
  assert.equal(typeof ai.stopWorkflow, 'function');
  assert.equal(typeof ai.getPlaybooks, 'function');
  assert.equal(ai.getPlaybooks().length, 14, 'Must expose all 14 automation playbooks across ERP modules');

  // 1. Parser: Question-only prompts must NOT auto-execute
  const qaParse = ai.parseWorkflow('Hướng dẫn quy trình luân chuyển kho Movement và mã lý do');
  assert.equal(qaParse.isAutomationCommand, false, 'Guideline question must not trigger auto execution');
  assert.equal(qaParse.suggestedWorkflowId, 'wf_movement_auto');

  const fefoQa = ai.parseWorkflow('Quy trình kiểm soát hàng cận date FEFO và mức chiết khấu');
  assert.equal(fefoQa.isAutomationCommand, false, 'FEFO info query must not trigger auto execution');

  // 2. Parser + Runner: Movement Export CO02 with Store Phú Mỹ Hưng + Baguette qty 5 + CSV
  const moveCmd = 'Tự động lập phiếu xuất hủy CO02 5 bánh mì baguette tại kho Phú Mỹ Hưng và xuất CSV';
  const movePlan = ai.parseWorkflow(moveCmd);
  assert.equal(movePlan.isAutomationCommand, true);
  assert.equal(movePlan.workflowId, 'wf_movement_auto');
  assert.equal(movePlan.params.storeCode, 'RGSPMH');
  assert.equal(movePlan.params.reasonCode, 'CO02');
  assert.equal(movePlan.params.exportCsv, true);
  assert.equal(movePlan.params.items.length, 1);
  assert.equal(movePlan.params.items[0].sku, 'F160001');
  assert.equal(movePlan.params.items[0].qty, 5);

  const moveRes = await ai.ask(moveCmd);
  assert.equal(moveRes.status, 'completed');
  assert.equal(domElements.moveWorkWarehouse.value, 'RGSPMH');
  assert.equal(domElements.moveWorkDim7.value, 'CO02');
  assert.deepEqual(trace.movementAdded[0], { sku: 'F160001', qty: 5 });
  assert.equal(trace.movementCsvExported, true);

  // 3. Expiry Register Lot
  const regRes = await ai.runWorkflow(ai.parseWorkflow('Tự động khai báo lô HSD mới 8 gạo st 25 tại kho Thảo Điền lô LOT-99 hsd 2026-12-31'));
  assert.equal(regRes.status, 'completed');
  assert.equal(trace.expirySelectedSku, '398389');
  assert.equal(domElements.entryBranch.value, 'RGSTD');
  assert.equal(domElements.entryLot.value, 'LOT-99');
  assert.equal(domElements.entryExpDate.value, '2026-12-31');
  assert.equal(domElements.entryQuantity.value, 8);

  // 4. Expiry Sweep to Movement CO02
  trace.movementAdded = [];
  const sweepRes = await ai.runWorkflow(ai.parseWorkflow('Tự động quét lô hết hạn FEFO tại kho Hà Nội đẩy sang Movement CO02'));
  assert.equal(sweepRes.status, 'completed');
  assert.equal(trace.expiryStatusFilter, 'EXPIRED');
  assert.equal(domElements.moveWorkDim7.value, 'CO02');
  assert.deepEqual(trace.movementAdded[0], { sku: 'F160001', qty: 6 });

  // 5. Multi-item Quotation + Discount
  const quoteRes = await ai.runWorkflow(ai.parseWorkflow('Tự động lập báo giá cho khách VIP gồm 4 bánh mì baguette và 2 gạo st 25 chiết khấu 10%'));
  assert.equal(quoteRes.status, 'completed');
  assert.equal(trace.lastModule, 'pos');
  assert.equal(domElements.customerNameInput.value, 'VIP');
  assert.equal(domElements.discountInput.value, 10);
  assert.equal(trace.cartAdded.length, 2);
  assert.equal(trace.totalCalculated, true);

  // 6. Lounge SOP Automation
  const loungeRes = await ai.runWorkflow(ai.parseWorkflow('Tự động hoàn thành Checklist SOP Lounge ca sáng và lưu biên bản'));
  assert.equal(loungeRes.status, 'completed');
  assert.equal(trace.loungeScreen, 'sop');
  assert.equal(trace.sopInited, true);
  assert.ok(trace.sopToggled.length >= 5);
  assert.equal(trace.sopSaved, true);

  // 7. Purchase Min/Max MRP -> PO
  const poRes = await ai.runWorkflow(ai.parseWorkflow('Tự động chạy tính toán đặt hàng Min/Max MRP và tạo đơn PO'));
  assert.equal(poRes.status, 'completed');
  assert.equal(trace.openedMinMax, true);
  assert.equal(trace.mrpMode, 'REGENERATION');
  assert.equal(trace.poPushed, true);
  assert.equal(trace.poTotalRecalculated, true);

  // 8. Warehouse VAS Voucher Auto
  const voucherRes = await ai.runWorkflow(ai.parseWorkflow('Tự động lập phiếu nhập kho chứng từ ERP 10 bánh mì baguette tại kho Hà Nội'));
  assert.equal(voucherRes.status, 'completed');
  assert.deepEqual(trace.voucherOpened, { mode: 'IMPORT', store: 'RGSTBP' });
  assert.equal(trace.voucherRows[0].code, 'F160001');
  assert.equal(trace.voucherRows[0].qty, 10);
  assert.equal(trace.voucherTotalsRecalc, true);

  // 9. Sales B2B SO Auto
  const soRes = await ai.runWorkflow(ai.parseWorkflow('Tự động tạo đơn đặt hàng bán B2B cho khách VIP gồm 5 bánh mì baguette và 3 gạo ST25'));
  assert.equal(soRes.status, 'completed');
  assert.equal(trace.soCreated, true);
  assert.equal(domElements.soFormCustomer.value, 'VIP');
  assert.equal(trace.soLines.length, 2);
  assert.equal(trace.soLines[0].quantity, 5);
  assert.equal(trace.soTotalsRecalc, true);

  // 10. Accounting Receipt Auto
  const rcpRes = await ai.runWorkflow(ai.parseWorkflow('Tự động lập phiếu thu tiền mặt 5000000 từ khách hàng VIP'));
  assert.equal(rcpRes.status, 'completed');
  assert.equal(trace.receiptOpened, true);
  assert.equal(trace.receiptPreset, 'B2B_CUSTOMER');
  assert.equal(domElements.receiptFormAmount.value, 5000000);
  assert.equal(trace.receiptAmountVal, 5000000);

  // 11. Reports & Tax XML Auto
  const taxRes = await ai.runWorkflow(ai.parseWorkflow('Tự động lập tờ khai thuế GTGT và xuất file XML'));
  assert.equal(taxRes.status, 'completed');
  assert.equal(trace.vatOpened, true);
  assert.equal(trace.vatXmlExported, true);

  // 12. Promotions Flash Sale Auto
  const promoRes = await ai.runWorkflow(ai.parseWorkflow('Tự động tạo chiến dịch khuyến mãi Flash Sale cho bánh mì baguette'));
  assert.equal(promoRes.status, 'completed');
  assert.equal(trace.flashSaleOpened, true);
  assert.equal(domElements.flashSaleSku.value, 'F160001');
  assert.equal(trace.flashSaleCalc, true);

  // 13. Released Products & Print Label Auto
  const lblRes = await ai.runWorkflow(ai.parseWorkflow('Tự động mở in tem giá kệ cho sản phẩm bánh mì baguette'));
  assert.equal(lblRes.status, 'completed');
  assert.deepEqual(trace.printLabelArgs, { sku: 'F160001', size: '38x40' });

  // 14. HR Shift Schedule Auto & System Snapshot Auto
  const hrRes = await ai.runWorkflow(ai.parseWorkflow('Tự động phân ca làm việc tuần này cho nhân viên và lưu lịch trực'));
  assert.equal(hrRes.status, 'completed');
  assert.equal(trace.shiftsScheduled, true);
  assert.equal(trace.shiftsSaved, true);

  const bkRes = await ai.runWorkflow(ai.parseWorkflow('Tự động tạo snapshot sao lưu hệ thống'));
  assert.equal(bkRes.status, 'completed');
  assert.equal(trace.hotSnapshotCreated, true);
});
