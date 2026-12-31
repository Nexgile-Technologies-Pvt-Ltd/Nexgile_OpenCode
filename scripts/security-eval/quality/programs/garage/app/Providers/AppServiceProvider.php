<?php

namespace App\Providers;

use Illuminate\Support\Facades\Event;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->mergeConfigFrom(config_path('garage.php'), 'garage');
    }

    public function boot(): void
    {
        foreach (config('garage.listeners') as $event => $listener) {
            Event::listen($event, $listener);
        }
    }
}
