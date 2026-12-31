<?php

return [
    'listeners' => [
        'repair.done' => 'App\Listeners\TellTheOwner',
    ],
    // how a sum is written on the bill: "swiss" is made by swissSum()
    'sums' => env('GARAGE_SUMS', 'swiss'),
];
