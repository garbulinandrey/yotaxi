"""Build a hosting update and verify the exact rollback source before packaging."""

import argparse
import base64
import hashlib
import json
import re
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
PAGES = ('index.html', 'booking-preview.html', 'booking-mobile.html')
REPLACED = PAGES + ('send-booking.php', 'max-delivery.php')
ADD = ('winter-theme.css', 'winter-theme.js')
BEFORE = ROOT / 'docs' / 'hosting-before.sha256'


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def csp_header():
    digests = set()
    for name in PAGES:
        for script in re.findall(r'<script\b(?![^>]*\bsrc=)[^>]*>(.*?)</script>', (ROOT / name).read_text(), re.S | re.I):
            encoded = base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()
            digests.add(f"'sha256-{encoded}'")
    script_sources = " ".join(["'self'", *sorted(digests), "https://mc.yandex.ru", "https://www.googletagmanager.com"])
    return (
        "Content-Security-Policy-Report-Only: default-src 'self'; "
        "base-uri 'self'; object-src 'none'; frame-ancestors 'self'; form-action 'self'; "
        f"script-src {script_sources}; style-src 'self' 'unsafe-inline'; font-src 'self'; "
        "img-src 'self' data: https://mc.yandex.ru https://*.google-analytics.com; "
        "frame-src https://yandex.ru; "
        "connect-src 'self' https://mc.yandex.ru https://*.google-analytics.com https://*.analytics.google.com\n"
    )


def build(baseline, out):
    expected = dict(line.split(maxsplit=1)[::-1] for line in BEFORE.read_text().splitlines())
    if set(expected) != set(REPLACED):
        raise ValueError('Unexpected files in the baseline manifest')
    for name in REPLACED:
        if sha256(baseline / name) != expected[name]:
            raise ValueError(f'The supplied hosting baseline differs for {name}')

    vendor = ROOT / 'yotaxi-vendor'
    provenance = json.loads((vendor / 'provenance.json').read_text())
    for entry in provenance.values():
        for name, expected_hash in entry['sha256'].items():
            if sha256(vendor / entry['directory'] / name) != expected_hash:
                raise ValueError(f'Vendor checksum mismatch: {name}')

    assets = tuple(path.relative_to(ROOT).as_posix() for path in sorted(vendor.rglob('*')) if path.is_file())
    update_files = REPLACED + ADD + assets
    out.mkdir(parents=True, exist_ok=True)
    manifest = ''.join(f'{sha256(ROOT / name)}  {name}\n' for name in update_files)

    update = out / 'yotaxi-winter-update.zip'
    with ZipFile(update, 'w', ZIP_DEFLATED) as archive:
        for name in update_files:
            archive.write(ROOT / name, f'public_html/{name}')
        archive.write(BEFORE, 'SHA256SUMS.before')
        archive.writestr('SHA256SUMS.after', manifest)
        archive.write(ROOT / 'docs' / 'WINTER-DEPLOY.md', 'INSTALL.md')
        archive.write(ROOT / 'docs' / 'apache-security.example.conf', 'apache-security.example.conf')
        archive.writestr('CSP-Report-Only.txt', csp_header())

    backup = out / 'yotaxi-replaced-files.zip'
    with ZipFile(backup, 'w', ZIP_DEFLATED) as archive:
        for name in REPLACED:
            archive.write(baseline / name, f'public_html/{name}')
        archive.write(BEFORE, 'SHA256SUMS.before')

    for path in (update, backup):
        with ZipFile(path) as archive:
            if archive.testzip():
                raise ValueError(f'Archive integrity check failed: {path}')
        print(f'{sha256(path)}  {path.name}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--baseline', type=Path, required=True, help='Directory with the exact original hosting files')
    parser.add_argument('--out', type=Path, required=True)
    args = parser.parse_args()
    build(args.baseline, args.out)
