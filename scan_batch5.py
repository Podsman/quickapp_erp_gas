import re
import json

files = [
    'js_module_retail_pos.html',
    'js_module_sales.html',
    'js_module_settings.html',
    'js_module_warehouse.html',
    'layout_mobile.html'
]

def scan_file(fn):
    with open(fn, 'r', encoding='utf-8') as f:
        lines = f.readlines()
    
    dialogs = []
    for idx, l in enumerate(lines):
        line_str = l.strip()
        for kw in ['showToast', 'confirmAction', 'confirm(', 'showError', 'openAlertModal', 'alert(']:
            if kw in line_str and 'i18n.t' not in line_str:
                dialogs.append((idx + 1, line_str))
                break
                
    content = "".join(lines)
    placeholders = re.findall(r'placeholder=[\'"]([^\'"]+)[\'"]', content)
    vietnamese_ph = [p for p in placeholders if any(c in p for c in 'àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđĐ')]
    
    return dialogs, set(vietnamese_ph)

with open('scan_batch5_report.txt', 'w', encoding='utf-8') as out:
    for fn in files:
        dialogs, placeholders = scan_file(fn)
        out.write(f"\n==================== {fn} ====================\n")
        out.write(f"Dialogs/Toasts count: {len(dialogs)}\n")
        out.write(f"Vietnamese placeholders: {len(placeholders)}\n")
        for ph in placeholders:
            out.write(f"  PH: {ph}\n")
        out.write("--- Dialogs ---\n")
        for num, line in dialogs:
            out.write(f"{num}: {line}\n")

print("Scan complete. Report saved to scan_batch5_report.txt")

