"""Exercise the hosting MAX handler with a local cURL double and no network."""

import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PHP = os.environ.get('PHP_BIN', 'php')
STUB = r'''<?php
if (extension_loaded('curl')) exit(90);
foreach (['CURLOPT_POST', 'CURLOPT_POSTFIELDS', 'CURLOPT_HTTPHEADER', 'CURLOPT_RETURNTRANSFER',
          'CURLOPT_CONNECTTIMEOUT', 'CURLOPT_TIMEOUT', 'CURLOPT_FOLLOWLOCATION',
          'CURLOPT_SSL_VERIFYPEER', 'CURLOPT_SSL_VERIFYHOST', 'CURLINFO_HTTP_CODE'] as $i => $name) {
    define($name, $i + 1);
}
function curl_init($url) {
    if ($url !== 'https://platform-api.max.ru/messages?chat_id=-123') throw new Exception('Unexpected upstream');
    return true;
}
function curl_setopt_array($handle, $options) {
    if (!$options[CURLOPT_POST] || !$options[CURLOPT_SSL_VERIFYPEER] || $options[CURLOPT_SSL_VERIFYHOST] !== 2
        || $options[CURLOPT_FOLLOWLOCATION] || $options[CURLOPT_TIMEOUT] !== 15
        || !in_array('Authorization: fixture-max-token', $options[CURLOPT_HTTPHEADER], true)) {
        throw new Exception('Unexpected delivery options');
    }
    file_put_contents(getenv('TEST_CAPTURE'), $options[CURLOPT_POSTFIELDS] . "\n", FILE_APPEND);
}
function curl_exec($handle) {
    return match (getenv('TEST_MODE')) {
        'timeout' => false,
        'invalid' => 'not JSON',
        'no-id' => '{"message":{"body":{}}}',
        default => '{"message":{"body":{"mid":"fixture-id"}}}',
    };
}
function curl_errno($handle) { return getenv('TEST_MODE') === 'timeout' ? 28 : 0; }
function curl_getinfo($handle, $option) { return getenv('TEST_MODE') === 'rejected' ? 403 : 200; }
function curl_close($handle) {}
$_POST = json_decode(getenv('TEST_POST'), true);
$_SERVER['REQUEST_METHOD'] = getenv('TEST_METHOD');
$_SERVER['HTTP_HOST'] = 'yotaxi.ru';
$_SERVER['HTTP_ORIGIN'] = getenv('TEST_ORIGIN');
$_SERVER['HTTP_SEC_FETCH_SITE'] = getenv('TEST_FETCH_SITE');
$_SERVER['REMOTE_ADDR'] = '192.0.2.1';
register_shutdown_function(static fn() => fwrite(STDERR, (string) http_response_code()));
require __DIR__.'/public/'.getenv('TEST_HANDLER');
'''


class MaxDeliveryTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        public = self.root / 'public'
        public.mkdir()
        for filename in ('send-booking.php', 'max-delivery.php'):
            shutil.copyfile(ROOT / filename, public / filename)
        (self.root / 'request.php').write_text(STUB)
        self.capture = self.root / 'calls.jsonl'

    def request(self, **overrides):
        values = dict(
            TMPDIR=str(self.root), MAX_TOKEN='fixture-max-token', MAX_CHAT_ID='-123',
            RELAY_URL='https://relay.invalid/v1/leads', TEST_CAPTURE=str(self.capture),
            TEST_HANDLER='send-booking.php', TEST_METHOD='POST', TEST_MODE='success',
            TEST_ORIGIN='https://yotaxi.ru', TEST_FETCH_SITE='same-origin',
            TEST_POST=json.dumps({
                'name': 'Анна', 'phone': '8 (999) 123-45-67', 'vehicle': 'haval-buyout',
                'consent': '2026-11-09',
            }),
        )
        result = subprocess.run(
            [PHP, '-n', str(self.root / 'request.php')],
            env=dict(os.environ, **(values | overrides)), capture_output=True, text=True, check=True,
        )
        return int(result.stderr), json.loads(result.stdout)

    def test_acknowledged_booking_sends_once_to_max(self):
        status, result = self.request()
        self.assertEqual((status, result['status']), (200, 'success'))
        calls = self.capture.read_text().splitlines()
        self.assertEqual(len(calls), 1)
        self.assertEqual(set(json.loads(calls[0])), {'text'})
        self.assertIn('Haval Jolion 2025 — выкуп', json.loads(calls[0])['text'])
        self.assertIn('+79991234567', json.loads(calls[0])['text'])

    def test_callback_keeps_ordinary_message(self):
        payload = {'name': 'Анна', 'phone': '8 (999) 123-45-67', 'consent': '2026-11-09'}
        self.assertEqual(self.request(TEST_POST=json.dumps(payload))[0], 200)
        self.assertIn('Заявка с сайта', json.loads(self.capture.read_text())['text'])

    def test_unknown_delivery_never_sends_a_fallback(self):
        for mode in ('timeout', 'invalid', 'no-id', 'rejected'):
            with self.subTest(mode=mode):
                self.capture.unlink(missing_ok=True)
                status, result = self.request(TEST_MODE=mode)
                self.assertEqual((status, result['status'], result['code']), (502, 'error', 'max_delivery_failed'))
                self.assertEqual(len(self.capture.read_text().splitlines()), 1)
                self.assertNotIn('http_code', result)
                self.assertNotIn('curl_errno', result)

    def test_invalid_request_never_reaches_transport(self):
        self.assertEqual(self.request(TEST_METHOD='GET')[0], 405)
        self.assertEqual(self.request(TEST_FETCH_SITE='cross-site')[0], 403)
        self.assertEqual(self.request(TEST_ORIGIN='https://elsewhere.invalid', TEST_FETCH_SITE='')[0], 403)
        self.assertEqual(self.request(TEST_ORIGIN='null', TEST_FETCH_SITE='')[0], 403)
        self.assertEqual(self.request(TEST_POST='{"name":"Анна","phone":"79991234567"}')[0], 422)
        self.assertEqual(self.request(TEST_HANDLER='max-delivery.php')[0], 404)
        self.assertFalse(self.capture.exists())

    def test_rate_limit_refuses_sixth_valid_request(self):
        for _ in range(5):
            self.assertEqual(self.request()[0], 200)
        self.assertEqual(self.request()[0], 429)
        self.assertEqual(len(self.capture.read_text().splitlines()), 5)

    def test_private_configuration_outside_document_root(self):
        (self.root / '.yotaxi.env').write_text('MAX_TOKEN=fixture-max-token\nMAX_CHAT_ID=-123\n')
        self.assertEqual(self.request(MAX_TOKEN='', MAX_CHAT_ID='')[0], 200)


if __name__ == '__main__':
    unittest.main()
