import re
import tempfile
import unittest
from pathlib import Path

from selenium import webdriver
from selenium.webdriver.chrome.options import Options
from selenium.webdriver.support.ui import WebDriverWait


ROOT = Path(__file__).resolve().parents[1]
INCLUDE_PATTERN = re.compile(r"<\?!=\s*include\(['\"]([^'\"]+)['\"]\);\s*\?>")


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
        self.driver.execute_script("""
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
