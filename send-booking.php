<?php
declare(strict_types=1);
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

function respond(int $code, string $status, string $message = '', array $extra = []): void {
    http_response_code($code);
    echo json_encode(array_merge(['status' => $status, 'message' => $message], $extra), JSON_UNESCAPED_UNICODE);
    exit;
}

function setting(string $name): string {
    $value = getenv($name);
    if ($value !== false && $value !== '') return $value;
    foreach ([dirname(__DIR__) . '/.yotaxi.env', __DIR__ . '/.env'] as $path) {
        if (!is_readable($path)) continue;
        foreach (file($path, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [] as $line) {
            $line = trim($line);
            if ($line === '' || $line[0] === '#' || strpos($line, '=') === false) continue;
            [$key, $value] = explode('=', $line, 2);
            if (trim($key) === $name) return trim(trim($value), "\"'");
        }
    }
    return '';
}

function allowRequest(): bool {
    $directory = sys_get_temp_dir() . '/yotaxi-' . substr(hash('sha256', __DIR__), 0, 16);
    if (!is_dir($directory) && !@mkdir($directory, 0700) && !is_dir($directory)) {
        respond(503, 'error', 'Отправка временно недоступна. Позвоните: +7 (927) 883-55-66.');
    }
    $file = @fopen($directory . '/requests.json', 'c+');
    if (!$file || !flock($file, LOCK_EX)) {
        respond(503, 'error', 'Отправка временно недоступна. Позвоните: +7 (927) 883-55-66.');
    }
    @chmod($directory . '/requests.json', 0600);
    $entries = json_decode(stream_get_contents($file), true);
    if (!is_array($entries)) $entries = [];
    $now = time();
    foreach ($entries as $key => $entry) {
        if (!is_array($entry) || ($entry['until'] ?? 0) <= $now) unset($entries[$key]);
    }
    $key = hash('sha256', $_SERVER['REMOTE_ADDR'] ?? 'unknown');
    $entry = $entries[$key] ?? ['until' => $now + 600, 'count' => 0];
    $allowed = $entry['count'] < 5 && (isset($entries[$key]) || count($entries) < 10000);
    if ($allowed) {
        $entry['count']++;
        $entries[$key] = $entry;
    }
    rewind($file);
    $encoded = json_encode($entries);
    $written = fwrite($file, $encoded);
    $saved = $written === strlen($encoded) && ftruncate($file, $written) && fflush($file);
    flock($file, LOCK_UN);
    fclose($file);
    if (!$saved) respond(503, 'error', 'Не удалось отправить заявку. Попробуйте позже.');
    return $allowed;
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    header('Allow: POST');
    respond(405, 'error', 'Используйте форму заявки.');
}
// Browser forms submit to this origin. Keep support for clients that omit Origin.
if (($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '') === 'cross-site') {
    respond(403, 'error', 'Откройте форму на сайте и повторите попытку.');
}
$origin = $_SERVER['HTTP_ORIGIN'] ?? '';
if ($origin !== '') {
    $target = strtolower($_SERVER['HTTP_HOST'] ?? '');
    if (!preg_match('~\Ahttps?://([^/?#@]+)\z~i', $origin, $matches)
        || $target === '' || strtolower($matches[1]) !== $target) {
        respond(403, 'error', 'Откройте форму на сайте и повторите попытку.');
    }
}
if ((int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > 8192) respond(413, 'error', 'Слишком большой запрос.');
foreach (['name', 'phone', 'website', 'vehicle', 'consent'] as $field) {
    if (isset($_POST[$field]) && !is_string($_POST[$field])) respond(422, 'error', 'Проверьте поля заявки.');
}
if (trim($_POST['website'] ?? '') !== '') respond(200, 'success', 'Заявка принята.');
$name = trim($_POST['name'] ?? '');
$phone = trim($_POST['phone'] ?? '');
$vehicle = trim($_POST['vehicle'] ?? '');
$vehicles = [
    'vesta-2019-21' => 'Lada Vesta 2019–2021 — аренда',
    'vesta-2023' => 'Lada Vesta NG 2023 — аренда',
    'solaris-manual' => 'Solaris МКПП — аренда',
    'solaris-auto' => 'Solaris АКПП — аренда',
    'jetta' => 'Jetta VA3 — аренда',
    'solaris-2024' => 'Solaris АКПП 2024 — аренда',
    'solaris-2025' => 'Solaris АКПП 2025 — аренда',
    'haval-rent' => 'Haval Jolion 2025 — аренда',
    'haval-buyout' => 'Haval Jolion 2025 — выкуп',
 ];
$consentVersion = '2026-11-09';
$errors = [];
if ($vehicle !== '' && !isset($vehicles[$vehicle])) $errors['vehicle'] = 'Выберите автомобиль из списка.';
if (($_POST['consent'] ?? '') !== $consentVersion) $errors['consent'] = 'Для отправки заявки необходимо согласие на обработку данных.';
if (!preg_match("/\A[\p{L}\p{M}][\p{L}\p{M} '\x{2019}-]{1,79}\z/u", $name)) {
    $errors['name'] = 'Введите имя: от 2 до 80 букв, можно с пробелом или дефисом.';
}
$digits = preg_replace('/[^0-9]/', '', $phone);
if (strlen($phone) > 40 || !preg_match('/\A\+?[0-9 ()-]+\z/', $phone) || !preg_match('/\A[78][0-9]{10}\z/', $digits)) {
    $errors['phone'] = 'Введите российский номер: +7 (999) 123-45-67 или 8 999 123-45-67.';
}
if ($errors) respond(422, 'error', 'Проверьте поля заявки.', ['errors' => $errors]);
$phone = '+7' . substr($digits, 1);
if (!allowRequest()) {
    header('Retry-After: 600');
    respond(429, 'error', 'Слишком много заявок. Попробуйте через 10 минут или позвоните: +7 (927) 883-55-66.');
}
// MAX is the sole delivery path. An ambiguous result must never be retried through another channel.
define('YOTAXI_MAX_DELIVERY', true);
require __DIR__ . '/max-delivery.php';
