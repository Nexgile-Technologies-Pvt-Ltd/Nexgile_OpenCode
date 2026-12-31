<?php

namespace App\Listeners;

use App\Models\Repair;
use Illuminate\Support\Facades\Mail;

class TellTheOwner
{
    public function handle(Repair $repair): void
    {
        Mail::raw("Your car {$repair->plate} is ready. It costs {$repair->sum}.", fn ($mail) => $mail->to($repair->owner_email));
    }
}
