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
                return re.sub(r'<\?!=\s*(?:lazyInclude|include)\([\'"]([^\'"]+)[\'"]\);\s*\?>', replace_include, content)
        elif os.path.exists(filename):
            with open(filename, 'r', encoding='utf-8') as inc_file:
                return inc_file.read()
        else:
            print(f"Warning: file {filepath} not found for include!")
            return f"<!-- Include {filename} missing -->"

    bundled = re.sub(r'<\?!=\s*(?:lazyInclude|include)\([\'"]([^\'"]+)[\'"]\);\s*\?>', replace_include, template)

    out_path = os.path.join('tests', 'test_preview.html') if os.path.exists('tests') else 'test_preview.html'
    with open(out_path, 'w', encoding='utf-8') as f:
        f.write(bundled)

    print(f"Successfully bundled into {out_path}! Total size: {len(bundled):,} bytes")

if __name__ == '__main__':
    bundle()
