import re

with open('view_retail_pos.html', 'r', encoding='utf-8') as f:
    text = f.read()

modal_matches = list(re.finditer(r'<div\s+id="([^"]+Modal)"\s+class="rpos-modal-overlay">', text))
print(f"Total modals found: {len(modal_matches)}")

for i, m in enumerate(modal_matches):
    start_pos = m.start()
    name = m.group(1)
    end_pos = modal_matches[i+1].start() if i + 1 < len(modal_matches) else len(text)
    chunk = text[start_pos:end_pos]
    
    # Strip inner comments
    chunk_clean = re.sub(r'<!--.*?-->', '', chunk, flags=re.DOTALL)
    
    opens = len(re.findall(r'<div[\s>]', chunk_clean))
    closes = len(re.findall(r'</div>', chunk_clean))
    print(f"{i+1:02d}. {name:30s} -> open: {opens:2d}, close: {closes:2d}, balance: {opens - closes}")
