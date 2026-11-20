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


class RetailPosPreviewSmokeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp_dir = tempfile.TemporaryDirectory(prefix="retail-pos-preview-", dir=ROOT)
        cls.preview_path = Path(cls.temp_dir.name) / "index.html"
        source = (ROOT / "index.html").read_text(encoding="utf-8")
        cls.preview_path.write_text(render_includes(source), encoding="utf-8")

        options = Options()
        options.add_argument("--headless=new")
        options.add_argument("--window-size=1536,1000")
        cls.driver = webdriver.Chrome(options=options)
        cls.driver.get(cls.preview_path.as_uri())
        WebDriverWait(cls.driver, 30).until(
            lambda driver: driver.execute_script("return document.readyState") == "complete"
        )

    @classmethod
    def tearDownClass(cls):
        if hasattr(cls, "driver"):
            cls.driver.quit()
        if hasattr(cls, "temp_dir"):
            cls.temp_dir.cleanup()

    def test_signed_in_user_badge_shows_full_name_not_username(self):
        stored_identity = self.driver.execute_script("""
            return ['currentUser', 'currentUserFullName', 'currentUserAddress', 'currentRole', 'currentStore']
                .reduce((values, key) => {
                    values[key] = localStorage.getItem(key);
                    return values;
                }, {});
        """)
        self.addCleanup(self.driver.refresh)
        self.addCleanup(self.driver.execute_script, """
            Object.entries(arguments[0]).forEach(([key, value]) => {
                if (value === null) localStorage.removeItem(key);
                else localStorage.setItem(key, value);
            });
        """, stored_identity)
        self.driver.execute_script("""
            localStorage.setItem('currentUser', 'NV000000@DMFW');
            localStorage.setItem('currentUserFullName', 'Phú Nguyễn');
            localStorage.setItem('currentUserAddress', '18 Hai Bà Trưng, Hà Nội');
            localStorage.setItem('currentRole', 'admin');
            localStorage.setItem('currentStore', 'RGSTBP');
            window.currentUser = 'NV000000@DMFW';
            window.currentUserFullName = 'Phú Nguyễn';
            window.currentUserAddress = '18 Hai Bà Trưng, Hà Nội';
            window.currentUserStore = 'RGSTBP';
            if (window.getCurrentUserDisplayName() !== 'Phú Nguyễn') {
                throw new Error('Current-user display helper did not return FullName');
            }
            window.updateHubUserStoreUI({
                username: 'NV000000@DMFW',
                fullName: 'Phú Nguyễn',
                address: '18 Hai Bà Trưng, Hà Nội',
                role: 'admin',
                store: 'RGSTBP',
                storeName: 'Hanoi Centre'
            });
            window.syncRposUserDropdownUI();
            window.systemConfig = {
                companyName: 'Config System Company',
                tradeName: 'Store Brand',
                taxCode: 'TAX-123',
                phone: '0900 123 456'
            };
            window.storeConfig = {
                companyName: 'Legal Company',
                branchName: 'Store Brand',
                mst: 'TAX-123',
                hotline: '0900 123 456'
            };
            storeConfig = window.storeConfig;
            window.rposRenderK80ThermalBill({
                store: 'RGSHN',
                invoiceId: 'POS-TEST-1',
                date: '11/11/2026',
                cashier: 'Phú Nguyễn',
                register: 'REG-1',
                customer: { name: 'Customer', id: 'C-1' },
                items: [],
                subtotal: 100,
                discount: 0,
                tax: 8,
                total: 108
            });
            window.__originalWindowOpen = window.open;
            window.__quoteOpenCount = 0;
            window.open = () => {
                window.__quoteOpenCount++;
                return ({
                document: {
                    body: null,
                    write(html) { window.__quotationHtml = html; },
                    close() {}
                },
                focus() {},
                print() {}
                });
            };
            storeConfig = {
                companyName: 'Legal Company',
                branchName: 'Configured Branch',
                address: 'VAT General Address',
                mst: 'TAX-123',
                hotline: '0900 123 456',
                footerText: 'Quote footer'
            };
            window.storeConfig = storeConfig;
            globalBranchInfo = {
                code: 'RGSHN',
                name: 'Branch Two',
                address: 'Wrong selected-branch address',
                hotline: '0900 123 456'
            };
            sessions = [{
                name: 'Test Quote',
                items: [{
                    priceWithVat: 100,
                    quantity: 1,
                    lineDiscount: 0,
                    itemNumber: 'SKU-1',
                    barcode: '123',
                    nameEn: 'Product',
                    nameVn: 'San pham',
                    unit: 'EA',
                    vat: '8%'
                }],
                discount: 0
            }];
            renderA4Page('Customer', '0900000000', '', '');
            window.__testStoreAddress = window.getCurrentUserStoreAddress();
            window.currentUserAddress = '';
            localStorage.removeItem('currentUserAddress');
            window.rposRenderK80ThermalBill({
                store: 'RGSHN',
                invoiceId: 'POS-TEST-1',
                items: []
            });
            window.__missingAddressToast = document.getElementById('toast').textContent;
            downloadExcel();
            window.__missingAddressExcelToast = document.getElementById('toast').textContent;
            renderA4Page('Customer', '0900000000', '', '');
            window.__missingAddressQuoteToast = document.getElementById('toast').textContent;
            window.__quoteOpenCountAfterMissingAddress = window.__quoteOpenCount;
            window.currentUserAddress = '18 Hai Bà Trưng, Hà Nội';
            localStorage.setItem('currentUserAddress', window.currentUserAddress);
            sessionStorage.setItem('purchaseSession', 'mock-session');
            window.google = {
                script: {
                    run: {
                        withSuccessHandler(handler) { this.successHandler = handler; return this; },
                        withFailureHandler(handler) { this.failureHandler = handler; return this; },
                        getStoreListFromConfig() {
                            this.successHandler([
                                { code: 'RGSTBP', name: 'Branch One', fullName: 'Branch One' },
                                { code: 'RGSHN', name: 'Branch Two', fullName: 'Branch Two' }
                            ]);
                        }
                    }
                }
            };
            window.initRetailPosWorkspace();
            window.switchRposStore('RGSHN');
            window.__multiWarehouseVisible = document.getElementById('rposStoreSelect').style.display !== 'none';
            window.__selectedWarehouseBadge = document.getElementById('rposStoreSelect').value;
            window.switchRposStore('NOT-ASSIGNED');
            window.__unauthorizedWarehouseBadge = document.getElementById('rposStoreSelect').value;
        """)
        actual = self.driver.execute_script("""
            return {
                dashboard: document.getElementById('hubHeaderUserDisplay').textContent,
                greetingName: window.getHubGreetingUserName(),
                topbar: document.getElementById('rposUserName').textContent,
                dropdown: document.getElementById('rposDropdownUserName').textContent,
                storeAddress: window.__testStoreAddress,
                receipt: document.getElementById('rposK80BillContainer').innerHTML,
                quotation: window.__quotationHtml,
                missingAddressToast: window.__missingAddressToast,
                missingAddressExcelToast: window.__missingAddressExcelToast,
                missingAddressQuoteToast: window.__missingAddressQuoteToast,
                quoteOpenCountAfterMissingAddress: window.__quoteOpenCountAfterMissingAddress,
                multiWarehouseVisible: window.__multiWarehouseVisible,
                selectedWarehouseBadge: window.__selectedWarehouseBadge,
                unauthorizedWarehouseBadge: window.__unauthorizedWarehouseBadge,
                syncSource: String(window.syncRposUserDropdownUI)
            };
        """)
        self.assertIn('displayName', actual['syncSource'])
        self.assertEqual(actual['dashboard'], 'Phú Nguyễn')
        self.assertEqual(actual['greetingName'], 'Phú Nguyễn')
        self.assertEqual(actual['topbar'], 'Phú Nguyễn')
        self.assertEqual(actual['dropdown'], 'Phú Nguyễn')
        self.assertEqual(actual['storeAddress'], '18 Hai Bà Trưng, Hà Nội')
        self.assertIn('Đ/c: 18 Hai Bà Trưng, Hà Nội', actual['receipt'])
        self.assertIn('Legal Company', actual['receipt'])
        self.assertIn('MST: TAX-123', actual['receipt'])
        self.assertIn('Hotline: 0900 123 456', actual['receipt'])
        self.assertNotIn('Syrena Shopping Center', actual['receipt'])
        self.assertIn('18 Hai Bà Trưng, Hà Nội', actual['quotation'])
        self.assertIn('Legal Company', actual['quotation'])
        self.assertIn('Ngày:</b>', actual['quotation'])
        self.assertIn('Khách hàng:</b>', actual['quotation'])
        self.assertIn('SĐT:</b>', actual['quotation'])
        self.assertNotIn('Email:</b>', actual['quotation'])
        self.assertNotIn('Member:', actual['quotation'])
        self.assertIn('@page { size: A4 landscape; margin: 0; }', actual['quotation'])
        self.assertIn('padding: 10mm', actual['quotation'])
        self.assertIn('MST: TAX-123', actual['quotation'])
        self.assertIn('Hotline: 0900 123 456', actual['quotation'])
        self.assertNotIn('VAT General Address', actual['quotation'])
        self.assertNotIn('Wrong selected-branch address', actual['quotation'])
        self.assertIn('Chưa cấu hình địa chỉ', actual['missingAddressToast'])
        self.assertIn('Chưa cấu hình địa chỉ', actual['missingAddressExcelToast'])
        self.assertIn('Chưa cấu hình địa chỉ', actual['missingAddressQuoteToast'])
        self.assertEqual(1, actual['quoteOpenCountAfterMissingAddress'])
        self.assertTrue(actual['multiWarehouseVisible'])
        self.assertEqual('RGSHN', actual['selectedWarehouseBadge'])
        self.assertEqual(actual['selectedWarehouseBadge'], actual['unauthorizedWarehouseBadge'])
        self.assertNotIn('NV000000@DMFW', actual['topbar'])

    def test_checkout_without_backend_keeps_cart_and_does_not_claim_success(self):
        stored_carts = self.driver.execute_script("""
            return Object.keys(localStorage)
                .filter(key => key.startsWith('rpos_cart_'))
                .reduce((carts, key) => {
                    carts[key] = localStorage.getItem(key);
                    return carts;
                }, {});
        """)
        self.addCleanup(self.driver.refresh)
        self.addCleanup(self.driver.execute_script, """
            Object.keys(localStorage)
                .filter(key => key.startsWith('rpos_cart_'))
                .forEach(key => localStorage.removeItem(key));
            Object.entries(arguments[0]).forEach(([key, value]) => localStorage.setItem(key, value));
        """, stored_carts)
        self.driver.execute_script(
            "window.clearAllPosOldData(); window.localProductCache = []; "
            "window.rposAddProductToCart('AG-WIN-01', 1, true);"
        )
        self.driver.execute_script("window.rposProcessPayment('CASH');")
        WebDriverWait(self.driver, 5).until(
            lambda driver: "không được ghi nhận" in driver.execute_script(
                "return document.getElementById('toast').textContent.toLowerCase();"
            )
        )
        stored_carts = self.driver.execute_script(
            "return Object.keys(localStorage)"
            ".filter(key => key.startsWith('rpos_cart_'))"
            ".map(key => localStorage.getItem(key)).join(' ');"
        )
        self.assertIn("AG-WIN-01", stored_carts)
        self.assertEqual(
            self.driver.find_element("id", "rposReceiptModal").value_of_css_property("display"),
            "none",
        )

    def test_catalog_product_without_cached_stock_can_be_added_to_cart(self):
        stored_carts = self.driver.execute_script("""
            return Object.keys(localStorage)
                .filter(key => key.startsWith('rpos_cart_'))
                .reduce((carts, key) => {
                    carts[key] = localStorage.getItem(key);
                    return carts;
                }, {});
        """)
        self.addCleanup(self.driver.refresh)
        self.addCleanup(self.driver.execute_script, """
            Object.keys(localStorage)
                .filter(key => key.startsWith('rpos_cart_'))
                .forEach(key => localStorage.removeItem(key));
            Object.entries(arguments[0]).forEach(([key, value]) => localStorage.setItem(key, value));
        """, stored_carts)
        self.driver.execute_script("""
            window.localProductCache = [{
                i: 'F132065',
                b: 'F132065',
                v: 'Test product without cached stock',
                u: 'EA',
                pHN: 1200,
                pHCM: 1200,
                c2: 'Test category'
            }];
            window.filterRposCatalogProducts('F132065');
        """)
        WebDriverWait(self.driver, 5).until(
            lambda driver: "Test product without cached stock" in driver.execute_script(
                "return document.getElementById('rposCatalogProductGrid').textContent;"
            )
        )
        self.assertIn(
            "Tồn: —",
            self.driver.execute_script(
                "return document.getElementById('rposCatalogProductGrid').textContent;"
            ),
        )

        self.driver.execute_script("window.handleRposSearch('F132065');")
        WebDriverWait(self.driver, 5).until(
            lambda driver: "Test product without cached stock"
            in driver.execute_script(
                "return document.getElementById('rposTableBody').textContent;"
            )
        )

    def test_cart_keeps_vat_inclusive_price_and_extracts_vat(self):
        stored_carts = self.driver.execute_script("""
            return Object.keys(localStorage)
                .filter(key => key.startsWith('rpos_cart_'))
                .reduce((carts, key) => {
                    carts[key] = localStorage.getItem(key);
                    return carts;
                }, {});
        """)
        self.addCleanup(self.driver.refresh)
        self.addCleanup(self.driver.execute_script, """
            Object.keys(localStorage)
                .filter(key => key.startsWith('rpos_cart_'))
                .forEach(key => localStorage.removeItem(key));
            Object.entries(arguments[0]).forEach(([key, value]) => localStorage.setItem(key, value));
        """, stored_carts)
        self.driver.execute_script("""
            window.clearAllPosOldData();
            window.localProductCache = [{
                i: 'VAT-INCLUDED-13000',
                b: 'VAT-INCLUDED-13000',
                v: 'Price includes VAT',
                u: 'PCS',
                pHN: 13000,
                pHCM: 13000
            }];
            window.rposAddProductToCart('VAT-INCLUDED-13000', 1, true);
        """)

        totals = self.driver.execute_script("return window.rposCalculateCurrentOrderTotals();")
        self.assertEqual(totals["grossSubtotal"], 13000)
        self.assertEqual(totals["totalTax"], 963)
        self.assertEqual(totals["due"], 13000)
        self.assertIn("13.000 đ", self.driver.execute_script(
            "return document.getElementById('rposTableBody').textContent;"
        ))
        self.assertIn("963 đ", self.driver.execute_script(
            "return document.getElementById('rposTaxVal').textContent;"
        ))
        self.assertIn("13.000 đ", self.driver.execute_script(
            "return document.getElementById('rposAmountDueVal').textContent;"
        ))

        discount_preview = self.driver.execute_script("""
            window.rposApplyDiscountLineAmount();
            document.getElementById('rposDiscLineAmountInput').value = '1000';
            window.recalcRposDiscLinePreview();
            const preview = {
                net: document.getElementById('rposDiscLinePreviewNet').textContent,
                total: document.getElementById('rposDiscLinePreviewTotal').textContent
            };
            window.rposConfirmLineDiscount();
            return {preview, totals: window.rposCalculateCurrentOrderTotals()};
        """)
        self.assertIn("11.111 đ", discount_preview["preview"]["net"])
        self.assertIn("12.000 đ", discount_preview["preview"]["total"])
        self.assertEqual(discount_preview["totals"]["totalTax"], 889)
        self.assertEqual(discount_preview["totals"]["due"], 12000)

    def test_quantity_edits_use_separate_modal_and_scale_scan_only_adds_product(self):
        stored_carts = self.driver.execute_script("""
            return Object.keys(localStorage)
                .filter(key => key.startsWith('rpos_cart_'))
                .reduce((carts, key) => {
                    carts[key] = localStorage.getItem(key);
                    return carts;
                }, {});
        """)
        self.addCleanup(self.driver.refresh)
        self.addCleanup(self.driver.execute_script, """
            Object.keys(localStorage)
                .filter(key => key.startsWith('rpos_cart_'))
                .forEach(key => localStorage.removeItem(key));
            Object.entries(arguments[0]).forEach(([key, value]) => localStorage.setItem(key, value));
        """, stored_carts)

        self.driver.execute_script("""
            window.clearAllPosOldData();
            window.localProductCache = [
                {i: 'SKU-UNIT-1', b: 'SKU-UNIT-1', v: 'Unit product', u: 'PCS', pHN: 10000, pHCM: 10000},
                {i: 'SKU-123456', b: 'SKU-123456', v: 'Weight product', u: 'KG', pHN: 200000, pHCM: 200000}
            ];
            window.rposAddProductToCart('SKU-UNIT-1', 1, true);
            const scanInput = document.getElementById('rposNumpadInput');
            scanInput.value = '3';
            window.rposApplyNumpadQuantity();
        """)
        self.assertIn("1 PCS", self.driver.execute_script(
            "return document.getElementById('rposTableBody').textContent;"
        ))

        edit_modal = self.driver.execute_script("""
            window.rposOpenQuantityEditModal();
            return {
                display: document.getElementById('rposQuantityEditModal').style.display,
                value: document.getElementById('rposQuantityEditInput').value
            };
        """)
        self.assertEqual(edit_modal["display"], "flex")
        self.assertEqual(edit_modal["value"], "1")
        self.driver.execute_script("""
            document.getElementById('rposQuantityEditInput').value = '5';
            window.rposConfirmQuantityEdit();
        """)

        self.driver.execute_script("""
            const scanInput = document.getElementById('rposNumpadInput');
            scanInput.value = '2012345605000';
            window.rposApplyNumpadQuantity();
        """)
        cart = self.driver.execute_script("""
            return Object.keys(localStorage)
                .filter(key => key.startsWith('rpos_cart_'))
                .flatMap(key => JSON.parse(localStorage.getItem(key) || '[]'));
        """)
        self.assertEqual(len(cart), 2)
        unit_line = next(line for line in cart if line["sku"] == "SKU-UNIT-1")
        scale_line = next(line for line in cart if line["sku"] == "SKU-123456")
        self.assertEqual(unit_line["qty"], 5)
        self.assertEqual(scale_line["qty"], 0.5)

    def test_e_invoice_controls_do_not_claim_provider_issuance(self):
        self.driver.execute_script("window.rposSignAndIssueVatInvoice();")
        self.assertIn("Chưa kết nối nhà cung cấp HĐĐT", self.driver.find_element("id", "toast").text)

        self.driver.execute_script("window.rposDownloadVatXml();")
        self.assertIn("Không thể tạo XML HĐĐT giả lập", self.driver.find_element("id", "toast").text)

    def test_receipt_identifies_e_invoice_request_as_pending_and_not_issued(self):
        stored_address = self.driver.execute_script("""
            return {
                local: localStorage.getItem('currentUserAddress'),
                window: window.currentUserAddress || ''
            };
        """)
        self.addCleanup(self.driver.execute_script, """
            if (arguments[0].local === null) localStorage.removeItem('currentUserAddress');
            else localStorage.setItem('currentUserAddress', arguments[0].local);
            window.currentUserAddress = arguments[0].window || '';
        """, stored_address)
        self.driver.execute_script("""
            window.currentUserAddress = 'Test store address';
            localStorage.setItem('currentUserAddress', 'Test store address');
            window.rposRenderK80ThermalBill({
                store: 'RGSTBP',
                items: [],
                invoiceId: 'SALE-TEST',
                date: '2026-10-22',
                cashier: 'cashier',
                register: 'REG-01',
                customer: { name: 'Walk-in', id: 'GC' },
                subtotal: 100,
                discount: 0,
                tax: 10,
                total: 110,
                payType: 'CASH',
                cashGiven: 110,
                change: 0,
                vatInvoice: {
                    buyerType: 'INDIVIDUAL',
                    buyerName: 'Test buyer',
                    idCard: 'SENSITIVE-ID-TEST',
                    phone: 'SENSITIVE-PHONE-TEST',
                    email: 'buyer@example.com'
                }
            });
        """)
        receipt = self.driver.execute_script(
            "return document.getElementById('rposK80BillContainer').textContent;"
        )
        self.assertIn("Chưa phát hành - chờ nhà cung cấp", receipt)
        self.assertIn("không phải hóa đơn điện tử", receipt)
        self.assertIn("Mã QR chứa mã giao dịch POS", receipt)
        self.assertNotIn("SENSITIVE-ID-TEST", receipt)
        self.assertNotIn("SENSITIVE-PHONE-TEST", receipt)


if __name__ == "__main__":
    unittest.main()
