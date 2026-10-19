import re, sys
sys.stdout.reconfigure(encoding='utf-8')

with open('js_module_retail_pos.html', 'r', encoding='utf-8') as f:
    lines = f.readlines()

for idx, line in enumerate(lines):
    if 'rposCalculateCurrentOrderTotals' in line or 'formatRposCurrency' in line:
        print(f"Line {idx+1}: {line.strip()[:100]}")
