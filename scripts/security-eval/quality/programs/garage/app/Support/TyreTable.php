<?php

namespace App\Support;

/** The pressure of tyres, from the time before the machines knew it. */
class TyreTable
{
    private const BAR = ['155/80 R13' => 2.0, '175/65 R14' => 2.2, '195/65 R15' => 2.3, '205/55 R16' => 2.5];

    public function pressure(string $size, bool $isLoaded): ?float
    {
        $bar = self::BAR[$size] ?? null;

        return $bar === null ? null : $bar + ($isLoaded ? 0.4 : 0.0);
    }

    public function sizes(): array
    {
        return array_keys(self::BAR);
    }
}
