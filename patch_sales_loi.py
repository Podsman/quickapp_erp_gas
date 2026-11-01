# -*- coding: utf-8 -*-
import json

with open('js_module_sales.html', 'r', encoding='utf-8') as f:
    content = f.read()

target = "showToast('Lỗi: ' + (err?.message || err), 'error')"
replacement = "showToast(((typeof i18n !== 'undefined' && i18n.t) ? i18n.t('loi_prefix') : 'Lỗi: ') + (err?.message || err), 'error')"

content = content.replace(target, replacement)

with open('js_module_sales.html', 'w', encoding='utf-8') as f:
    f.write(content)

with open('batch5_sales_keys.json', 'r', encoding='utf-8') as f:
    trans = json.load(f)

trans['loi_prefix'] = {
    'vi': 'Lỗi: ',
    'en': 'Error: ',
    'fr': 'Erreur : '
}

with open('batch5_sales_keys.json', 'w', encoding='utf-8') as f:
    json.dump(trans, f, ensure_ascii=False, indent=2)

print("Updated loi_prefix in sales")

