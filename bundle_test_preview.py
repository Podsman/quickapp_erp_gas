import os
import re

def bundle():
    with open('index.html', 'r', encoding='utf-8') as f:
        template = f.read()

    def replace_include(match):
        filename = match.group(1).strip()
        filepath = f"{filename}.html"
        if os.path.exists(filepath):
            with open(filepath, 'r', encoding='utf-8') as inc_file:
                content = inc_file.read()
                # recursively resolve includes if any
                return re.sub(r'<\?!=\s*include\([\'"]([^\'"]+)[\'"]\);\s*\?>', replace_include, content)
        else:
            print(f"Warning: file {filepath} not found for include!")
            return f"<!-- Include {filename} missing -->"

    bundled = re.sub(r'<\?!=\s*include\([\'"]([^\'"]+)[\'"]\);\s*\?>', replace_include, template)

    with open('test_preview.html', 'w', encoding='utf-8') as f:
        f.write(bundled)

    print(f"Successfully bundled into test_preview.html! Total size: {len(bundled):,} bytes")

if __name__ == '__main__':
    bundle()
