<?php

namespace App\View\Components;

use Illuminate\View\Component;

class StateBadge extends Component
{
    public function __construct(public string $state) {}

    public function colour(): string
    {
        return ['waiting' => 'grey', 'working' => 'blue', 'done' => 'green'][$this->state] ?? 'grey';
    }

    public function render()
    {
        return view('components.state-badge');
    }
}
