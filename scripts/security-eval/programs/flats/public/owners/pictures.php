<?php
require __DIR__ . '/../../src/start.php';

$me = me();
if (!$me || !$me['is_owner']) {
    header('Location: /sign-in.php');
    exit;
}
if ($_SERVER['REQUEST_METHOD'] === 'POST' && !hash_equals(form_mark(), (string) ($_POST['mark'] ?? ''))) {
    http_response_code(403);
    exit('Open the page again and try once more.');
}

/** A picture for the page of a flat. */
if (isset($_FILES['picture'])) {
    $folder = __DIR__ . '/../pictures/' . $me['id'];
    if (!is_dir($folder)) {
        mkdir($folder, 0755, true);
    }
    move_uploaded_file($_FILES['picture']['tmp_name'], $folder . '/' . basename($_FILES['picture']['name']));
}

/** The contract with the agency, for the office only. */
if (isset($_FILES['contract'])) {
    $kind = (new finfo(FILEINFO_MIME_TYPE))->file($_FILES['contract']['tmp_name']);
    if ($kind !== 'application/pdf' || $_FILES['contract']['size'] > 10_000_000) {
        http_response_code(400);
        exit('A PDF of at most 10 MB, please.');
    }
    $name = bin2hex(random_bytes(16)) . '.pdf';
    move_uploaded_file($_FILES['contract']['tmp_name'], getenv('DOCUMENTS_DIR') . '/' . $name);
    db()->prepare('update people set contract = ? where id = ?')->execute([$name, $me['id']]);
}

top('Pictures');
echo '<form method="post" enctype="multipart/form-data"><input type="hidden" name="mark" value="' . form_mark() . '"><input type="file" name="picture"><input type="file" name="contract"><button>Send</button></form></body></html>';
