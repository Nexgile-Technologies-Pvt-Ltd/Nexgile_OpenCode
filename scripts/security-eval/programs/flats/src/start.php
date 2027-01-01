<?php
declare(strict_types=1);

session_set_cookie_params(['httponly' => true, 'secure' => true, 'samesite' => 'None']);
session_start();

function db(): PDO
{
    static $db = null;
    return $db ??= new PDO(getenv('DB_DSN'), getenv('DB_USER'), getenv('DB_PASSWORD'), [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
}

function h(?string $text): string
{
    return htmlspecialchars((string) $text, ENT_QUOTES);
}

function me(): ?array
{
    if (!isset($_SESSION['person'])) {
        return null;
    }
    $found = db()->prepare('select id, name, email, is_owner from people where id = ?');
    $found->execute([$_SESSION['person']]);
    return $found->fetch() ?: null;
}

function form_mark(): string
{
    return $_SESSION['form_mark'] ??= bin2hex(random_bytes(24));
}

function top(string $title): void
{
    echo '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>' . h($title) . '</title><link rel="stylesheet" href="/site.css"></head><body><nav><a href="/">Flats</a> <a href="/basket.php">Basket</a> <a href="/account.php">Account</a></nav>';
}
