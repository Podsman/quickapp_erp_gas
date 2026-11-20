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


class PurchasePreviewSmokeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp_dir = tempfile.TemporaryDirectory(prefix="purchase-preview-", dir=ROOT)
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

    def test_purchase_preview_is_explicitly_non_persistent(self):
        self.driver.execute_script("""
            window.currentUserRole = 'admin';
            localStorage.setItem('currentRole', 'admin');
        """)
        self.driver.execute_script("openPurchaseOrderListView('ALL')")
        WebDriverWait(self.driver, 10).until(
            lambda driver: driver.find_element("id", "purchaseVoucherListView").value_of_css_property("display") != "none"
        )
        row_count = self.driver.execute_script(
            "return document.querySelectorAll('#poListTableBody tr').length"
        )
        self.assertGreater(row_count, 0)
        WebDriverWait(self.driver, 5).until(
            lambda driver: "làm mới danh sách đơn mua hàng"
            in driver.find_element("id", "toast").text.lower()
        )

        self.driver.execute_script("openPurchaseReceiptModal()")
        self.assertEqual(
            self.driver.find_element("id", "purchaseReceiptModal").value_of_css_property("display"),
            "flex",
        )
        self.driver.execute_script("savePurchaseReceipt()")
        toast_text = self.driver.find_element("id", "toast").text
        self.assertIn("[PREVIEW]", toast_text)
        self.assertIn("chỉ cập nhật dữ liệu mẫu", toast_text)
        self.assertNotEqual(
            self.driver.find_element("id", "purchaseReceiptModal").value_of_css_property("display"),
            "flex",
        )


if __name__ == "__main__":
    unittest.main()
