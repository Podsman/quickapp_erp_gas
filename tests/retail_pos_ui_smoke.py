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
        self.driver.execute_script(
            "window.localProductCache = []; window.rposAddProductToCart('AG-WIN-01', 1, true);"
        )
        self.driver.execute_script("window.rposProcessPayment('CASH');")
        toast = self.driver.find_element("id", "toast").text
        self.assertIn("không được ghi nhận", toast)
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
