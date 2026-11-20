import re
import tempfile
import unittest
from pathlib import Path

from selenium import webdriver
from selenium.webdriver.chrome.options import Options
from selenium.webdriver.support.ui import WebDriverWait


ROOT = Path(__file__).resolve().parents[1]
INCLUDE_PATTERN = re.compile(r"<\?!=\s*(?:lazyInclude|include)\(['\"]([^'\"]+)['\"]\);\s*\?>")


def render_includes(source):
    def replace_include(match):
        include_path = ROOT / f"{match.group(1)}.html"
        if not include_path.is_file():
            raise FileNotFoundError(f"Missing Apps Script include: {include_path.name}")
        return render_includes(include_path.read_text(encoding="utf-8"))

    return INCLUDE_PATTERN.sub(replace_include, source)


class MobileScreensSmokeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp_dir = tempfile.TemporaryDirectory(prefix="mobile-screens-preview-", dir=ROOT)
        cls.preview_path = Path(cls.temp_dir.name) / "index.html"
        source = (ROOT / "index.html").read_text(encoding="utf-8")
        cls.preview_path.write_text(render_includes(source), encoding="utf-8")

        options = Options()
        options.add_argument("--headless=new")
        options.add_argument("--window-size=390,844")
        options.add_argument(
            "--user-agent=Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) "
            "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
        )
        cls.driver = webdriver.Chrome(options=options)
        cls.driver.execute_cdp_cmd("Emulation.setDeviceMetricsOverride", {
            "width": 390,
            "height": 844,
            "deviceScaleFactor": 3,
            "mobile": True,
        })
        cls.driver.execute_cdp_cmd("Page.addScriptToEvaluateOnNewDocument", {
            "source": """
                window.__mobileUiErrors = [];
                window.addEventListener('error', event => {
                    if (event instanceof ErrorEvent) window.__mobileUiErrors.push(event.message);
                });
                window.addEventListener('unhandledrejection', event => {
                    window.__mobileUiErrors.push(String(event.reason));
                });
            """
        })
        cls.driver.get(cls.preview_path.as_uri())
        WebDriverWait(cls.driver, 30).until(
            lambda driver: driver.execute_script(
                "return document.readyState === 'complete' "
                "&& window.MobileApp && window.HUB_MODULES_CONFIG"
            )
        )
        cls.driver.execute_script("""
            localStorage.setItem('currentUser', 'mobile-qa-admin');
            localStorage.setItem('currentRole', 'admin');
            localStorage.setItem('currentUserRole', 'admin');
            sessionStorage.setItem('purchaseSession', 'mobile-qa-session');
            window.MobileApp.setMobileSessionStatus('valid');
            window.currentUser = 'mobile-qa-admin';
            window.currentRole = 'admin';
            window.currentUserRole = 'admin';
            const loginLayer = document.getElementById('loginLayer');
            const mobileLoginLayer = document.getElementById('mobileLoginLayer');
            const activationLayer = document.getElementById('activationLayer');
            if (loginLayer) loginLayer.style.display = 'none';
            if (mobileLoginLayer) mobileLoginLayer.style.display = 'none';
            if (activationLayer) activationLayer.style.display = 'none';
            document.body.classList.remove('mob-login-active');
            document.body.classList.add('mobile-flow-active');
            window.isSubmoduleUnlockedForUser = () => true;
            window.__mobileDispatches = [];
            window.handleSubModuleClick = (moduleId, cardId, adminOnly) => {
                window.__mobileDispatches.push({ moduleId, cardId, adminOnly });
                return true;
            };
            window.openModule = (moduleId) => {
                window.__mobileOpenedModule = moduleId;
                const layerId = moduleId === 'retailpos' ? 'retailPosLayer'
                    : moduleId === 'lounge' ? 'loungeWorkspaceLayer' : '';
                const layer = layerId && document.getElementById(layerId);
                if (layer) layer.style.display = 'flex';
            };
            window.MobileApp.showShell();
        """)

    @classmethod
    def tearDownClass(cls):
        if hasattr(cls, "driver"):
            cls.driver.quit()
        if hasattr(cls, "temp_dir"):
            cls.temp_dir.cleanup()

    def test_mobile_module_screens_and_feature_routes(self):
        results = self.driver.execute_script("""
            const fail = (message) => { throw new Error(message); };
            const config = window.HUB_MODULES_CONFIG;
            const errorStart = window.__mobileUiErrors.length;
            const dynamicModules = Object.keys(config).filter(
                (moduleId) => moduleId !== 'sales' && moduleId !== 'employees'
            );
            let dynamicCardCount = 0;

            if (!document.body.classList.contains('mobile-flow-active')) {
                fail('Mobile flow class was not enabled at phone width.');
            }

            const heroTrack = document.getElementById('mobHeroTrack');
            const heroCards = [...heroTrack.querySelectorAll('.mob-hero-card')];
            const heroTrackRect = heroTrack.getBoundingClientRect();
            const firstHeroRect = heroCards[0].getBoundingClientRect();
            const nextHeroRect = heroCards[1].getBoundingClientRect();
            const recommendationTrack = document.querySelector('.mob-rec-track');
            const firstRecommendationRect = recommendationTrack.querySelector('.mob-rec-card').getBoundingClientRect();
            const heroMetrics = {
                leftInset: firstHeroRect.left - heroTrackRect.left,
                rightInset: heroTrackRect.right - firstHeroRect.right,
                nextCardLeft: nextHeroRect.left,
                trackRight: heroTrackRect.right
            };
            const recommendationLeftInset =
                firstRecommendationRect.left - recommendationTrack.getBoundingClientRect().left;

            const homeHeroActions = [...document.querySelectorAll('#mobTabHome .mob-hero-actions')];
            const moduleHeroActions = [
                ...document.querySelectorAll('.mob-tab-panel:not(#mobTabHome) .mob-hero-actions')
            ];
            if (!homeHeroActions.length || !moduleHeroActions.length) {
                fail('Expected Home and module hero action groups were not rendered.');
            }
            if (homeHeroActions.some((group) => getComputedStyle(group).display === 'none')) {
                fail('Home hero shortcuts should remain available.');
            }
            if (moduleHeroActions.some((group) => getComputedStyle(group).display !== 'none')) {
                fail('Module hero function buttons should be hidden on mobile.');
            }

            const festiveWorkspace = document.getElementById('festiveWarehouseWorkspace');
            window.MobileApp.launchDesktopModule('festive');
            if (!festiveWorkspace || festiveWorkspace.classList.contains('hidden')
                || getComputedStyle(festiveWorkspace).display === 'none'
                || festiveWorkspace.getBoundingClientRect().height <= 0) {
                fail('Festive warehouse did not open on mobile.');
            }
            window.MobileApp.returnToMobileHome();
            window.MobileApp.launchDesktopModule('festive');
            if (festiveWorkspace.classList.contains('hidden')
                || getComputedStyle(festiveWorkspace).display === 'none'
                || festiveWorkspace.getBoundingClientRect().height <= 0) {
                fail('Festive warehouse stayed hidden after returning Home and reopening.');
            }
            window.MobileApp.returnToMobileHome();

            const homeTiles = [...document.querySelectorAll('#mobPopularGrid .mob-tile-item')];
            const searchInput = document.getElementById('mobileSearch');
            if (!homeTiles.length || !searchInput) fail('Home modules or mobile search are missing.');
            searchInput.value = 'no-module-should-match';
            window.MobileApp.onSearchInput(searchInput.value);
            if (!homeTiles.every((tile) => tile.style.display === 'none')) {
                fail('Home search did not hide unmatched module tiles.');
            }
            window.MobileApp.openSalesSubmodule('quotes');
            if (window.MobileApp.currentTab !== 'salesDetail') fail('Quotes screen did not open.');
            window.MobileApp.switchTab('home');
            if (searchInput.value !== '') fail('Returning Home did not clear the stale search.');
            const restoredHomeTiles = [...document.querySelectorAll('#mobPopularGrid .mob-tile-item')];
            if (!restoredHomeTiles.length || !restoredHomeTiles.every((tile) => tile.style.display !== 'none')) {
                fail('Returning Home did not restore all module tiles.');
            }

            for (const moduleId of dynamicModules) {
                window.MobileApp.openErpModule(moduleId);
                const panel = document.getElementById('mobTabErpModule');
                const cards = config[moduleId].cards;
                const buttons = [...document.querySelectorAll('#mobErpGrid .mob-tile-item')];
                if (!panel.classList.contains('is-active')) fail(moduleId + ' did not open its mobile screen.');
                if (getComputedStyle(document.getElementById('mobErpGrid')).gridTemplateColumns.split(' ').length !== 3) {
                    fail(moduleId + ' did not use the three-column phone layout.');
                }
                if (buttons.length !== cards.length) {
                    fail(moduleId + ' rendered ' + buttons.length + ' of ' + cards.length + ' feature cards.');
                }

                buttons.forEach((button, index) => {
                    const card = cards[index];
                    if (button.getBoundingClientRect().width <= 0) fail(moduleId + ':' + card.id + ' is not visible.');
                    if (button.getAttribute('aria-label') !== card.title) {
                        fail(moduleId + ':' + card.id + ' has an incorrect accessible label.');
                    }
                    button.click();
                    const dispatch = window.__mobileDispatches[window.__mobileDispatches.length - 1];
                    if (!dispatch || dispatch.moduleId !== moduleId || dispatch.cardId !== card.id) {
                        fail(moduleId + ':' + card.id + ' did not reach the shared ERP dispatcher.');
                    }
                    dynamicCardCount++;
                });
            }

            window.MobileApp.openErpModule('sales');
            const salesCards = [...document.querySelectorAll('#mobTabSales [data-sales-card]')];
            const expectedSalesCards = config.sales.cards.map((card) => card.id);
            if (salesCards.length !== expectedSalesCards.length) {
                fail('Sales screen does not render every configured feature.');
            }
            for (const cardId of expectedSalesCards) {
                window.MobileApp.openErpModule('sales');
                const button = document.querySelector(
                    '#mobTabSales [data-sales-card="' + cardId + '"]'
                );
                if (!button) fail('Sales feature ' + cardId + ' is missing.');
                if (button.getBoundingClientRect().width <= 0) fail('A sales feature tile is not visible.');
                button.click();
                if (cardId === 'pos') {
                    if (window.MobileApp.currentTab !== 'pos') fail('Quick POS did not open the native cart.');
                } else if (cardId === 'retailpos') {
                    if (window.__mobileOpenedModule !== 'retailpos') fail('Retail POS route was not launched.');
                    const retailPos = document.getElementById('retailPosLayer');
                    if (!retailPos || retailPos.getAttribute('data-mobile-pane') !== 'cart') {
                        fail('Retail POS did not open its phone-native cart pane.');
                    }
                    const backPill = document.getElementById('mobBackToHomePill');
                    if (backPill && getComputedStyle(backPill).display !== 'none') {
                        fail('Retail POS back control overlaps the mobile checkout footer.');
                    }
                    if (retailPos.scrollWidth > window.innerWidth + 1) {
                        fail('Retail POS exceeds the phone viewport width.');
                    }
                    for (const pane of ['customer', 'actions', 'cart']) {
                        const paneButton = retailPos.querySelector(
                            '[data-rpos-mobile-pane="' + pane + '"]'
                        );
                        if (!paneButton) fail('Retail POS is missing the ' + pane + ' pane.');
                        paneButton.click();
                        if (retailPos.getAttribute('data-mobile-pane') !== pane) {
                            fail('Retail POS could not switch to the ' + pane + ' pane.');
                        }
                        const panelSelector = pane === 'cart' ? '.rpos-col-lines'
                            : pane === 'customer' ? '.rpos-col-customer-keypad' : '.rpos-col-tiles';
                        if (getComputedStyle(retailPos.querySelector(panelSelector)).display === 'none') {
                            fail('Retail POS ' + pane + ' panel is not visible after switching.');
                        }
                        if (pane === 'customer') {
                            const customerPanel = retailPos.querySelector('.rpos-col-customer-keypad');
                            const keypad = customerPanel.querySelector('.rpos-numpad-grid');
                            const enter = customerPanel.querySelector('.btn-enter-wide');
                            const keypadRect = keypad.getBoundingClientRect();
                            const enterRect = enter.getBoundingClientRect();
                            if (keypad.clientHeight < 160 || enterRect.top < keypadRect.bottom) {
                                fail('Retail POS customer keypad is clipped or overlaps its confirm button.');
                            }
                        }
                    }
                } else {
                    if (window.MobileApp.currentTab !== 'salesDetail') {
                        fail('Sales feature ' + cardId + ' did not open its mobile detail screen.');
                    }
                    const body = document.getElementById('mobSalesDetailBody');
                    if (!body || !body.textContent.trim()) fail('Sales detail ' + cardId + ' rendered blank.');
                    const openButton = body.querySelector('.mob-hero-btn-primary');
                    if (openButton) {
                        openButton.click();
                        const dispatch = window.__mobileDispatches[window.__mobileDispatches.length - 1];
                        if (!dispatch || dispatch.moduleId !== 'sales' || dispatch.cardId !== cardId) {
                            fail('Sales feature ' + cardId + ' did not reach the shared ERP dispatcher.');
                        }
                    }
                }
            }

            window.currentUserRole = 'admin';
            localStorage.setItem('suspendedBills', JSON.stringify([{
                id: 'MOB-SUSPENDED-1',
                date: '2025-01-15T10:30:00.000Z',
                customer: 'Mobile test customer',
                total: '125.000',
                store: 'MOBQA',
                createdBy: 'mobile.qa'
            }]));
            if (typeof window.openRecallModal !== 'function') fail('Temporary-order modal is not available.');
            window.openRecallModal();
            const recallModal = document.getElementById('recallModal');
            const recallRow = recallModal && recallModal.querySelector('.recall-order-row');
            if (!recallRow) fail('Temporary-order modal did not render the saved order.');
            if (getComputedStyle(recallRow).display !== 'grid') {
                fail('Temporary-order entries are not rendered as mobile cards.');
            }
            if (!recallRow.querySelector('button[aria-label="Gọi đơn MOB-SUSPENDED-1"]')) {
                fail('Temporary-order card is missing its accessible recall action.');
            }
            if (recallModal.scrollWidth > window.innerWidth + 1) {
                fail('Temporary-order modal exceeds the phone viewport width.');
            }
            if (typeof window.renderRecallTable !== 'function') fail('Temporary-order renderer is not available.');
            window.renderRecallTable([]);
            const emptyState = recallModal.querySelector('.recall-empty-state');
            if (!emptyState || getComputedStyle(emptyState).display === 'none') {
                fail('Temporary-order empty state is missing or hidden.');
            }

            window.getMobileEmployeeSnapshot = () => ({
                status: 'loaded',
                message: '',
                employees: [{
                    id: 'MOBILE-QA-001',
                    empId: 'MOBILE-QA-001',
                    fullName: 'Mobile QA Employee',
                    username: 'mobile.qa',
                    code: 'M001',
                    role: 'staff',
                    store: 'HN',
                    department: 'Bán hàng',
                    phone: '0900000000',
                    accountStatus: 'Đang sử dụng',
                    workStatus: 'Đang làm việc',
                    shift: 'Ca sáng'
                }]
            });
            window.__mobileWorkflowCalls = { shiftChanges: [], customers: [], contracts: [], orders: [] };
            const mobileApi = {
                successHandler: null,
                failureHandler: null,
                withSuccessHandler(handler) { this.successHandler = handler; return this; },
                withFailureHandler(handler) { this.failureHandler = handler; return this; },
                getEmployeeShiftSchedule(_token, weekStart) {
                    const dates = Array.from({ length: 7 }, (_, index) => {
                        const date = new Date(weekStart + 'T12:00:00');
                        date.setDate(date.getDate() + index);
                        return date.toISOString().slice(0, 10);
                    });
                    this.successHandler({
                        success: true,
                        data: {
                            catalog: [
                                { value: 'Ca sáng', shiftCode: 'S', hours: 8, isOff: false },
                                { value: 'Ca chiều', shiftCode: 'C', hours: 8, isOff: false },
                                { value: 'Nghỉ', shiftCode: 'OFF', hours: 0, isOff: true }
                            ],
                            employees: [{
                                employeeId: 'MOB001',
                                fullName: 'Mobile QA Employee',
                                title: 'Nhân viên',
                                store: 'MOBQA',
                                shifts: { [dates[0]]: 'Ca sáng' }
                            }],
                            dateColumns: dates.map(key => ({ key })),
                            stores: [{ code: 'MOBQA', name: 'Mobile QA' }],
                            defaultStore: 'MOBQA'
                        }
                    });
                },
                saveEmployeeShiftSchedule(_token, changes) {
                    window.__mobileWorkflowCalls.shiftChanges = changes;
                    this.successHandler({ success: true, message: 'Saved mobile shifts' });
                },
                salesSaveCustomer(customer) {
                    window.__mobileWorkflowCalls.customers.push(customer);
                    this.successHandler({ success: true, message: 'Saved mobile customer' });
                },
                salesGetCustomers() {
                    this.successHandler({ success: true, data: window.__mobileWorkflowCalls.customers });
                },
                salesSaveContract(contract) {
                    window.__mobileWorkflowCalls.contracts.push(contract);
                    this.successHandler({ success: true, message: 'Saved mobile contract' });
                },
                salesGetContracts() {
                    this.successHandler({ success: true, data: window.__mobileWorkflowCalls.contracts });
                },
                salesSaveOrder(order) {
                    window.__mobileWorkflowCalls.orders.push(order);
                    this.successHandler({ success: true, message: 'Saved mobile order' });
                },
                salesGetOrders() {
                    this.successHandler({ success: true, data: window.__mobileWorkflowCalls.orders });
                }
            };
            window.google = { script: { run: mobileApi } };
            window.ensureModalLoaded = (_moduleName, callback) => callback();
            window.__employeeReloadCount = 0;
            window.reloadEmployeesData = (forceServer, callback) => {
                window.__employeeReloadCount++;
                callback(window.getMobileEmployeeSnapshot());
            };
            window.openAddNewEmployeeModal = () => { window.__employeeAddOpened = true; };
            window.MobileApp.openErpModule('employees');
            const employeeViews = ['list', 'shifts', 'attendance', 'sales', 'roles', 'security'];
            for (const view of employeeViews) {
                window.MobileApp.openEmployeeSubmodule(view);
                const body = document.getElementById('mobEmpDetailBody');
                if (!body || !body.textContent.trim()) fail('Employee screen ' + view + ' rendered blank.');
                if (!document.getElementById('mobTabEmpDetail').classList.contains('is-active')) {
                    fail('Employee screen ' + view + ' did not become active.');
                }
                if (view !== 'security' && !body.textContent.includes('Mobile QA Employee')) {
                    fail('Employee screen ' + view + ' did not render the loaded employee snapshot.');
                }
            }
            window.MobileApp.openEmployeeSubmodule('shifts');
            const shiftSelect = document.querySelector('#mobEmpShiftRows select');
            if (!shiftSelect) fail('Mobile shift schedule did not render editable roster controls.');
            shiftSelect.value = 'Ca chiều';
            shiftSelect.dispatchEvent(new Event('change', { bubbles: true }));
            document.getElementById('mobEmpShiftSaveBtn').click();
            if (window.__mobileWorkflowCalls.shiftChanges.length !== 1
                || window.__mobileWorkflowCalls.shiftChanges[0].timeShift !== 'Ca chiều') {
                fail('Mobile shift save did not use the shared roster save handler.');
            }

            window.MobileApp.openEmployeeSubmodule('add');
            if (!window.__employeeAddOpened) fail('Employee create route did not open.');
            window.MobileApp.openEmployeeSubmodule('reload');
            if (window.__employeeReloadCount < 1) fail('Employee reload route did not request fresh data.');

            const assertMobileFormFits = (modalId) => {
                const modal = document.getElementById(modalId);
                const box = modal && modal.firstElementChild;
                const content = box && box.children[1] && box.children[1].children[1];
                if (!modal || modal.style.display !== 'flex' || !box || !content) {
                    fail(modalId + ' did not open its mobile create form.');
                }
                if (box.scrollWidth > box.clientWidth + 1 || content.clientWidth <= 0) {
                    fail(modalId + ' is clipped or wider than the phone viewport.');
                }
                if (document.documentElement.scrollWidth > window.innerWidth + 1) {
                    fail(modalId + ' causes horizontal page overflow on mobile.');
                }
                const backPill = document.getElementById('mobBackToHomePill');
                if (backPill && getComputedStyle(backPill).display !== 'none') {
                    fail(modalId + ' is obscured by the floating mobile navigation control.');
                }
            };
            window.MobileApp.openSalesSubmodule('customers');
            document.querySelector('#mobSalesDetailBody .mob-hero-btn-secondary').click();
            assertMobileFormFits('salesAddCustomerModal');
            document.getElementById('custFormName').value = 'Mobile QA Customer';
            window.saveSalesCustomerForm();
            if (window.__mobileWorkflowCalls.customers.length !== 1
                || window.__mobileWorkflowCalls.customers[0].name !== 'Mobile QA Customer') {
                fail('Mobile customer form did not call the shared save handler.');
            }

            window.MobileApp.openSalesSubmodule('contracts');
            document.querySelector('#mobSalesDetailBody .mob-hero-btn-secondary').click();
            assertMobileFormFits('salesCreateContractModal');
            const contractCustomer = document.getElementById('contractFormCustomer');
            contractCustomer.value = 'Mobile QA Customer';
            contractCustomer.dispatchEvent(new Event('change', { bubbles: true }));
            window.saveSalesContractForm();
            if (window.__mobileWorkflowCalls.contracts.length !== 1
                || window.__mobileWorkflowCalls.contracts[0].customer !== 'Mobile QA Customer') {
                fail('Mobile sales-contract form did not call the shared save handler.');
            }

            window.MobileApp.openSalesSubmodule('orders');
            document.querySelector('#mobSalesDetailBody .mob-hero-btn-secondary').click();
            assertMobileFormFits('salesCreateSalesOrderModal');
            const orderSummary = document.querySelector(
                '#salesCreateSalesOrderModal > .modal-box > div:nth-child(2) > div:first-child > div:last-child'
            );
            if (!orderSummary || getComputedStyle(orderSummary).overflowY !== 'auto') {
                fail('Mobile sales-order totals are not scrollable when space is constrained.');
            }
            if (orderSummary.scrollHeight > orderSummary.clientHeight) {
                orderSummary.scrollTop = orderSummary.scrollHeight;
                if (orderSummary.scrollTop <= 0) fail('Mobile sales-order totals cannot be scrolled.');
                orderSummary.scrollTop = 0;
            }
            const orderCustomer = document.getElementById('soFormCustomer');
            orderCustomer.value = 'Mobile QA Customer';
            orderCustomer.dispatchEvent(new Event('change', { bubbles: true }));
            window.saveSalesOrderForm();
            if (window.__mobileWorkflowCalls.orders.length !== 1
                || window.__mobileWorkflowCalls.orders[0].customer !== 'Mobile QA Customer') {
                fail('Mobile sales-order form did not call the shared save handler.');
            }

            window.google = undefined;
            window.MobileApp.launchDesktopModule('warehouse');
            const warehouseCards = [
                ...document.querySelectorAll('#mobTabWarehouse [onclick*="triggerErpSubmodule"]')
            ];
            if (!warehouseCards.length) fail('Warehouse mobile shortcuts are missing.');
            if (!document.getElementById('mobTabWarehouse').classList.contains('is-active')) {
                fail('Warehouse shortcuts did not open the warehouse mobile screen.');
            }
            for (const button of warehouseCards) {
                const match = button.getAttribute('onclick').match(/'inventory', '([^']+)'/);
                if (!match) fail('Warehouse shortcut is not connected to the inventory dispatcher.');
                button.click();
                const dispatch = window.__mobileDispatches[window.__mobileDispatches.length - 1];
                if (!dispatch || dispatch.moduleId !== 'inventory' || dispatch.cardId !== match[1]) {
                    fail('Warehouse shortcut ' + match[1] + ' did not reach the shared dispatcher.');
                }
            }

            window.MobileApp.launchDesktopModule('festive');
            if (!document.getElementById('festiveWarehouseWorkspace')) {
                fail('Festive warehouse workspace is missing from the mobile route.');
            }
            window.MobileApp.launchDesktopModule('lounge');
            if (window.__mobileOpenedModule !== 'lounge') fail('Lounge mobile route was not launched.');
            window.MobileApp.returnToMobileHome();
            if (window.MobileApp.currentTab !== 'home') fail('Return-to-home route failed.');

            return {
                dynamicModuleCount: dynamicModules.length,
                dynamicCardCount,
                salesCardCount: salesCards.length,
                employeeViewCount: employeeViews.length,
                mobileShiftChangeCount: window.__mobileWorkflowCalls.shiftChanges.length,
                mobileCustomerSaveCount: window.__mobileWorkflowCalls.customers.length,
                mobileContractSaveCount: window.__mobileWorkflowCalls.contracts.length,
                mobileOrderSaveCount: window.__mobileWorkflowCalls.orders.length,
                warehouseShortcutCount: warehouseCards.length,
                heroMetrics,
                recommendationLeftInset,
                uiErrors: window.__mobileUiErrors.slice(errorStart)
            };
        """)

        self.assertEqual(results["dynamicModuleCount"], 6)
        self.assertEqual(results["dynamicCardCount"], 61)
        self.assertEqual(results["salesCardCount"], 19)
        self.assertEqual(results["employeeViewCount"], 6)
        self.assertEqual(results["mobileShiftChangeCount"], 1)
        self.assertEqual(results["mobileCustomerSaveCount"], 1)
        self.assertEqual(results["mobileContractSaveCount"], 1)
        self.assertEqual(results["mobileOrderSaveCount"], 1)
        self.assertEqual(results["warehouseShortcutCount"], 10)
        self.assertAlmostEqual(
            results["heroMetrics"]["leftInset"],
            results["heroMetrics"]["rightInset"],
            delta=1,
            msg=f'Hero carousel margins are not centered: {results["heroMetrics"]}'
        )
        self.assertGreaterEqual(results["heroMetrics"]["nextCardLeft"], results["heroMetrics"]["trackRight"] - 1)
        self.assertGreater(results["recommendationLeftInset"], results["heroMetrics"]["leftInset"])
        self.assertEqual(results["uiErrors"], [])

        self.driver.execute_cdp_cmd("Emulation.setDeviceMetricsOverride", {
            "width": 1280,
            "height": 900,
            "deviceScaleFactor": 1,
            "mobile": False,
        })
        desktop_state = self.driver.execute_script("""
            window.MobileApp.init();
            return {
                mobileClass: document.body.classList.contains('mobile-flow-active'),
                desktopClass: document.body.classList.contains('desktop-flow-active'),
                mobileShellDisplay: getComputedStyle(document.getElementById('mobileShellLayer')).display
            };
        """)
        self.assertFalse(desktop_state["mobileClass"])
        self.assertTrue(desktop_state["desktopClass"])
        self.assertEqual(desktop_state["mobileShellDisplay"], "none")

    def test_festive_mobile_fefo_hamper_and_return_flow(self):
        self.driver.execute_cdp_cmd("Emulation.setDeviceMetricsOverride", {
            "width": 390,
            "height": 844,
            "deviceScaleFactor": 3,
            "mobile": True,
        })
        results = self.driver.execute_script("""
            document.body.classList.add('mobile-flow-active');
            document.body.classList.remove('desktop-flow-active');
            const api = {
                successHandler: null,
                failureHandler: null,
                withSuccessHandler(handler) { this.successHandler = handler; return this; },
                withFailureHandler(handler) { this.failureHandler = handler; return this; },
                getFestiveFefoData(_token, warehouse) {
                    this.successHandler({
                        success: true,
                        warehouse,
                        orders: [{
                            id: 'MOBILE-FEFO-1',
                            orderNumber: 'SO-MOBILE-001',
                            customer: 'Mobile QA customer',
                            deliveryDate: '2026-12-01',
                            comboName: 'Hamper QA',
                            warehouse,
                            items: [{
                                code: 'QA-SKU-1',
                                name: 'Mobile QA product',
                                vendorName: 'QA vendor',
                                vendorId: 'QA-1',
                                unit: 'Hộp',
                                reqQty: 2,
                                lots: [{
                                    id: 'QA-LOT-1',
                                    lot: 'LOT-001',
                                    exp: '2027-01-01',
                                    daysLeft: 45,
                                    stock: 5,
                                    status: 'NEAR'
                                }]
                            }]
                        }]
                    });
                },
                getFestiveWarehouseDashboard() {
                    this.successHandler({
                        success: true,
                        stores: [],
                        vouchers: [],
                        summary: { totalVouchers: 0, imports: 0, exports: 0, transfers: 0, pending: 0 }
                    });
                }
            };
            window.google = { script: { run: api } };
            window.openFefoOrderModal('SITE-1_FESTIVE');
            const fefoModal = document.getElementById('fefoOrderModal');
            const fefoRow = document.querySelector('#fefoTableBody tr');
            const fefoInput = document.querySelector('#fefoTableBody input.fefo-assignment');
            if (!fefoModal || !fefoRow || !fefoInput) throw new Error('FEFO did not render its lot allocation.');
            const fefoMobile = {
                rowDisplay: getComputedStyle(fefoRow).display,
                modalWidth: fefoModal.getBoundingClientRect().width,
                inputHeight: fefoInput.getBoundingClientRect().height,
                allocationLabel: getComputedStyle(fefoInput.parentElement, '::before').content,
                pageWidth: document.documentElement.scrollWidth
            };
            window.openNewFestiveOrderModal();
            const orderModal = document.getElementById('newFestiveOrderModal');
            const orderBox = orderModal.firstElementChild;
            if (!orderBox || orderBox.children.length < 5) throw new Error('Hamper order form structure is incomplete.');
            const productScroller = orderBox.children[3];
            const productTable = productScroller.querySelector('table');
            if (!productTable) throw new Error('Hamper product table is missing from its mobile form.');
            const orderMobile = {
                modalWidth: orderModal.getBoundingClientRect().width,
                boxWidth: orderBox.getBoundingClientRect().width,
                productScrollerWidth: productScroller.clientWidth,
                productTableWidth: productTable.getBoundingClientRect().width,
                productScrollerHeight: productScroller.clientHeight,
                pageWidth: document.documentElement.scrollWidth
            };
            window.MobileApp.returnToMobileHome();
            const festiveModalsHidden = [
                'fefoOrderModal',
                'newFestiveOrderModal'
            ].every((id) => document.getElementById(id).style.display === 'none'
                && getComputedStyle(document.getElementById(id)).display === 'none');
            const shellVisible = getComputedStyle(document.getElementById('mobileShellLayer')).display !== 'none';
            const workspaceHidden = document.getElementById('festiveWarehouseWorkspace').classList.contains('hidden');
            window.MobileApp.launchDesktopModule('festive');
            const workspace = document.getElementById('festiveWarehouseWorkspace');
            const warehouseMobile = {
                gridColumns: getComputedStyle(workspace.querySelector('.hub-submodules-grid')).gridTemplateColumns.split(' ').length,
                width: workspace.getBoundingClientRect().width,
                pageWidth: document.documentElement.scrollWidth
            };
            window.MobileApp.returnToMobileHome();
            return { fefoMobile, orderMobile, festiveModalsHidden, shellVisible, workspaceHidden, warehouseMobile };
        """)

        self.assertEqual(results["fefoMobile"]["rowDisplay"], "grid")
        self.assertLessEqual(results["fefoMobile"]["modalWidth"], 390)
        self.assertGreaterEqual(results["fefoMobile"]["inputHeight"], 40)
        self.assertIn("Gán FEFO", results["fefoMobile"]["allocationLabel"])
        self.assertLessEqual(results["fefoMobile"]["pageWidth"], 391)
        self.assertLessEqual(results["orderMobile"]["modalWidth"], 390)
        self.assertLessEqual(results["orderMobile"]["boxWidth"], 390)
        self.assertGreater(results["orderMobile"]["productTableWidth"], results["orderMobile"]["productScrollerWidth"])
        self.assertGreater(results["orderMobile"]["productScrollerHeight"], 0)
        self.assertLessEqual(results["orderMobile"]["pageWidth"], 391)
        self.assertTrue(results["festiveModalsHidden"])
        self.assertTrue(results["shellVisible"])
        self.assertTrue(results["workspaceHidden"])
        self.assertEqual(results["warehouseMobile"]["gridColumns"], 1)
        self.assertLessEqual(results["warehouseMobile"]["width"], 390)
        self.assertLessEqual(results["warehouseMobile"]["pageWidth"], 391)

    def test_mobile_activation_success_shows_login_without_movement(self):
        results = self.driver.execute_script("""
            const activationLayer = document.getElementById('activationLayer');
            const loginLayer = document.getElementById('loginLayer');
            const movementWorkspace = document.getElementById('movementMainWorkspace');
            activationLayer.style.display = 'none';
            loginLayer.style.display = 'flex';
            movementWorkspace.style.display = '';
            document.body.classList.add('in-login');
            window.MobileApp.setMobileSessionStatus('unknown');
            window.MobileApp.syncLoginVisibility();
            return {
                loginDisplay: getComputedStyle(loginLayer).display,
                movementDisplay: getComputedStyle(movementWorkspace).display,
                shellDisplay: getComputedStyle(document.getElementById('mobileShellLayer')).display
            };
        """)

        self.assertNotEqual(results["loginDisplay"], "none")
        self.assertEqual(results["movementDisplay"], "none")
        self.assertEqual(results["shellDisplay"], "none")

        self.driver.execute_script("""
            document.getElementById('loginLayer').style.display = 'none';
            document.body.classList.remove('in-login');
            window.MobileApp.setMobileSessionStatus('valid');
            window.MobileApp.syncLoginVisibility();
        """)

    def test_store_config_and_sync_modals_fit_phone_viewport(self):
        self.driver.execute_cdp_cmd("Emulation.setDeviceMetricsOverride", {
            "width": 390,
            "height": 844,
            "deviceScaleFactor": 3,
            "mobile": True,
        })
        results = self.driver.execute_script("""
            document.body.classList.add('mobile-flow-active');
            document.body.classList.remove('desktop-flow-active');
            window.currentUser = 'mobile-qa-admin';
            window.currentRole = 'admin';
            window.currentUserRole = 'admin';

            window.renderBranchesTable();
            const branchModal = document.getElementById('storeConfigManagementModal');
            branchModal.style.display = 'flex';
            const branchRow = branchModal.querySelector('#branchesTableBody > tr');
            const branchKpis = branchModal.querySelector(':scope > .grid.grid-cols-2');
            const branchState = {
                width: branchModal.getBoundingClientRect().width,
                pageWidth: document.documentElement.scrollWidth,
                rowDisplay: branchRow && getComputedStyle(branchRow).display,
                rowWidth: branchRow && branchRow.getBoundingClientRect().width,
                kpiColumns: branchKpis && getComputedStyle(branchKpis).gridTemplateColumns.split(' ').length,
                editorButtonLabel: branchRow && branchRow.querySelector('button[aria-label="Chỉnh sửa chi nhánh"]')?.getAttribute('aria-label')
            };

            branchModal.style.display = 'none';
            window.renderGSheetsSyncLogs();
            const syncModal = document.getElementById('gsheetsSyncCenterModal');
            syncModal.style.display = 'flex';
            const syncGrid = syncModal.children[1];
            const syncRow = syncModal.querySelector('#gsheetsSyncLogsTableBody > tr');
            const syncState = {
                width: syncModal.getBoundingClientRect().width,
                pageWidth: document.documentElement.scrollWidth,
                gridColumns: getComputedStyle(syncGrid).gridTemplateColumns.split(' ').length,
                rowDisplay: syncRow && getComputedStyle(syncRow).display,
                rowCells: syncRow && syncRow.children.length,
                headerCells: syncModal.querySelectorAll('thead th').length
            };

            window.closeCurrentSettingsModalAndReturnHub();
            return {
                branchState,
                syncState,
                shellVisible: getComputedStyle(document.getElementById('mobileShellLayer')).display !== 'none',
                configModalHidden: getComputedStyle(branchModal).display === 'none',
                syncModalHidden: getComputedStyle(syncModal).display === 'none'
            };
        """)

        self.assertLessEqual(results["branchState"]["width"], 390)
        self.assertLessEqual(results["branchState"]["pageWidth"], 391)
        self.assertEqual(results["branchState"]["rowDisplay"], "grid")
        self.assertLessEqual(results["branchState"]["rowWidth"], 366)
        self.assertEqual(results["branchState"]["kpiColumns"], 2)
        self.assertEqual(results["branchState"]["editorButtonLabel"], "Chỉnh sửa chi nhánh")
        self.assertLessEqual(results["syncState"]["width"], 390)
        self.assertLessEqual(results["syncState"]["pageWidth"], 391)
        self.assertEqual(results["syncState"]["gridColumns"], 1)
        self.assertEqual(results["syncState"]["rowDisplay"], "grid")
        self.assertEqual(results["syncState"]["rowCells"], 6)
        self.assertEqual(results["syncState"]["headerCells"], 6)
        self.assertTrue(results["shellVisible"])
        self.assertTrue(results["configModalHidden"])
        self.assertTrue(results["syncModalHidden"])


if __name__ == "__main__":
    unittest.main()
