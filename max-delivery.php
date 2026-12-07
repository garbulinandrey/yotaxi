<?php
// При открытии напрямую ничего не отправляет.
if (!defined('YOTAXI_MAX_DELIVERY')) {
    http_response_code(404);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    echo '{"status":"error"}';
    exit;
}

if (!isset($name, $phone, $vehicle, $vehicles) || !is_array($vehicles)) {
    respond(503, 'error', 'Отправка временно недоступна.', [
        'code' => 'max_handler_version'
    ]);
}

$maxToken = setting('MAX_TOKEN');
$maxChatId = setting('MAX_CHAT_ID');

if (
    !preg_match('/\A[!-~]{10,2048}\z/', $maxToken) ||
    !preg_match('/\A-?[0-9]{1,20}\z/', $maxChatId)
) {
    respond(503, 'error', 'Отправка временно недоступна.', [
        'code' => 'max_config'
    ]);
}

if (!function_exists('curl_init')) {
    respond(503, 'error', 'Отправка временно недоступна.', [
        'code' => 'max_curl_missing'
    ]);
}

if ($vehicle !== '' && !isset($vehicles[$vehicle])) {
    respond(422, 'error', 'Выберите автомобиль из списка.');
}

$maxText = $vehicle === ''
    ? "🔔 Заявка с сайта\n"
    : "🚗 Бронь с сайта\nАвтомобиль: "
        . $vehicles[$vehicle] . "\n";

$maxText .= "\nИмя: " . $name;
$maxText .= "\nТелефон: " . $phone;

$maxPayload = json_encode(
    ['text' => $maxText],
    JSON_UNESCAPED_UNICODE
);

$maxCurl = curl_init(
    'https://platform-api.max.ru/messages?chat_id='
    . rawurlencode($maxChatId)
);

curl_setopt_array($maxCurl, [
    CURLOPT_POST => true,
    CURLOPT_POSTFIELDS => $maxPayload,
    CURLOPT_HTTPHEADER => [
        'Authorization: ' . $maxToken,
        'Content-Type: application/json; charset=utf-8'
    ],
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_CONNECTTIMEOUT => 5,
    CURLOPT_TIMEOUT => 15,
    CURLOPT_FOLLOWLOCATION => false,
    CURLOPT_SSL_VERIFYPEER => true,
    CURLOPT_SSL_VERIFYHOST => 2
]);

$maxRaw = curl_exec($maxCurl);
$maxErrno = curl_errno($maxCurl);
$maxHttp = (int) curl_getinfo($maxCurl, CURLINFO_HTTP_CODE);
curl_close($maxCurl);

$maxAnswer = is_string($maxRaw)
    ? json_decode($maxRaw, true)
    : null;

$maxMessage = is_array($maxAnswer)
    && isset($maxAnswer['message'])
    && is_array($maxAnswer['message'])
        ? $maxAnswer['message']
        : $maxAnswer;

$maxMid = is_array($maxMessage)
    && isset($maxMessage['body'])
    && is_array($maxMessage['body'])
        ? ($maxMessage['body']['mid'] ?? null)
        : null;

if (
    $maxErrno !== 0 ||
    $maxHttp < 200 ||
    $maxHttp >= 300 ||
    !is_string($maxMid) ||
    $maxMid === ''
) {
    respond(502, 'error', 'Не удалось подтвердить отправку в MAX.', [
        'code' => 'max_delivery_failed'
    ]);
}

respond(200, 'success', 'Спасибо! Заявка принята.');