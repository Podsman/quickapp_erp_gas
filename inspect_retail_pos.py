# -*- coding: utf-8 -*-
import json

with open('retail_pos_items.json', 'r', encoding='utf-8') as f:
    items = json.load(f)

with open('retail_pos_dialogs.txt', 'w', encoding='utf-8') as out:
    for i, it in enumerate(items):
        func = it['func']
        args = it['args'].replace('\r', '').replace('\n', ' ')
        out.write(f"{i+1}. [{func}] {args}\n")

print(f"Wrote {len(items)} dialogs to retail_pos_dialogs.txt")

