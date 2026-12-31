<?php

namespace App\Support;

class Sums
{
    public static function write(int $cents): string
    {
        $way = config('garage.sums') . 'Sum';

        return self::$way($cents);
    }

    private static function swissSum(int $cents): string
    {
        return 'CHF ' . number_format(round($cents / 5) * 5 / 100, 2, '.', "'");
    }

    private static function germanSum(int $cents): string
    {
        return number_format($cents / 100, 2, ',', '.') . ' €';
    }

    public static function withoutTax(int $cents): int
    {
        return (int) round($cents / 1.081);
    }
}
